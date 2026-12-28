/**
 * What a customer reads when the CRM itself reminds of an invoice in WhatsApp (owner 2026-12-28,
 * docs/mockups/whatsapp-reminders — «Давай, строй»). Two messages, before the due day and after it, each in the three
 * languages of a document. A company cannot change them: a plain statement about the customer's own invoice is what Meta
 * bills as «utility», and one added sentence about an offer makes it «marketing», four times as dear.
 *
 * Meta's rules the wording keeps: a body neither starts nor ends with a value, a value is one line, the button's address
 * ends with its value. Pure: the settings page and the card show the very sentence that goes.
 */
import { dayWords, moneyWords, type ReminderFacts, type ReminderLocale } from "@/lib/invoices/reminder-words"

export const REMINDER_LOCALES: readonly ReminderLocale[] = ["az", "ru", "en"]
export type TextKind = "before" | "late"
export const TEXT_KINDS: readonly TextKind[] = ["before", "late"]
export const TEXT_NAMES: Record<TextKind, string> = { before: "ld_invoice_reminder_due", late: "ld_invoice_reminder_late" }

const WORDS: Record<ReminderLocale, { before: string; late: string; footer: string; button: string }> = {
  az: {
    before: "Salam! {{1}} xatırladır: {{2}} nömrəli hesab üzrə {{3}} ödənişin son günü {{4}}. Hesabı aşağıdakı düymə ilə aça bilərsiniz.",
    late: "Salam! {{1}} xatırladır: {{2}} nömrəli hesab üzrə {{3}} qalıb, son ödəniş günü {{4}} idi. Artıq ödəmisinizsə, bu mesajı nəzərə almayın.",
    footer: "Almaq istəmirsinizsə, STOP yazın", button: "Hesabı aç",
  },
  ru: {
    before: "Здравствуйте! {{1}} напоминает: по счёту {{2}} нужно оплатить {{3}} до {{4}}. Счёт откроется по кнопке ниже.",
    late: "Здравствуйте! {{1}} напоминает: по счёту {{2}} осталось оплатить {{3}}, срок был {{4}}. Если вы уже оплатили, не обращайте внимания на это сообщение.",
    footer: "Чтобы не получать, напишите STOP", button: "Открыть счёт",
  },
  en: {
    before: "Hello! A reminder from {{1}}: {{3}} is due on invoice {{2}} by {{4}}. The button below opens the invoice.",
    late: "Hello! A reminder from {{1}}: {{3}} is still to be paid on invoice {{2}}, it was due on {{4}}. If you have already paid, please ignore this message.",
    footer: "Reply STOP to unsubscribe", button: "Open the invoice",
  },
}
export const textFooter = (locale: ReminderLocale) => WORDS[locale].footer
export const textButton = (locale: ReminderLocale) => WORDS[locale].button
export const textBody = (kind: TextKind, locale: ReminderLocale) => WORDS[locale][kind]

/** Before the due day and on it — one text; after it — the other. Without a due day neither says the truth: a letter goes. */
export const kindOf = (facts: Pick<ReminderFacts, "dueDate" | "late">): TextKind | null => (!facts.dueDate ? null : facts.late ? "late" : "before")

/** A value as Meta takes it: one line, no runs of spaces. */
const oneLine = (text: string, max = 120) => text.replace(/[\s\u00a0]+/g, " ").trim().slice(0, max)

export function textValues(company: string, facts: ReminderFacts, locale: ReminderLocale): string[] {
  return [oneLine(company), oneLine(facts.number, 60), oneLine(moneyWords(facts.balance, facts.currency)), oneLine(facts.dueDate ? dayWords(facts.dueDate, locale) : "")]
}

/** The sentence with its values in — for the screen, and for the conversation, where people read what the customer read. */
export function reminderSentence(company: string, facts: ReminderFacts, locale: ReminderLocale): string {
  const values = textValues(company, facts, locale)
  return textBody(kindOf(facts) ?? "before", locale).replace(/\{\{(\d)\}\}/g, (_, place: string) => values[Number(place) - 1] ?? "")
}

/** The text as Meta's «create» call takes it. `origin` — the address the button opens the invoice at. */
export function textDefinition(kind: TextKind, locale: ReminderLocale, origin: string) {
  const sample: ReminderFacts = { number: "INV-2026-00131", balance: 2360, currency: "AZN", dueDate: "2026-12-16", late: kind === "late" }
  const address = `${origin}/portal/invoice/go?lang=${locale}&t=`
  return {
    name: TEXT_NAMES[kind], language: locale, category: "UTILITY",
    components: [
      { type: "BODY", text: textBody(kind, locale), example: { body_text: [textValues("Nümunə Servis MMC", sample, locale)] } },
      { type: "FOOTER", text: textFooter(locale) },
      { type: "BUTTONS", buttons: [{ type: "URL", text: textButton(locale), url: `${address}{{1}}`, example: [`${address}sample`] }] },
    ],
  }
}
