/**
 * Foreign currency (ERP card 047j; rules D-13.1–D-13.9): what is owed and what is on an account in dollars or euro stands in the books twice — in currency
 * and in manats by the rate of its day. Pure: read by the screens and the server alike.
 */
import { z } from "zod"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_DATE } from "@/lib/erp/documents"
import { REPAY_WAYS } from "@/lib/erp/payments"

/** The currencies a company here pays in; the Central Bank publishes them all. */
export const CURRENCIES = ["USD", "EUR", "TRY", "RUB", "GBP", "CNY", "AED", "GEL", "KZT", "JPY"] as const
export type Currency = (typeof CURRENCIES)[number]
export const isForeign = (currency: string | null | undefined): currency is string => Boolean(currency) && currency !== BOOKS_CURRENCY
/** The ones a screen says first. */
export const USUAL_CURRENCIES: readonly Currency[] = ["USD", "EUR", "RUB", "TRY"]
const SIGNS: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", TRY: "₺", RUB: "₽", CNY: "¥", JPY: "¥", AZN: "₼" }
export const signOf = (currency: string): string => SIGNS[currency] ?? currency

/** «Kurs fərqləri»: an income when what we have became dearer or what we owe cheaper, an expense the other way (rule D-13.4). */
export const RATE_GAIN_ACCOUNT = "611.08"
export const RATE_LOSS_ACCOUNT = "731.08"
/** Money on its way into currency and out of it, and what the bank's own rate gave or took (rules D-13.6, D-13.7). */
export const BUYING_ACCOUNT = "222.02"
export const SELLING_ACCOUNT = "222.22"
export const EXCHANGE_GAIN_ACCOUNT = "611.10"
export const EXCHANGE_LOSS_ACCOUNT = "731.10"
const IN_CURRENCY: Record<string, string> = { "223.01": "223.21", "531.01": "531.21", "243.01": "243.21", "211.01": "211.21", "543.01": "543.21" }
/** The account of currency beside the one of manats: the same as `acc_in_currency` of the database. */
export const accountInCurrency = (code: string, currency: string): string => (isForeign(currency) ? IN_CURRENCY[code] ?? code : code)

export const RATE_SCALE = 6
/** A rate as a person types it, for one unit; null — not a rate. */
export function readRate(text: string | number): string | null {
  const said = readNumber(text)
  if (said === null || said.startsWith("-")) return null
  const units = toUnits(said, RATE_SCALE)
  return units > 0n && units < 10n ** 12n ? fromUnits(units, RATE_SCALE) : null
}
/** 1.700000 — «1,7»; at least one place, the zeros after it go. */
export const shortRate = (rate: string): string => rate.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0*$/, "")

const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
/** So much currency in manats, to the kopeck. */
export function inManats(amount: string, rate: string): string {
  const product = units(amount) * toUnits(rate, RATE_SCALE)
  const half = 10n ** BigInt(RATE_SCALE) / 2n
  return money(product < 0n ? -((-product + half) / (2n * half)) : (product + half) / (2n * half))
}
/** The rate a sum in the books stands at: its manats for one unit; null — there is nothing of it. */
export const fromCurrency = (item: { amount: string; currencyAmount: string }): string | null => {
  const [own, manats] = [units(item.currencyAmount), units(item.amount)]
  return own > 0n && manats > 0n ? fromUnits((manats * 10n ** BigInt(RATE_SCALE) * 2n + own) / (2n * own), RATE_SCALE) : null
}
/** The lines of one document in manats: together they make its whole sum by the rate, whatever each is rounded to. */
export function partsInManats(amounts: readonly string[], rate: string): string[] {
  let [sum, said] = [0n, 0n]
  return amounts.map((one) => {
    sum += units(one)
    const upTo = units(inManats(money(sum), rate))
    const part = upTo - said
    said = upTo
    return money(part)
  })
}
/** How much dearer or cheaper something in currency has become: what it is by the rate less what the books hold. */
export const rateDifference = (item: { amount: string; currencyAmount: string }, rate: string): string => money(units(inManats(item.currencyAmount, rate)) - units(item.amount))

