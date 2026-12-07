/**
 * Who sent a contract for approval, and who may be named an approver by role (audit 2026-12-05).
 *
 * Approval was self-service: whoever edits contracts named himself the approver of his own contract
 * and approved it, and the contract was then signed on paper or sent for signature by the same person.
 * The rule is the one the owner set for payment orders (CLAUDE.md, «Своё поручение менеджер не
 * согласует, админ — может»): a person who is not an administrator does not decide a stage of a
 * contract they themselves sent for approval. An administrator may — an organization with one person
 * in charge would otherwise approve nothing, and the simple view's «approve my own draft» is exactly that.
 *
 * Who submitted is the journal row of the submit: no column of the contract or of its stages records
 * it, and this change carries no migration. The submit route writes that row inside its transaction, so
 * a chain cannot exist without it; rows written before 2026-12-05 (after the transaction, same shape)
 * are read the same way. A chain with no such row — the journal write failed back then — has no known
 * submitter and is decided as before.
 */
import type { Prisma } from "@prisma/client"

/** The roles of the CRM a stage may be assigned to. A stage for any other word could be decided only by an administrator. */
export const APPROVAL_ASSIGNEE_ROLES = ["admin", "manager", "sales", "support"] as const
export type ApprovalAssigneeRole = (typeof APPROVAL_ASSIGNEE_ROLES)[number]

/** What the submit's journal row says, next to the new status. */
export const APPROVAL_SUBMIT_STATUS = "pending_approval"

type JournalReader = {
  auditLog: {
    findFirst: (args: {
      where: Prisma.AuditLogWhereInput
      orderBy: { createdAt: "desc" }
      select: { userId: true }
    }) => Promise<{ userId: string | null } | null>
  }
}

/** The user who last sent this contract for approval; null when the journal does not say. */
export async function approvalSubmitterOf(db: JournalReader, orgId: string, contractId: string): Promise<string | null> {
  const row = await db.auditLog.findFirst({
    where: {
      organizationId: orgId,
      entityType: "contract",
      entityId: contractId,
      action: "update",
      newValue: { path: ["status"], equals: APPROVAL_SUBMIT_STATUS },
    },
    orderBy: { createdAt: "desc" },
    select: { userId: true },
  })
  return row?.userId ?? null
}

/** May this person decide a stage of a contract `submittedBy` sent for approval? */
export function mayDecideOwnSubmission(input: { userId: string; role: string; submittedBy: string | null }): boolean {
  if (input.role === "admin" || input.role === "superadmin") return true
  return !input.submittedBy || input.submittedBy !== input.userId
}
