/**
 * The chart of accounts of the books (ERP card 009): what an account is, what comes with
 * the program and what a person may add. Read by the screen and the server alike.
 */
import { z } from "zod"

export type AccountKind = "A" | "P" | "AP"
/** Which part of the books keeps the account. Internal: no screen names it. */
export type AccountArea = "" | "goods" | "settlements" | "money" | "vat" | "income_expense"

export interface Subkonto {
  /** A key of `erpChart.subkonto` in the messages. */
  kind: string
  /** Kept by turnover only, without a balance. */
  turnover: boolean
}

export interface ChartAccount {
  id: string
  code: string
  name: string
  parentCode: string
  kind: AccountKind
  currency: boolean
  quantity: boolean
  offBalance: boolean
  subkonto: Subkonto[]
  supplied: boolean
}

export interface SuppliedAccount extends Omit<ChartAccount, "id" | "supplied"> { area: AccountArea }

const GOODS = /^20[1-9](\.|$)/
const SETTLEMENTS = /^(17[1-7]|192|21[1-8]|24[34]|43[1-5]|443|52[1-3]|53[1-8]|543)(\.|$)/
const MONEY = /^22[1-5](\.|$)/
const VAT = /^(241(\.|$)|217\.АВ|538\.ВА|521\.02(\.|$)|701\.05(\.|$))/
const INCOME_EXPENSE = /^[67]\d\d(\.|$)/

export function areaOf(code: string): AccountArea {
  // VAT first: its accounts stand inside the settlements and the expenses.
  if (VAT.test(code)) return "vat"
  if (GOODS.test(code)) return "goods"
  if (SETTLEMENTS.test(code)) return "settlements"
  if (MONEY.test(code)) return "money"
  if (INCOME_EXPENSE.test(code)) return "income_expense"
  return ""
}

/** 205.01 → 205 → 20 → 2 → nothing; the off-balance ones (000–011) stand by themselves. */
export function parentCodeOf(code: string, known: ReadonlySet<string>): string {
  const parent = code.includes(".") ? code.slice(0, code.lastIndexOf(".")) : code.slice(0, -1)
  return parent && known.has(parent) ? parent : ""
}

export function subkontoOf(value: string): Subkonto | null {
  if (!value) return null
  return value.startsWith("~") ? { kind: value.slice(1), turnover: true } : { kind: value, turnover: false }
}

export function parseSupply(text: string): SuppliedAccount[] {
  const lines = text.trim().split("\n").map((line) => line.split("|"))
  const known = new Set(lines.map(([code]) => code))
  return lines.map(([code, name, kind, flags = "", analytics = ""]) => ({
    code, name, kind: kind as AccountKind,
    parentCode: parentCodeOf(code, known),
    area: areaOf(code),
    currency: flags.includes("V"), quantity: flags.includes("Q"), offBalance: flags.includes("O"),
    subkonto: analytics.split(",").flatMap((value) => subkontoOf(value) ?? []),
  }))
}

/** Codes are read as text, the way the printed chart lists them: 000 … 011, 1, 10, 101, 101.01 … */
export const byCode = (a: { code: string }, b: { code: string }) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)

/** The part of an account's own code a person writes after the parent's. */
export const SUFFIX = /^[\p{L}\d]{1,6}$/u
export const accountCreateSchema = z.object({
  parentId: z.string().min(1).max(64),
  suffix: z.string().trim().regex(SUFFIX),
  name: z.string().trim().min(1).max(200),
}).strict()
export type AccountInput = z.infer<typeof accountCreateSchema>

/** The next free number under an account: 205 → 205.13, 205.01 → 205.01.1. */
export function nextSuffix(parent: { code: string }, accounts: readonly { code: string; parentCode: string }[]): string {
  const taken = accounts.filter((account) => account.parentCode === parent.code).map((account) => Number(account.code.slice(parent.code.length + 1))).filter(Number.isInteger)
  const next = Math.max(0, ...taken) + 1
  return parent.code.includes(".") ? String(next) : String(next).padStart(2, "0")
}

/** A subaccount stands under an account with a three-digit code or below it, never under a section. */
export const mayHaveSubaccounts = (account: { code: string; supplied: boolean }) => account.supplied && !/^\d{1,2}$/.test(account.code)
