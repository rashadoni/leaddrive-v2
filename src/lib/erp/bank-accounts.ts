/**
 * «Банковские счета» of the books (ERP card 031, rules A-60, A-61): the same rows «Финансы» and «Договоры» keep, with what
 * the books add — whose account it is, its kind, the days it was opened and closed. Read by the screen and the server alike.
 *
 * The kind names no account of the chart (rule A-60a): the deposit account of VAT stands on 223.01 like any other until the
 * accountant names 224.04.1 in the payment itself.
 */
import { z } from "zod"
import { emptyOurBankAccount, normaliseOurBankAccount, ourBankAccountProblem } from "@/lib/clm/our-bank-accounts"
/** How «Финансы» reads the text of a bank's line: a company, a number and an account are recognised the same way here. */
export { mentionsNumber, partyWords } from "@/lib/finance/bank-statement/match"
export { compactAccount, foldText } from "@/lib/finance/bank-statement/model"

/** «Вид счёта», in the program's order. */
export const BANK_ACCOUNT_KINDS = ["settlement", "deposit", "loan", "other", "vat_deposit"] as const
export type BankAccountKind = (typeof BANK_ACCOUNT_KINDS)[number]
/** The books are kept in manats; what is in another currency stands in both (card 047j). */
export const BOOKS_CURRENCY = "AZN"

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((text) => { const at = new Date(`${text}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text })
const fields = {
  legalEntityId: z.string().trim().min(1).max(64),
  kind: z.enum(BANK_ACCOUNT_KINDS).default("settlement"),
  bankName: z.string().max(400),
  bankCode: z.string().max(40).default(""),
  swiftCode: z.string().max(40).default(""),
  accountNumber: z.string().max(80),
  openedOn: day.nullable().default(null),
  closedOn: day.nullable().default(null),
  /** «Valyuta» (card 047j); a written account keeps its own while a document stands on it. */
  currency: z.string().regex(/^[A-Z]{3}$/).default(BOOKS_CURRENCY),
}
export const bankAccountSchema = z.object(fields).strict()
export const bankAccountPatchSchema = z.object({ ...fields, updatedAt: z.string().min(1) }).strict()
export type BankAccountInput = z.infer<typeof bankAccountSchema>

export interface BankAccountRow {
  id: string
  legalEntityId: string | null
  legalEntityName: string
  kind: BankAccountKind
  bankName: string
  bankCode: string
  swiftCode: string
  accountNumber: string
  currency: string
  openedOn: string | null
  closedOn: string | null
  /** What the books say is on it now. */
  balance: string
  /** Documents of the books stand on it: its organization stays. */
  used: boolean
  updatedAt: string
}

export type BankAccountField = "legalEntityId" | "bankName" | "bankCode" | "swiftCode" | "accountNumber" | "closedOn" | "currency"
/** The first thing wrong with an account, by its field; null — nothing. */
export function bankAccountProblem(input: Pick<BankAccountInput, "bankName" | "bankCode" | "swiftCode" | "accountNumber" | "openedOn" | "closedOn">): { field: BankAccountField; problem: string } | null {
  const problem = ourBankAccountProblem({ ...emptyOurBankAccount(BOOKS_CURRENCY), bankName: input.bankName, bankCode: input.bankCode, swiftCode: input.swiftCode, accountNumber: input.accountNumber })
  if (problem) return { field: problem.field as BankAccountField, problem: problem.problem }
  if (input.openedOn && input.closedOn && input.closedOn < input.openedOn) return { field: "closedOn", problem: "beforeStart" }
  return null
}
/** As it is kept: names with single spaces, numbers without spaces and in capitals. */
export function tidyBankAccount<T extends Pick<BankAccountInput, "bankName" | "bankCode" | "swiftCode" | "accountNumber">>(input: T): T {
  const { bankName, bankCode, swiftCode, accountNumber } = normaliseOurBankAccount({ ...emptyOurBankAccount(BOOKS_CURRENCY), bankName: input.bankName, bankCode: input.bankCode, swiftCode: input.swiftCode, accountNumber: input.accountNumber })
  return { ...input, bankName, bankCode, swiftCode, accountNumber }
}

/** «номер, банк» (rule A-60). */
export const bankAccountLabel = (one: Pick<BankAccountRow, "accountNumber" | "bankName">): string => [one.accountNumber, one.bankName].filter(Boolean).join(", ")
/** «AZ··4417»: enough to tell one from another. */
export const shortAccount = (number: string): string => (number.length > 8 ? `${number.slice(0, 2)}··${number.slice(-4)}` : number)
/** Whether a document of this day may stand on the account: in manats, opened by then and not closed. */
export const openOn = (one: Pick<BankAccountRow, "currency" | "openedOn" | "closedOn">, on: string): boolean =>
  one.currency === BOOKS_CURRENCY && (!one.openedOn || one.openedOn <= on) && (!one.closedOn || on <= one.closedOn)
