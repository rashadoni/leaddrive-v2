/**
 * «Xərclərə nəzər» (owner 2026-12-27, docs/mockups/owner-money): expenses in the bank's own lines worth a look — the same
 * payment twice, a monthly one that became dearer, one that leaves every month with no document behind it. Pure rules.
 *
 * The program points, a person decides. A statement cannot say whether a subscription is used: it is asked, never claimed.
 */
import { compactAccount, foldText } from "./model"

export interface SpentLine {
  id: string
  on: string
  amount: number
  currency: string
  name: string | null
  taxId: string | null
  account: string | null
  purpose: string | null
  /** The document this line was confirmed to pay: two lines of two documents are two payments. */
  document: string | null
  /** «Бухгалтерия» has said what it was — a supplier's debt, an article: never «no document». Two such lines may still be one payment sent twice. */
  told?: boolean
  category: string | null
}

/** Not asked about: the state's, the staff's, the bank's own, and money moved between own accounts. */
const NEVER_ASKED = new Set(["salary", "tax", "transfer", "fee"])
const DAY_MS = 86_400_000
const dayOf = (on: string) => Date.parse(`${on}T00:00:00.000Z`)
const cents = (value: number) => Math.round(value * 100) / 100
const middle = (values: readonly number[]) => { const sorted = [...values].sort((a, b) => a - b); const half = sorted.length >> 1; return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2 }

/** Whom it went to, however the bank spelled it; of a card payment with no payee — its purpose without the numbers. */
export function payeeOf(line: Pick<SpentLine, "name" | "taxId" | "account" | "purpose">): string | null {
  const taxId = line.taxId?.replace(/\D/g, "")
  if (taxId && taxId.length >= 8) return `t:${taxId}`
  const name = foldText(line.name ?? "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
  if (name) return `n:${name}`
  const account = compactAccount(line.account)
  if (account) return `a:${account}`
  const purpose = foldText(line.purpose ?? "").replace(/[\d.,:;/\\#№*-]+/g, " ").replace(/\s+/g, " ").trim()
  return purpose.length >= 4 ? `p:${purpose.slice(0, 80)}` : null
}

export type ExpenseKind = "double" | "dearer" | "monthly"
export interface ExpenseFinding {
  key: string
  kind: ExpenseKind
  name: string
  currency: string
  /** Of a double — the sum to ask back; of a dearer one — how much more a month; of a monthly one — how much a month. */
  amount: number
  /** What it was and what it became, of a dearer one. */
  was?: number
  now?: number
  percent?: number
  months?: number
  total?: number
  dayOfMonth?: number
  lines: { id: string; on: string; amount: number; purpose: string | null }[]
}
export interface RegularPayment { key: string; name: string; purpose: string | null; currency: string; amount: number; dayOfMonth: number; months: number }

/** The same sum to the same payee for the same purpose again within so many days. */
export const DOUBLE_DAYS = 3
const DOUBLE_MIN = 5
export const REGULAR_MONTHS = 3
/** Without a document this long — asked whether it is needed. */
export const ASKED_MONTHS = 6
const DEARER_PERCENT = 5
const DEARER_MIN = 5

const shown = (line: SpentLine) => ({ id: line.id, on: line.on, amount: line.amount, purpose: line.purpose })
const named = (line: SpentLine) => line.name?.trim() || line.purpose?.trim() || ""

export function doublesIn(lines: readonly SpentLine[]): ExpenseFinding[] {
  const found: ExpenseFinding[] = []
  const groups = new Map<string, SpentLine[]>()
  for (const line of lines) {
    const payee = payeeOf(line)
    if (!payee || line.amount < DOUBLE_MIN || NEVER_ASKED.has(line.category ?? "")) continue
    const key = [payee, line.amount, line.currency, foldText(line.purpose ?? "")].join("|")
    groups.set(key, [...(groups.get(key) ?? []), line])
  }
  for (const group of groups.values()) {
    const sorted = group.sort((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id))
    for (let index = 1; index < sorted.length; index++) {
      const [first, second] = [sorted[index - 1], sorted[index]]
      if (dayOf(second.on) - dayOf(first.on) > DOUBLE_DAYS * DAY_MS) continue
      if (first.document && second.document && first.document !== second.document) continue
      found.push({ key: `double:${[first.id, second.id].sort().join(":")}`, kind: "double", name: named(first), currency: first.currency, amount: first.amount, lines: [shown(first), shown(second)] })
    }
  }
  return found
}

const monthOf = (on: string) => on.slice(0, 7)
const nextMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7)
/** The 30th and the 2nd are three days apart. */
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 30 - Math.abs(a - b))

type Regular = RegularPayment & { run: SpentLine[] }
/** One payment a month to one payee, at about the same day, for months on end and still going on. */
export function regularsIn(lines: readonly SpentLine[], today: string): Regular[] {
  const groups = new Map<string, SpentLine[]>()
  for (const line of lines) {
    const payee = payeeOf(line)
    if (!payee || NEVER_ASKED.has(line.category ?? "")) continue
    const key = `${payee}|${line.currency}`
    groups.set(key, [...(groups.get(key) ?? []), line])
  }
  const previous = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7)
  const regular: Regular[] = []
  for (const [key, group] of groups) {
    const sorted = [...group].sort((a, b) => a.on.localeCompare(b.on))
    // From the newest month back, while each month has exactly one.
    const run: SpentLine[] = []
    for (let index = sorted.length - 1; index >= 0; index--) {
      const line = sorted[index]
      if (run.length > 0 && nextMonth(monthOf(line.on)) !== monthOf(run[0].on)) break
      run.unshift(line)
    }
    if (run.length < REGULAR_MONTHS || monthOf(run[run.length - 1].on) < previous) continue
    // A second payment in one of those months: a supplier one buys from, not a subscription.
    const months = new Set(run.map((line) => monthOf(line.on)))
    if (sorted.filter((line) => months.has(monthOf(line.on))).length !== run.length) continue
    const day = Math.round(middle(run.map((line) => Number(line.on.slice(8, 10)))))
    if (run.some((line) => apart(Number(line.on.slice(8, 10)), day) > 5)) continue
    const usual = middle(run.map((line) => line.amount))
    if (run.some((line) => line.amount > usual * 2 || line.amount < usual / 2)) continue
    const last = run[run.length - 1]
    regular.push({ key, name: named(last), purpose: last.name ? last.purpose : null, currency: last.currency, amount: last.amount, dayOfMonth: day, months: run.length, run })
  }
  return regular.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "az"))
}

