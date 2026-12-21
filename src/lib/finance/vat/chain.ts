/**
 * From what the CRM holds to the VAT declaration of each month (Finance → «ƏDV»; plan and rules — docs/module-plans/vat.md).
 *
 * Pure. The months are worked out one after another from the first one the company keeps here: what an invoice has been set
 * off by, a customer's debt and an advance still unused all come from the month before. A month that was sent keeps the
 * invoices' states of that day (`declared.states`): an invoice cancelled in November does not rewrite September, it gives
 * the VAT back in the first month still open. Money dated in a sent month and found later does change it — then the month
 * no longer says what was declared (`moved`), which is what a corrected declaration is for.
 *
 * Money is whole qəpik, days are `YYYY-MM-DD`, months are `YYYY-MM`.
 */
import {
  purchaseOffset, vatDeclaration,
  type VatDeclaration, type VatKind, type VatLines, type VatMonth, type VatPurchase, type VatPurchaseResult,
  type VatReceipt, type VatSaleReduction, type VatSupply, type VatUnsupported,
} from "@/lib/finance/vat-declaration"

export type InvoiceState = VatPurchase["state"]

export interface InvoiceRow {
  id: string
  serial: string
  direction: "inbox" | "outbox"
  kind: string | null
  state: InvoiceState
  day: string
  /** The other side: its VÖEN, else its name — what a customer's debt is kept under. */
  party: string
  name: string
  /** Net of the lines taxed at 18 %, and their VAT. */
  net18: number
  vat: number
  goods18: number
  /** Net of the lines at 0 %, and without VAT. */
  net0: number
  netExempt: number
  sources: string[]
}

export interface PaymentRow { id: string; invoiceId: string | null; day: string; vat: number; label?: string }

export interface ReceiptRow {
  id: string
  day: string
  party: string | null
  name: string
  /** What came in, as the account or the invoice says. */
  amount: number
  /** Without VAT; null — nobody has said yet whether it is a sale and whether VAT is in it. */
  net: number | null
  /** It settles a sale handed over before the first month kept here. */
  old: boolean
  foreign?: boolean
}

export interface DeclaredMonth { lines: VatLines; states: Record<string, InvoiceState> }

export interface VatInputs {
  start: string
  openingDebt: number
  invoices: readonly InvoiceRow[]
  payments: readonly PaymentRow[]
  receipts: readonly ReceiptRow[]
  /** Answers «not this month», by month: ids of invoices and payments. */
  later: Readonly<Record<string, readonly string[]>>
  /** What a person said about the month's special cases: null — not asked yet. */
  special: Readonly<Record<string, readonly VatUnsupported[]>>
  declared: Readonly<Record<string, DeclaredMonth>>
}

export interface ReceiptView extends ReceiptRow { debt: number; advance: number }
export interface PurchaseView extends VatPurchaseResult { invoice: InvoiceRow; before: number; paidNow: number }

export interface MonthResult extends VatDeclaration {
  month: string
  /** The special cases of the month are not answered. */
  specialAsked: boolean
  purchasesView: PurchaseView[]
  receiptsView: ReceiptView[]
  unlinked: PaymentRow[]
  /** The states a declaration sent today would keep. */
  states: Record<string, InvoiceState>
  /** The month was sent and its lines are no longer the ones sent. */
  moved: boolean
}

