/**
 * What the screens of «Договоры» say when the server refuses (audit 2026-12-05). A refusal's `code` becomes a
 * key of the `contracts` messages; the server's own English sentence (`error`) never reaches the screen — a
 * code nobody mapped reads as the action's general «не получилось».
 *
 * Pure: the screens translate the key, the tests read it.
 */

/** The roles a stage of approval can be given to — the CRM's own (owner 2026-12-02), in the order offered. */
export const APPROVER_ROLES = ["admin", "manager", "sales", "support"] as const
export type ApproverRole = (typeof APPROVER_ROLES)[number]

/** `admin` → `approvalRoleAdmin`: the label key of a role; null for a value no CRM role has (shown as written). */
export function approverRoleLabelKey(role: string | null | undefined): string | null {
  switch (role) {
    case "admin":
      return "approvalRoleAdmin"
    case "manager":
      return "approvalRoleManager"
    case "sales":
      return "approvalRoleSales"
    case "support":
      return "approvalRoleSupport"
    case "viewer":
      return "approvalRoleViewer"
    case "superadmin":
      return "approvalRoleSuperadmin"
    default:
      return null
  }
}

/** Sending for approval and deciding a stage. */
export function approvalRefusalKey(code: unknown, fallback = "approvalSubmitError"): string {
  switch (code) {
    case "OWN_CONTRACT_APPROVAL":
      return "approvalErrOwnContract"
    case "ASSIGNEE_ROLE_INVALID":
      return "approvalErrRole"
    case "UNRESOLVED_VARIABLES":
      return "approvalErrUnfilled"
    default:
      return fallback
  }
}

/** Making the contract's envelope and sending it. */
export function esignRefusalKey(code: unknown, fallback: string): string {
  switch (code) {
    case "SIGNERS_TOO_MANY":
      return "esignErrTooMany"
    case "NO_SIGNER":
      return "esignErrNoSigner"
    case "UNRESOLVED_VARIABLES":
      return "esignErrUnfilled"
    case "DOCUSIGN_EMAIL_REQUIRED":
      return "esignErrDocuSignEmail"
    case "DOCUSIGN_NOT_CONNECTED":
    case "DOCUSIGN_ACCESS":
      return "esignErrDocuSignAccess"
    case "DOCUSIGN_UNAVAILABLE":
      return "esignErrDocuSignSilent"
    case "DOCUSIGN_REFUSED":
      return "esignErrDocuSignRefused"
    case "CONTRACT_CHANGED":
      return "esignErrChanged"
    default:
      return fallback
  }
}

/** Deleting a contract: why this one stays; null for a refusal with no reason of its own. */
export function deleteRefusalKey(code: unknown): string | null {
  switch (code) {
    case "CONTRACT_DELETE_LOCKED":
      return "safety.deleteLocked"
    case "CONTRACT_HAS_SIGNED_DOCUMENTS":
      return "safety.deleteHasSignedDocuments"
    case "CONTRACT_HAS_INVOICES":
      return "safety.deleteHasInvoices"
    default:
      return null
  }
}

/** An amendment to the text («Поправка»). */
export function amendRefusalKey(code: unknown): string {
  switch (code) {
    case "SIGNED_EDIT_ADMIN_ONLY":
      return "amendErrAdminOnly"
    case "ENVELOPE_IN_FLIGHT":
      return "amendErrInSigning"
    case "NOT_AMENDABLE":
      return "amendErrNotAmendable"
    default:
      return "amendError"
  }
}

/** Why a contract's own page did not open, by the answer's status. */
export type ContractLoadProblemKind = "not_found" | "forbidden" | "error"
export function loadProblemOf(status: number | null): ContractLoadProblemKind {
  if (status === 404) return "not_found"
  if (status === 401 || status === 403) return "forbidden"
  return "error"
}

/**
 * «1 200,00 AZN» for a contract's own amount. A contract without a currency shows the figure alone: «USD» or
 * «₼» put there by the screen was a currency nobody chose (audit 2026-12-05).
 */
export function amountWithCurrency(amount: string, currency: string | null | undefined): string {
  const sign = typeof currency === "string" ? currency.trim() : ""
  return sign ? `${amount} ${sign}` : amount
}

/**
 * May this person decide a stage of approval? The screen's mirror of the server's rule
 * (api/v1/contracts/[id]/approvals/[order], `isAuthorizedForStage`): an administrator always; otherwise the
 * person the stage names, or anyone of the role it names; a stage that names nobody is a manager's. The
 * screens draw «Согласовать / Отклонить» only where this says yes — the server still decides.
 */
export function mayDecideStage(
  viewer: { userId?: string | null; role?: string | null },
  stage: { assigneeUserId?: string | null; assigneeRole?: string | null },
): boolean {
  const role = viewer.role
  if (!role) return false
  if (role === "admin" || role === "superadmin") return true
  if (stage.assigneeUserId && stage.assigneeUserId !== viewer.userId) return false
  if (stage.assigneeRole && stage.assigneeRole !== role) return false
  if (!stage.assigneeUserId && !stage.assigneeRole) return role === "manager"
  return true
}