export const isZero = (sum: string): boolean => units(sum) === 0n
export const added = (sums: readonly string[]): string => money(sums.reduce((all, one) => all + units(one), 0n))
export const less = (a: string, b: string): string => money(units(a) - units(b))

// The rates of the Central Bank

export const RATE_SOURCE = "https://www.cbar.az/currencies"
/** The address of the bulletin of a day: 29.12.2026.xml. A day off gives the last one before it. */
export const bulletinUrl = (day: string): string => `${RATE_SOURCE}/${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}.xml`
/** What the bulletin says of each currency, for one unit: it prices some of them by the hundred. */
export function readBulletin(xml: string): Partial<Record<Currency, string>> {
  const found: Partial<Record<Currency, string>> = {}
  for (const [, code, body] of xml.matchAll(/<Valute\s+Code="([A-Z]{3})"\s*>([\s\S]*?)<\/Valute>/g)) {
    if (!(CURRENCIES as readonly string[]).includes(code)) continue
    const nominal = Number(/<Nominal>\s*(\d+)/.exec(body)?.[1]), value = readNumber(/<Value>\s*([\d.,]+)/.exec(body)?.[1] ?? "")
    if (!value || !Number.isSafeInteger(nominal) || nominal < 1) continue
    const rate = (toUnits(value, RATE_SCALE) * 2n + BigInt(nominal)) / (2n * BigInt(nominal))
    if (rate > 0n) found[code as Currency] = fromUnits(rate, RATE_SCALE)
  }
  return found
}

// What the screens send

const id = z.string().trim().min(1).max(64)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const sum = z.string().regex(/^(?!0+(\.0+)?$)\d{1,13}(\.\d{1,2})?$/)
const rate = z.string().regex(/^(?!0+(\.0+)?$)\d{1,6}(\.\d{1,6})?$/)
export const CURRENCY_OPERATIONS = ["supplier_payment", "bank_fee", "own_transfer", "currency_buy", "currency_sell"] as const
export type CurrencyOperation = (typeof CURRENCY_OPERATIONS)[number]
export const isExchange = (operation: string): operation is "currency_buy" | "currency_sell" => operation === "currency_buy" || operation === "currency_sell"
/** A payment from a currency account, and currency bought or sold: `amount` is in currency, `manats` — the other side of an exchange. */
export const currencyPaymentSchema = z.object({
  operation: z.enum(CURRENCY_OPERATIONS),
  legalEntityId: id,
  date: z.string().regex(DOCUMENT_DATE).optional(),
  /** The account the money leaves; of an exchange — the other one is where it comes. */
  bankAccountId: id,
  otherBankAccountId: id.nullable().default(null),
  counterpartyId: id.nullable().default(null),
  amount: sum,
  manats: sum.nullable().default(null),
  /** Written by hand; left out — of the Central Bank on the day of the document. */
  rate: rate.nullable().default(null),
  lines: z.array(z.object({ contractId: id, amount: sum, repay: z.enum(REPAY_WAYS), settlementDocumentId: id.nullable().default(null) }).strict()).max(200).default([]),
  costAccount: z.string().trim().max(40).nullable().default(null),
  purpose: z.string().trim().max(500).default(""),
  comment: z.string().trim().max(1000).default(""),
  paperNumber: z.string().trim().max(40).default(""),
  post: z.boolean().default(false),
  key: z.string().min(8).max(100).optional(),
  updatedAt: z.string().min(1).optional(),
}).strict()
export type CurrencyPaymentInput = z.infer<typeof currencyPaymentSchema>
/** The first thing that keeps such a payment from being written; null — nothing. */
export function currencyPaymentProblem(input: Pick<CurrencyPaymentInput, "operation" | "bankAccountId" | "otherBankAccountId" | "counterpartyId" | "manats" | "amount" | "lines">): { field: string; problem: "required" | "same" | "differs" } | null {
  const { operation } = input
  if (isExchange(operation) || operation === "own_transfer") {
    if (!input.otherBankAccountId) return { field: "otherBankAccountId", problem: "required" }
    if (input.otherBankAccountId === input.bankAccountId) return { field: "otherBankAccountId", problem: "same" }
    if (isExchange(operation) && !input.manats) return { field: "manats", problem: "required" }
    return null
  }
  if (operation !== "supplier_payment") return null
  if (!input.counterpartyId) return { field: "counterpartyId", problem: "required" }
  if (!input.lines.length) return { field: "lines", problem: "required" }
  return added(input.lines.map((line) => line.amount)) === added([input.amount]) ? null : { field: "amount", problem: "differs" }
}
export const rateSchema = z.object({ currency: z.enum(CURRENCIES), day, /** null — the one of the Central Bank again. */ rate: rate.nullable() }).strict()

