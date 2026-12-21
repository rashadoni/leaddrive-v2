/**
 * A price protocol in sections and its payment schedule (owner 2026-12-02, mock «Договор после
 * подписи», screen «Протокол и оплаты», «Давай»).
 *
 * A protocol's lines may be split into one-time services and monthly ones. The one-time part is
 * paid by a schedule of shares — an advance once the protocol is signed, a share once an event
 * happened («integration finished»), a share once an acceptance act is signed — and an invoice is
 * made for a share, not for the whole protocol. The monthly part is invoiced every month on the
 * protocol's day (src/lib/clm/contract-billing.ts).
 *
 * A protocol without sections stays what it was: one invoice for all its lines.
 *
 * Pure: the routes read and write, this checks, counts and words. Money in whole cents.
 */
import { discountedTotals, documentTotals, moneyText, type DocLang, type DocumentLayout, type DocumentLine } from "@/lib/clm/contract-documents"

export const LINE_SECTIONS = ["one_time", "monthly"] as const
export type LineSection = (typeof LINE_SECTIONS)[number]

export const STAGE_TRIGGERS = ["signed", "event", "act"] as const
export type StageTrigger = (typeof STAGE_TRIGGERS)[number]

export const MAX_STAGES = 6
export const DEFAULT_PAYMENT_DAYS = 10
export const MAX_PAYMENT_DAYS = 90
/** The 29th–31st do not happen every month: a monthly invoice is made on the 1st–28th. */
export const MAX_BILLING_DAY = 28

export interface StageInput {
  percent: number
  trigger: StageTrigger
  eventText: string | null
}

export type SectionedLine = Pick<DocumentLine, "quantity" | "unitPrice"> & { section?: LineSection | null }

export interface Totals {
  subtotal: number
  vatAmount: number
  totalAmount: number
}

/**
 * A section's money: its lines' sum (`gross`), its discount, and what is left — `subtotal` is AFTER the discount, so
 * every reader of `Totals` (a share's invoice, the payment order's sums) takes the discounted amount.
 */
export interface SectionFigures extends Totals {
  gross: number
  discount: number
  discountPct: number
}

/**
 * Each section's discount, percent (owner 2026-12-08, «Договор из разовой и ежемесячной части»): «implementation
 * 9 000 less 8 %, licences less 5 %». Kept on the protocol (`oneTimeDiscountPct`, `monthlyDiscountPct`), printed as a
 * row under the section, and read by every invoice made from it. 0 — none.
 */
export type SectionDiscounts = Record<LineSection, number>
export const NO_DISCOUNTS: SectionDiscounts = { one_time: 0, monthly: 0 }

const pctOf = (value: unknown): number => {
  const n = Number(value === null || value === undefined ? 0 : typeof value === "object" ? String(value) : value)
  return Number.isFinite(n) && n > 0 ? Math.min(100, n) : 0
}

/** A protocol row's discounts as numbers (the columns are Decimal or null). */
export function discountsOf(row: { oneTimeDiscountPct?: unknown; monthlyDiscountPct?: unknown } | null | undefined): SectionDiscounts {
  return { one_time: pctOf(row?.oneTimeDiscountPct), monthly: pctOf(row?.monthlyDiscountPct) }
}

/**
 * What a protocol stores: a discount only on a section that is there — a protocol without sections has none (its
 * lines are one part, and the CHECK keeps a discount to price protocols). 0 becomes null.
 */
export function discountsToStore(lines: Array<{ section?: LineSection | null }>, discounts: Partial<SectionDiscounts>): { oneTimeDiscountPct: number | null; monthlyDiscountPct: number | null } {
  if (!hasSections(lines)) return { oneTimeDiscountPct: null, monthlyDiscountPct: null }
  const has = (section: LineSection) => lines.some((l) => sectionOf(l) === section)
  const one = pctOf(discounts.one_time)
  const month = pctOf(discounts.monthly)
  return { oneTimeDiscountPct: one > 0 && has("one_time") ? one : null, monthlyDiscountPct: month > 0 && has("monthly") ? month : null }
}

export const hasSections = (lines: Array<{ section?: LineSection | null }>) => lines.some((line) => Boolean(line.section))

/** A line without a section is one-time: that is what every protocol was before sections. */
export const sectionOf = (line: { section?: LineSection | null }): LineSection => line.section ?? "one_time"

