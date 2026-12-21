import type { Prisma } from "@prisma/client"
import { loadOwnFields } from "@/lib/custom-fields/own-fields-store"
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"
import {
  DEAL_NAME_NOTE_MAX,
  composeDealName,
  formatDealCode,
  ownFieldNameText,
  ownFieldsInName,
  readDealNaming,
  type DealNaming,
} from "./deal-naming"

/**
 * The database half of «Код и название сделки» (src/lib/deals/deal-naming.ts): the setting, the
 * code from the organisation's counter, the name from the deal's parts. Every path that makes a
 * deal — the form, a converted lead, the AI, a code module, an SQL handoff, a renewal proposal —
 * passes its new row through `namedDealData`, so a code and a name never depend on which door
 * the deal came in by.
 */

type Tx = Prisma.TransactionClient

export async function loadDealNaming(db: Pick<Tx, "organization">, organizationId: string): Promise<DealNaming> {
  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
  return readDealNaming(org?.settings)
}

/**
 * The next code. One UPDATE … RETURNING on the organisation's row: two deals made at once queue on
 * that row and get two numbers. A deal whose insert fails afterwards leaves its number unused —
 * a gap, never a repeat.
 */
export async function issueDealCode(tx: Tx, organizationId: string, naming: DealNaming): Promise<string | null> {
  if (!naming.code.enabled) return null
  const rows = await tx.$queryRaw<Array<{ dealCodeLast: number }>>`
    UPDATE "organizations" SET "dealCodeLast" = "dealCodeLast" + 1
     WHERE "id" = ${organizationId}
     RETURNING "dealCodeLast"`
  const number = rows[0]?.dealCodeLast
  return typeof number === "number" ? formatDealCode(naming.code, number) : null
}

export interface DealNameSources {
  companyId?: string | null
  contactId?: string | null
  assignedTo?: string | null
  pipelineId?: string | null
  customFields?: unknown
}

/** What each part of the rule reads for one deal, read inside the organisation only. */
export async function dealNameValues(
  tx: Tx,
  organizationId: string,
  naming: DealNaming,
  sources: DealNameSources,
  ownDefs?: readonly OwnFieldDef[],
): Promise<Record<string, string | null>> {
  const parts = naming.name.parts
  const values: Record<string, string | null> = {}
  const wants = (part: string) => parts.includes(part)
  const [company, contact, owner, pipeline] = await Promise.all([
    wants("company") && sources.companyId
      ? tx.company.findFirst({ where: { id: sources.companyId, organizationId }, select: { name: true } })
      : null,
    wants("contact") && sources.contactId
      ? tx.contact.findFirst({ where: { id: sources.contactId, organizationId }, select: { fullName: true } })
      : null,
    wants("owner") && sources.assignedTo
      ? tx.user.findFirst({ where: { id: sources.assignedTo, organizationId }, select: { name: true } })
      : null,
    wants("pipeline") && sources.pipelineId
      ? tx.pipeline.findFirst({ where: { id: sources.pipelineId, organizationId }, select: { name: true } })
      : null,
  ])
  values.company = company?.name ?? null
  values.contact = contact?.fullName ?? null
  values.owner = owner?.name ?? null
  values.pipeline = pipeline?.name ?? null
  const ownFields = ownFieldsInName(naming)
  if (ownFields.length > 0) {
    const defs = ownDefs ?? await loadOwnFields(tx, organizationId, "deal")
    const stored = sources.customFields && typeof sources.customFields === "object"
      ? (sources.customFields as Record<string, unknown>)
      : {}
    for (const field of ownFields) {
      const def = defs.find((candidate) => candidate.fieldName === field)
      values[`own:${field}`] = def ? ownFieldNameText(def, stored[field]) : null
    }
  }
  return values
}

export function cleanDealNameNote(note: unknown): string | null {
  if (typeof note !== "string") return null
  const text = note.replace(/\s+/g, " ").trim().slice(0, DEAL_NAME_NOTE_MAX)
  return text || null
}

/**
 * A new deal's row with its code, and with its name assembled when the rule is on. The name the
 * caller asked for is what the deal is called only when nothing else is there to call it.
 */
export async function namedDealData<T extends { name: string } & DealNameSources>(
  tx: Tx,
  organizationId: string,
  data: T,
  options: { nameNote?: string | null; ownDefs?: readonly OwnFieldDef[] } = {},
): Promise<T & { code?: string; nameNote?: string }> {
  const naming = await loadDealNaming(tx, organizationId)
  if (!naming.code.enabled && !naming.name.enabled) return data
  const code = await issueDealCode(tx, organizationId, naming)
  if (!naming.name.enabled) return { ...data, ...(code ? { code } : {}) }
  const note = cleanDealNameNote(options.nameNote)
  const values = await dealNameValues(tx, organizationId, naming, data, options.ownDefs)
  return {
    ...data,
    name: composeDealName({ naming, values, note, code, fallback: data.name }),
    ...(code ? { code } : {}),
    ...(note ? { nameNote: note } : {}),
  }
}

/**
 * The name of an existing deal assembled again from what it holds now — after an edit changed
 * one of its parts or its note. Inside the edit's transaction, after the edit is written.
 */
export async function renameDealByRule(tx: Tx, organizationId: string, dealId: string, naming: DealNaming): Promise<string | null> {
  const deal = await tx.deal.findFirst({
    where: { id: dealId, organizationId },
    select: { name: true, code: true, nameNote: true, companyId: true, contactId: true, assignedTo: true, pipelineId: true, customFields: true },
  })
  if (!deal) return null
  const values = await dealNameValues(tx, organizationId, naming, deal)
  const name = composeDealName({ naming, values, note: deal.nameNote, code: deal.code, fallback: deal.name })
  if (name !== deal.name) {
    await tx.deal.updateMany({ where: { id: dealId, organizationId }, data: { name } })
  }
  return name
}

/**
 * Codes for the deals that have none, oldest first, from the counter on — when an administrator
 * turns codes on (and on every later save, for deals made while codes were off). Under the
 * organisation's row lock, so a deal made meanwhile waits and takes the number after them.
 */
export async function backfillDealCodes(tx: Tx, organizationId: string, naming: DealNaming): Promise<number> {
  if (!naming.code.enabled) return 0
  const locked = await tx.$queryRaw<Array<{ dealCodeLast: number }>>`
    SELECT "dealCodeLast" FROM "organizations" WHERE "id" = ${organizationId} FOR UPDATE`
  const base = locked[0]?.dealCodeLast
  if (typeof base !== "number") return 0
  const missing = await tx.deal.findMany({
    where: { organizationId, code: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  })
  if (missing.length === 0) return 0
  const ids = missing.map((deal) => deal.id)
  const codes = ids.map((_, index) => formatDealCode(naming.code, base + index + 1))
  await tx.$executeRaw`
    UPDATE "deals" AS d SET "code" = v.code
      FROM unnest(${ids}::text[], ${codes}::text[]) AS v(id, code)
     WHERE d."id" = v.id AND d."organizationId" = ${organizationId} AND d."code" IS NULL`
  await tx.$executeRaw`
    UPDATE "organizations" SET "dealCodeLast" = ${base + ids.length} WHERE "id" = ${organizationId}`
  return ids.length
}
