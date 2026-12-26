/**
 * «Опасные места» of a contract (owner 2026-11-26, mock, «Давай»):
 *
 *  - Deleting. A contract could be deleted in any status, and the delete took
 *    its signed versions, its e-sign envelopes with their audit trail and its
 *    performance obligations with it. Now only a contract never signed and
 *    never in force — a draft, a rejected or a cancelled one — is deleted; a
 *    signed one is terminated or cancelled instead.
 *  - Changing what was approved. Amount, currency or dates (the form) or the
 *    text (editor, amendment, .docx) of a contract in approval or approved
 *    changed silently past the approval rules. Now the contract goes back to
 *    draft and through approval again — the form asks first (REAPPROVAL_REQUIRED,
 *    then `confirmReapproval`); its approval round is superseded and an e-sign
 *    invitation still out dies.
 *  - Changing what was signed. Amount, currency and dates of a signed contract
 *    change only by an administrator, written to the audit log old → new.
 *  - The number. One number, one contract, in an organization: a DB unique
 *    index, and a free number picked for the ones the system makes up.
 *  - Deleting, again (audit 2026-12-05). «Never signed» looked at the contract
 *    alone: a draft or a cancelled contract whose protocol or act the client had
 *    signed, or whose invoice had gone out, was deleted — the signed document,
 *    its e-sign trail and its scan went with it and the invoice stayed without
 *    a contract. Now such a contract is not deleted (`deleteBlockedBy`); what
 *    does go with it is only its invoices that never left us — drafts.
 */
import type { Prisma } from "@prisma/client"
import { NON_COUNTING_INVOICE_STATUSES } from "@/lib/clm/contract-money"
import { voidOpenEnvelopes } from "@/lib/clm/void-open-envelopes"

export {
  CONTRACT_NUMBER_INDEX,
  DELETABLE_STATUSES,
  REAPPROVAL_STATUSES,
  changedTerms,
  deleteRefusal,
  isSignedContract,
  needsReapproval,
  type ContractTerm,
} from "@/lib/clm/contract-safety-rules"
import { CONTRACT_NUMBER_INDEX, needsReapproval } from "@/lib/clm/contract-safety-rules"

/**
 * Inside the caller's transaction: a contract in approval or approved goes back to draft —
 * its approval round superseded, every e-sign invitation still out voided. Returns whether
 * it moved; anything else (a draft, a signed contract) is left as it is.
 */
export async function returnToDraftForReapproval(
  tx: Prisma.TransactionClient,
  input: { orgId: string; contractId: string; reason: string; actorUserId: string | null; at: Date },
): Promise<boolean> {
  const current = await tx.contract.findFirst({
    where: { id: input.contractId, organizationId: input.orgId },
    select: { status: true, signedAt: true },
  })
  if (!current || !needsReapproval(current)) return false
  const moved = await tx.contract.updateMany({
    where: { id: input.contractId, organizationId: input.orgId, status: current.status, signedAt: null },
    data: { status: "draft", currentApprovalStage: null },
  })
  if (moved.count !== 1) return false
  await tx.contractApprovalStage.updateMany({
    where: { contractId: input.contractId, organizationId: input.orgId, status: { in: ["pending", "approved", "rejected", "skipped"] } },
    data: { status: "superseded" },
  })
  await voidOpenEnvelopes(tx, {
    orgId: input.orgId,
    contractId: input.contractId,
    scope: "all",
    reason: input.reason,
    actorUserId: input.actorUserId,
    at: input.at,
  })
  return true
}

export type DeleteBlocker = "CONTRACT_HAS_SIGNED_DOCUMENTS" | "CONTRACT_HAS_INVOICES"

/** An invoice that never left us: a draft, not sent, nothing paid on it. */
const neverSentDraft = (invoice: { status: string; sentAt: Date | null; paidAmount: unknown }): boolean =>
  invoice.status === "draft" && !invoice.sentAt && Number(invoice.paidAmount ?? 0) === 0

