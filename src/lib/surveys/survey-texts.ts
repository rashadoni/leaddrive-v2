import type { Locale } from "@/i18n/routing"

/**
 * The words a client meets in a survey: its ready-made question and thanks, the letter and the SMS.
 *
 * A new survey is written in the organization's language. The ones made before 2026-12-23 carry the
 * English defaults in the database; a default is shown in the reader's language, words somebody wrote
 * themselves are shown as they are.
 *
 * Pure: the staff's screens, the public page and the senders read it.
 */

export const SURVEY_TYPES = ["nps", "csat", "ces", "custom"] as const
export type SurveyType = (typeof SURVEY_TYPES)[number]

export type SurveyQuestion = {
  id: string
  type: "nps" | "rating" | "text" | "choice" | "yesno"
  label: string
  required?: boolean
  max?: number
  options?: string[]
}

const QUESTION: Record<SurveyType, Record<Locale, string>> = {
  nps: {
    az: "Bizi dostunuza və ya həmkarınıza nə dərəcədə tövsiyə edərdiniz?",
    ru: "Насколько вероятно, что вы порекомендуете нас другу или коллеге?",
    en: "How likely are you to recommend us to a friend or colleague?",
  },
  csat: { az: "Nə dərəcədə razısınız?", ru: "Насколько вы довольны?", en: "How satisfied are you?" },
  ces: { az: "Bizimlə işləmək nə dərəcədə asan oldu?", ru: "Насколько просто вам было с нами?", en: "How easy was it?" },
  custom: { az: "Rəyiniz", ru: "Ваш отзыв", en: "Your feedback" },
}

/** The English wording stored by surveys made before the language was asked for. */
const OLD_NPS = "How likely are you to recommend us?"

const THANKS: Record<Locale, string> = {
  az: "Rəyiniz üçün təşəkkür edirik!",
  ru: "Спасибо за ваш отзыв!",
  en: "Thank you for your feedback!",
}

function isOneOf(text: string, words: Record<Locale, string>): boolean {
  return Object.values(words).includes(text)
}

export function surveyType(value: string): SurveyType {
  return (SURVEY_TYPES as readonly string[]).includes(value) ? (value as SurveyType) : "custom"
}

/** What a survey asks when nobody has written its questions. */
export function defaultQuestions(type: SurveyType, locale: Locale): SurveyQuestion[] {
  if (type === "nps") return [{ id: "score", type: "nps", label: QUESTION.nps[locale] }]
  if (type === "csat") return [{ id: "score", type: "rating", label: QUESTION.csat[locale], max: 5 }]
  if (type === "ces") return [{ id: "score", type: "rating", label: QUESTION.ces[locale], max: 7 }]
  return []
}

export function defaultThanks(locale: Locale): string {
  return THANKS[locale]
}

export function shownQuestion(label: string, locale: Locale): string {
  const text = label.trim()
  if (text === OLD_NPS) return QUESTION.nps[locale]
  for (const words of Object.values(QUESTION)) if (isOneOf(text, words)) return words[locale]
  return label
}

export function shownThanks(text: string | null | undefined, locale: Locale): string {
  const own = text?.trim()
  return !own || isOneOf(own, THANKS) ? THANKS[locale] : own
}

/** The survey's questions as this reader sees them; a survey without any asks its type's own question. */
export function shownQuestions(type: string, questions: unknown, locale: Locale): SurveyQuestion[] {
  const list = Array.isArray(questions) ? (questions as SurveyQuestion[]).filter((question) => question && typeof question === "object" && typeof question.id === "string") : []
  if (list.length > 0) return list.map((question) => ({ ...question, label: shownQuestion(question.label ?? "", locale) }))
  const own = defaultQuestions(surveyType(type), locale)
  return own.length > 0 ? own : [{ id: "score", type: "text", label: QUESTION.custom[locale] }]
}

/** The scores a survey's main question can be answered with; null — any whole number up to ten. */
export function scoreRange(type: string): { min: number; max: number } {
  if (type === "csat") return { min: 1, max: 5 }
  if (type === "ces") return { min: 1, max: 7 }
  return { min: 0, max: 10 }
}

const LETTER: Record<Locale, { text: string; again: string; button: string; stop: string }> = {
  az: { text: "Fikriniz bizim üçün vacibdir. Cavab bir dəqiqədən az vaxt aparır.", again: "Sizə göndərdiyimiz sorğu hələ açıqdır. Bir dəqiqəniz varsa, cavab verin: fikriniz bizim üçün vacibdir.", button: "Cavab vermək", stop: "Sorğu almamaq üçün STOP yazın." },
  ru: { text: "Нам важно ваше мнение. Ответ займёт меньше минуты.", again: "Опрос, который мы вам прислали, ещё открыт. Если найдётся минута, ответьте: нам важно ваше мнение.", button: "Ответить", stop: "Чтобы не получать опросы, ответьте STOP." },
  en: { text: "Your opinion matters to us. Answering takes less than a minute.", again: "The survey we sent you is still open. If you have a minute, please answer: your opinion matters to us.", button: "Answer", stop: "Reply STOP to get no more surveys." },
}

export function surveyLetterWords(locale: Locale, reminder = false): { text: string; button: string } {
  return { text: reminder ? LETTER[locale].again : LETTER[locale].text, button: LETTER[locale].button }
}

/**
 * Some SMS providers strip line breaks, which glued the address to whatever came after it: the link is
 * always the last word.
 */
export function surveySms(name: string, link: string, locale: Locale): string {
  return `${name.trim().replace(/[.!?]+$/, "")}. ${LETTER[locale].stop} ${link}`
}
