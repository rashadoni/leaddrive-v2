/**
 * «Прибыль и налог на прибыль» (ERP card 047l; rules D-15.1–D-15.8): what a month earned, by the accounts of income and expense; the entries that carry it to 801 when
 * the month is closed; the tax counted from the beginning of the year; and the year itself, closed in December. Pure: the screen, the closing and the server count by
 * these functions alone. Sums of rows are the debit less the credit.
 */
import { z } from "zod"
import type { AboutValue } from "@/lib/erp/operations"
import { MAX_AMOUNT, SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { MONTH, monthBy } from "@/lib/erp/vat-offset"

/** «Ümumi mənfəət (zərər)», «Cari mənfəət vergisi üzrə xərclər», the tax itself with the budget. */
export const PROFIT_ACCOUNT = "801", TAX_COST_ACCOUNT = "901", PROFIT_TAX_ACCOUNT = "521.04.1"
/**
 * Where the profit of a year goes in December (rule D-15.6). The first is the rules of accounts of the Ministry of Finance (32.2, 32.5) and the accountant's word of
 * 30.12.2026: 801 to 341, and 341 to 343. 342 is where the program before carried it — by the rules it is for changes of the policy; 341 leaves the profit where it stands.
 */
export const RETAINED_ACCOUNTS = ["343", "342", "341"] as const
export const YEAR_PROFIT_ACCOUNT = "341"
export type RetainedAccount = (typeof RETAINED_ACCOUNTS)[number]
export const USUAL_RATE = "20"

/** What stands on an account in a month; `closing` — written by the closing itself; `article` — of the expenses of selling and of the office alone. */
export interface ResultRow { month: string; account: string; article: string; closing: boolean; sum: string }
export interface ProfitSettings {
  /** The first month whose result is carried to 801 (rule D-15.1). */ from: string
  /** The rate of each year it was said for; a year nobody named keeps the last one. */ rates: Readonly<Record<string, string>>
  retained: RetainedAccount
  /** Of the same year, before these books: what was earned and what tax was counted in the program before (rule D-15.5). */ earlierProfit: string; earlierTax: string
}
/** What a person knows and the books do not (rule D-15.4): expenses that do not lower the tax, and losses of earlier years taken this month. */
export interface ProfitNote { month: string; notDeducted: string; losses: string }

const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const yearOf = (month: string) => month.slice(0, 4)
const beginning = (month: string) => `${yearOf(month)}-01`

// What a month earned

export const RESULT_GROUPS = ["revenue", "vat", "cost", "selling", "office", "otherIn", "otherOut"] as const
export type ResultGroup = (typeof RESULT_GROUPS)[number]
/** Null — no account of income or expense. */
export function groupOf(account: string): ResultGroup | null {
  if (/^60/.test(account)) return "revenue"
  if (/^701\.05\.1$/.test(account)) return "vat"
  if (/^701/.test(account)) return "cost"
  if (/^71[12]/.test(account)) return "selling"
  if (/^721/.test(account)) return "office"
  return /^6/.test(account) ? "otherIn" : /^7/.test(account) ? "otherOut" : null
}
/** So much less: what is left after the tax. */
export const less = (sum: string, what: string): string => money(units(sum) - units(what))
/** The accounts whose expenses are carried article by article, as the program does. */
export const BY_ARTICLE = /^(711|712|721)/

/** The ladder from what was sold to what is left. Income and expense are both told without a sign; a loss has one. */
export interface Ladder { sold: string; cost: string; markup: string; selling: string; office: string; otherIn: string; otherOut: string; profit: string }
export function ladderOf(rows: readonly ResultRow[], from: string, to: string): Ladder {
  const sums = Object.fromEntries(RESULT_GROUPS.map((group) => [group, 0n])) as Record<ResultGroup, bigint>
  for (const row of rows) {
    const group = !row.closing && row.month >= from && row.month <= to ? groupOf(row.account) : null
    if (group) sums[group] += units(row.sum)
  }
  // The VAT inside a revenue written with it is nobody's income (rule C-01a).
  const sold = -sums.revenue - sums.vat, markup = sold - sums.cost
  return {
    sold: money(sold), cost: money(sums.cost), markup: money(markup), selling: money(sums.selling), office: money(sums.office), otherIn: money(-sums.otherIn), otherOut: money(sums.otherOut),
    profit: money(markup - sums.selling - sums.office - sums.otherIn - sums.otherOut),
  }
}

/** What a step of the ladder is made of: an account, or an article of the expenses of selling and of the office. Told as the step is: income and expense without a sign. */
export interface ResultPart { group: ResultGroup; account: string; article: string; sum: string }
export function partsOf(rows: readonly ResultRow[], from: string, to: string): ResultPart[] {
  const parts = new Map<string, { group: ResultGroup; account: string; article: string; sum: bigint }>()
  for (const row of rows) {
    const group = !row.closing && row.month >= from && row.month <= to ? groupOf(row.account) : null
    if (!group) continue
    const key = `${row.account}|${row.article}`, one = parts.get(key) ?? { group, account: row.account, article: row.article, sum: 0n }
    // The VAT inside the revenue is taken off what was sold: it stands there with a minus.
    one.sum += group === "revenue" || group === "otherIn" || group === "vat" ? -units(row.sum) : units(row.sum)
    parts.set(key, one)
  }
  return [...parts.values()].filter((one) => one.sum !== 0n).sort((a, b) => (a.sum > b.sum ? -1 : a.sum < b.sum ? 1 : a.account < b.account ? -1 : 1)).map((one) => ({ ...one, sum: money(one.sum) }))
}

// The tax

export const rateOn = (rates: ProfitSettings["rates"], year: string): string => {
  const known = Object.keys(rates).sort(), last = known.filter((one) => one <= year).pop() ?? known[0]
  return last === undefined ? USUAL_RATE : rates[last]
}
export interface TaxCount { /** What was earned since January. */ profit: string; earlier: string; notDeducted: string; losses: string; base: string; rate: string; tax: string }
/** The tax of a year up to a month: of the profit since January, with what does not lower it and without the losses of earlier years; of a loss there is none (rules D-15.3, D-15.4). */
export function taxUpTo(rows: readonly ResultRow[], month: string, settings: ProfitSettings, notes: readonly ProfitNote[]): TaxCount {
  const start = beginning(month), own = notes.filter((one) => one.month >= start && one.month <= month)
  const profit = units(ladderOf(rows, start, month).profit), earlier = yearOf(settings.from) === yearOf(month) ? units(settings.earlierProfit) : 0n
  const notDeducted = own.reduce((sum, one) => sum + units(one.notDeducted), 0n), losses = own.reduce((sum, one) => sum + units(one.losses), 0n)
  const base = profit + earlier + notDeducted - losses, rate = rateOn(settings.rates, yearOf(month))
  return { profit: money(profit), earlier: money(earlier), notDeducted: money(notDeducted), losses: money(losses), base: money(base), rate, tax: money(base > 0n ? (base * toUnits(rate, 2) + 5_000n) / 10_000n : 0n) }
}
/** What of it falls on the month alone: a month of loss gives back what the ones before it have counted; the first month here takes all there was before it in the year. */
export const taxOfMonth = (rows: readonly ResultRow[], month: string, settings: ProfitSettings, notes: readonly ProfitNote[]): string => {
  const before = month === settings.from ? units(settings.earlierTax) : month === beginning(month) ? 0n : units(taxUpTo(rows, monthBy(month, -1), settings, notes).tax)
  return money(units(taxUpTo(rows, month, settings, notes).tax) - before)
}
/** The tax the earlier closings of the same year have already put on the account of the budget. */
const chargedBefore = (rows: readonly ResultRow[], month: string, settings: ProfitSettings): bigint =>
  rows.reduce((sum, row) => (row.closing && row.account === PROFIT_TAX_ACCOUNT && row.month >= beginning(month) && row.month < month ? sum - units(row.sum) : sum), yearOf(settings.from) === yearOf(month) ? units(settings.earlierTax) : 0n)

// The closing

/** `close` — income and expense to 801; `before` — what was left of earlier years; `tax`; `year` — December. */
export const RESULT_STEPS = ["close", "before", "tax", "year"] as const
export type ResultStep = (typeof RESULT_STEPS)[number]
export interface ResultLine { step: ResultStep; debit: string; credit: string; debitAbout: AboutValue[]; creditAbout: AboutValue[]; amount: string }

/** What stands under 801, in the words of the program: the chart keeps its names in Azerbaijani, and so are these. */
export const RESULT_NAMES = { sales: "Satışlardan mənfəət (zərər)", other: "Digər gəlirlərin və xərclərin saldosu", tax: "Mənfəət vergisi və oxşar ödəmələr" } as const
const under = (kind: string, value: { id?: string; text?: string }): AboutValue[] => [{ kind, ...(value.id ? { id: value.id } : {}), text: value.text ?? "" }]
const ofSales = (account: string) => ["revenue", "vat", "cost", "selling", "office"].includes(groupOf(account) ?? "")

/**
 * The entries of a month (rules D-15.2, D-15.3, D-15.6). Everything the accounts of income and expense hold at its end goes to 801 — whatever came late to a month
 * before stands there too —, what was left of the years before goes past it, and the tax is the one of the year less what is counted already: less than nothing — a
 * storno. In December 801 itself is carried away. The entries the operation wrote before are not asked: it is written anew.
 */
export function closingLines(rows: readonly ResultRow[], month: string, settings: ProfitSettings, notes: readonly ProfitNote[]): ResultLine[] {
  const start = beginning(month), held = new Map<string, { account: string; article: string; before: bigint; year: bigint }>()
  let result = 0n
  for (const row of rows) {
    if (row.month > month || (row.closing && row.month === month)) continue
    if (row.account === PROFIT_ACCOUNT) { result += units(row.sum); continue }
    if (!groupOf(row.account)) continue
    const key = `${row.account}|${row.article}`, one = held.get(key) ?? { account: row.account, article: row.article, before: 0n, year: 0n }
    one[row.month < start ? "before" : "year"] += units(row.sum)
    held.set(key, one)
  }
  const lines: ResultLine[] = []
  const carry = (step: ResultStep, to: string, name: string, account: string, article: string, sum: bigint) => {
    if (sum === 0n) return
    const there = name ? under("profitLoss", { text: name }) : [], here = article ? under("costItems", { id: article }) : []
    lines.push(sum > 0n ? { step, debit: to, credit: account, debitAbout: there, creditAbout: here, amount: money(sum) } : { step, debit: account, credit: to, debitAbout: here, creditAbout: there, amount: money(-sum) })
    if (to === PROFIT_ACCOUNT) result += sum
  }
  const all = [...held.values()].sort((a, b) => (a.account < b.account ? -1 : a.account > b.account ? 1 : a.article < b.article ? -1 : 1))
  for (const one of all) carry("before", settings.retained, "", one.account, one.article, one.before)
  for (const one of all) carry("close", PROFIT_ACCOUNT, ofSales(one.account) ? RESULT_NAMES.sales : RESULT_NAMES.other, one.account, one.article, one.year)
  const tax = units(taxUpTo(rows, month, settings, notes).tax) - chargedBefore(rows, month, settings)
  if (tax !== 0n) {
    lines.push({ step: "tax", debit: PROFIT_ACCOUNT, credit: TAX_COST_ACCOUNT, debitAbout: under("profitLoss", { text: RESULT_NAMES.tax }), creditAbout: [], amount: money(tax) })
    lines.push({ step: "tax", debit: TAX_COST_ACCOUNT, credit: PROFIT_TAX_ACCOUNT, debitAbout: [], creditAbout: [], amount: money(tax) })
    result += tax
  }
  if (month.endsWith("-12") && result !== 0n) {
    // A profit goes along the way, a loss back: 801 → 341 → 343, or straight to the one account that was chosen.
    const way = settings.retained === "343" ? [PROFIT_ACCOUNT, YEAR_PROFIT_ACCOUNT, "343"] : [PROFIT_ACCOUNT, settings.retained]
    for (let at = 1; at < way.length; at += 1) {
      const [debit, credit] = result < 0n ? [way[at - 1], way[at]] : [way[at], way[at - 1]]
      lines.push({ step: "year", debit, credit, debitAbout: [], creditAbout: [], amount: money(result < 0n ? -result : result) })
    }
  }
  return lines
}

/** The sums of lines by the account and the article, those of nothing left out. */
function sumsOf(sides: readonly { account: string; article: string; sum: bigint }[]): string {
  const sums = new Map<string, bigint>()
  for (const { account, article, sum } of sides) sums.set(`${account}|${article}`, (sums.get(`${account}|${article}`) ?? 0n) + sum)
  return [...sums].filter(([, sum]) => sum !== 0n).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, sum]) => `${key}=${sum}`).join(";")
}
const articleOf = (about: readonly AboutValue[]) => about.find((one) => one.kind === "costItems")?.id ?? ""
/**
 * The closed months whose entries are no longer what they would be now (rule D-15.7): something came later, an account got another rule, an earlier month was closed
 * anew, a person said another rate or a sum that does not lower the tax. Nothing is guessed from times: both are counted and compared.
 */