export interface ExpenseCheck { findings: ExpenseFinding[]; regular: RegularPayment[] }
export function checkExpenses(lines: readonly SpentLine[], today: string): ExpenseCheck {
  const regular = regularsIn(lines, today)
  const dearer: ExpenseFinding[] = []
  const asked: ExpenseFinding[] = []
  for (const one of regular) {
    const last = one.run[one.run.length - 1]
    const before = one.run.slice(0, -1)
    const was = cents(middle(before.map((line) => line.amount)))
    const more = cents(last.amount - was)
    const percent = Math.round((more / was) * 100)
    if (before.length >= REGULAR_MONTHS && percent >= DEARER_PERCENT && more >= DEARER_MIN) {
      dearer.push({ key: `dearer:${one.key}:${monthOf(last.on)}`, kind: "dearer", name: one.name, currency: one.currency, amount: more, was, now: last.amount, percent, months: before.length, lines: [shown(before[before.length - 1]), shown(last)] })
      continue
    }
    if (one.months >= ASKED_MONTHS && one.run.every((line) => !line.document && !line.told)) {
      asked.push({ key: `monthly:${one.key}`, kind: "monthly", name: one.name, currency: one.currency, amount: one.amount, months: one.months, total: cents(one.run.reduce((sum, line) => sum + line.amount, 0)), dayOfMonth: one.dayOfMonth, lines: [shown(last)] })
    }
  }
  const doubles = doublesIn(lines).sort((a, b) => b.lines[1].on.localeCompare(a.lines[1].on) || b.amount - a.amount)
  return { findings: [...doubles, ...dearer.sort((a, b) => b.amount - a.amount), ...asked], regular: regular.map(({ run: _, ...rest }) => rest) }
}
