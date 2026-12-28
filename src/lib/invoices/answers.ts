/**
 * What a customer says on the page of an invoice (owner 2026-12-28, docs/mockups/invoice-page — «Давай, строй»): «we have
 * paid», «we will pay on this day», or a question. Pure rules, asked by the page, the card, the list, the reminders and the
 * forecast alike.
 *
 * The customer's word is not a payment: it changes neither the balance nor the state of the invoice. It holds the
 * reminders the CRM sends by itself and waits for a person.
 */
export const ANSWER_KINDS = ["paid", "later", "question"] as const
export type AnswerKind = (typeof ANSWER_KINDS)[number]
export type AnswerState = "open" | "answered" | "withdrawn" | "replaced"

export interface InvoiceAnswer {
  id: string
  kind: AnswerKind
  state: AnswerState
  /** YYYY-MM-DD: the day they paid on, or the day they promised. */
  day: string | null
  text: string | null
  /** The name of the payment order they attached. */
  file: string | null
  reply: string | null
  repliedAt: string | null
  at: string
}

export const QUESTION_MAX = 1000
export const REPLY_MAX = 2000
/** Below the 10 MB the proxy lets through. */
export const ANSWER_FILE_MAX = 8 * 1024 * 1024
export const QUESTIONS_A_DAY = 5
export const ANSWERS_A_DAY = 12
/** «We have paid»: no farther back than this. */
export const PAID_BACK_DAYS = 60
/** «We will pay»: no farther ahead than this. */
export const PROMISE_DAYS = 90
/** The days the page offers to press. */
export const PROMISE_OFFER: readonly number[] = [3, 7, 14]

const DAY_MS = 86_400_000
export const dayAfter = (day: string, count: number): string => new Date(Date.parse(`${day}T00:00:00.000Z`) + count * DAY_MS).toISOString().slice(0, 10)

export type AnswerProblem = "KIND" | "DAY" | "TEXT"
export type AnswerInput = { kind: "paid" | "later"; day: string } | { kind: "question"; text: string }

/** What the page sent, or the part of it that is wrong. `today` — the company's own day. */
export function readAnswerInput(value: { kind?: unknown; day?: unknown; text?: unknown }, today: string): AnswerInput | AnswerProblem {
  if (value.kind === "question") {
    const text = typeof value.text === "string" ? value.text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim() : ""
    return text && text.length <= QUESTION_MAX ? { kind: "question", text } : "TEXT"
  }
  if (value.kind !== "paid" && value.kind !== "later") return "KIND"
  const day = typeof value.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.day) && !Number.isNaN(Date.parse(`${value.day}T00:00:00.000Z`)) ? value.day : null
  if (!day || dayAfter(day, 0) !== day) return "DAY"
  const [from, to] = value.kind === "paid" ? [dayAfter(today, -PAID_BACK_DAYS), today] : [today, dayAfter(today, PROMISE_DAYS)]
  return day >= from && day <= to ? { kind: value.kind, day } : "DAY"
}

/** How things stand: what a person of the company has to know now. */
export interface Standing {
  answer: InvoiceAnswer
  /** They promised a day, and it has passed without the money. */
  passed: boolean
}

/**
 * The answer that speaks now, or null. A question nobody has answered comes first: somebody waits. A payment recorded
 * after «we have paid» or «we will pay» is what it was about, and the word is over.
 */
export function standing(answers: readonly InvoiceAnswer[] | null | undefined, facts: { today: string; paidAt: string | null }): Standing | null {
  const open = (answers ?? []).filter((one) => one.state === "open").sort((a, b) => b.at.localeCompare(a.at))
  const question = open.filter((one) => one.kind === "question").at(-1)
  if (question) return { answer: question, passed: false }
  const word = open.find((one) => one.kind !== "question" && !(facts.paidAt && facts.paidAt > one.at))
  return word ? { answer: word, passed: word.kind === "later" && !!word.day && word.day < facts.today } : null
}

/** The CRM writes nothing by itself while the customer waits for an answer, says they have paid, or has till the day they named. */
export const holdsReminders = (now: Standing | null): boolean => !!now && !now.passed

/** The day the money is expected by the customer's own word: the promised one, or today when they say it is paid. */
export function expectedDay(now: Standing | null, today: string): string | null {
  if (!now || now.passed) return null
  return now.answer.kind === "later" ? now.answer.day : now.answer.kind === "paid" ? today : null
}

/** «The money has not come»: what is offered to send, in the language of the invoice. */
export const NO_MONEY_TEXT = {
  az: "Pul hələ hesabımızda görünmür. Zəhmət olmasa, bankınızdan yoxlayın və ödəniş tapşırığını göndərin.",
  ru: "Деньги пока не пришли на наш счёт. Пожалуйста, проверьте в банке и пришлите платёжное поручение.",
  en: "The money has not reached our account yet. Please check with your bank and send us the payment order.",
} as const

/** What the page offers to copy for a transfer. Null — the company has not written its account down. */
export interface PayDetails { name: string; voen: string; account: string; bank: string; bankCode: string; swift: string }
export function payDetails(seller: { name: string; voen: string; account: string; bank: string; bankCode: string; bankSwift: string }): PayDetails | null {
  if (!seller.account) return null
  return { name: seller.name, voen: seller.voen, account: seller.account.replace(/\s+/g, ""), bank: seller.bank, bankCode: seller.bankCode, swift: seller.bankSwift }
}

/** «AZ00 NMBK 0000 …»: an IBAN is read in fours; anything else is shown as it is written. */
export const accountText = (account: string): string => (/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/i.test(account) ? account.toUpperCase().replace(/(.{4})(?=.)/g, "$1 ") : account)

export const PURPOSE = {
  az: (number: string) => `${number} nömrəli hesab üzrə ödəniş`,
  ru: (number: string) => `Оплата по счёту ${number}`,
  en: (number: string) => `Payment for invoice ${number}`,
} as const
