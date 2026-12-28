/**
 * «Деньги у сотрудников» (ERP card 047i, rules D-12.1–D-12.8; the owner's drawing docs/mockups/erp-accountable): what an employee was given, what his report says he
 * spent it on, and what is left with him. Pure: the form counts with the same functions the books are written by.
 *
 * As in the program (note 39): the money stands on 244.01 by the person — on the debit while he holds it, on the credit when he spent his own. What he bought comes
 * to the warehouse as a batch of his report. The VAT of anything bought through him is never taken: it goes to the costs the same day.
 */
import { z } from "zod"
import { PLACE_ACCOUNTS, type AssetPlace } from "@/lib/erp/assets"
import { lineFigures, MAX_AMOUNT, readNumber, SCALE, fromUnits, toUnits, VAT_RATES, type LineFigures, type VatRate } from "@/lib/erp/document-math"
import { DOCUMENT_DATE, type DocumentState } from "@/lib/erp/documents"
import { vatInside } from "@/lib/erp/payments"

/** «Digər əməliyyat xərcləri»: where the VAT of a purchase through an employee goes (rule D-12.5). */
export const LOST_VAT_ACCOUNT = "731.10"
/** What money is usually spent on: each with its picture and its article of costs. */
export const SPENT_ON = ["fuel", "transport", "hotel", "food", "office", "repair", "other"] as const
export type SpentOn = (typeof SPENT_ON)[number]
export const SPENT_ARTICLE: Record<SpentOn, { id: string; name: string }> = {
  fuel: { id: "supplied:spent-fuel", name: "Yanacaq" }, transport: { id: "supplied:spent-transport", name: "Nəqliyyat" }, hotel: { id: "supplied:spent-trip", name: "Ezamiyyə" },
  food: { id: "supplied:spent-trip", name: "Ezamiyyə" }, office: { id: "supplied:spent-office", name: "Dəftərxana və təsərrüfat malları" }, repair: { id: "supplied:spent-repair", name: "Təmir" },
  other: { id: "supplied:spent-other", name: "Digər xərclər" },
}
/** Whose expense it is (rule D-12.4): the office, the sales, the workshop — into the cost of what it makes at the close of the month. */
export const SPENT_PLACES = ["office", "sales", "making"] as const satisfies readonly AssetPlace[]
export type SpentPlace = (typeof SPENT_PLACES)[number]
export const SPENT_ACCOUNTS: Record<SpentPlace, string> = { office: PLACE_ACCOUNTS.office, sales: "711.05", making: PLACE_ACCOUNTS.making }
/** null — an account the accountant named himself. */
export const placeOfAccount = (account: string | null): SpentPlace | null => SPENT_PLACES.find((one) => SPENT_ACCOUNTS[one] === account) ?? null

// What a person writes

const id = z.string().trim().min(1).max(64)
const code = z.string().trim().min(1).max(40)
const paper = z.string().trim().max(40).default("")
const number = z.string().trim().min(1).max(40)
export const PERSON_NAME_MAX = 150
export const personSchema = z.object({ name: z.string().trim().min(1).max(PERSON_NAME_MAX), userId: id.nullable().default(null) }).strict()
export type PersonInput = z.output<typeof personSchema>
export const reportGoodsSchema = z.object({ itemId: id, quantity: number, amount: number, vatRate: z.enum(VAT_RATES).default("none"), paper }).strict()
export const reportExpenseSchema = z.object({
  spentOn: z.enum(SPENT_ON).default("other"), name: z.string().trim().max(200).default(""), amount: number, vatRate: z.enum(VAT_RATES).default("none"), paper,
  /** Left out — the office, and the article of what it was spent on. */
  costAccount: code.nullable().default(null), costItemId: id.nullable().default(null),
}).strict()
export const reportDebtSchema = z.object({ counterpartyId: id, contractId: id.nullable().default(null), amount: number, paper }).strict()
export const reportSchema = z.object({
  legalEntityId: id, personId: id, date: z.string().regex(DOCUMENT_DATE).optional(), warehouseId: id.nullable().default(null), comment: z.string().trim().max(1000).default(""),
  goods: z.array(reportGoodsSchema).max(200).default([]), expenses: z.array(reportExpenseSchema).max(200).default([]), debts: z.array(reportDebtSchema).max(100).default([]),
  updatedAt: z.string().datetime().optional(), post: z.boolean().optional(), key: z.string().trim().min(8).max(80).optional(),
  /** What becomes of the rest once the report is taken: it stays, or goes to the cash desk or to an account of ours — or from there, when he spent his own (rule D-12.6). */
  rest: z.object({ to: z.enum(["stays", "cash", "bank"]), bankAccountId: id.nullable().default(null) }).strict().optional(),
}).strict()
export type ReportInput = z.output<typeof reportSchema>
export type ReportDraft = z.input<typeof reportSchema>

// The sums

