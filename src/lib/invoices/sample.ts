/**
 * The invoice «Maliyyə parametrləri» shows and its trial letter carries: an invented customer, the company's own number,
 * terms, VAT and currency. Pure — the page and the letter are about the same invoice.
 */
import { getPaymentTermsDays } from "@/lib/invoice-calculations"
import type { SheetLanguage } from "@/lib/invoices/sheet-words"

const CUSTOMER = { az: "«Sahil Kafe» MMC", ru: "«Sahil Kafe» MMC", en: "Sahil Cafe LLC" } as const
const LINES: Record<SheetLanguage, [string, string]> = {
  az: ["Avadanlığa texniki xidmət", "Proqramın quraşdırılması"],
  ru: ["Техобслуживание оборудования", "Установка программы"],
  en: ["Equipment maintenance", "Software setup"],
}

export interface SampleFacts { number: string; terms: string; currency: string; /** In per cent; null — without VAT. */ vat: number | null; today: string }

export function sampleInvoice(language: SheetLanguage, { number, terms, currency, vat, today }: SampleFacts) {
  const lines = [
    { name: LINES[language][0], quantity: 2, unitPrice: 400, total: 800 },
    { name: LINES[language][1], quantity: 1, unitPrice: 1200, total: 1200 },
  ]
  const subtotal = 2000
  const tax = vat === null ? 0 : Math.round(subtotal * vat) / 100
  const due = new Date(`${today}T00:00:00.000Z`)
  due.setUTCDate(due.getUTCDate() + getPaymentTermsDays(terms))
  return { number, language, customer: CUSTOMER[language], customerVoen: "1402558811", issueDate: today, dueDate: due.toISOString().slice(0, 10), currency, lines, subtotal, discount: 0, vat, tax, total: subtotal + tax }
}
