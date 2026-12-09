/**
 * The contract card of «Простой вид договоров» (src/lib/clm/simple-view.ts),
 * decided here and drawn by src/components/contracts/contract-simple-view.tsx:
 * where a contract stands on its way to being in force, who has signed, and the
 * one thing to do now.
 *
 * Pure: the card loads the contract, its signing envelopes and its money; this
 * says what they mean. «One fact in one place», as on the deal page: the figures
 * are tiles, the next move is one block, the rest is sections that stay closed
 * until asked for.
 */

/** Where the contract stands for a person, not for the database. */
export type SimpleStage = "draft" | "pending" | "rejected" | "approved" | "signing" | "active" | "other"

const OPEN_ENVELOPE = ["created", "sent", "in_progress"]

export interface CardSigner {
  fullName: string
  role?: string | null
  status: string
  signedAt?: string | null
  viewedAt?: string | null
}
export interface CardEnvelope {
  status: string
  completedAt?: string | null
  signers: CardSigner[]
}

/** Signers proper: people who receive a copy do not sign. */
function signersOf(envelope: CardEnvelope): CardSigner[] {
  return envelope.signers.filter((signer) => !signer.role || signer.role === "signer")
}

export function openEnvelopeOf(envelopes: readonly CardEnvelope[]): CardEnvelope | null {
  return envelopes.find((envelope) => OPEN_ENVELOPE.includes(envelope.status)) ?? null
}

/**
 * `approved` splits in two for a person: nothing sent yet, or out for signing.
 * `renewing` is a contract in force with its renewal being prepared. What has
 * ended one way or another has its own banner on the card, not a step here.
 */
export function simpleStageOf(input: { status: string; envelopes: readonly CardEnvelope[] }): SimpleStage {
  switch (input.status) {
    case "draft":
      return "draft"
    case "pending_approval":
      return "pending"
    case "rejected":
      return "rejected"
    case "approved":
      return openEnvelopeOf(input.envelopes) ? "signing" : "approved"
    case "active":
    case "renewing":
      return "active"
    default:
      return "other"
  }
}

export interface SigningSummary {
  kind: "none" | "open" | "signed" | "paper"
  signed: number
  total: number
  /** The first signer still to sign, and whether they opened the link. */
  waitingFor: string | null
  waitingOpened: boolean
  /** The day the last signature landed, or the day on the paper. */
  on: string | null
}

/**
 * Who has signed. An envelope still out wins over a finished one (a contract
 * re-sent after an amendment is waiting again); a paper signature is the
 * contract's own `signedAt`.
 */
export function signingSummaryOf(input: {
  envelopes: readonly CardEnvelope[]
  paperSignedOn?: string | null
}): SigningSummary {
  const open = openEnvelopeOf(input.envelopes)
  if (open) {
    const signers = signersOf(open)
    const waiting = signers.find((signer) => signer.status !== "signed") ?? null
    return {
      kind: "open",
      signed: signers.filter((signer) => signer.status === "signed").length,
      total: signers.length,
      waitingFor: waiting?.fullName ?? null,
      waitingOpened: Boolean(waiting?.viewedAt) || waiting?.status === "viewed",
      on: null,
    }
  }
  const done = input.envelopes.find((envelope) => envelope.status === "completed") ?? null
  if (done) {
    const signers = signersOf(done)
    return { kind: "signed", signed: signers.length, total: signers.length, waitingFor: null, waitingOpened: false, on: done.completedAt ?? null }
  }
  if (input.paperSignedOn) return { kind: "paper", signed: 0, total: 0, waitingFor: null, waitingOpened: false, on: input.paperSignedOn }
  return { kind: "none", signed: 0, total: 0, waitingFor: null, waitingOpened: false, on: null }
}

/** The four steps of the track, and which one the contract is on. */
export const TRACK_STEPS = ["draft", "approved", "signed", "active"] as const
export type TrackStep = (typeof TRACK_STEPS)[number]

/** Index of the step the contract is on; null when it is off the track (ended, cancelled). */
export function trackPosition(stage: SimpleStage): number | null {
  switch (stage) {
    case "draft":
    case "pending":
    case "rejected":
      return 0
    case "approved":
      return 1
    case "signing":
      return 2
    case "active":
      return 3
    default:
      return null
  }
}

export type NextAction =
  /** Open the «send for signature» window; for a director's draft the approval is recorded as theirs first. */
  | "send_for_signature"
  /** One click: the draft goes to the director. */
  | "ask_approval"
  | "approve"
  | "return"
  /** A returned contract goes back to draft. */
  | "reopen"
  | "paper"
  | "show_signing"
  | "create_invoice"
  /** Open the draft invoice waiting to be sent — it is sent from the invoice itself. */
  | "open_invoice"
  | "show_documents"
  /** A contract that renews by itself, near its last day to object: leave it, or say no. */
  | "keep_auto_renewal"
  | "stop_auto_renewal"
  /** The letter refusing to renew — it also stops the auto-renewal (src/lib/clm/contract-letters.ts). */
  | "letter_non_renewal"
  /** The other side missed its deadline: a claim letter, starting from that deadline. */
  | "remind_client"
  /** Open «Сроки и обязательства». */
  | "show_deadlines"
  /** «Создать документы»: the price protocol, the invoice and the act at once (src/lib/clm/document-pack.ts). */
  | "make_documents"
  /** The other side agreed to the letter proposing to end it: «Расторгнуть договор» with the letter's day filled in. */
  | "terminate_by_letter"
  /** Open the text editor: the contract has no text yet. */
  | "write_text"