export function sectionTotals(lines: SectionedLine[], vatRate: number, discounts: Partial<SectionDiscounts> = NO_DISCOUNTS): Record<LineSection, SectionFigures> {
  return {
    one_time: discountedTotals(lines.filter((l) => sectionOf(l) === "one_time"), vatRate, pctOf(discounts.one_time)),
    monthly: discountedTotals(lines.filter((l) => sectionOf(l) === "monthly"), vatRate, pctOf(discounts.monthly)),
  }
}

/**
 * The totals a protocol row keeps (`subtotal`, `vatAmount`, `totalAmount`): its sections' amounts after their
 * discounts added up, VAT on the sum. Without a discount — `documentTotals` of all the lines, as every protocol so far.
 */
export function protocolTotals(lines: SectionedLine[], vatRate: number, discounts: Partial<SectionDiscounts> = NO_DISCOUNTS): Totals {
  const bySection = sectionTotals(lines, vatRate, discounts)
  if (bySection.one_time.discount === 0 && bySection.monthly.discount === 0) return documentTotals(lines, vatRate)
  const subtotal = (Math.round(bySection.one_time.subtotal * 100) + Math.round(bySection.monthly.subtotal * 100)) / 100
  const vatAmount = Math.round(subtotal * vatRate * 100) / 100
  return { subtotal, vatAmount, totalAmount: Math.round((subtotal + vatAmount) * 100) / 100 }
}

const hundredths = (n: number) => Math.round(n * 100)

export type ScheduleProblem = "TOO_MANY_STAGES" | "STAGE_PERCENT" | "STAGE_EVENT" | "STAGES_SUM" | "NO_ONE_TIME_LINES"

/** What is wrong with a schedule, or null. No stages is a protocol without a schedule — fine. */
export function scheduleProblem(stages: StageInput[], lines: SectionedLine[]): ScheduleProblem | null {
  if (stages.length === 0) return null
  if (stages.length > MAX_STAGES) return "TOO_MANY_STAGES"
  for (const stage of stages) {
    if (!(stage.percent > 0 && stage.percent <= 100) || Math.abs(hundredths(stage.percent) - stage.percent * 100) > 1e-6) return "STAGE_PERCENT"
    if (stage.trigger === "event" && !stage.eventText?.trim()) return "STAGE_EVENT"
  }
  if (stages.reduce((sum, stage) => sum + hundredths(stage.percent), 0) !== 10_000) return "STAGES_SUM"
  if (!lines.some((l) => sectionOf(l) === "one_time" && l.quantity !== null)) return "NO_ONE_TIME_LINES"
  return null
}

/**
 * Each share of the one-time part — without VAT, VAT and with it. Every share but the last is
 * rounded to the cent; the last takes what is left, so the shares add up to the part exactly.
 */
export function stageAmounts(oneTime: Totals, percents: number[]): Totals[] {
  const sub = hundredths(oneTime.subtotal)
  const vat = hundredths(oneTime.vatAmount)
  let subLeft = sub
  let vatLeft = vat
  return percents.map((percent, index) => {
    const last = index === percents.length - 1
    const s = last ? subLeft : Math.round((sub * percent) / 100)
    const v = last ? vatLeft : Math.round((vat * percent) / 100)
    subLeft -= s
    vatLeft -= v
    return { subtotal: s / 100, vatAmount: v / 100, totalAmount: (s + v) / 100 }
  })
}

export type StageState = "paid" | "invoiced" | "ready" | "event" | "needs_signature" | "needs_act"

/**
 * Where a share stands. An invoice that was cancelled or refunded frees the share again.
 * `event` — waiting for the event: the person who presses «it happened» issues the invoice.
 */
export function stageState(
  stage: { trigger: StageTrigger; invoice: { status: string } | null },
  context: { protocolSigned: boolean; signedAct: boolean },
): StageState {
  if (stage.invoice && !["cancelled", "refunded"].includes(stage.invoice.status)) {
    return stage.invoice.status === "paid" ? "paid" : "invoiced"
  }
  if (!context.protocolSigned) return "needs_signature"
  if (stage.trigger === "signed") return "ready"
  if (stage.trigger === "event") return "event"
  return context.signedAct ? "ready" : "needs_act"
}

/** May an invoice be made for this share now. */
export const stageInvoiceable = (state: StageState) => state === "ready" || state === "event"

// ─── The monthly invoice ────────────────────────────────────────────────────

/** `2026-12` — the month an invoice is for, by the day in UTC (the server keeps no zone). */
export const billingMonth = (at: Date) => at.toISOString().slice(0, 7)

