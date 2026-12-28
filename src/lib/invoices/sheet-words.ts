/**
 * The words of an invoice in the language of the document — the customer reads them. One set for the sheet on the screen
 * (src/components/invoices/invoice-sheet.tsx), the PDF (src/lib/invoice-pdf.ts) and the letter (letter.ts): until
 * 2026-12-28 the sheet and the file had their own, and the file called the same things otherwise.
 */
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