export interface NextStep {
  /** Message key under `contracts.simple`. */
  text: string
  why: string
  actions: NextAction[]
}

/**
 * The one thing to do now. The director (an administrator) sends a draft for
 * signature at once — the approval is recorded as theirs; anyone else who may
 * change contracts asks the director with one click. A person who may only
 * read is told where the contract stands and is offered nothing to press.
 */
export function nextStepOf(input: {
  stage: SimpleStage
  isAdmin: boolean
  canWrite: boolean
  canInvoice: boolean
  /**
   * The contract renews by itself and its last day to object is near, with
   * nothing decided for this term yet (src/lib/clm/contract-auto-renewal.ts).
   * Then the one thing to do is to decide — before invoices and acts.
   */
  autoRenewDecide?: boolean
  /**
   * The contract's most urgent open deadline (src/lib/clm/contract-deadlines.ts `urgentDeadline`): whose it is
   * and whether its day has passed or is near. A contract in force names it instead of «Выставить счёт».
   */
  deadline?: { party: string; state: "overdue" | "soon" } | null
  /**
   * Whether the contract has its documents yet — a price protocol or an invoice (null: not read yet). A contract being
   * written or agreed without them is offered «Создать документы» first (owner 2026-12-04): right after the wizard the
   * protocol, the invoice and the act are made at once, as drafts, and printed with the contract.
   * `advance` — a contract in two parts: the wizard made its Əlavə №1, and the share due at signing has no invoice
   * yet (owner 2026-12-08, src/lib/clm/contract-parts.ts) — «Создать документы» makes that invoice.
   */
  documents?: "none" | "some" | "advance" | null
  /**
   * Whether the contract has any text (null: not known). A contract made by accepting a quote has its price
   * protocol but no text (owner 2026-12-05: it still said «ready, send it for signature»). Nothing goes for
   * signature or approval without text, so writing it comes first.
   */
  hasText?: boolean | null
  /**
   * The contract's invoices as the document chain reads them (null or absent: not read yet, or not seen). A draft
   * waits to be sent — that is the one thing to do, not another invoice; and «Выставить счёт» is offered only when
   * the route would make one (src/lib/clm/contract-money.ts `invoiceNowRefusal`; owner 2026-12-07: after «Создать
   * документы» the main button made a second invoice for the same 18 000).
   */
  invoice?: { draft: boolean; refusal: "CONTRACT_NOT_IN_FORCE" | "USE_PAYMENT_SCHEDULE" | "FULLY_INVOICED" | "MONTH_ALREADY_INVOICED" | null } | null
  /**
   * A price protocol waits for signature and none is signed (owner 2026-12-07): a renewal brings the old prices as a
   * draft, and until it is signed nothing is invoiced monthly — so a contract in force asks for it before «Выставить счёт».
   */
  protocolToSign?: boolean
  /**
   * A letter proposing to end the contract by agreement went out and its day has not come (owner 2026-12-07,
   * «пофикси»; `terminationOfferOf`, src/lib/clm/contract-closing.ts). The contract ends only when the other side
   * agrees, so the one thing to do is to record that — before deadlines and invoices of a contract that is ending.
   */
  terminationOffer?: boolean
}): NextStep | null {
  const { stage, isAdmin, canWrite, canInvoice } = input
  if (canWrite && input.hasText === false && (stage === "draft" || stage === "approved")) {
    return { text: "nextWriteText", why: "nextWriteTextWhy", actions: ["write_text"] }
  }
  if (canWrite && input.documents === "none" && (stage === "draft" || stage === "approved")) {
    const then: NextAction[] = stage === "approved" || isAdmin ? ["send_for_signature", "paper"] : ["ask_approval"]
    return { text: "nextMakeDocuments", why: canInvoice ? "nextMakeDocumentsWhy" : "nextMakeProtocolWhy", actions: ["make_documents", ...then] }
  }
  // The advance is an invoice: only for whoever may make it; the others go on to signing.
  if (canWrite && canInvoice && input.documents === "advance" && (stage === "draft" || stage === "approved")) {
    const then: NextAction[] = stage === "approved" || isAdmin ? ["send_for_signature", "paper"] : ["ask_approval"]
    return { text: "nextMakeDocuments", why: "nextMakeAdvanceWhy", actions: ["make_documents", ...then] }
  }
  switch (stage) {
    case "draft":
      if (isAdmin) return { text: "nextDraftDirector", why: "nextDraftDirectorWhy", actions: ["send_for_signature", "paper"] }
      if (canWrite) return { text: "nextDraftManager", why: "nextDraftManagerWhy", actions: ["ask_approval"] }
      return { text: "nextDraftReader", why: "nextReaderWhy", actions: [] }
    case "pending":
      if (isAdmin) return { text: "nextPendingDirector", why: "nextPendingDirectorWhy", actions: ["approve", "return"] }
      return { text: "nextPendingWaiting", why: "nextPendingWaitingWhy", actions: [] }
    case "rejected":
      return canWrite
        ? { text: "nextRejected", why: "nextRejectedWhy", actions: ["reopen"] }
        : { text: "nextRejected", why: "nextReaderWhy", actions: [] }
    case "approved":
      return canWrite
        ? { text: "nextApproved", why: "nextApprovedWhy", actions: ["send_for_signature", "paper"] }
        : { text: "nextApproved", why: "nextReaderWhy", actions: [] }
    case "signing":
      return { text: "nextSigning", why: "nextSigningWhy", actions: ["show_signing"] }
    case "active":
      if (input.terminationOffer && canWrite) {
        return { text: "nextTerminationOffer", why: "nextTerminationOfferWhy", actions: ["terminate_by_letter"] }
      }
      if (input.autoRenewDecide && canWrite) {
        return { text: "nextAutoRenew", why: "nextAutoRenewWhy", actions: ["keep_auto_renewal", "stop_auto_renewal", "letter_non_renewal"] }
      }
      if (input.deadline) {
        const theirs = input.deadline.party === "counterparty"
        if (input.deadline.state === "overdue") {
          return theirs
            ? { text: "nextTheirOverdue", why: canWrite ? "nextTheirOverdueWhy" : "nextReaderWhy", actions: canWrite ? ["remind_client", "show_deadlines"] : ["show_deadlines"] }
            : { text: "nextOurOverdue", why: "nextOurOverdueWhy", actions: ["show_deadlines"] }
        }
        return { text: "nextDeadlineSoon", why: theirs ? "nextTheirSoonWhy" : "nextOurSoonWhy", actions: ["show_deadlines"] }
      }
      if (canInvoice && input.invoice?.draft) return { text: "nextSendInvoice", why: "nextSendInvoiceWhy", actions: ["open_invoice", "show_documents"] }
      if (canWrite && input.protocolToSign) return { text: "nextSignProtocol", why: "nextSignProtocolWhy", actions: ["show_documents"] }
      if (canInvoice && input.invoice?.refusal === "FULLY_INVOICED") return { text: "nextAllInvoiced", why: "nextAllInvoicedWhy", actions: ["show_documents"] }
      if (canInvoice && input.invoice?.refusal === "MONTH_ALREADY_INVOICED") return { text: "nextMonthInvoiced", why: "nextMonthInvoicedWhy", actions: ["show_documents"] }
      if (canInvoice && input.invoice?.refusal === "USE_PAYMENT_SCHEDULE") return { text: "nextActive", why: "nextUseScheduleWhy", actions: ["show_documents"] }
      if (canInvoice) return { text: "nextActive", why: "nextActiveWhy", actions: ["create_invoice", "show_documents"] }
      return { text: "nextActive", why: "nextActiveWhy", actions: ["show_documents"] }
    default:
      return null
  }
}

