/**
 * The documents of money and their two journals (ERP card 031, rules D-01–D-03, D-10, D-11): «Банковские выписки» —
 * «Поступление на расчетный счет» and «Списание с расчетного счета»; «Кассовые документы» — «Поступление наличных» and
 * «Выдача наличных». Read by the screen and the server alike. The documents themselves are written from card 032 on.
 */
import type { CashItemKey } from "@/lib/erp/cash-flow-items"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"

export const MONEY_KINDS = ["bank_in", "bank_out", "cash_in", "cash_out"] as const
export type MoneyKind = (typeof MONEY_KINDS)[number]
export const MONEY_JOURNALS = { bank: ["bank_in", "bank_out"], cash: ["cash_in", "cash_out"] } as const satisfies Record<string, readonly MoneyKind[]>
export type MoneyJournalName = keyof typeof MONEY_JOURNALS
export const isMoneyKind = (kind: string): kind is MoneyKind => (MONEY_KINDS as readonly string[]).includes(kind)
export const comesIn = (kind: MoneyKind): boolean => kind === "bank_in" || kind === "cash_in"

/** «Вид операции» of each document, in the program's order: the ones of the first version. */
export const MONEY_OPERATIONS = {
  bank_in: ["customer_payment", "supplier_refund", "other_settlement", "from_own_account", "cash_deposit", "accountable_back", "other_in"],
  bank_out: ["supplier_payment", "customer_refund", "tax", "other_settlement", "own_transfer", "cash_withdrawal", "accountable_given", "bank_fee", "other_out", "currency_buy", "currency_sell"],
  cash_in: ["customer_payment", "from_bank", "accountable_back"],
  cash_out: ["supplier_payment", "customer_refund", "to_bank", "accountable_given", "other_out"],
} as const satisfies Record<MoneyKind, readonly string[]>
export type MoneyOperation = (typeof MONEY_OPERATIONS)[MoneyKind][number]

/**
 * The article that stands in a payment by itself (rules A-62, A-63); null — the program puts none, and the field stays
 * empty: an empty article keeps nothing from being posted (rule A-62a).
 */
const ITEM_OF: Partial<Record<MoneyOperation, CashItemKey>> = {
  supplier_payment: "supplier_payment", customer_payment: "customer_payment", customer_refund: "customer_refund", supplier_refund: "supplier_refund",
  tax: "other_taxes", own_transfer: "own_transfer", from_own_account: "own_transfer", bank_fee: "bank_fees", other_in: "other_income", other_out: "other_expenses", accountable_given: "accountable_given", accountable_back: "accountable_back",
  // Into currency and out of it (card 047j): the money stays ours.
  currency_buy: "own_transfer", currency_sell: "own_transfer",
  // Money that only changes its place among ours, the document that writes it and its pair alike (rules D-23, D-23a).
  cash_deposit: "own_transfer", cash_withdrawal: "own_transfer", from_bank: "own_transfer", to_bank: "own_transfer",
}
export const cashItemOf = (operation: MoneyOperation): CashItemKey | null => ITEM_OF[operation] ?? null

/** The figures of a day: «Начало дня», «Поступило», «Списано», «Конец дня» (rule D-02). */
export interface DayFigures { day: string; start: string; came: string; went: string; end: string }
const units = (text: string) => toUnits(text, SCALE.money)
export function dayFigures(day: string, start: string, came: string, went: string): DayFigures {
  const at = (sum: bigint) => fromUnits(sum, SCALE.money)
  return { day, start: at(units(start)), came: at(units(came)), went: at(units(went)), end: at(units(start) + units(came) - units(went)) }
}

export interface MoneyRow {
  id: string
  kind: MoneyKind
  number: string
  date: string
  state: "draft" | "posted" | "marked"
  operation: MoneyOperation
  amount: string
  /** Of a payment that left two of our accounts, in the journal of one: the whole of it; `amount` is what went through this one (card 040a). */
  whole?: string
  purpose: string
  counterpartyId: string | null
  counterpartyName: string
  /** «Вх.номер», «Вх.дата»: of the bank's own paper. */
  paperNumber: string
  paperDate: string | null
  bankAccountId: string | null
  /** The other place of a transfer between our own (card 032). */
  otherBankAccountId: string | null
  legalEntityId: string
  legalEntityName: string
  /** Of a payment in another currency (card 047j): which, and how much of it left; `amount` stays in manats. */
  currency?: string
  currencyAmount?: string
}
export interface MoneyJournal {
  journal: MoneyJournalName
  rows: MoneyRow[]
  more: boolean
  today: string
  /** The days the rows stand on, each with its figures, and the chosen one. */
  days: DayFigures[]
  /** Everyone the journal's documents are with: «Получатель / Плательщик» is chosen from them (rule D-03). */
  parties: { id: string; name: string }[]
  /** What is on every account together, or in the cash desk, now. */
  total: string
  mayWrite: boolean
}
