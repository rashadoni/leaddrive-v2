import { formatDate, type DateInput } from "@/lib/format-date"

const WORD: Record<string, string> = { az: "Hesab-faktura", ru: "Счёт", en: "Invoice" }

/**
 * What an invoice is called until a person names it — in the language of the document, because the client reads it.
 * «Invoice 23/12/2026» stood over an Azerbaijani invoice, and «Invoice INV-…» was the subject of its letter.
 */
export const invoiceWord = (documentLanguage: string | null | undefined) => WORD[documentLanguage ?? "az"] ?? WORD.az

export const defaultInvoiceTitle = (documentLanguage: string | null | undefined, on: DateInput) => {
  const language = documentLanguage && WORD[documentLanguage] ? documentLanguage : "az"
  // en-GB: a day before the month, as everywhere in the country.
  return `${invoiceWord(language)} ${formatDate(on, language === "en" ? "en-GB" : language, { day: "2-digit", month: "2-digit", year: "numeric" })}`
}