/**
 * A director's own draft goes for signature in one click: the approval is filed
 * as a single stage and approved by them, in that order, and only then may the
 * signing window open. A stage that was filed and not approved leaves the
 * contract waiting for approval — the card then offers «approve», so nothing is
 * lost and nothing is signed unapproved.
 */
export async function approveOwnDraft(calls: {
  /** Files the director's stage; true when the contract is now waiting for approval. */
  file: () => Promise<boolean>
  /** Approves that stage; true when the contract is now approved. */
  approve: () => Promise<boolean>
}): Promise<"approved" | "not_filed" | "not_approved"> {
  if (!(await calls.file())) return "not_filed"
  return (await calls.approve()) ? "approved" : "not_approved"
}

/** `48000` → `48 000,00` in Azerbaijani and Russian, `48,000.00` in English. */
export function cardAmount(amount: number, locale: string): string {
  const [whole, cents] = amount.toFixed(2).split(".")
  return locale === "en"
    ? `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${cents}`
    : `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${cents}`
}

/** `2026-11-30T…` → `30.11.2026`; an empty or broken date is null. */
export function cardDay(value: string | Date | null | undefined): string | null {
  if (!value) return null
  const day = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(day.getTime())) return null
  return day.toISOString().slice(0, 10).split("-").reverse().join(".")
}

/** Whole days from today to the contract's last day; negative once it has passed, null without one. */
export function daysLeft(endDate: string | Date | null | undefined, now: Date = new Date()): number | null {
  if (!endDate) return null
  const end = endDate instanceof Date ? endDate : new Date(endDate)
  if (!Number.isFinite(end.getTime())) return null
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const last = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate())
  return Math.round((last - today) / 86_400_000)
}
