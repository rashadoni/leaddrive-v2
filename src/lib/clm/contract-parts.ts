/**
 * A contract in two parts — what is paid once and what every month (owner 2026-12-08, mock «Договор из разовой и
 * ежемесячной части», «Давай»).
 *
 * Until then the wizard asked one amount, VAT included, and a contract of «implementation 9 000 less 8 %, licences
 * 3 070 a month less 5 %, VAT 18 %, 12 months» had its 51 068,04 counted by hand; its lines were typed again into
 * the price protocol, its sections and payment order set on the card. Now the wizard asks the two parts — their lines,
 * each part's discount, the VAT, the one-time part's payment order and the monthly invoice's day — counts the
 * contract's amount, and makes Əlavə №1 at once, in sections (src/lib/clm/payment-schedule.ts).
 *
 *   amount = one-time total + monthly total × the monthly invoices the term holds
 *
 * The monthly invoices are counted the way the finance job makes them (`monthsOwed`): from the contract's first day,
 * one per month on its day, while that day falls inside the term — so the amount is what will be invoiced, to the
 * cent. A contract without an end counts the first 12 months, as a quote without a term does (src/lib/cpq/blocks.ts).
 *
 * Pure: the wizard's screen counts with it while the person types, the wizard's route when it saves.
 */
import { addMonths, billingMonth, monthDueAt, scheduleProblem, sectionTotals, stageAmounts, MAX_BILLING_DAY, MAX_PAYMENT_DAYS, MAX_STAGES, type ScheduleProblem, type SectionFigures, type StageInput, type StageTrigger, type Totals } from "@/lib/clm/payment-schedule"
import type { DocumentLine } from "@/lib/clm/contract-documents"

export const PART_MAX_LINES = 100
/** A contract with no end: its monthly part counts this many months into the amount. */
export const OPEN_TERM_MONTHS = 12
/** The longest term counted: ten years. */
export const MAX_COUNTED_INVOICES = 120

export interface PartLine {
  productId?: string | null
  name: string
  unit?: string | null
  quantity: number
  unitPrice: number
}

export interface ContractPartsInput {
  /** A fraction: 0.18. */
  vatRate: number
  oneTime: { lines: PartLine[]; discountPct: number; stages: StageInput[] }
  monthly: { lines: PartLine[]; discountPct: number; billingDay: number; paymentDays: number }
}

export interface MonthlyInvoices {
  /** How many monthly invoices the term holds (the first 12 for a contract with no end). */
  count: number
  first: Date | null
  last: Date | null
  /** The contract has no end: the amount counts `OPEN_TERM_MONTHS`. */
  open: boolean
}

export interface ContractPartsFigures {
  oneTime: SectionFigures
  monthly: SectionFigures
  invoices: MonthlyInvoices
  /** Each share of the one-time part, VAT included, in the order of the payment order. */
  shares: Totals[]
  /** The contract's amount, VAT included. */
  amount: number
}

const DAY_MS = 86_400_000

/** The day the monthly invoice is made when the person did not choose: the contract's own day — 12 months, 12 invoices. */
export function defaultBillingDay(start: Date): number {
  const day = start.getUTCDate()
  return day <= MAX_BILLING_DAY ? day : MAX_BILLING_DAY
}

/**
 * The monthly invoices of a term: from the month the contract starts, one per month on its day (the start day, for
 * the first month when the contract starts after the day), while that day is not after the contract's last day.
 * The finance job makes exactly these (src/lib/clm/payment-schedule.ts `monthsOwed`, `monthDueAt`).
 */
export function monthlyInvoices(start: Date, end: Date | null, billingDay: number): MonthlyInvoices {
  const day = Math.min(MAX_BILLING_DAY, Math.max(1, Math.trunc(billingDay) || 1))
  const first = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()))
  const cap = end ? MAX_COUNTED_INVOICES + 1 : OPEN_TERM_MONTHS
  const lastDay = end ? new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate())).getTime() + DAY_MS - 1 : null
  let count = 0
  let firstDue: Date | null = null
  let lastDue: Date | null = null
  for (let month = billingMonth(first); count < cap; month = addMonths(month, 1)) {
    const due = monthDueAt(month, day, first)
    if (lastDay !== null && due.getTime() > lastDay) break
    count++
    firstDue ??= due
    lastDue = due
  }
  return { count, first: firstDue, last: lastDue, open: !end }
}

const sectioned = (lines: PartLine[], section: "one_time" | "monthly"): DocumentLine[] =>
  lines.map((line) => ({
    productId: line.productId ?? null,
    name: line.name.trim().slice(0, 500),
    unit: line.unit?.trim() ? line.unit.trim().slice(0, 40) : null,
    quantity: Math.round(line.quantity * 10_000) / 10_000,
    unitPrice: Math.round(line.unitPrice * 10_000) / 10_000,
    section,
  }))

/** Əlavə №1's lines: the one-time part, then the monthly one, each in its section. */
export function partsProtocolLines(input: ContractPartsInput): DocumentLine[] {
  return [...sectioned(input.oneTime.lines, "one_time"), ...sectioned(input.monthly.lines, "monthly")]
}