export const monthOf = (day: string): string => day.slice(0, 7)
export function nextMonth(month: string, by = 1): string {
  const [year, m] = month.split("-").map(Number)
  const at = year * 12 + (m - 1) + by
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`
}
export const lastDay = (month: string): string => {
  const [year, m] = month.split("-").map(Number)
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10)
}
/** The declaration and its payment are due on the 20th of the next month. */
export const dueDay = (month: string): string => `${nextMonth(month)}-20`

/** The kinds the calculation knows; a kind it does not, with VAT in it, stops the sum from being ready. */
const PLAIN = new Set([null, "defaultInvoice"])
const RETURNS = new Set(["returnInvoice"])
const EXPORTS = new Set(["exportNoteInvoice"])

export function vatMonths(input: VatInputs, upTo: string): MonthResult[] {
  const { start, invoices, payments, declared } = input
  const bySerial = new Map<string, InvoiceRow>()
  for (const invoice of invoices) bySerial.set(`${invoice.direction}:${invoice.serial}`, invoice)

  const bought = invoices.filter((i) => i.direction === "inbox" && PLAIN.has(i.kind) && i.vat > 0)
  const sold = invoices.filter((i) => i.direction === "outbox" && PLAIN.has(i.kind))
  // A return is written by the side that gives the goods back: ours to a supplier is outgoing, a customer's is incoming.
  const returnsToSupplier = invoices.filter((i) => i.direction === "outbox" && RETURNS.has(i.kind ?? "") && i.vat > 0)
  const returnsFromCustomer = invoices.filter((i) => i.direction === "inbox" && RETURNS.has(i.kind ?? "") && i.net18 > 0)
  const known = (kind: string | null) => PLAIN.has(kind) || RETURNS.has(kind ?? "") || EXPORTS.has(kind ?? "")
  const others = invoices.filter((i) => !known(i.kind) && i.vat > 0 && i.state !== "void")

  const paymentsOf = new Map<string, PaymentRow[]>()
  for (const payment of payments) {
    if (payment.invoiceId) paymentsOf.set(payment.invoiceId, [...(paymentsOf.get(payment.invoiceId) ?? []), payment])
  }
  const paidUpTo = (invoiceId: string, day: string) =>
    (paymentsOf.get(invoiceId) ?? []).reduce((total, p) => (p.day <= day ? total + p.vat : total), 0)
  const returnSource = (row: InvoiceRow, direction: "inbox" | "outbox") => {
    const found = row.sources.map((serial) => bySerial.get(`${direction}:${serial}`)).filter((i): i is InvoiceRow => !!i)
    return found.length === 1 ? found[0] : null
  }
  const returnsOf = new Map<string, InvoiceRow[]>()
  for (const row of returnsToSupplier) {
    const source = returnSource(row, "inbox")
    if (source) returnsOf.set(source.id, [...(returnsOf.get(source.id) ?? []), row])
  }

  // ─── Before the first month: what was paid then counts as set off then; what was cancelled then is not ours to restore.
  const beforeStart = lastDay(nextMonth(start, -1))
  const offset = new Map<string, number>()
  for (const invoice of bought) {
    if (invoice.day > beforeStart || invoice.state === "void") continue
    offset.set(invoice.id, purchaseOffset({ id: invoice.id, state: "accepted", vat: invoice.vat, offsetBefore: 0, vatPaid: paidUpTo(invoice.id, beforeStart) }).offset)
  }

  const debts = new Map<string, number>()
  const advances = new Map<string, number>()
  let oldDebt = input.openingDebt
  let debtBefore = input.openingDebt
  let declaredDebt: number | null = null
  const goodsNet = sold.reduce((t, i) => t + i.goods18, 0)
  const usual: VatKind = goodsNet > sold.reduce((t, i) => t + i.net18, 0) / 2 ? "goods" : "services"
  const kindOf = new Map<string, VatKind>()
  const get = (map: Map<string, number>, key: string) => map.get(key) ?? 0

  const results: MonthResult[] = []
  for (let month = start; month <= upTo; month = nextMonth(month)) {
    const end = lastDay(month)
    const sent = declared[month]
    const later = new Set(input.later[month] ?? [])
    const stateOf = (invoice: InvoiceRow): InvoiceState => sent?.states[invoice.id] ?? invoice.state
    const inMonth = (day: string) => monthOf(day) === month
    const unsupported = new Set<VatUnsupported>(input.special[month] ?? [])
    const states: Record<string, InvoiceState> = {}

    // ─── Incoming invoices
    const purchases: VatPurchase[] = []
    const views = new Map<string, InvoiceRow>()
    for (const invoice of bought) {
      if (invoice.day > end) continue
      const state = stateOf(invoice)
      const before = get(offset, invoice.id)
      if (state === "void" && before === 0) { states[invoice.id] = state; continue }
      const returnedVat = (returnsOf.get(invoice.id) ?? []).reduce((total, row) =>
        row.day <= end && stateOf(row) !== "void" ? total + row.vat : total, 0)
      const vatPaid = paidUpTo(invoice.id, end)
      purchases.push({ id: invoice.id, state, vat: invoice.vat, returnedVat, offsetBefore: before, vatPaid: state === "awaiting" && later.has(invoice.id) ? Math.min(vatPaid, before) : vatPaid })
      views.set(invoice.id, invoice)
      states[invoice.id] = state
    }
    for (const row of [...returnsToSupplier, ...returnsFromCustomer]) {
      if (row.day > end) continue
      states[row.id] = stateOf(row)
      if (inMonth(row.day) && stateOf(row) !== "void" && !returnSource(row, row.direction === "outbox" ? "inbox" : "outbox")) unsupported.add("return_unclear")
    }

    // ─── Sales: an advance is used up first, the rest is the customer's debt
    const supplies: VatSupply[] = []
    for (const invoice of sold) {
      if (!inMonth(invoice.day)) continue
      const state = stateOf(invoice)
      states[invoice.id] = state
      if (state === "void") continue
      if (invoice.net0 > 0) unsupported.add("zero_rated")
      if (invoice.netExempt > 0) unsupported.add("exempt")
      const services = invoice.net18 - invoice.goods18
      kindOf.set(invoice.party, invoice.goods18 > services ? "goods" : "services")
      for (const [kind, net] of [["goods", invoice.goods18], ["services", services]] as const) {
        if (net <= 0) continue
        const fromAdvance = Math.min(net, get(advances, invoice.party))
        advances.set(invoice.party, get(advances, invoice.party) - fromAdvance)
        debts.set(invoice.party, get(debts, invoice.party) + net - fromAdvance)
        supplies.push({ id: invoice.id, kind, net, fromAdvance })
      }
    }
    for (const row of others) {
      if (inMonth(row.day)) unsupported.add("other_kind")
    }
    if (invoices.some((i) => i.direction === "outbox" && EXPORTS.has(i.kind ?? "") && inMonth(i.day) && stateOf(i) !== "void")) unsupported.add("zero_rated")

    // ─── Money from customers: the debt of this customer, then a sale older than the first month, then an advance
    const receipts: VatReceipt[] = []
    const receiptsView: ReceiptView[] = []
    for (const row of input.receipts) {
      if (!inMonth(row.day)) continue
      if (row.foreign) { unsupported.add("foreign_currency"); receiptsView.push({ ...row, debt: 0, advance: 0 }); continue }
      if (row.net === null) {
        receipts.push({ id: row.id, kind: usual, net: row.amount, for: "unexplained" })
        receiptsView.push({ ...row, debt: 0, advance: 0 })
        continue
      }
      const party = row.party ?? `?${row.id}`
      const kind = kindOf.get(party) ?? usual
      const own = Math.min(row.net, Math.max(0, get(debts, party)))
      debts.set(party, get(debts, party) - own)
      const fromOld = row.old ? Math.min(row.net - own, oldDebt) : 0
      oldDebt -= fromOld
      const advance = row.net - own - fromOld
      advances.set(party, get(advances, party) + advance)
      if (own + fromOld > 0) receipts.push({ id: row.id, kind, net: own + fromOld, for: "debt" })
      if (advance > 0) receipts.push({ id: row.id, kind, net: advance, for: "advance" })
      receiptsView.push({ ...row, debt: own + fromOld, advance })
    }

    // What a customer returns closes their debt first; the paid part is what the tax goes down by.
    const saleReductions: VatSaleReduction[] = []
    for (const row of returnsFromCustomer) {
      if (!inMonth(row.day) || stateOf(row) === "void" || !returnSource(row, "outbox")) continue
      saleReductions.push({ id: row.id, net: row.net18, netPaid: row.net18 - Math.min(row.net18, Math.max(0, get(debts, row.party))) })
    }

    const unlinked = payments.filter((p) => !p.invoiceId && inMonth(p.day) && !later.has(p.id))
    const facts: VatMonth = {
      purchases, supplies, receipts, saleReductions, debtBefore, declaredDebtBefore: declaredDebt,
      unlinkedPayments: unlinked.map((p) => ({ id: p.id, vat: p.vat })), unsupported: [...unsupported],
    }
    const done = vatDeclaration(facts)
    const specialAsked = input.special[month] === undefined
    results.push({
      ...done,
      month, specialAsked, states, unlinked, receiptsView,
      ready: done.ready && !specialAsked,
      purchasesView: done.purchases.flatMap((result, index) => {
        const invoice = views.get(result.id)!
        const paidNow = (paymentsOf.get(result.id) ?? []).reduce((t, p) => (inMonth(p.day) ? t + p.vat : t), 0)
        const before = purchases[index].offsetBefore
        // Settled in an earlier month and untouched in this one: nothing to say about it here.
        return result.state === "full" && result.offset === 0 && result.restored === 0 && paidNow === 0 ? [] : [{ ...result, invoice, before, paidNow }]
      }),
      moved: !!sent && JSON.stringify(numbersOf(sent.lines)) !== JSON.stringify(numbersOf(done.lines)),
    })
    for (const result of done.purchases) offset.set(result.id, get(offset, result.id) + result.offset - result.restored)
    debtBefore = done.lines["307.1"].after
    declaredDebt = sent ? sent.lines["307.1"].after : null
  }
  return results
}

/** A line's figures in one order, whatever order the stored JSON keeps its keys in. */
export function numbersOf(lines: VatLines): (string | number)[] {
  return Object.keys(lines).sort().flatMap((line) => {
    const figures = lines[line as keyof VatLines] as Record<string, number>
    return [line, ...Object.keys(figures).sort().map((key) => figures[key])]
  })
}