// What the screens read

export interface RateRow { currency: string; day: string; rate: string; source: "bank" | "hand"; /** The rate of the day before it that differs; null — not known. */ before: string | null }
export interface CurrencyMoney { bankAccountId: string; name: string; currency: string; currencyAmount: string; /** As the books hold it, and by today's rate. */ amount: string; today: string }
export interface CurrencyDebt {
  documentId: string; kind: string; number: string; date: string; dueDate: string | null; counterpartyId: string; counterpartyName: string; contractId: string; contractName: string; debtKind: "debt" | "advance"
  currency: string; currencyAmount: string; amount: string; today: string
}
export interface CurrencyMove { id: string; operation: string; number: string; date: string; state: "draft" | "posted" | "marked"; currency: string; currencyAmount: string; amount: string; counterpartyName: string }
export interface CurrencyBoard {
  legalEntityId: string; legalEntities: { id: string; name: string }[]; today: string
  rates: RateRow[]; money: CurrencyMoney[]; debts: CurrencyDebt[]
  /** What the rate did to the books this month. */
  month: { gain: string; loss: string; exchange: string }
  moves: CurrencyMove[]
  /** Accounts in manats: currency is bought from one of them. */
  manatAccounts: { id: string; name: string; amount: string }[]
  mayWrite: boolean
}
export interface CurrencyPaymentCard {
  id: string; number: string; date: string; state: "draft" | "posted" | "marked"; operation: CurrencyOperation; legalEntityId: string; legalEntityName: string
  bankAccountId: string; bankAccountName: string; otherBankAccountId: string | null; otherBankAccountName: string; counterpartyId: string | null; counterpartyName: string
  currency: string; rate: string; rateByHand: boolean; currencyAmount: string; amount: string; costAccount: string | null
  purpose: string; comment: string; paperNumber: string; authorName: string; updatedAt: string
  lines: { contractId: string; contractName: string; amount: string; repay: (typeof REPAY_WAYS)[number]; settlementDocumentId: string | null }[]
  /** Once it is posted: what each invoice took, and what a new rate made of the account and of the debts before it. */
  repaid: { documentId: string; own: boolean; number: string; date: string; debtKind: "debt" | "advance"; currencyAmount: string; amount: string }[]
  difference: { gain: string; loss: string }
}
/** What the forms of a payment and of an exchange begin from. */
export interface CurrencyPlace {
  legalEntityId: string; legalEntities: { id: string; name: string }[]; now: string
  accounts: { id: string; name: string; currency: string; /** In its own currency, and in manats as the books hold it. */ balance: string; held: string; kind: string }[]
  /** Whom we owe in currency, or whom we may pay ahead: everyone with a contract in it. */
  suppliers: { id: string; name: string; contracts: { id: string; name: string; currency: string }[]; debts: CurrencyDebt[] }[]
  /** «Создать на основании»: the receipt the payment was opened from. */
  invoice: { documentId: string; counterpartyId: string; contractId: string; currency: string } | null
  mayWrite: boolean
}