const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
/** A sum as a person types it, above zero; null — there is none yet, or it is no sum. */
export function sumTyped(text: string): string | null {
  const read = text.trim() ? readNumber(text) : null
  return read === null || read.startsWith("-") || units(read) <= 0n || units(read) > units(MAX_AMOUNT) ? null : money(units(read))
}
/** A line of goods by the receipt: the sum it was paid, the VAT inside it (rule D-12.3). */
export function goodsFigures(line: { quantity: string; amount: string; vatRate?: VatRate }): LineFigures | null {
  const sum = sumTyped(line.amount), quantity = readNumber(line.quantity)
  if (!sum || quantity === null || toUnits(quantity, SCALE.quantity) <= 0n) return null
  const figures = lineFigures({ quantity, price: "0", amount: sum, vatRate: line.vatRate ?? "none" }, "in_sum")
  return "problem" in figures ? null : figures
}
export interface ReportSums { goods: string; expenses: string; debts: string; /** Inside the first two: it goes to the costs. */ vat: string; total: string }
export function reportSums(report: { goods: readonly { quantity: string; amount: string; vatRate?: VatRate }[]; expenses: readonly { amount: string; vatRate?: VatRate }[]; debts: readonly { amount: string }[] }): ReportSums {
  let goods = 0n, expenses = 0n, debts = 0n, vat = 0n
  for (const line of report.goods) { const figures = goodsFigures(line); if (figures) { goods += units(figures.total); vat += units(figures.vatEntry) } }
  for (const line of report.expenses) { const sum = sumTyped(line.amount); if (sum) { expenses += units(sum); vat += units(vatInside(sum, line.vatRate ?? "none")) } }
  for (const line of report.debts) { const sum = sumTyped(line.amount); if (sum) debts += units(sum) }
  return { goods: money(goods), expenses: money(expenses), debts: money(debts), vat: money(vat), total: money(goods + expenses + debts) }
}
/** What an employee holds of ours: below zero — we owe him, he spent his own (rule D-12.1). */
export const restOf = (held: string, spent: string): string => money(units(held) - units(spent))
export const isBelow = (sum: string): boolean => units(sum) < 0n
export const isNothing = (sum: string): boolean => units(sum) === 0n

export type ReportPart = "goods" | "expenses" | "debts"
export interface ReportProblem { field: string; problem: "required" | "sum"; part?: ReportPart; line?: number }
/** What the books do not take a report without; a draft may be kept with any of it but the person. */
export function reportProblems(report: { warehouseId?: string | null; goods: readonly { itemId?: string | null; quantity: string; amount: string; vatRate?: VatRate }[]; expenses: readonly { amount: string }[]; debts: readonly { counterpartyId?: string | null; contractId?: string | null; amount: string }[] }): ReportProblem[] {
  const found: ReportProblem[] = []
  if (!report.goods.length && !report.expenses.length && !report.debts.length) found.push({ field: "lines", problem: "required" })
  if (report.goods.length && !report.warehouseId) found.push({ field: "warehouseId", problem: "required" })
  report.goods.forEach((line, index) => {
    if (!line.itemId) found.push({ field: "itemId", problem: "required", part: "goods", line: index + 1 })
    else if (!goodsFigures(line)) found.push({ field: sumTyped(line.amount) ? "quantity" : "amount", problem: "sum", part: "goods", line: index + 1 })
  })
  report.expenses.forEach((line, index) => { if (!sumTyped(line.amount)) found.push({ field: "amount", problem: "sum", part: "expenses", line: index + 1 }) })
  report.debts.forEach((line, index) => {
    if (!line.counterpartyId) found.push({ field: "counterpartyId", problem: "required", part: "debts", line: index + 1 })
    else if (!sumTyped(line.amount)) found.push({ field: "amount", problem: "sum", part: "debts", line: index + 1 })
  })
  return found
}

// What the screens show

export interface PersonGlance { id: string; name: string; userId: string | null }
/** One employee with our money: what he was given, brought back and spent, and what is left; the last time he got some. */
export interface PersonMoney extends PersonGlance {
  given: string; back: string; spent: string; held: string
  last: { on: string; amount: string; purpose: string; /** Days since. */ days: number } | null
  /** A report that is written and not taken yet. */
  draft: string | null
}
export interface AccountableHome {
  today: string; legalEntityId: string; legalEntities: { id: string; name: string }[]
  people: PersonMoney[]
  /** Everybody who may be given money; those who hold none are only here. */
  known: PersonGlance[]
  /** People of the program who are not in the directory yet. */
  users: { id: string; name: string }[]
  held: string; owed: string
}
export type StoryKind = "given" | "back" | "report" | "entry"
export interface StoryRow { id: string; kind: StoryKind; document: "bank_in" | "bank_out" | "cash_in" | "cash_out" | "expense_report" | "operation"; number: string; date: string; state: DocumentState; amount: string; /** His money grew by it. */ plus: boolean; note: string; /** What he held after it; null — it is not in the books. */ held: string | null }
export interface PersonStory extends PersonMoney { today: string; legalEntityId: string; legalEntities: { id: string; name: string }[]; rows: StoryRow[] }

export interface ReportGoods { itemId: string; name: string; unit: string; quantity: string; amount: string; vatRate: VatRate; vat: string; paper: string }
export interface ReportExpense { spentOn: SpentOn; name: string; amount: string; vatRate: VatRate; vat: string; paper: string; costAccount: string; costItemId: string | null; costItemName: string }
export interface ReportDebt { counterpartyId: string; counterpartyName: string; contractId: string | null; contractName: string; amount: string; paper: string; /** What it paid, once it is in the books. */ paid: { number: string; date: string; amount: string; advance: boolean }[] }
export interface ReportCard {
  id: string; number: string; date: string; state: DocumentState; legalEntityId: string; legalEntityName: string; personId: string; personName: string; warehouseId: string | null; warehouseName: string; comment: string
  goods: ReportGoods[]; expenses: ReportExpense[]; debts: ReportDebt[]; sums: ReportSums; authorName: string; updatedAt: string
}
/** The form of a report: what it needs beside itself. `held` — what the person holds without this report. */
export interface ReportPlace {
  now: string; legalEntities: { id: string; name: string }[]; people: PersonGlance[]; users: { id: string; name: string }[]; warehouses: { id: string; name: string }[]; held: string; given: { on: string; amount: string } | null
  /** Our places of money, with what is in each now. */
  cash: string; accounts: { id: string; name: string; balance: string }[]; chart: { code: string; name: string }[]; costItems: { id: string; name: string }[]
}
