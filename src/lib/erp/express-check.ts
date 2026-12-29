/**
 * «Экспресс-проверка ведения учёта» (ERP card 048; rules D-7.12–D-7.15): the questions put to the books of a month, by the groups of the program, and what each
 * answers. The last group is ours — the checks before a month is closed and the invoices of the CRM beside the debts. Pure: the store reads, the screen says.
 */
import { z } from "zod"
import type { PolicyFields, SettingsRecord } from "@/lib/erp/accounting-settings"
import { NEW_POLICY, recordOn } from "@/lib/erp/accounting-settings"
import type { AccountKind } from "@/lib/erp/chart"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import type { BookKind } from "@/lib/erp/documents"
import { SHOWN_IN_CHECK, type CheckState, type MonthCheck, type MonthCheckKey } from "@/lib/erp/month-checks"
import { MONTH, monthBy } from "@/lib/erp/vat-offset"

/** What this check takes from the ones before a closing; the workshop is asked about there alone (rule D-5.17). */
export const OWN_CHECKS = ["drafts", "negative", "eqaime", "money", "accounts", "books", "vat", "returns"] as const satisfies readonly MonthCheckKey[]
/** In the order of the program. Its last three groups have no check yet: nobody has read what they ask (rule D-7.13а). */
export const EXPRESS_GROUPS = {
  policy: ["policy", "policyStable", "policyVat", "signers"],
  state: ["chart", "opening", "toClose", "sides", "pairs"],
  cash: [], salesBook: [], purchaseBook: [],
  own: [...OWN_CHECKS, "invoices"],
} as const
export type ExpressGroup = keyof typeof EXPRESS_GROUPS
export type ExpressKey = (typeof EXPRESS_GROUPS)[ExpressGroup][number]
export const EXPRESS_GROUP_KEYS = Object.keys(EXPRESS_GROUPS) as ExpressGroup[]
export const EXPRESS_KEYS: readonly ExpressKey[] = EXPRESS_GROUP_KEYS.flatMap((group) => [...EXPRESS_GROUPS[group]] as ExpressKey[])
export const groupOf = (key: ExpressKey): ExpressGroup => EXPRESS_GROUP_KEYS.find((group) => (EXPRESS_GROUPS[group] as readonly string[]).includes(key))!
const isKey = (key: string): key is ExpressKey => (EXPRESS_KEYS as readonly string[]).includes(key)
export const knownKeys = (keys: readonly string[]): ExpressKey[] => EXPRESS_KEYS.filter((key) => keys.includes(key))

/** One place that was found: a document, an invoice of the CRM, an account with who stands under it, or a bare name. */
export interface ExpressPlace {
  kind: BookKind | "invoice" | "account" | "name"
  /** Of a document or an invoice — its id; of an account — its code. */
  id: string
  /** The number of a document, «531.01» of an account. */
  number: string
  name: string
  date: string
  sum: string | null
}
export interface ExpressResult {
  key: ExpressKey
  state: CheckState
  count: number
  sum: string | null
  day: string | null
  /** Which of the sayings of this check it is; "" — the plain one. */
  note: string
  places: ExpressPlace[]
}

