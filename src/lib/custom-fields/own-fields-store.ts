import type { Prisma } from "@prisma/client"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import {
  ownFieldProblemMessage,
  type OwnFieldDef,
  type OwnFieldEntity,
  type OwnFieldProblem,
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
