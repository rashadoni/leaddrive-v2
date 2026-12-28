/**
 * The words of a reminder of an unpaid invoice, in the language of the document. The person who presses «Xatırlat» sees
 * this text and may change it; the plan of the invoice sends it as it is. Pure, so the screen shows what the letter says.
 */
export type ReminderLocale = "az" | "ru" | "en"
export const reminderLocale = (language: string | null | undefined): ReminderLocale => (language === "ru" || language === "en" ? language : "az")

const MONTHS: Record<ReminderLocale, string[]> = {
  az: ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"],
  ru: ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
}
/** «16 dekabr»: a due day is a calendar day, so it is read off the text and never through a time zone. */
export const dayWords = (day: string, locale: ReminderLocale) => `${Number(day.slice(8, 10))} ${MONTHS[locale][Number(day.slice(5, 7)) - 1]}`
export const moneyWords = (amount: number, currency: string) => {
  const [whole, part] = amount.toFixed(2).split(".")
  return `${whole.replace(/\B(?=(\d{3})+$)/g, " ")},${part} ${currency}`
}

export interface ReminderFacts { number: string; balance: number; currency: string; /** YYYY-MM-DD */ dueDate: string | null; late: boolean }

export function reminderText(facts: ReminderFacts, locale: ReminderLocale): string {
  const sum = moneyWords(facts.balance, facts.currency)
  const day = facts.dueDate ? dayWords(facts.dueDate, locale) : null
  if (locale === "ru") return `Здравствуйте! По счёту ${facts.number} осталось оплатить ${sum}.${day ? facts.late ? ` Срок оплаты был ${day}.` : ` Срок оплаты: ${day}.` : ""} Если вы уже оплатили, не обращайте внимания на это сообщение.`
  if (locale === "en") return `Hello! ${sum} is still to be paid on invoice ${facts.number}.${day ? facts.late ? ` It was due on ${day}.` : ` It is due on ${day}.` : ""} If you have already paid, please disregard this message.`
  return `Salam! ${facts.number} nömrəli hesab üzrə ${sum} ödəniş qalıb.${day ? facts.late ? ` Son ödəniş günü ${day} idi.` : ` Son ödəniş günü: ${day}.` : ""} Artıq ödəmisinizsə, bu mesajı nəzərə almayın.`
}

export const reminderSubject = (number: string, locale: ReminderLocale): string =>
  locale === "ru" ? `Напоминание об оплате: счёт ${number}` : locale === "en" ? `Payment reminder: invoice ${number}` : `Ödəniş xatırlatması: ${number}`

/** The words over the link when the invoice itself goes to WhatsApp; a letter has its own. */
export function invoiceText(facts: Pick<ReminderFacts, "number" | "balance" | "currency" | "dueDate">, locale: ReminderLocale): string {
  const sum = moneyWords(facts.balance, facts.currency)
  const day = facts.dueDate ? dayWords(facts.dueDate, locale) : null
  if (locale === "ru") return `Здравствуйте! Счёт ${facts.number} на ${sum} готов.${day ? ` Оплатить до: ${day}.` : ""}`
  if (locale === "en") return `Hello! Invoice ${facts.number} for ${sum} is ready.${day ? ` Please pay by ${day}.` : ""}`
  return `Salam! ${facts.number} nömrəli hesab-faktura hazırdır, məbləğ: ${sum}.${day ? ` Son ödəniş günü: ${day}.` : ""}`
}

/** What goes to WhatsApp: the text and the page of the invoice under it. */
export const withLink = (text: string, link: string | null): string => (link ? `${text.trim()}\n\n${link}` : text.trim())