/**
 * Inside the caller's transaction, the contract's row locked: what a delete of this contract would take
 * with it that must stay. A protocol, act or amendment signed or out for signature; an invoice that was
 * sent, paid or is otherwise alive. Cancelled and refunded invoices count for nothing here, as everywhere
 * (contract-money.ts): they stay, without the contract. Returns the draft invoices that may go with it.
 */
export async function deleteBlockedBy(
  tx: Prisma.TransactionClient,
  orgId: string,
  contractId: string,
): Promise<{ blocker: DeleteBlocker; draftInvoiceIds?: undefined } | { blocker: null; draftInvoiceIds: string[] }> {
  const signedDocuments = await tx.contractDocument.count({
    where: { organizationId: orgId, contractId, status: { in: ["signed", "in_signing"] } },
  })
  if (signedDocuments > 0) return { blocker: "CONTRACT_HAS_SIGNED_DOCUMENTS" }
  const invoices: Array<{ id: string; status: string; sentAt: Date | null; paidAmount: unknown }> = await tx.invoice.findMany({
    where: { organizationId: orgId, contractId },
    select: { id: true, status: true, sentAt: true, paidAmount: true },
  })
  const alive = invoices.filter((i) => !(NON_COUNTING_INVOICE_STATUSES as readonly string[]).includes(i.status))
  if (alive.some((i) => !neverSentDraft(i))) return { blocker: "CONTRACT_HAS_INVOICES" }
  // A draft the goods were already shipped by («Реализация» of «Склад» is posted) stays: the database keeps it (ERP card 016).
  if (alive.length > 0 && (await tx.erpDocument.count({ where: { organizationId: orgId, kind: "sale", state: "posted", invoiceId: { in: alive.map((i) => i.id) } } })) > 0) {
    return { blocker: "CONTRACT_HAS_INVOICES" }
  }
  return { blocker: null, draftInvoiceIds: alive.map((i) => i.id) }
}

/**
 * Removes the contract's never-sent draft invoices the way the invoices DELETE route removes one
 * (src/app/api/v1/invoices/[id]/route.ts): the invoice first, then the payment-registry rows that point at
 * it — they have no foreign key. Guarded on what `deleteBlockedBy` read: an invoice sent in the meantime is
 * not deleted, and the caller rolls back on a count that does not match.
 */
export async function deleteDraftInvoices(tx: Prisma.TransactionClient, orgId: string, invoiceIds: readonly string[]): Promise<number> {
  if (invoiceIds.length === 0) return 0
  const removed = await tx.invoice.deleteMany({
    where: { id: { in: [...invoiceIds] }, organizationId: orgId, status: "draft", sentAt: null },
  })
  await tx.paymentRegistryEntry.deleteMany({
    where: { organizationId: orgId, sourceType: { in: ["invoice_payment", "erp_payment"] }, invoiceId: { in: [...invoiceIds] } },
  })
  return removed.count
}

/** True for the unique violation on (organizationId, contractNumber). */
export function isContractNumberTaken(error: unknown): boolean {
  if (!error || typeof error !== "object" || (error as { code?: unknown }).code !== "P2002") return false
  const target = (error as { meta?: { target?: unknown } }).meta?.target
  const text = Array.isArray(target) ? target.join(",") : String(target ?? "")
  // Prisma names the index, the columns, or — with a driver adapter — nothing at all.
  return text === "" || text.includes(CONTRACT_NUMBER_INDEX) || text.includes("contractNumber")
}

/**
 * A free contract number based on `base`: `base`, then `base-2`, `base-3`… — for the numbers
 * the system makes up (wizard, intake, a quote's contract, a renewal). The unique index stays
 * the guarantee; this only avoids the refusal.
 */
export async function freeContractNumber(
  db: { contract: { findMany: (args: { where: { organizationId: string; contractNumber: { startsWith: string } }; select: { contractNumber: true } }) => Promise<Array<{ contractNumber: string }>> } },
  orgId: string,
  base: string,
): Promise<string> {
  const taken = new Set(
    (await db.contract.findMany({ where: { organizationId: orgId, contractNumber: { startsWith: base } }, select: { contractNumber: true } }))
      .map((row) => row.contractNumber),
  )
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`
    if (!taken.has(candidate)) return candidate
  }
}