export function contractPartsFigures(input: ContractPartsInput, start: Date, end: Date | null): ContractPartsFigures {
  const lines = partsProtocolLines(input)
  const bySection = sectionTotals(lines, input.vatRate, { one_time: input.oneTime.discountPct, monthly: input.monthly.discountPct })
  const invoices = input.monthly.lines.length > 0 ? monthlyInvoices(start, end, input.monthly.billingDay) : { count: 0, first: null, last: null, open: !end }
  const cents = (n: number) => Math.round(n * 100)
  return {
    oneTime: bySection.one_time,
    monthly: bySection.monthly,
    invoices,
    shares: input.oneTime.lines.length > 0 ? stageAmounts(bySection.one_time, input.oneTime.stages.map((s) => s.percent)) : [],
    amount: (cents(bySection.one_time.totalAmount) + cents(bySection.monthly.totalAmount) * invoices.count) / 100,
  }
}

export type PartsProblem =
  | "NO_LINES"
  | "TOO_MANY_LINES"
  | "LINE_NAME"
  | "LINE_QUANTITY"
  | "LINE_PRICE"
  | "DISCOUNT"
  | "VAT"
  | "NO_STAGES"
  | "BILLING_DAY"
  | "PAYMENT_DAYS"
  | "NO_MONTHLY_INVOICE"
  | "NOTHING_TO_PAY"
  | ScheduleProblem

/** What keeps the two parts from being a contract — the screen and the route ask the same; null — nothing. */
export function partsProblem(
  input: ContractPartsInput,
  start: Date,
  end: Date | null,
): { code: PartsProblem; section?: "one_time" | "monthly"; line?: number } | null {
  const sections = [
    ["one_time", input.oneTime.lines],
    ["monthly", input.monthly.lines],
  ] as const
  if (input.oneTime.lines.length + input.monthly.lines.length === 0) return { code: "NO_LINES" }
  if (input.oneTime.lines.length + input.monthly.lines.length > PART_MAX_LINES) return { code: "TOO_MANY_LINES" }
  for (const [section, lines] of sections) {
    for (const [line, row] of lines.entries()) {
      if (!row.name.trim()) return { code: "LINE_NAME", section, line }
      if (!Number.isFinite(row.quantity) || row.quantity <= 0 || row.quantity > 1_000_000) return { code: "LINE_QUANTITY", section, line }
      if (!Number.isFinite(row.unitPrice) || row.unitPrice < 0 || row.unitPrice > 10_000_000_000) return { code: "LINE_PRICE", section, line }
    }
  }
  for (const [section, pct] of [["one_time", input.oneTime.discountPct], ["monthly", input.monthly.discountPct]] as const) {
    if (!Number.isFinite(pct) || pct < 0 || pct > 100 || Math.abs(Math.round(pct * 100) - pct * 100) > 1e-6) return { code: "DISCOUNT", section }
  }
  if (!Number.isFinite(input.vatRate) || input.vatRate < 0 || input.vatRate > 1) return { code: "VAT" }
  if (input.oneTime.lines.length > 0) {
    // The one-time part always has a payment order: without one, an invoice from the protocol would take the monthly
    // lines along with it.
    if (input.oneTime.stages.length === 0) return { code: "NO_STAGES", section: "one_time" }
    if (input.oneTime.stages.length > MAX_STAGES) return { code: "TOO_MANY_STAGES", section: "one_time" }
    const problem = scheduleProblem(input.oneTime.stages, partsProtocolLines(input))
    if (problem) return { code: problem, section: "one_time" }
  }
  if (input.monthly.lines.length > 0) {
    const { billingDay, paymentDays } = input.monthly
    if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > MAX_BILLING_DAY) return { code: "BILLING_DAY", section: "monthly" }
    if (!Number.isInteger(paymentDays) || paymentDays < 0 || paymentDays > MAX_PAYMENT_DAYS) return { code: "PAYMENT_DAYS", section: "monthly" }
    if (monthlyInvoices(start, end, billingDay).count === 0) return { code: "NO_MONTHLY_INVOICE", section: "monthly" }
  }
  if (contractPartsFigures(input, start, end).amount <= 0) return { code: "NOTHING_TO_PAY" }
  return null
}

/** A contract in two parts as its Əlavə №1 holds it — read by src/lib/clm/contract-parts-server.ts. */
export interface ContractPartsView {
  protocol: { id: string; number: number; status: string }
  currency: string
  /** The one-time part, VAT included, after its discount. */
  oneTime: number
  /** One month of the monthly part, VAT included, after its discount. */
  monthly: number
  /** The monthly invoices the term holds; for a contract with no end, the first 12 (`open`). */
  months: number
  open: boolean
  /** The day of the month the monthly invoice is made; null without a monthly part. */
  billingDay: number | null
  /**
   * The share due at signing — what «Создать документы» invoices; null when the order has none (or there is no
   * one-time part). `invoiced`: its invoice is there and counts.
   */
  advance: { stageId: string; percent: number; amount: number; invoiced: boolean } | null
  /** The rest of the one-time part's order: when each share is invoiced. */
  rest: Array<{ percent: number; trigger: StageTrigger; eventText: string | null; amount: number }>
}
