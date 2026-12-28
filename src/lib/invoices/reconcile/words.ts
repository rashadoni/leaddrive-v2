/**
 * The act of reconciliation in the customer's own language: one set of words for the sheet on the card
 * (src/components/invoices/reconcile/act-sheet.tsx), the file (act-pdf.ts) and the letter. Pure.
 *
 * Names of companies stand after a colon, never inside a sentence: no case can be put on a name one does not know.
 */
import { getCurrencySymbol } from "@/lib/currency"
import { letterHtml } from "@/lib/invoices/letter"
import type { Move, Period, Statement } from "@/lib/invoices/reconcile/rules"
import { sheetDay, sheetMoney, type SheetLanguage } from "@/lib/invoices/sheet-words"

interface Words {
  title: string; parties: string; date: string; document: string; charged: string; paid: string; opening: string; turnover: string; none: string
  invoice: string; payment: string; advance: string
  even: (day: string) => string; owes: (day: string, sum: string) => string; debtor: string
  agreed: string; sign: string; boss: string; file: string
}
export const ACT_WORDS: Record<SheetLanguage, Words> = {
  az: {
    title: "Üzləşmə aktı", parties: "Tərəflər", date: "Tarix", document: "Sənəd", charged: "Yazılıb", paid: "Ödənilib", opening: "Əvvəlki qalıq", turnover: "Dövr üzrə", none: "Bu dövrdə hesab və ödəniş olmayıb",
    invoice: "Hesab", payment: "Ödəniş", advance: "Avans",
    even: (day) => `${day}: tərəflərin bir-birinə borcu yoxdur.`, owes: (day, sum) => `${day}: borc ${sum}.`, debtor: "Borclu tərəf",
    agreed: "Müştəri linkdə razılaşıb", sign: "İmza, möhür", boss: "Direktor", file: "uzlesme-akti",
  },
  ru: {
    title: "Акт сверки", parties: "Стороны", date: "Дата", document: "Документ", charged: "Начислено", paid: "Оплачено", opening: "Остаток на начало", turnover: "За период", none: "Счетов и оплат за этот период не было",
    invoice: "Счёт", payment: "Оплата", advance: "Аванс",
    even: (day) => `${day}: долга между сторонами нет.`, owes: (day, sum) => `${day}: долг ${sum}.`, debtor: "Должник",
    agreed: "Клиент согласился по ссылке", sign: "Подпись, печать", boss: "Директор", file: "akt-sverki",
  },
  en: {
    title: "Statement of account", parties: "Parties", date: "Date", document: "Document", charged: "Invoiced", paid: "Paid", opening: "Balance brought forward", turnover: "For the period", none: "No invoices or payments in this period",
    invoice: "Invoice", payment: "Payment", advance: "Advance",
    even: (day) => `${day}: neither side owes the other.`, owes: (day, sum) => `${day}: owed ${sum}.`, debtor: "Owed by",
    agreed: "The customer agreed by the link", sign: "Signature, stamp", boss: "Director", file: "statement-of-account",
  },
}

export const actSum = (amount: number, currency: string, language: SheetLanguage): string => `${sheetMoney(amount, language)}\u00a0${getCurrencySymbol(currency)}`
/** «1 yanvar – 28 dekabr 2026»: the year of the first day is said only when it is another. */
export function actPeriod({ from, to }: Pick<Period, "from" | "to">, language: SheetLanguage): string {
  const first = sheetDay(from, language), last = sheetDay(to, language)
  return `${from.slice(0, 4) === to.slice(0, 4) ? first.replace(/\s*\d{4}$/, "") : first} – ${last}`
}
export function moveName(move: Pick<Move, "kind" | "number">, language: SheetLanguage): string {
  const w = ACT_WORDS[language]
  return move.kind === "advance" ? w.advance : `${w[move.kind]}${move.number ? `${move.kind === "payment" ? "," : ""} ${move.number}` : ""}`
}
/** What the act comes to, in two parts: the sum of the day, and who owes it. `code` — for the file: its letters have no «₼». */
export function actResult(statement: Pick<Statement, "to" | "closing">, sides: { company: string; customer: string }, currency: string, language: SheetLanguage, code = false): { text: string; debtor: string | null } {
  const w = ACT_WORDS[language], day = sheetDay(statement.to, language)
  if (statement.closing === 0) return { text: w.even(day), debtor: null }
  const sum = Math.abs(statement.closing)
  return { text: w.owes(day, code ? `${sheetMoney(sum, language)}\u00a0${currency}` : actSum(sum, currency, language)), debtor: `${w.debtor}: ${statement.closing > 0 ? sides.customer : sides.company}` }
}

// ─── The letters ─────────────────────────────────────────────────────────────

