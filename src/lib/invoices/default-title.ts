import { formatDate, type DateInput } from "@/lib/format-date"
import { sheetLanguage, SHEET_WORDS } from "@/lib/invoices/sheet-words"

/**
 * What an invoice is called until a person names it — in the language of the document, because the client reads it.
 * «Invoice 23/12/2026» stood over an Azerbaijani invoice, and «Invoice INV-…» was the subject of its letter.
 */
export const invoiceWord = (documentLanguage: string | null | undefined) => SHEET_WORDS[sheetLanguage(documentLanguage)].invoice

export const defaultInvoiceTitle = (documentLanguage: string | null | undefined, on: DateInput) => {
  const language = sheetLanguage(documentLanguage)
  // en-GB: a day before the month, as everywhere in the country.
  return `${invoiceWord(language)} ${formatDate(on, language === "en" ? "en-GB" : language, { day: "2-digit", month: "2-digit", year: "numeric" })}`
}
