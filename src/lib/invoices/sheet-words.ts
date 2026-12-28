/**
 * The words of an invoice in the language of the document — the customer reads them. One set for the sheet on the screen
 * (src/components/invoices/invoice-sheet.tsx), the PDF (src/lib/invoice-pdf.ts) and the letter (letter.ts): until
 * 2026-12-28 the sheet and the file had their own, and the file called the same things otherwise.
 */
import { formatDate } from "@/lib/format-date"

export const SHEET_LANGUAGES = ["az", "ru", "en"] as const
export type SheetLanguage = (typeof SHEET_LANGUAGES)[number]

export const sheetLanguage = (value: unknown): SheetLanguage => (SHEET_LANGUAGES as readonly unknown[]).includes(value) ? (value as SheetLanguage) : "az"

const az = {
  invoice: "Hesab-faktura", to: "Kimə", pick: "Müştərini seçin", due: "Son ödəniş günü", date: "Tarix",
  service: "Xidmət və ya mal", count: "Say", price: "Qiymət", sum: "Cəmi", none: "Hələ sətir yoxdur", noName: "Adsız sətir",
  net: "ƏDV-siz", subtotal: "Cəmi", discount: "Endirim", vat: "ƏDV", noVat: "ƏDV tutulmur", pay: "Ödəniləcək", paid: "Ödənilib", left: "Qalıq",
  bank: "Bank rekvizitləri", bankCode: "Kod", corr: "Müxbir hesab", from: "Şirkətinizin adı", payByCard: "Kartla ödə", open: "Hesabı aç",
}
export type SheetWords = Record<keyof typeof az, string>

export const SHEET_WORDS: Record<SheetLanguage, SheetWords> = {
  az,
  ru: {
    invoice: "Счёт", to: "Кому", pick: "Выберите клиента", due: "Оплатить до", date: "Дата",
    service: "Услуга или товар", count: "Кол-во", price: "Цена", sum: "Сумма", none: "Строк пока нет", noName: "Без названия",
    net: "Без НДС", subtotal: "Итого", discount: "Скидка", vat: "НДС", noVat: "НДС не облагается", pay: "К оплате", paid: "Оплачено", left: "Осталось",
    bank: "Банковские реквизиты", bankCode: "Код", corr: "Корр. счёт", from: "Название вашей компании", payByCard: "Оплатить картой", open: "Открыть счёт",
  },
  en: {
    invoice: "Invoice", to: "Bill to", pick: "Choose the customer", due: "Pay by", date: "Date",
    service: "Service or goods", count: "Qty", price: "Price", sum: "Amount", none: "No lines yet", noName: "No name",
    net: "Without VAT", subtotal: "Subtotal", discount: "Discount", vat: "VAT", noVat: "No VAT", pay: "To pay", paid: "Paid", left: "Left to pay",
    bank: "Bank details", bankCode: "Code", corr: "Correspondent account", from: "Your company's name", payByCard: "Pay by card", open: "Open the invoice",
  },
}

/**
 * «12 yanvar 2027», «12 января 2027», «12 January 2027»: a day as the sheet, the PDF and the letter say it. Days of an
 * invoice are kept at midnight UTC. The Russian «г.» is left out: a sentence of the letter ends right after the day.
 */
export function sheetDay(value: unknown, language: string): string {
  if (!value) return "—"
  return formatDate(value as string | Date, language === "en" ? "en-GB" : language, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(/\s*г\.$/, "") || "—"
}

/** «2 360,00» and «2,360.00»: a sum without its currency, as the documents of the language write it. */
export function sheetMoney(value: unknown, language: string): string {
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount)) return "—"
  const [whole, cents] = Math.abs(amount).toFixed(2).split(".")
  return `${amount < 0 ? "-" : ""}${whole.replace(/\B(?=(\d{3})+$)/g, language === "en" ? "," : "\u00a0")}${language === "en" ? "." : ","}${cents}`
}
