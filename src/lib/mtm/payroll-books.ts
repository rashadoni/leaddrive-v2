/**
 * An approved month of pay as the lines of the books (owner 2026-12-27, mock-up docs/mockups/payroll-to-accounting — «файл
 * для 1С»): whose expense it is, what the company owes to people and to the state. Pure: the screen, the file and the test
 * count with this.
 *
 * - **The account of the expense follows what a unit does**: it sells, it makes, or it runs the company. Asked once per unit.
 * - **Every account may be changed by the accountant**: the ones here are of the chart of accounts, nobody's word that this
 *   company keeps its books so.
 * - **The balance on the pay account is what is still to be handed out**: the pay and what was given before it (the advance).
 *   Money paid is not written here: that is the bank's document.
 * - Names and salaries are not in the lines. A sheet by person is made only when it is asked for.
 */
import type { PayrollAnswers, PayrollResult } from "@/lib/mtm/payroll"

export const UNIT_KINDS = ["sales", "making", "office"] as const
export type UnitKind = (typeof UNIT_KINDS)[number]
export const DEFAULT_ACCOUNTS = {
  salesPay: "711.02", salesInsurance: "711.03", makingPay: "202.02", makingInsurance: "202.03", officePay: "721.04", officeInsurance: "721.03",
  people: "533.01", incomeTax: "521.01", social: "522.01", unemploymentPeople: "522.03", unemploymentCompany: "522.04", medicalPeople: "522.05", medicalCompany: "522.06", held: "522.07",
} as const
export type AccountKey = keyof typeof DEFAULT_ACCOUNTS
export const ACCOUNT_KEYS = Object.keys(DEFAULT_ACCOUNTS) as AccountKey[]
export type BookAccounts = Record<AccountKey, string>
export interface PayrollBooksSetting { units: Record<string, UnitKind>; accounts: BookAccounts }
/** A unit without a name — people whose card names none — is kept under the empty key. */
export const unitKey = (unit: string | null) => unit?.trim() ?? ""
export const isAccount = (value: unknown): value is string => typeof value === "string" && /^\d{3}(\.\d{1,3}){0,3}$/.test(value)

export function readBooksSetting(value: unknown): PayrollBooksSetting {
  const raw = (value && typeof value === "object" ? value : {}) as { units?: unknown; accounts?: unknown }
  const units = Object.fromEntries(Object.entries((raw.units && typeof raw.units === "object" ? raw.units : {}) as Record<string, unknown>).filter((one): one is [string, UnitKind] => UNIT_KINDS.includes(one[1] as UnitKind)))
  const typed = (raw.accounts && typeof raw.accounts === "object" ? raw.accounts : {}) as Record<string, unknown>
  return { units, accounts: Object.fromEntries(ACCOUNT_KEYS.map((key) => [key, isAccount(typed[key]) ? typed[key] : DEFAULT_ACCOUNTS[key]])) as BookAccounts }
}

export type BookLineKey = "pay" | "socialCompany" | "unemploymentCompany" | "medicalCompany" | "incomeTax" | "socialPeople" | "unemploymentPeople" | "medicalPeople" | "held"
export interface BookLine { key: BookLineKey; debit: string; credit: string; cents: number; currency: string; /** null — the line is not of one unit. */ unit: string | null; named: boolean }
export interface BookSlip { currency: string; person: { name: string; unit: string | null }; result: PayrollResult; answers: PayrollAnswers }
export interface BookTotals { currency: string; expense: number; people: number; state: number; held: number; turnover: number }
export interface PayrollBook { lines: BookLine[]; totals: BookTotals[]; /** Somebody's part of the company is counted by the accountant: it is not in the lines. */ companyUnknown: number }

/** What one slip carries, with the differences of earlier months paid in it. */
export function slipSums({ result, answers }: Pick<BookSlip, "result" | "answers">) {
  const taxes = (key: "incomeTax" | "social" | "unemployment" | "medical") => result.lines.reduce((sum, line) => sum + (line.section === "withheld" && line.key === key ? line.cents : 0), 0) + (answers.adjust ?? []).reduce((sum, one) => sum + one[key], 0)
  const company = (key: "social" | "unemployment" | "medical") => (result.employer?.[key] ?? 0) + (answers.adjust ?? []).reduce((sum, one) => sum + one.employer[key], 0)
  return {
    gross: result.gross + (answers.adjust ?? []).reduce((sum, one) => sum + one.gross, 0), incomeTax: taxes("incomeTax"), socialPeople: taxes("social"), unemploymentPeople: taxes("unemployment"), medicalPeople: taxes("medical"),
    held: result.held, given: result.given, pay: result.pay, socialCompany: company("social"), unemploymentCompany: company("unemployment"), medicalCompany: company("medical"),
  }
}

/** The units nobody has said about yet; their lines have no account. */
export const unknownUnits = (slips: readonly BookSlip[], setting: PayrollBooksSetting) => [...new Set(slips.map((slip) => unitKey(slip.person.unit)))].filter((unit) => !setting.units[unit]).sort((a, b) => a.localeCompare(b, "az"))

export function payrollBook(slips: readonly BookSlip[], setting: PayrollBooksSetting): PayrollBook {
  const lines: BookLine[] = [], totals: BookTotals[] = [], { accounts } = setting
  for (const currency of [...new Set(slips.map((slip) => slip.currency))].sort()) {
    const own = slips.filter((slip) => slip.currency === currency).map((slip) => ({ unit: unitKey(slip.person.unit), sums: slipSums(slip) }))
    const put = (key: BookLineKey, debit: string, credit: string, cents: number, unit: string | null = null) => { if (cents) lines.push({ key, debit, credit, cents, currency, unit, named: unit !== null }) }
    const of = (key: keyof ReturnType<typeof slipSums>, unit?: string) => own.reduce((sum, one) => sum + (unit === undefined || one.unit === unit ? one.sums[key] : 0), 0)
    for (const unit of [...new Set(own.map((one) => one.unit))].sort((a, b) => a.localeCompare(b, "az"))) {
      const kind = setting.units[unit]
      if (!kind) throw new Error("PAYROLL_BOOKS_UNIT")
      put("pay", accounts[`${kind}Pay`], accounts.people, of("gross", unit), unit)
      put("socialCompany", accounts[`${kind}Insurance`], accounts.social, of("socialCompany", unit), unit)
      put("unemploymentCompany", accounts[`${kind}Insurance`], accounts.unemploymentCompany, of("unemploymentCompany", unit), unit)
      put("medicalCompany", accounts[`${kind}Insurance`], accounts.medicalCompany, of("medicalCompany", unit), unit)
    }
    put("incomeTax", accounts.people, accounts.incomeTax, of("incomeTax")); put("socialPeople", accounts.people, accounts.social, of("socialPeople"))
    put("unemploymentPeople", accounts.people, accounts.unemploymentPeople, of("unemploymentPeople")); put("medicalPeople", accounts.people, accounts.medicalPeople, of("medicalPeople"))
    put("held", accounts.people, accounts.held, of("held"))
    const company = of("socialCompany") + of("unemploymentCompany") + of("medicalCompany")
    totals.push({
      currency, expense: of("gross") + company, people: of("pay") + of("given"), state: company + of("incomeTax") + of("socialPeople") + of("unemploymentPeople") + of("medicalPeople"), held: of("held"),
      turnover: lines.reduce((sum, line) => sum + (line.currency === currency ? line.cents : 0), 0),
    })
  }
  return { lines, totals, companyUnknown: slips.filter((slip) => slip.result.employer === null).length }
}