/**
 * The month a monthly invoice is due for now, or null: on or after the billing day of a month
 * that has no invoice yet. A protocol signed after its day is invoiced for that month at once.
 */
export function monthDue(at: Date, billingDay: number, billedMonth: string | null): string | null {
  const month = billingMonth(at)
  if (at.getUTCDate() < billingDay) return null
  if (billedMonth && billedMonth >= month) return null
  return month
}

/** `2026-12` moved by `n` months. */
export function addMonths(month: string, n: number): string {
  return billingMonth(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1)))
}

/** How far back the finance job reaches for months it missed. */
export const MAX_CATCH_UP_MONTHS = 12

const DAY_MS = 86_400_000

/**
 * The moment `month`'s invoice falls due: its billing day — or, when the contract (or its prices) only begins
 * later in that month, that day: a contract that starts on the 15th with the 1st as its day is invoiced for
 * that month on the 15th, as the job always did.
 */
export function monthDueAt(month: string, billingDay: number, firstDay: Date): Date {
  const day = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, billingDay))
  return billingMonth(firstDay) === month && firstDay.getTime() > day.getTime() ? firstDay : day
}

/**
 * The months a contract's monthly invoice is owed for and not yet made, oldest first (owner 2026-12-07:
 * «6. если рекомендуется и бест практис делает то принимаю»). Until then the job invoiced the current month
 * only, and a month it did not reach — the protocol signed late, the contract renewed early, the job down on
 * its day — was never invoiced. Subscription billing invoices every period of the term (Chargebee calls it
 * backdating); here each such month becomes a DRAFT, so nobody is billed before a person looks.
 *
 *   - after `billedMonth`, the last month already taken — invoiced, or inside a free trial
 *     (src/lib/cpq/quote-to-protocol.ts): a month a person cancelled or deleted is not made again;
 *   - not before the month billing begins (`firstDay`), nor more than MAX_CATCH_UP_MONTHS back;
 *   - due: its billing day (`monthDueAt`) has come;
 *   - while the contract held: due on or before its last day (`lastDay`, null — no end).
 */
export function monthsOwed(input: {
  now: Date
  billingDay: number
  billedMonth: string | null
  firstDay: Date
  lastDay: Date | null
}): string[] {
  const current = billingMonth(input.now)
  const floors = [billingMonth(input.firstDay), addMonths(current, 1 - MAX_CATCH_UP_MONTHS)]
  if (input.billedMonth) floors.push(addMonths(input.billedMonth, 1))
  const out: string[] = []
  for (let month = floors.reduce((a, b) => (a > b ? a : b)); month <= current; month = addMonths(month, 1)) {
    const due = monthDueAt(month, input.billingDay, input.firstDay)
    if (due.getTime() > input.now.getTime()) break
    if (input.lastDay && due.getTime() > input.lastDay.getTime() + DAY_MS - 1) break
    out.push(month)
  }
  return out
}

/** The day the next monthly invoice is made (00:00 UTC), for the screen. */
export function nextBillingDate(at: Date, billingDay: number, billedMonth: string | null): Date {
  const year = at.getUTCFullYear()
  const month = at.getUTCMonth()
  const thisMonth = billingMonth(at)
  if (billedMonth && billedMonth >= thisMonth) return new Date(Date.UTC(year, month + 1, billingDay))
  if (at.getUTCDate() < billingDay) return new Date(Date.UTC(year, month, billingDay))
  const today = new Date(at)
  today.setUTCHours(0, 0, 0, 0)
  return today
}

/** `12.2026` — how the month is named on the invoice. */
export const monthLabel = (month: string) => `${month.slice(5, 7)}.${month.slice(0, 4)}`

// ─── Words (the protocol's text and PDF) ────────────────────────────────────

/** Azerbaijani ordinal suffix of 1–31: «1-ci», «3-cü», «6-cı», «9-cu». */
export function azOrdinal(n: number): string {
  const units: Record<number, string> = { 1: "ci", 2: "ci", 3: "cü", 4: "cü", 5: "ci", 6: "cı", 7: "ci", 8: "ci", 9: "cu" }
  const tens: Record<number, string> = { 1: "cu", 2: "ci", 3: "cu" }
  const suffix = n % 10 === 0 ? tens[Math.floor(n / 10)] ?? "cu" : units[n % 10]
  return `${n}-${suffix}`
}

