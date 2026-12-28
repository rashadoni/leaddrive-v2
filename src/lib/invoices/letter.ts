/**
 * The letter an invoice goes with (owner 2026-12-28, docs/mockups/finance-settings, «Məktub»): one text of the company in
 * the language of the invoice, with four places the CRM fills for every customer. Until then it was four separate fields
 * with `{orgName}` typed by hand; what a company wrote in them is read as one text until it saves the new one.
 *
 * Pure: the settings page draws the same text the send puts into the letter.
 */
import { getCurrencySymbol } from "@/lib/currency"
import { formatDate } from "@/lib/format-date"
import { sheetHex, sheetLetter } from "@/lib/invoices/look"
import { sheetLanguage, SHEET_WORDS, type SheetLanguage } from "@/lib/invoices/sheet-words"

export const LETTER_FIELDS = ["company", "number", "sum", "due"] as const
export type LetterField = (typeof LETTER_FIELDS)[number]
export type LetterValues = Record<LetterField, string>
export const LETTER_MAX = 4000

export const READY_LETTER: Record<SheetLanguage, string> = {
  az: "Salam!\n\n{{company}} sizə {{number}} nömrəli hesabı göndərir. Məbləğ: {{sum}}, son ödəniş günü: {{due}}.\n\nSualınız olsa, bu məktuba cavab yazın.",
  ru: "Здравствуйте!\n\n{{company}} отправляет вам счёт {{number}}. Сумма: {{sum}}, оплатить до: {{due}}.\n\nЕсли есть вопросы, ответьте на это письмо.",
  en: "Hello!\n\n{{company}} is sending you invoice {{number}}. Amount: {{sum}}, due by: {{due}}.\n\nIf you have any questions, just reply to this email.",
}

const word = (value: unknown) => (typeof value === "string" ? value.trim() : "")

/** What the four fields of the older settings page said, as one text; null when the company wrote nothing there. */
function olderLetter(templates: unknown, language: SheetLanguage): string | null {
  const own = ((templates ?? {}) as Record<string, Record<string, unknown> | undefined>)[language]
  const parts = [own?.greeting, own?.body, own?.closing, own?.note].map(word)
  // A letter is its body: a greeting alone was never the whole of it.
  if (!parts[1]) return null
  return parts.filter(Boolean).join("\n\n")
    .replace(/\{total\}\s*\{currency\}/g, "{{sum}}").replace(/\{total\}/g, "{{sum}}").replace(/\s*\{currency\}/g, "")
    .replace(/\{orgName\}/g, "{{company}}").replace(/\{invoiceNumber\}/g, "{{number}}").replace(/\{dueDate\}/g, "{{due}}")
}

/** The company's text in a language, and whether it is its own or the ready one. */
export function letterOf(invoiceSettings: Record<string, unknown> | null | undefined, value: unknown): { text: string; own: boolean } {
  const language = sheetLanguage(value)
  const letters = (invoiceSettings?.letters ?? {}) as Record<string, unknown>
  // An empty text means «the ready one»: the company took its own back.
  if (typeof letters[language] === "string") return word(letters[language]) ? { text: word(letters[language]), own: true } : { text: READY_LETTER[language], own: false }
  const older = olderLetter(invoiceSettings?.emailTemplates, language)
  return older ? { text: older, own: true } : { text: READY_LETTER[language], own: false }
}

/** Places in a text that no field of ours fills: they would reach the customer as they are typed. */
export function unknownPlaces(text: string): string[] {
  return [...text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((match) => match[1]).filter((name) => !(LETTER_FIELDS as readonly string[]).includes(name))
}

export const fillLetter = (text: string, values: LetterValues) => text.replace(/\{\{\s*([a-z]+)\s*\}\}/g, (whole, name: string) => values[name as LetterField] ?? whole)

/** «2 360,00 ₼» and «12 yanvar 2027», as the letter says them. */
export function letterValues(language: SheetLanguage, facts: { company: string; number: string; amount: number; currency: string; dueDate: string | Date | null | undefined }): LetterValues {
  const [whole, part] = Math.abs(facts.amount || 0).toFixed(2).split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, language === "en" ? "," : "\u00a0")
  return {
    company: facts.company, number: facts.number,
    sum: `${facts.amount < 0 ? "−" : ""}${grouped}${language === "en" ? "." : ","}${part}\u00a0${getCurrencySymbol(facts.currency)}`,
    due: facts.dueDate ? formatDate(facts.dueDate, language === "en" ? "en-GB" : language, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "—",
  }
}

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const paragraph = (value: string, style = "") => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;${style}">${escape(value).replace(/\n/g, "<br>")}</p>`

export function letterSubject(language: SheetLanguage, number: string, company: string): string {
  return language === "ru" ? `${number} — Счёт от ${company}` : language === "en" ? `${number} — Invoice from ${company}` : `${number} — ${company} hesab-fakturası`
}

export interface LetterInput {
  language: SheetLanguage
  company: string
  number: string
  /** The text with its places already filled. */
  text: string
  /** What the person added for this customer alone. */
  message?: string
  color: unknown
  /** An address a mail program may open; without it the letter of the company's name stands there. */
  logoUrl?: string
  /** The page of the invoice: with a card payment when it can be paid so. */
  link?: { url: string; pays: boolean }
}

export function letterHtml(input: LetterInput): string {
  const w = SHEET_WORDS[input.language]
  const color = sheetHex(input.color)
  const [first, ...rest] = input.text.trim().split(/\n{2,}/)
  const message = input.message?.trim() ? paragraph(input.message.trim(), `padding:12px 16px;background:#f7f4f1;border-radius:10px;`) : ""
  const mark = input.logoUrl
    ? `<img src="${escape(input.logoUrl)}" alt="" height="44" style="display:block;height:44px;max-width:140px;object-fit:contain;border:0;">`
    : `<div style="width:44px;height:44px;border-radius:12px;background:${color};color:#ffffff;font-size:20px;line-height:44px;font-weight:700;text-align:center;">${escape(sheetLetter(input.company))}</div>`
  return `
<div lang="${input.language}" style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;color:#1f1a16;background:#ffffff;border:1px solid #e7e2dd;border-radius:14px;">
  <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-bottom:1px solid #e7e2dd;"><tr>
    <td style="padding:16px 0 16px 22px;width:1px;">${mark}</td>
    <td style="padding:16px 22px 16px 14px;"><strong style="font-size:15px;">${escape(input.company)}</strong><br><span style="font-size:13px;color:#6b625b;">${w.invoice} ${escape(input.number)}</span></td>
  </tr></table>
  <div style="padding:22px 22px 10px;">
    ${rest.length ? `${paragraph(first)}${message}${rest.map((one) => paragraph(one)).join("")}` : `${paragraph(first)}${message}`}
    ${input.link ? `<p style="margin:6px 0 18px;"><a href="${escape(input.link.url)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:12px 22px;border-radius:11px;">${input.link.pays ? w.payByCard : w.open}</a></p>` : ""}
  </div>
</div>`
}
