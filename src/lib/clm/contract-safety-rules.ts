/**
 * The pure rules of «Опасные места» (src/lib/clm/contract-safety.ts): what may be deleted,
 * what a change to the terms means. No I/O — the contract card and form read them too.
 */
export const DELETABLE_STATUSES = ["draft", "rejected", "cancelled"] as const
export const REAPPROVAL_STATUSES = ["pending_approval", "approved"] as const
const SIGNED_STATUSES = ["active", "renewing", "expired", "terminated", "renewed"]

export const CONTRACT_NUMBER_INDEX = "contracts_org_number_uniq"

export function deleteRefusal(contract: { status: string; signedAt: Date | string | null }): "CONTRACT_DELETE_LOCKED" | null {
  if (contract.signedAt) return "CONTRACT_DELETE_LOCKED"
  return (DELETABLE_STATUSES as readonly string[]).includes(contract.status) ? null : "CONTRACT_DELETE_LOCKED"
}

export function isSignedContract(contract: { status: string; signedAt: Date | string | null }): boolean {
  return Boolean(contract.signedAt) || SIGNED_STATUSES.includes(contract.status)
}

/**
 * The text of a signed contract (audit 2026-12-03): it opened in the editor like a draft, and whoever edits
 * contracts changed the signed words, with «Просмотр документа» and the PDF showing the new ones. Signed terms
 * change by a supplementary agreement; correcting the text itself is the administrator's, as for signed terms.
 */
export function signedTextRefusal(contract: { status: string; signedAt: Date | string | null }, role: string): "SIGNED_EDIT_ADMIN_ONLY" | null {
  if (!isSignedContract(contract)) return null
  return role === "admin" || role === "superadmin" ? null : "SIGNED_EDIT_ADMIN_ONLY"
}

export function needsReapproval(contract: { status: string; signedAt: Date | string | null }): boolean {
  return !contract.signedAt && (REAPPROVAL_STATUSES as readonly string[]).includes(contract.status)
}

/**
 * What counts as a term. The other side and the number joined on 2026-12-05 (audit): a signed contract was
 * re-pointed to another company by anyone who edits contracts, and its debt, monthly invoices and reprinted
 * documents followed the new party; the number is what both sides cite. Title, type and notes stay free.
 */
export type ContractTerm = "valueAmount" | "currency" | "startDate" | "endDate" | "contractNumber" | "companyId" | "contactId"

const dayOf = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return ""
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString().slice(0, 10)
}
const amountOf = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null
  const n = Number(typeof value === "object" && value && "toString" in value ? String(value) : value)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

/**
 * Does a patch change who the other side is? `undefined` and "" leave the party as it is (the form sends ""
 * for «not chosen», and the route does not write it); `null` clears it.
 */
const partyChanges = (patch: string | null | undefined, current: string | null | undefined): boolean => {
  if (patch === undefined || patch === "") return false
  return (patch ?? "") !== (current ?? "")
}

/** Which of the terms a patch changes — only the fields it carries. */
export function changedTerms(
  current: {
    valueAmount: unknown; currency: string | null; startDate: Date | string | null; endDate: Date | string | null
    contractNumber?: string | null; companyId?: string | null; contactId?: string | null
  },
  patch: {
    valueAmount?: unknown; currency?: string | null; startDate?: string | null; endDate?: string | null
    contractNumber?: string; companyId?: string | null; contactId?: string | null
  },
): ContractTerm[] {
  const changed: ContractTerm[] = []
  if (patch.contractNumber !== undefined && patch.contractNumber !== (current.contractNumber ?? "")) changed.push("contractNumber")
  if (partyChanges(patch.companyId, current.companyId)) changed.push("companyId")
  if (partyChanges(patch.contactId, current.contactId)) changed.push("contactId")
  if (patch.valueAmount !== undefined && amountOf(patch.valueAmount) !== amountOf(current.valueAmount)) changed.push("valueAmount")
  if (patch.currency !== undefined && (patch.currency || "") !== (current.currency || "")) changed.push("currency")
  if (patch.startDate !== undefined && dayOf(patch.startDate) !== dayOf(current.startDate)) changed.push("startDate")
  if (patch.endDate !== undefined && dayOf(patch.endDate) !== dayOf(current.endDate)) changed.push("endDate")
  return changed
}
