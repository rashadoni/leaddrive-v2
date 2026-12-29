/**
 * «Yeni qiymət»: the letter a customer gets when the company raises the price of an invoice that writes itself (owner
 * 2026-12-28, docs/mockups/invoice-monthly). What it is for, what it was, what it will be and from which day — in the
 * language of the company. The screen shows this very text before anything is sent.
 */
import { getCurrencySymbol } from "@/lib/currency"
import { letterHtml } from "@/lib/invoices/letter"
import { sheetDay, sheetLanguage, sheetMoney, type SheetLanguage } from "@/lib/invoices/sheet-words"

export interface PriceNews { company: string; what: string; from: string; before: number; after: number; currency: string }

const WORDS: Record<SheetLanguage, { about: string; subject: (company: string) => string; text: (news: PriceNews, sum: (amount: number) => string, day: string) => string }> = {
  az: {
    about: "Yeni qiymət", subject: (company) => `Yeni qiymət — ${company}`,
    text: (news, sum, day) => `Salam!\n\n«${news.what}» üzrə hesabın məbləği dəyişir. Yeni məbləğ: ${sum(news.after)}. İndiyə qədər: ${sum(news.before)}.\nQüvvəyə minir: ${day}.\n\nSualınız olsa, bu məktuba cavab yazın.`,
  },
  ru: {
    about: "Новая цена", subject: (company) => `Новая цена — ${company}`,
    text: (news, sum, day) => `Здравствуйте!\n\nМеняется сумма счёта за «${news.what}». Новая сумма: ${sum(news.after)}. До сих пор было: ${sum(news.before)}.\nДействует с ${day}.\n\nЕсли есть вопросы, ответьте на это письмо.`,
  },
  en: {
    about: "New price", subject: (company) => `New price — ${company}`,
    text: (news, sum, day) => `Hello!\n\nThe amount of the invoice for “${news.what}” is changing. New amount: ${sum(news.after)}. Until now it was: ${sum(news.before)}.\nIn force from ${day}.\n\nIf you have any questions, just reply to this email.`,
  },
}

export function priceLetter(news: PriceNews, language: unknown, look: { color: unknown; logoUrl?: string }): { subject: string; text: string; html: string } {
  const own = sheetLanguage(language)
  const words = WORDS[own]
  const text = words.text(news, (amount) => `${sheetMoney(amount, own)}\u00a0${getCurrencySymbol(news.currency)}`, sheetDay(`${news.from}T00:00:00.000Z`, own))
  return { subject: words.subject(news.company), text, html: letterHtml({ language: own, company: news.company, number: "", about: words.about, text, ...look }) }
}
