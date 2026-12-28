/**
 * What a person changes on the invoice of «Maliyyə parametrləri» (docs/mockups/finance-settings): the facts the sheet is
 * drawn from, under the names they are saved with (PUT /api/v1/settings/invoice). Pure: the sheet shows a change before it
 * is saved by laying it over the facts, and the same change is what goes to the server.
 */
import type { SheetPlace } from "@/components/invoices/invoice-sheet"
import type { ReadField, ReadValues } from "@/lib/clm/requisites-read"
import type { FinanceSettingsData } from "@/lib/finance/settings-screen"
import { getPaymentTermsDays } from "@/lib/invoice-calculations"
import { sheetHex, type SheetColor } from "@/lib/invoices/look"
import type { InvoiceSeller } from "@/lib/invoices/screen-data"

export interface InvoiceFacts {
  companyVoen: string; companyName: string; companyAddress: string; companyPhone: string; companyEmail: string; companyLogoUrl: string
  accentColor: SheetColor
  bankAccount: string; bankName: string; bankCode: string; bankSwift: string; bankVoen: string; bankCorrAccount: string
  /** null — nobody has said whether the company pays VAT. */
  payer: boolean | null
  defaultCurrency: string; defaultPaymentTerms: string; numberPrefix: string
  signerName: string; signerTitle: string; signerSignatureUrl: string; companyStampUrl: string
  actSignerName: string; actSignerTitle: string; actSignerSignatureUrl: string
  footerNote: string; termsAndConditions: string
}
export type FactChange = Partial<InvoiceFacts>

export function factsOf({ invoice }: FinanceSettingsData): InvoiceFacts {
  const { seller, pictures, act } = invoice
  return {
    companyVoen: seller.voen, companyName: seller.name, companyAddress: seller.address, companyPhone: seller.phone, companyEmail: seller.email, companyLogoUrl: seller.logo, accentColor: invoice.color,
    bankAccount: seller.account, bankName: seller.bank, bankCode: seller.bankCode, bankSwift: seller.bankSwift, bankVoen: seller.bankVoen, bankCorrAccount: seller.bankCorr,
    payer: invoice.vat.payer, defaultCurrency: invoice.currency, defaultPaymentTerms: invoice.terms, numberPrefix: invoice.prefix,
    signerName: seller.signer, signerTitle: seller.signerTitle, signerSignatureUrl: pictures.signature, companyStampUrl: pictures.stamp,
    actSignerName: act.name, actSignerTitle: act.title, actSignerSignatureUrl: pictures.actSignature,
    footerNote: seller.footer, termsAndConditions: seller.terms,
  }
}

export const sellerOfFacts = (facts: InvoiceFacts): InvoiceSeller => ({
  name: facts.companyName.trim(), voen: facts.companyVoen.trim(), address: facts.companyAddress.trim(), phone: facts.companyPhone.trim(), email: facts.companyEmail.trim(),
  bank: facts.bankName.trim(), account: facts.bankAccount.trim(), bankCode: facts.bankCode.trim(), bankSwift: facts.bankSwift.trim(), bankVoen: facts.bankVoen.trim(), bankCorr: facts.bankCorrAccount.trim(),
  signer: facts.signerName.trim(), signerTitle: facts.signerTitle.trim(), logo: facts.companyLogoUrl, color: sheetHex(facts.accentColor), terms: facts.termsAndConditions.trim(), footer: facts.footerNote.trim(),
})

/** What of a change is really a change: a word typed and taken back is not. */
export function realChange(facts: InvoiceFacts, change: FactChange): FactChange {
  return Object.fromEntries(Object.entries(change).filter(([key, value]) => (typeof value === "string" ? value.trim() : value) !== facts[key as keyof InvoiceFacts])) as FactChange
}

/** The change under the server's names. `regime` — the answer the setup helper keeps beside the rate. */
export function bodyOf(change: FactChange, vat: FinanceSettingsData["invoice"]["vat"]): Record<string, unknown> {
  const { payer, ...fields } = change
  const body: Record<string, unknown> = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]))
  if (typeof body.bankAccount === "string") body.bankAccount = body.bankAccount.replace(/\s+/g, "")
  if (payer === true) Object.assign(body, { taxRegime: "vat", defaultTaxRate: (vat.rate || 18) / 100 })
  // A company on the simplified tax stays on it: it pays no VAT either.
  if (payer === false) Object.assign(body, { taxRegime: vat.regime === "simplified" ? "simplified" : "no_vat", defaultTaxRate: 0 })
  return body
}

/** In per cent; null — the sheet has no VAT. Nobody answered — as a new invoice is today, without it. */
export const vatOf = (facts: InvoiceFacts, vat: FinanceSettingsData["invoice"]["vat"]) => (facts.payer ? vat.rate || 18 : null)

export const DUE_CHOICES = ["due_on_receipt", "net15", "net30", "net45", "net60"] as const
export const daysOf = (terms: string) => getPaymentTermsDays(terms)

/** Which places wait for the company: what is asked of it first. */
export function waits(facts: InvoiceFacts, hasStamp: boolean): Partial<Record<SheetPlace, boolean>> {
  return {
    company: !facts.companyName.trim() || !facts.companyVoen.trim(), bank: !facts.bankAccount.trim(), vat: facts.payer === null,
    sign: !facts.signerName.trim() || !(facts.companyStampUrl || hasStamp),
  }
}

const READ: Record<ReadField, keyof InvoiceFacts> = {
  name: "companyName", voen: "companyVoen", address: "companyAddress", director: "signerName", phone: "companyPhone", email: "companyEmail",
  bankName: "bankName", bankCode: "bankCode", bankSwift: "bankSwift", bankAccount: "bankAccount", bankVoen: "bankVoen", bankCorrAccount: "bankCorrAccount",
}
export const BANK_FIELDS: readonly ReadField[] = ["bankName", "bankAccount", "bankCode", "bankSwift", "bankVoen", "bankCorrAccount"]
export const readNow = (facts: InvoiceFacts): Partial<Record<ReadField, string>> => Object.fromEntries(Object.entries(READ).map(([field, key]) => [field, String(facts[key] ?? "")]))
export const takenFromFile = (values: ReadValues): FactChange => Object.fromEntries(Object.entries(values).flatMap(([field, value]) => (value ? [[READ[field as ReadField], value]] : [])))
