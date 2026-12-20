/**
 * Our other bank accounts, kept inside the contracts module (owner 2026-12-20, «сделай» on «несколько банковских счетов
 * в договорах»). The main account is «Наши реквизиты»'s own (`settings.invoice`); the others are the organization's
 * `BankAccount` rows — the same ones «Финансы» keeps, so a company with both modules has one list. The wizard already
 * offered every active row in «Наш банк» (contract-wizard.ts, `ourSide`), but a company with Contracts alone could not
 * add one: the only screen that wrote them was Finance's.
 *
 * Pure: the routes (src/app/api/v1/contracts/requisites/banks) and the form check an account with the same function.
 */
import { ibanValid } from "./requisites-read"

export const OUR_BANK_ACCOUNTS_MAX = 10

export interface OurBankAccountInput {
  bankName: string
  bankCode: string
  swiftCode: string
  accountNumber: string
  corrAccount: string
  bankVoen: string
  currency: string
}

export type OurBankAccountField = keyof OurBankAccountInput
export type OurBankAccountProblem = "required" | "account" | "swift" | "voen" | "bankCode" | "currency" | "tooLong"

export function emptyOurBankAccount(currency = "AZN"): OurBankAccountInput {
  return { bankName: "", bankCode: "", swiftCode: "", accountNumber: "", corrAccount: "", bankVoen: "", currency }
}

const squeeze = (value: string) => value.trim().replace(/\s+/g, " ")
const compact = (value: string) => value.replace(/\s+/g, "").toUpperCase()

/** An account as it is stored: names with single spaces, numbers without spaces and in capitals. */
export function normaliseOurBankAccount(input: OurBankAccountInput): OurBankAccountInput {
  return {
    bankName: squeeze(input.bankName),
    bankCode: compact(input.bankCode),
    swiftCode: compact(input.swiftCode),
    accountNumber: compact(input.accountNumber),
    corrAccount: compact(input.corrAccount),
    bankVoen: compact(input.bankVoen),
    currency: compact(input.currency),
  }
}

/** An account number: an IBAN with its check digits, or, for a bank that has none, 6–34 digits. */
function accountOk(value: string): boolean {
  if (/^[A-Z]{2}\d{2}/.test(value)) return ibanValid(value)
  return /^\d{6,34}$/.test(value)
}

/** The first thing wrong with an account, by field — or null. Checks what normaliseOurBankAccount gives. */
export function ourBankAccountProblem(raw: OurBankAccountInput): { field: OurBankAccountField; problem: OurBankAccountProblem } | null {
  const a = normaliseOurBankAccount(raw)
  if (!a.bankName) return { field: "bankName", problem: "required" }
  if (a.bankName.length > 200) return { field: "bankName", problem: "tooLong" }
  if (!a.accountNumber) return { field: "accountNumber", problem: "required" }
  if (!accountOk(a.accountNumber)) return { field: "accountNumber", problem: "account" }
  if (a.bankCode && !/^[A-Z0-9]{3,20}$/.test(a.bankCode)) return { field: "bankCode", problem: "bankCode" }
  if (a.swiftCode && !/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(a.swiftCode)) return { field: "swiftCode", problem: "swift" }
  if (a.corrAccount && !accountOk(a.corrAccount)) return { field: "corrAccount", problem: "account" }
  if (a.bankVoen && !/^\d{10}$/.test(a.bankVoen)) return { field: "bankVoen", problem: "voen" }
  if (!/^[A-Z]{3}$/.test(a.currency)) return { field: "currency", problem: "currency" }
  return null
}

/** Two writings of one account are one account. */
export function sameAccount(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b) && compact(a!) === compact(b!)
}

/** What the list and the wizard call an account. */
export function ourBankAccountLabel(account: { bankName: string; accountNumber: string | null; currency: string }): string {
  return [account.bankName, account.accountNumber, account.currency].filter(Boolean).join(" · ")
}