export interface ScheduleWords {
  sectionTitle: Record<LineSection, string>
  sectionTotal: Record<LineSection, string>
  scheduleIntro: string
  monthly: (day: number, days: number) => string
  trigger: (stage: StageInput) => string
}

export function scheduleWords(lang: DocLang): ScheduleWords {
  if (lang === "ru") {
    return {
      sectionTitle: { one_time: "Разовые услуги", monthly: "Ежемесячные услуги" },
      sectionTotal: { one_time: "Итого разово", monthly: "Итого в месяц" },
      scheduleIntro: "Порядок оплаты разовых услуг:",
      monthly: (day, days) => `Счёт за ежемесячные услуги выставляется каждый месяц ${day}-го числа и оплачивается в течение ${days} дней.`,
      trigger: (s) => (s.trigger === "signed" ? "после подписания протокола" : s.trigger === "act" ? "после подписания акта приёма-передачи" : `после события: ${s.eventText?.trim()}`),
    }
  }
  if (lang === "en") {
    return {
      sectionTitle: { one_time: "One-time services", monthly: "Monthly services" },
      sectionTotal: { one_time: "Total one-time", monthly: "Total per month" },
      scheduleIntro: "Payment of the one-time services:",
      monthly: (day, days) => `Monthly services are invoiced on day ${day} of each month and paid within ${days} days.`,
      trigger: (s) => (s.trigger === "signed" ? "after this protocol is signed" : s.trigger === "act" ? "after the acceptance act is signed" : `after: ${s.eventText?.trim()}`),
    }
  }
  return {
    sectionTitle: { one_time: "Birdəfəlik xidmətlər", monthly: "Aylıq xidmətlər" },
    sectionTotal: { one_time: "Cəmi birdəfəlik", monthly: "Cəmi aylıq" },
    scheduleIntro: "Birdəfəlik xidmətlərin ödəniş qaydası:",
    monthly: (day, days) => `Aylıq xidmətlər üzrə hesab hər ayın ${azOrdinal(day)} günü təqdim edilir və ${days} gün ərzində ödənilir.`,
    trigger: (s) => (s.trigger === "signed" ? "protokol imzalandıqdan sonra" : s.trigger === "act" ? "təhvil-təslim aktı imzalandıqdan sonra" : `bu baş verdikdən sonra: ${s.eventText?.trim()}`),
  }
}

export interface ProtocolTerms {
  stages: StageInput[]
  billingDay: number | null
  paymentDays: number
}

/**
 * The payment order as sentences — what the protocol's signed text and its PDF say under the
 * lines. Empty for a protocol without sections or schedule.
 */
export function paymentTermsText(
  lines: SectionedLine[],
  vatRate: number,
  terms: ProtocolTerms,
  currency: string,
  lang: DocLang,
  discounts: Partial<SectionDiscounts> = NO_DISCOUNTS,
): string[] {
  const w = scheduleWords(lang)
  const out: string[] = []
  if (terms.stages.length > 0) {
    const amounts = stageAmounts(sectionTotals(lines, vatRate, discounts).one_time, terms.stages.map((s) => s.percent))
    const parts = terms.stages.map((stage, i) => `${stage.percent} % (${moneyText(amounts[i].totalAmount)} ${currency}) — ${w.trigger(stage)}`)
    out.push(`${w.scheduleIntro} ${parts.join("; ")}.`)
  }
  if (terms.billingDay && lines.some((l) => sectionOf(l) === "monthly")) out.push(w.monthly(terms.billingDay, terms.paymentDays))
  return out
}

/**
 * How the protocol's text and PDF lay it out: its sections, each with its own totals, and the
 * payment order under them. null — a protocol without sections or schedule, laid out as before.
 */
export function protocolLayout(
  lines: DocumentLine[],
  vatRate: number,
  terms: ProtocolTerms,
  currency: string,
  lang: DocLang,
  discounts: Partial<SectionDiscounts> = NO_DISCOUNTS,
): DocumentLayout | null {
  const text = paymentTermsText(lines, vatRate, terms, currency, lang, discounts)
  if (!hasSections(lines) && text.length === 0) return null
  const w = scheduleWords(lang)
  const groups = hasSections(lines)
    ? LINE_SECTIONS.map((section) => ({
        title: w.sectionTitle[section],
        totalLabel: w.sectionTotal[section],
        lines: lines.filter((l) => sectionOf(l) === section),
        discountPct: pctOf(discounts[section]),
      })).filter((g) => g.lines.length > 0)
    : []
  return { groups, terms: text }
}
