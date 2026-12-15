import { Prisma } from "@prisma/client"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import {
  applyOwnFieldPatch,
  changesLockedOwnFields,
  isChoiceField,
  ownFieldDefaults,
  ownFieldProblemMessage,
  type OwnFieldDef,
  type OwnFieldEntity,
  type OwnFieldPatchResult,
  type OwnFieldProblem,
  type OwnFieldValues,
} from "./own-fields"

type Db = Pick<Prisma.TransactionClient, "customField">

/**
 * The own fields an organisation has on one kind of record, in the order
 * Settings shows them. Switched-off fields are not fields: their stored values
 * stay on the records and come back with the field.
 */
export async function loadOwnFields(db: Db, organizationId: string, entityType: OwnFieldEntity): Promise<OwnFieldDef[]> {
  const rows = await db.customField.findMany({
    where: { organizationId, entityType, isActive: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true, fieldName: true, fieldLabel: true, fieldType: true, options: true,
      isRequired: true, isRecommended: true, adminOnly: true, defaultValue: true, sortOrder: true, description: true,
    },
  })
  return rows
}

/**
 * A refused own-field save as the command layer's error. The lock is a 403 like
 * every other field a role may not write; the rest is the value's own fault.
 * `safeDetails.ownField` carries the problem to the route, which hands it to
 * the screen untouched.
 */
export function ownFieldError(problem: OwnFieldProblem): CrmCommandError {
  const locked = problem.code === "FIELD_LOCKED"
  return new CrmCommandError(
    locked ? "FORBIDDEN_FIELD" : "VALIDATION_FAILED",
    ownFieldProblemMessage(problem),
    locked ? 403 : 400,
    { ownField: problem },
  )
}

/** The own-field problem a command error carries, if it is one. */
export function ownFieldProblemOf(error: CrmCommandError): OwnFieldProblem | null {
  const problem = error.safeDetails?.ownField
  return problem && typeof problem === "object" ? (problem as OwnFieldProblem) : null
}

/**
 * The own fields a new record starts with: the defaults, and over them what the person
 * sent. Only a record sent WITH own fields (a form) has to have every required one filled;
 * one made without them — an import, 1C, a converted lead, the voice — is not refused for
 * fields nobody was asked about. Throws the refusal (`ownFieldError`).
 */
export async function newRecordOwnFields(
  db: Db,
  organizationId: string,
  entityType: OwnFieldEntity,
  sent?: { patch: Record<string, unknown>; role: string | null | undefined },
): Promise<OwnFieldValues> {
  const defs = await loadOwnFields(db, organizationId, entityType)
  const defaults = ownFieldDefaults(defs)
  if (!sent) return defaults
  const result = applyOwnFieldPatch({
    defs, existing: defaults, patch: sent.patch, mayChangeLocked: changesLockedOwnFields(sent.role), requireAll: true,
  })
  if (!result.ok) throw ownFieldError(result.problem)
  return Object.fromEntries(
    Object.entries({ ...defaults, ...result.set }).filter(([field]) => !result.remove.includes(field)),
  )
}

/**
 * The own fields of a record made out of another one (a converted lead → its deal): the
 * defaults, and over them every field the two kinds share — the same name and the same type (a
 * one-choice list and a «several values» list count as one: one choice is one item) — whose value
 * the new record's field takes. Nothing here refuses the conversion: a value that
 * does not fit (an option the other list does not have) and a field locked for this role stay
 * on the source.
 */
export async function carriedOwnFields(
  db: Db,
  organizationId: string,
  input: { from: OwnFieldEntity; to: OwnFieldEntity; values: unknown; role: string | null | undefined },
): Promise<OwnFieldValues> {
  const defs = await loadOwnFields(db, organizationId, input.to)
  let values = ownFieldDefaults(defs)
  const held = (input.values ?? {}) as Record<string, unknown>
  if (defs.length === 0 || Object.keys(held).length === 0) return values
  const sources = await loadOwnFields(db, organizationId, input.from)
  const mayChangeLocked = changesLockedOwnFields(input.role)
  for (const def of defs) {
    const value = held[def.fieldName]
    if (value === undefined || value === null || value === "") continue
    if (!sources.some((source) => source.fieldName === def.fieldName
      && (source.fieldType === def.fieldType || (isChoiceField(source) && isChoiceField(def))))) continue
    const result = applyOwnFieldPatch({ defs, existing: values, patch: { [def.fieldName]: value }, mayChangeLocked })
    if (result.ok) values = { ...values, ...result.set }
  }
  return values
}

export type OwnFieldsPatch = Extract<OwnFieldPatchResult, { ok: true }>

/** What an edit does to a record's own fields, checked before anything is written. Throws the refusal. */
export async function checkOwnFieldsPatch(
  db: Db,
  organizationId: string,
  entityType: OwnFieldEntity,
  input: { existing: unknown; patch: Record<string, unknown>; role: string | null | undefined },
): Promise<OwnFieldsPatch> {
  const result = applyOwnFieldPatch({
    defs: await loadOwnFields(db, organizationId, entityType),
    existing: (input.existing ?? {}) as Record<string, unknown>,
    patch: input.patch,
    mayChangeLocked: changesLockedOwnFields(input.role),
  })
  if (!result.ok) throw ownFieldError(result.problem)
  return result
}

/** Constants of this file, never input: the only names put into the statement as they are. */
const OWN_FIELDS_TABLE = { deal: '"deals"', company: '"companies"', contact: '"contacts"', lead: '"leads"' } as const

/**
 * Write the patch into the stored object in the database, key by key: two cells of the
 * list saved one after the other must not undo each other, which writing the whole object
 * back would. Runs in the transaction that writes the record itself.
 */
export async function mergeOwnFields(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  entityType: keyof typeof OWN_FIELDS_TABLE,
  organizationId: string,
  id: string,
  patch: Pick<OwnFieldsPatch, "set" | "remove" | "changes">,
): Promise<void> {
  if (patch.changes.length === 0) return
  await tx.$executeRaw`
    UPDATE ${Prisma.raw(OWN_FIELDS_TABLE[entityType])}
       SET "customFields" = (COALESCE("customFields", '{}'::jsonb) || ${JSON.stringify(patch.set)}::jsonb) - ${patch.remove}::text[]
     WHERE "id" = ${id} AND "organizationId" = ${organizationId}`
}

/**
 * How many records of a kind hold more than one value in a «several values» field — what decides whether
 * Settings may turn it back into a one-choice list. Read under the caller's tenant (RLS).
 */
export async function recordsHoldingSeveral(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  entityType: string,
  organizationId: string,
  fieldName: string,
): Promise<number> {
  if (!Object.hasOwn(OWN_FIELDS_TABLE, entityType)) return 0
  const rows = await db.$queryRaw<{ n: bigint | number }[]>`
    SELECT COUNT(*) AS n FROM ${Prisma.raw(OWN_FIELDS_TABLE[entityType as keyof typeof OWN_FIELDS_TABLE])}
     WHERE "organizationId" = ${organizationId}
       AND CASE WHEN jsonb_typeof("customFields" -> ${fieldName}) = 'array'
                THEN jsonb_array_length("customFields" -> ${fieldName}) ELSE 0 END > 1`
  return Number(rows[0]?.n ?? 0)
}
