/**
 * The one big button at the top of a deal — «Növbəti addım» (owner 2026-12-15: «эти все твои кнопки такие
 * незаметные… надо как то продумать интуитивность»; the mock-up «Заметные действия в карточке сделки» — «Да,
 * делай»). Eight equal buttons gave the eye nothing to stop on; this says the one thing the deal waits for now,
 * and changes as the deal moves: no offer → make one; a draft → send it; with the customer → ask for the answer;
 * agreed → the contract, then the invoice; won and unpaid → record the payment.
 *
 * Only what the person may do is offered; nothing to offer → `null`, and the page shows no such button.
 */
import { billedInvoices, type InvoiceLike, type QuoteLike } from "./deal-overview"

export type DealNextAction =
  | { kind: "createQuote"; reason: "none" | "refused" }
  | { kind: "sendQuote"; quote: QuoteLike }
  | { kind: "askAnswer"; quote: QuoteLike }
  | { kind: "createContract"; quote: QuoteLike }
  | { kind: "createInvoice"; after: "agreed" | "won" }
  | { kind: "recordPayment"; invoice: InvoiceLike }

export interface DealNextActionInput {
  /** Where the deal stands: open, won or lost (`stageKind`). */
  kind: "open" | "won" | "lost"
  /** The newest КП of the deal: `undefined` — not read (or not readable), `null` — it has none. */
  quote: QuoteLike | null | undefined
  invoices: readonly InvoiceLike[]
  /** The deal's contracts: `null` — not read (or not readable). */
  contracts: number | null
  may: { quotes: boolean; contracts: boolean; invoices: boolean }
}

const WITH_CUSTOMER = new Set(["sent", "viewed"])
const ENDED = new Set(["rejected", "expired"])

export function dealNextAction(input: DealNextActionInput): DealNextAction | null {
  const { kind, quote, may } = input
  if (kind === "lost") return null
  const billed = billedInvoices(input.invoices)
  const unpaid = billed.find((invoice) => invoice.balanceDue > 0)

  if (kind === "won") {
    if (unpaid && may.invoices) return { kind: "recordPayment", invoice: unpaid }
    if (billed.length === 0 && may.invoices) return { kind: "createInvoice", after: "won" }
    return null
  }

  if (quote === undefined) return null
  if (quote === null) return may.quotes ? { kind: "createQuote", reason: "none" } : null
  if (quote.status === "draft") return may.quotes ? { kind: "sendQuote", quote } : null
  if (WITH_CUSTOMER.has(quote.status)) return { kind: "askAnswer", quote }
  if (ENDED.has(quote.status)) return may.quotes ? { kind: "createQuote", reason: "refused" } : null
  if (quote.status === "accepted") {
    if (input.contracts === 0 && may.contracts) return { kind: "createContract", quote }
    if (unpaid && may.invoices) return { kind: "recordPayment", invoice: unpaid }
    if (billed.length === 0 && may.invoices) return { kind: "createInvoice", after: "agreed" }
  }
  return null
}
