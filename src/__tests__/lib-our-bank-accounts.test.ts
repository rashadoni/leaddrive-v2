/**
 * Our other bank accounts (owner 2026-12-20): what an account must be before «Наши реквизиты» keep it — the routes and
 * the form check it with the same function.
 */
import { describe, expect, it } from "vitest"
import { emptyOurBankAccount, normaliseOurBankAccount, ourBankAccountLabel, ourBankAccountProblem, sameAccount } from "@/lib/clm/our-bank-accounts"

const ok = { ...emptyOurBankAccount("USD"), bankName: " Kapital  Bank ASC ", accountNumber: "az86 aiib 0000 0000 0000 0000 0001", swiftCode: "aiibaz2x" }

describe("an account of ours", () => {
  it("is stored as a contract prints it", () => {
    expect(normaliseOurBankAccount(ok)).toMatchObject({ bankName: "Kapital Bank ASC", accountNumber: "AZ86AIIB00000000000000000001", swiftCode: "AIIBAZ2X", currency: "USD" })
    expect(ourBankAccountProblem(ok)).toBeNull()
  })

  it("needs a bank and a number that adds up: an IBAN by its check digits, a bank without IBAN by digits", () => {
    expect(ourBankAccountProblem({ ...ok, bankName: "  " })).toEqual({ field: "bankName", problem: "required" })
    expect(ourBankAccountProblem({ ...ok, accountNumber: "" })).toEqual({ field: "accountNumber", problem: "required" })
    expect(ourBankAccountProblem({ ...ok, accountNumber: "AZ87AIIB00000000000000000001" })).toEqual({ field: "accountNumber", problem: "account" })
    expect(ourBankAccountProblem({ ...ok, accountNumber: "40702810900000012345" })).toBeNull()
    expect(ourBankAccountProblem({ ...ok, accountNumber: "40702-8109" })).toEqual({ field: "accountNumber", problem: "account" })
  })

  it("checks what is written of the rest: SWIFT, the correspondent account, the bank's VÖEN, the currency", () => {
    expect(ourBankAccountProblem({ ...ok, swiftCode: "AIIB" })).toEqual({ field: "swiftCode", problem: "swift" })
    expect(ourBankAccountProblem({ ...ok, swiftCode: "AIIBAZ2XXXX" })).toBeNull()
    expect(ourBankAccountProblem({ ...ok, corrAccount: "AZ66AIIB38060000000000000003" })).toEqual({ field: "corrAccount", problem: "account" })
    expect(ourBankAccountProblem({ ...ok, corrAccount: "AZ66AIIB38060000000000000002" })).toBeNull()
    expect(ourBankAccountProblem({ ...ok, bankVoen: "99000036" })).toEqual({ field: "bankVoen", problem: "voen" })
    expect(ourBankAccountProblem({ ...ok, currency: "dollar" })).toEqual({ field: "currency", problem: "currency" })
    expect(ourBankAccountProblem({ ...ok, bankCode: "200-004" })).toEqual({ field: "bankCode", problem: "bankCode" })
  })

  it("two writings of one number are one account; the label names the bank, the number and the currency", () => {
    expect(sameAccount("AZ86 AIIB 0000 0000 0000 0000 0001", "az86aiib00000000000000000001")).toBe(true)
    expect(sameAccount(null, "AZ86")).toBe(false)
    expect(ourBankAccountLabel({ bankName: "Kapital Bank ASC", accountNumber: "AZ86AIIB00000000000000000001", currency: "USD" })).toBe("Kapital Bank ASC · AZ86AIIB00000000000000000001 · USD")
  })
})