const units = (sum: string) => toUnits(sum, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const size = (sum: bigint) => (sum < 0n ? -sum : sum)
const fine = (key: ExpressKey, more: Partial<ExpressResult> = {}): ExpressResult => ({ key, state: "fine", count: 0, sum: null, day: null, note: "", places: [], ...more })
const found = (key: ExpressKey, places: readonly ExpressPlace[], more: Partial<ExpressResult> = {}): ExpressResult => ({ ...fine(key), state: "look", count: places.length, ...more, places: places.slice(0, SHOWN_IN_CHECK) })
const place = (kind: ExpressPlace["kind"], more: Partial<ExpressPlace>): ExpressPlace => ({ kind, id: "", number: "", name: "", date: "", sum: null, ...more })

// Учётная политика

type Policy = SettingsRecord & PolicyFields
/** There is a policy in force on the last day of the month, and the account of the VAT it takes out of the revenue is named. */
export function policyThere(history: readonly Policy[], lastDay: string): ExpressResult {
  const one = recordOn(history, lastDay)
  if (!one) return found("policy", [], { count: 1, note: "none" })
  return (one.vatWholesale || one.vatRetail) && !one.vatAccount ? found("policy", [], { count: 1, note: "account" }) : fine("policy")
}
/** A policy is written for a year: a record that begins later than January and differs from the one before it changed the rules on the way. */
export function policyStable(history: readonly Policy[], month: string): ExpressResult {
  const year = month.slice(0, 4), rows = [...history].sort((a, b) => a.validFrom.localeCompare(b.validFrom))
  const changed = rows.filter((row, index) => index > 0 && row.validFrom > `${year}-01` && row.validFrom <= month && (Object.keys(NEW_POLICY) as (keyof PolicyFields)[]).some((field) => row[field] !== rows[index - 1][field]))
  return changed.length ? found("policyStable", [], { count: changed.length, day: `${changed[changed.length - 1].validFrom}-01` }) : fine("policyStable")
}
export interface SaleVat { id: string; number: string; date: string; name: string; /** Some line has 18 %. */ charged: boolean; /** Some line is at 0 % or without VAT. */ free: boolean }
/** What is sold with VAT and without it, beside «Организация освобождена от уплаты НДС». */
export function policyVat(exempt: boolean, sales: readonly SaleVat[]): ExpressResult {
  const odd = sales.filter((sale) => (exempt ? sale.charged : sale.free))
  return odd.length ? found("policyVat", odd.map(({ id, number, date, name }) => place("sale", { id, number, date, name })), { note: exempt ? "exempt" : "payer" }) : fine("policyVat")
}
/** Whoever signs the papers is named: the director and the chief accountant always, the cashier where cash moved. */
export function signersNamed(named: Readonly<Record<"director" | "chief_accountant" | "cashier", unknown>>, cashMoved: boolean): ExpressResult {
  const missing = (["chief_accountant", "director", "cashier"] as const).filter((role) => !named[role] && (role !== "cashier" || cashMoved))
  return missing.length ? found("signers", missing.map((role) => place("name", { id: role })), { note: missing[0] }) : fine("signers")
}

// Состояние учёта

interface Account { code: string; kind: AccountKind; name: string; supplied: boolean }
/** The chart in work beside the one that comes with the program: what is missing or of another kind; own subaccounts are counted and are no fault. */
export function chartWhole(chart: readonly Account[], supply: readonly { code: string; kind: AccountKind; name: string }[]): ExpressResult {
  const here = new Map(chart.map((one) => [one.code, one]))
  const odd = supply.filter((one) => here.get(one.code)?.kind !== one.kind)
  return odd.length ? found("chart", odd.map((one) => place("account", { id: one.code, number: one.code, name: one.name }))) : fine("chart", { count: chart.filter((one) => !one.supplied).length })
}
/** The debit less the credit of an account at the end of the month. */
export interface AccountBalance { code: string; name: string; kind: AccountKind; balance: string }
const HELPER_ACCOUNT = "000"
/**
 * The balances the books began with are whole when none of their documents is a draft and the chief accountant signed them beside the previous program. The rest
 * on «000» says nothing here: the official balance sheet asks for the capital by itself (card 047o). A company that began from nothing has none.
 */
export function openingWhole({ chosen, signed, drafts }: { chosen: boolean; signed: boolean; drafts: readonly { id: string; kind: BookKind; number: string; date: string }[] }): ExpressResult {
  if (drafts.length) return found("opening", drafts.map((one) => place(one.kind, one)), { note: "draft" })
  return chosen && !signed ? found("opening", [], { count: 1, note: "unsigned" }) : fine("opening", { note: chosen ? "" : "none" })
}
const TO_CLOSE = /^(711|712|721)(\.|$)/
/** What the end of a month closes: the expenses of selling and of the office. */
export function closedAccounts(balances: readonly AccountBalance[]): ExpressResult {
  const left = balances.filter((one) => TO_CLOSE.test(one.code) && units(one.balance) !== 0n)
  if (!left.length) return fine("toClose")
  return found("toClose", left.map((one) => place("account", { id: one.code, number: one.code, name: one.name, sum: money(units(one.balance)) })), { sum: money(left.reduce((sum, one) => sum + units(one.balance), 0n)) })
}
/** 602 and 603 take off the revenue: the chart calls them passive, and a debit is their own side. */
const CONTRA = /^60[23](\.|$)/
/** An active account has its balance on the debit, a passive one on the credit; of debts — each counterparty by itself, for one's overpayment hides in another's debt. */
export interface SideBalance extends AccountBalance { /** Who stands under the account; "" — nobody does. */ party: string }
export function rightSides(balances: readonly SideBalance[]): ExpressResult {
  const odd = balances.filter((one) => (one.kind === "A" ? units(one.balance) < 0n : one.kind === "P" && units(one.balance) > 0n) && !CONTRA.test(one.code))
    .sort((a, b) => Number(size(units(b.balance)) - size(units(a.balance))))
  return odd.length ? found("sides", odd.map((one) => place("account", { id: one.code, number: one.code, name: one.party || one.name, sum: money(size(units(one.balance))) })), { note: odd.length > 1 ? "" : /^531/.test(odd[0].code) ? "supplier" : /^211/.test(odd[0].code) ? "customer" : "account" }) : fine("sides")
}
export interface ManualPair { documentId: string; number: string; date: string; debit: string; credit: string; amount: string }
const isIncome = (code: string) => /^6/.test(code) && !CONTRA.test(code)
const isExpense = (code: string) => /^7/.test(code)
/** The capital of the first day is put in by an entry against the helper account (card 047o). */
const isCapital = (code: string) => /^3/.test(code)
const isResult = (code: string) => /^(80|34)/.test(code)
/**
 * Of the entries written by hand: an account with itself, the helper account outside the opening balances, a revenue on the debit or an expense on the credit
 * other than against the result of the year. The documents of the program write their pairs themselves.
 */
export const isOddPair = ({ debit, credit }: Pick<ManualPair, "debit" | "credit">): boolean =>
  debit === credit || (debit === HELPER_ACCOUNT && !isCapital(credit)) || (credit === HELPER_ACCOUNT && !isCapital(debit)) || (isIncome(debit) && !isResult(credit) && !isIncome(credit)) || (isExpense(credit) && !isResult(debit) && !isExpense(debit))
export function rightPairs(pairs: readonly ManualPair[]): ExpressResult {
  const odd = pairs.filter(isOddPair)
  return odd.length ? found("pairs", odd.map((one) => place("operation", { id: one.documentId, number: one.number, date: one.date, name: `${one.debit || "—"} → ${one.credit || "—"}`, sum: one.amount }))) : fine("pairs")
}

// Проверки LeadDrive

/** A check before the closing, as a line here; those the month has nothing for are in order. */
export function ofMonthCheck(key: (typeof OWN_CHECKS)[number], one: MonthCheck | undefined): ExpressResult {
  if (!one) return fine(key, { note: "none" })
  const note = key !== "money" || one.state === "fine" ? "" : one.sum === null ? "unsaid" : one.count > 1 ? "many" : units(one.sum) > 0n ? "less" : "more"
  return {
    key, state: one.state, count: one.count, sum: one.sum === null ? null : note === "more" ? money(size(units(one.sum))) : one.sum, day: one.day, note,
    places: [...one.documents.map((doc) => place(doc.kind, { id: doc.id, number: doc.number, date: doc.date, name: doc.counterpartyName })), ...one.names.map((name) => place("name", { name }))].slice(0, SHOWN_IN_CHECK),
  }
}
/** An invoice of the CRM a sale of the books names (rule D-7.15): what the CRM took for paid, and what its sales have paid here. */
export interface InvoiceBeside { id: string; number: string; date: string; name: string; crm: string; books: string }
export function invoicesPaid(invoices: readonly InvoiceBeside[]): ExpressResult {
  const odd = invoices.filter((one) => units(one.crm) !== units(one.books))
  if (!odd.length) return fine("invoices", invoices.length ? {} : { note: "none" })
  return found("invoices", odd.map((one) => place("invoice", { id: one.id, number: one.number, date: one.date, name: one.name, sum: money(units(one.crm) - units(one.books)) })), {
    sum: money(odd.reduce((sum, one) => sum + size(units(one.crm) - units(one.books)), 0n)), note: odd.length === 1 ? (units(odd[0].crm) > units(odd[0].books) ? "crm" : "books") : "",
  })
}

// What is made of the answers

const WEIGHT: Record<CheckState, number> = { stops: 0, error: 1, look: 2, fine: 3 }
export const foundFirst = (results: readonly ExpressResult[]): ExpressResult[] => results.filter((one) => one.state !== "fine").sort((a, b) => WEIGHT[a.state] - WEIGHT[b.state] || EXPRESS_KEYS.indexOf(a.key) - EXPRESS_KEYS.indexOf(b.key))
/** What a night has to tell: a check that was in order the last time this month was looked at, or was never asked of it. */
export const newlyFound = (now: readonly ExpressResult[], before: readonly ExpressResult[] | null): ExpressKey[] => {
  const known = new Set((before ?? []).filter((one) => one.state !== "fine").map((one) => one.key))
  return now.filter((one) => one.state !== "fine" && !known.has(one.key)).map((one) => one.key)
}
/** Till the 20th — the day the VAT return is due — the month that is over is looked at, then the one under way; a company whose books begin this month has no other. */
export const monthToCheck = (today: string, booksBefore: boolean): string => (Number(today.slice(8, 10)) <= 20 && booksBefore ? monthBy(today.slice(0, 7), -1) : today.slice(0, 7))

/** At night the books are quiet; missed — the morning after a night that did not come. */
export const NIGHT_HOURS = { from: 3, to: 6 } as const
export const MISSED_HOURS = { from: 9, to: 12 } as const
const DAY_MS = 86_400_000
/** «Если проверка не запускалась сутки»: three hours over, for that is how long the night is. */
export const isMissed = (now: Date, since: Date | null, lastNight: Date | null): boolean => since !== null && now.getTime() - Math.max(since.getTime(), lastNight?.getTime() ?? 0) > DAY_MS + 3 * 3_600_000

export const expressRunSchema = z.object({ legalEntityId: z.string().min(1).max(64), month: z.string().regex(MONTH) }).strict()
export const expressSettingsSchema = z.object({ skipped: z.array(z.string().refine(isKey)).max(EXPRESS_KEYS.length).optional(), nightly: z.boolean().optional() }).strict()