export function monthsToRepeat(rows: readonly ResultRow[], closed: readonly string[], settings: ProfitSettings, notes: readonly ProfitNote[]): string[] {
  return closed.filter((month) => {
    const stands = rows.filter((row) => row.closing && row.month === month).map((row) => ({ account: row.account, article: row.article, sum: units(row.sum) }))
    const wanted = closingLines(rows, month, settings, notes).flatMap((line) => [
      { account: line.debit, article: BY_ARTICLE.test(line.debit) ? articleOf(line.debitAbout) : "", sum: units(line.amount) }, { account: line.credit, article: BY_ARTICLE.test(line.credit) ? articleOf(line.creditAbout) : "", sum: -units(line.amount) },
    ])
    return sumsOf(stands) !== sumsOf(wanted)
  })
}

// What is owed to the budget

/** «Осталось заплатить» on the account of the tax: counted, less what was paid; less than nothing — paid ahead. */
export function taxDebt(rows: readonly ResultRow[]): { counted: string; paid: string; left: string } {
  const own = rows.filter((row) => row.account === PROFIT_TAX_ACCOUNT), sum = (some: readonly ResultRow[]) => some.reduce((all, row) => all + units(row.sum), 0n)
  return { counted: money(-sum(own.filter((row) => row.closing))), paid: money(sum(own.filter((row) => !row.closing))), left: money(-sum(own)) }
}

