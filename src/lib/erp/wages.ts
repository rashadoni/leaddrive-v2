/**
 * Wages in the books (ERP card 047d; rules D-11.1–D-11.9; the owner's drawing docs/mockups/payroll-to-accounting): the accounts a month approved in «Кадры»
 * stands on, as the document «Əmək haqqının hesablanması» of the program writes it — the pay and the company's insurance of a unit on the same account of
 * costs, by two articles; what is held from people — by its own account, the pension of the worker apart from the company's.
 *
 * Pure. Neither names nor salaries come here: sums of units, and the lines made of them.
 */
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"

export const WORK_KINDS = ["sales", "making", "office"] as const
export type WorkKind = (typeof WORK_KINDS)[number]
/** Whose expense it is (rule D-11.2): of selling, of the workshop — it goes into the cost of its products at the close —, of the office. */
export const WAGE_COSTS: Record<WorkKind, string> = { sales: "711.02", making: "202.03.1", office: "721.04" }
export const WAGE_DEBTS = {
  people: "533.01", incomeTax: "521.01", socialPeople: "522.02", unemploymentPeople: "522.03", medicalPeople: "522.05", socialCompany: "522.01", unemploymentCompany: "522.04", medicalCompany: "522.06",
  writ: "538.41", held: "522.07",
} as const
export const STATE_ACCOUNTS = [WAGE_DEBTS.incomeTax, WAGE_DEBTS.socialPeople, WAGE_DEBTS.unemploymentPeople, WAGE_DEBTS.medicalPeople, WAGE_DEBTS.socialCompany, WAGE_DEBTS.unemploymentCompany, WAGE_DEBTS.medicalCompany] as const
/** «Статьи затрат» the lines of costs stand by. */
export const WAGE_COST_ITEMS = { pay: { id: "supplied:wages", name: "Əmək haqqı" }, insurance: { id: "supplied:wage-insurance", name: "Sığorta xərcləri" } } as const
export type WageArticle = keyof typeof WAGE_COST_ITEMS

export interface WageLine { debit: string; credit: string; /** To the kopeck, "1200.50". */ amount: string; content: string; /** Of a line of costs. */ article: WageArticle | null }
export interface WageUnit { name: string; kind: WorkKind; people: number; pay: string; company: string }
export interface WageMonthInput {
  /** «YYYY-MM» */
  month: string
  legalEntityId: string
  people: number
  toPeople: string
  toState: string
  toOthers: string
  units: WageUnit[]
  lines: WageLine[]
}
/** The units as they were written and as they are now: who does what work, and for how much. */
export const sameUnits = (one: readonly WageUnit[], two: readonly WageUnit[]) => {
  const said = (all: readonly WageUnit[]) => all.map((unit) => [unit.name, unit.kind, unit.people, unit.pay, unit.company].join("|")).sort().join("\n")
  return said(one) === said(two)
}
const units = (text: string) => toUnits(text, SCALE.money)
export const sumOfWages = (parts: readonly string[]) => fromUnits(parts.reduce((all, one) => all + units(one), 0n), SCALE.money)
export const isWageMonth = (month: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
/** The last day of the month: the date of the entry (rule D-11.1). */
export const wageDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)

/** null — the month adds up: its lines say what its figures say, on the accounts of wages alone. Else the first thing that does not. */
export function wageProblem(input: WageMonthInput): "month" | "empty" | "account" | "sums" | null {
  if (!isWageMonth(input.month)) return "month"
  if (!input.lines.length || !input.units.length || input.people < 1 || input.lines.some((line) => units(line.amount) <= 0n)) return "empty"
  const costs = new Set<string>(Object.values(WAGE_COSTS)), debts = new Set<string>(Object.values(WAGE_DEBTS)), { people } = WAGE_DEBTS
  if (input.lines.some((line) => !(line.article ? costs.has(line.debit) && debts.has(line.credit) : line.debit === people && debts.has(line.credit) && line.credit !== people))) return "account"
  const turn = (side: "debit" | "credit", of: readonly string[]) => input.lines.reduce((all, line) => all + (of.includes(line[side]) ? units(line.amount) : 0n), 0n)
  const fits = turn("credit", [people]) - turn("debit", [people]) === units(input.toPeople) && turn("credit", STATE_ACCOUNTS) === units(input.toState)
    && turn("credit", [WAGE_DEBTS.writ, WAGE_DEBTS.held]) === units(input.toOthers) && turn("debit", [...costs]) === units(sumOfWages(input.units.flatMap((one) => [one.pay, one.company])))
  return fits ? null : "sums"
}

/**
 * What of each month is still to be paid (rule D-11.7): the balance of the account belongs to the latest months first, for the earliest one is paid first.
 * `owed` — how much stands on the account now; the months — the latest first.
 */
export function leftOf(owed: string, months: readonly string[]): string[] {
  let rest = units(owed) > 0n ? units(owed) : 0n
  return months.map((sum) => {
    const own = units(sum) < rest ? units(sum) : rest
    rest -= own
    return fromUnits(own, SCALE.money)
  })
}