export type ActLetterKind = "act" | "reminder"
interface LetterWords { act: (company: string) => string; reminder: (company: string) => string; hello: string; again: string; owes: (day: string, sum: string) => string; owed: (day: string, sum: string) => string; even: (day: string) => string; ask: string; open: string; reply: (company: string) => string; yours: string }
const LETTERS: Record<SheetLanguage, LetterWords> = {
  az: {
    act: (company) => `Üzləşmə aktı — ${company}`, reminder: (company) => `Xatırlatma: üzləşmə aktı — ${company}`, hello: "Salam!", again: "Üzləşmə aktına hələ cavab almamışıq.",
    owes: (day, sum) => `Bizim hesabımızca ${day} tarixinə borcunuz: ${sum}.`, owed: (day, sum) => `Bizim hesabımızca ${day} tarixinə sizə borcumuz: ${sum}.`, even: (day) => `Bizim hesabımızca ${day} tarixinə borcunuz yoxdur.`,
    ask: "Aktı açın: hesablar və ödənişlər orada sətir-sətir yazılıb. Bir düymə ilə cavab verin: hər şey düzdür və ya uyğun gəlmir. Qeydiyyat lazım deyil.", open: "Aktı aç və cavab ver",
    reply: (company) => `Üzləşmə aktı üzrə cavab — ${company}`, yours: "Sizin cavabınız",
  },
  ru: {
    act: (company) => `Акт сверки — ${company}`, reminder: (company) => `Напоминание: акт сверки — ${company}`, hello: "Здравствуйте!", again: "Мы ещё не получили ваш ответ на акт сверки.",
    owes: (day, sum) => `По нашим данным, на ${day} ваш долг: ${sum}.`, owed: (day, sum) => `По нашим данным, на ${day} мы должны вам: ${sum}.`, even: (day) => `По нашим данным, на ${day} долга за вами нет.`,
    ask: "Откройте акт: счета и оплаты стоят там построчно. Ответьте одной кнопкой: всё верно или не сходится. Регистрация не нужна.", open: "Открыть акт и ответить",
    reply: (company) => `Ответ по акту сверки — ${company}`, yours: "Ваш ответ",
  },
  en: {
    act: (company) => `Statement of account — ${company}`, reminder: (company) => `Reminder: statement of account — ${company}`, hello: "Hello!", again: "We have not had your answer to our statement of account yet.",
    owes: (day, sum) => `By our books, as of ${day} you owe us: ${sum}.`, owed: (day, sum) => `By our books, as of ${day} we owe you: ${sum}.`, even: (day) => `By our books, as of ${day} you owe us nothing.`,
    ask: "Open the statement: every invoice and payment is listed there. Answer with one button: everything is right, or it does not match. No sign-up is needed.", open: "Open and answer",
    reply: (company) => `An answer about the statement of account — ${company}`, yours: "Your answer",
  },
}

export interface ActLetterFacts { company: string; closing: number; to: string; currency: string; url: string }
export interface LetterLook { color: unknown; logoUrl?: string }

export function actLetter(kind: ActLetterKind, facts: ActLetterFacts, language: SheetLanguage, look: LetterLook): { subject: string; text: string; html: string } {
  const w = LETTERS[language], day = sheetDay(facts.to, language), sum = actSum(Math.abs(facts.closing), facts.currency, language)
  const text = [w.hello, ...(kind === "reminder" ? [w.again] : []), facts.closing === 0 ? w.even(day) : facts.closing > 0 ? w.owes(day, sum) : w.owed(day, sum), w.ask].join("\n\n")
  return { subject: w[kind](facts.company), text, html: letterHtml({ language, company: facts.company, number: "", about: ACT_WORDS[language].title, text, link: { url: facts.url, pays: false, label: w.open }, ...look }) }
}

/** The company's own words about what did not match; what the customer said stands above them. */
export function actReplyLetter(facts: { company: string; text: string; said: string | null; url: string }, language: SheetLanguage, look: LetterLook): { subject: string; html: string } {
  const w = LETTERS[language]
  return { subject: w.reply(facts.company), html: letterHtml({ language, company: facts.company, number: "", about: ACT_WORDS[language].title, text: [w.hello, facts.text].join("\n\n"), ...(facts.said ? { message: `${w.yours}: ${facts.said}` } : {}), link: { url: facts.url, pays: false, label: ACT_WORDS[language].title }, ...look }) }
}

/** What the customer answered, in the words of the page. */
export function answerWords(answer: { kind: string; amount: number; invoice: string | null }, currency: string, language: SheetLanguage): string {
  const sum = actSum(Math.abs(answer.amount), currency, language)
  if (answer.kind === "payment") return { az: `ödənişimiz görünmür, ${sum}`, ru: `нет нашей оплаты, ${sum}`, en: `our payment is missing, ${sum}` }[language]
  if (answer.kind === "invoice") return { az: `bu hesab bizim deyil: ${answer.invoice}, ${sum}`, ru: `это не наш счёт: ${answer.invoice}, ${sum}`, en: `this invoice is not ours: ${answer.invoice}, ${sum}` }[language]
  return { az: `bizdə qalıq ${sum}`, ru: `у нас остаток ${sum}`, en: `our balance is ${sum}` }[language]
}