// What a person sends

const amount = z.string().regex(/^\d{1,13}(\.\d{1,2})?$/).refine((text) => units(text) <= units(MAX_AMOUNT))
const signed = z.string().regex(/^-?\d{1,13}(\.\d{1,2})?$/).refine((text) => units(text.replace("-", "")) <= units(MAX_AMOUNT))
const rate = z.string().regex(/^\d{1,2}(\.\d{1,2})?$|^100(\.0{1,2})?$/)
const place = { legalEntityId: z.string().min(1).max(64), month: z.string().regex(MONTH) }
export const profitActionSchema = z.discriminatedUnion("action", [
  /** «Считать прибыль и налог»: from which month, by what rate, and what this year had before these books. */
  z.object({ action: z.literal("begin"), ...place, rate, retained: z.enum(RETAINED_ACCOUNTS), earlierProfit: signed.default("0"), earlierTax: amount.default("0") }).strict(),
  z.object({ action: z.literal("stop"), legalEntityId: place.legalEntityId }).strict(),
  /** The rate of the year of the month, and the account of December. */
  z.object({ action: z.literal("change"), ...place, rate, retained: z.enum(RETAINED_ACCOUNTS) }).strict(),
  z.object({ action: z.literal("note"), ...place, notDeducted: amount, losses: amount }).strict(),
])
export type ProfitAction = z.infer<typeof profitActionSchema>
