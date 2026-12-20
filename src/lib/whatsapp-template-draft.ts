/**
 * Writing a WhatsApp template without knowing what Meta wants.
 *
 * A template is the only thing a business may send once Meta's 24 hours are over, and until now the
 * only way to write one was a form of raw Graph fields — name in `[a-z0-9_]`, category, `{{1}}`,
 * «sample values» — folded away at the bottom of the WhatsApp settings page (the owner, 2026-12-20:
 * «шаблоны формы я не нашёл… надо максимально упрощённо, понятно, интуитивно, дружелюбно»).
 *
 * So the ready-made texts live here, in the three languages of the product, and so do the two rules
 * a person should not have to learn: what Meta accepts as a name, and what is still missing before
 * a draft may be sent. The UI shows words; this module decides.
 *
 * Client-safe: no prisma, no server imports.
 */
import { renderTemplateMessage, type TemplateShape } from "@/lib/whatsapp-template-text"

export type TemplateLocale = "az" | "ru" | "en"
export type TemplateCategory = "UTILITY" | "MARKETING" | "AUTHENTICATION"

/** What the person fills in. `name` is generated for them; they may still change it. */
export interface TemplateDraft {
  name: string
  language: string
  category: TemplateCategory
  bodyText: string
  footerText: string
  /** One per `{{n}}`, in order — Meta refuses a template whose placeholders have no example. */
  sampleValues: string[]
}

export interface ReadyTemplate {
  key: string
  /** The suggested Meta name; a company may hold each one once. */
  name: string
  category: TemplateCategory
  title: Record<TemplateLocale, string>
  /** When to use it, in the operator's words. */
  about: Record<TemplateLocale, string>
  body: Record<TemplateLocale, string>
  samples: Record<TemplateLocale, string[]>
}

/**
 * Three starters, all UTILITY — the category Meta prices as service and approves fastest. They are
 * deliberately plain: a template that reads like an advertisement is re-categorised as MARKETING by
 * Meta, which costs four times as much per message.
 */
export const READY_TEMPLATES: ReadyTemplate[] = [
  {
    key: "operator_reply",
    name: "operator_reply",
    category: "UTILITY",
    title: {
      az: "Operator yazır",
      ru: "Оператор пишет",
      en: "An operator writes",
    },
    about: {
      az: "Müştəri 24 saatdan çox əvvəl yazıbsa, söhbəti yenidən açmaq üçün.",
      ru: "Чтобы снова открыть переписку, если клиент писал больше 24 часов назад.",
      en: "To reopen the chat when the customer wrote more than 24 hours ago.",
    },
    body: {
      az: "Salam, {{1}}! Sorğunuzla bağlı sizə yazırıq. Bu mesaja cavab yazsanız, söhbəti burada davam etdirərik.",
      ru: "Здравствуйте, {{1}}! Пишем вам по вашему обращению. Ответьте на это сообщение, и продолжим здесь.",
      en: "Hello, {{1}}! We are writing about your request. Reply to this message and we will continue here.",
    },
    samples: { az: ["Nərmin"], ru: ["Нармин"], en: ["Narmin"] },
  },
  {
    key: "order_ready",
    name: "order_ready",
    category: "UTILITY",
    title: {
      az: "Sifariş hazırdır",
      ru: "Заказ готов",
      en: "The order is ready",
    },
    about: {
      az: "Hazır sifariş barədə xəbər vermək üçün.",
      ru: "Сообщить, что заказ готов.",
      en: "To tell the customer their order is ready.",
    },
    body: {
      az: "Salam, {{1}}! {{2}} sifarişiniz hazırdır. Sualınız varsa, bu mesaja cavab yazın.",
      ru: "Здравствуйте, {{1}}! Ваш заказ {{2}} готов. Если есть вопросы, ответьте на это сообщение.",
      en: "Hello, {{1}}! Your order {{2}} is ready. If you have questions, reply to this message.",
    },
    samples: { az: ["Nərmin", "10 qutu"], ru: ["Нармин", "10 упаковок"], en: ["Narmin", "10 packs"] },
  },
  {
    key: "question_answer",
    name: "question_answer",
    category: "UTILITY",
    title: {
      az: "Sualınıza cavab",
      ru: "Ответ на вопрос",
      en: "An answer to the question",
    },
    about: {
      az: "Soruşulan suala cavab hazır olanda.",
      ru: "Когда готов ответ на заданный вопрос.",
      en: "When the answer to a question is ready.",
    },
    body: {
      az: "Salam, {{1}}! Sualınıza cavab hazırdır. Bu mesaja cavab yazın, ətraflı danışaq.",
      ru: "Здравствуйте, {{1}}! Ответ на ваш вопрос готов. Ответьте на это сообщение, и всё расскажем.",
      en: "Hello, {{1}}! The answer to your question is ready. Reply to this message and we will go through it.",
    },
    samples: { az: ["Nərmin"], ru: ["Нармин"], en: ["Narmin"] },
  },
]

/** Azerbaijani and Russian letters as Meta's `[a-z0-9_]` name allows them. */
const LETTERS: Record<string, string> = {
  ə: "e", ğ: "g", ı: "i", İ: "i", ö: "o", ş: "s", ç: "c", ü: "u",
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
}

/**
 * A Meta-legal template name from whatever the person typed — or from the first words of the text,
 * when they typed no name at all. Meta refuses anything but lowercase latin, digits and «_», and a
 * refusal at this step reads as «Template name must contain only…», which means nothing to a person
 * writing in Azerbaijani.
 */
export function templateNameFrom(words: string, fallback = "sablon"): string {
  const latin = [...words.toLowerCase()]
    .map((letter) => (letter in LETTERS ? LETTERS[letter] : letter))
    .join("")
  const name = latin
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60)
    .replace(/_+$/g, "")
  return name || fallback
}

/** `{{1}}`, `{{2}}` … as the draft's body declares them, in order. */
export function draftPlaceholders(bodyText: string): string[] {
  return [...bodyText.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)].map((match) => match[1])
}

export type DraftProblem = "name" | "body" | "bodyTooLong" | "samples" | "footerTooLong"

/**
 * What is still missing, as reasons rather than a disabled button. Meta's own limits: a body of
 * 1024 characters, a footer of 60, and an example for every placeholder.
 */
export function draftProblems(draft: TemplateDraft): DraftProblem[] {
  const problems: DraftProblem[] = []
  if (!/^[a-z0-9_]{1,512}$/.test(draft.name)) problems.push("name")
  const body = draft.bodyText.trim()
  if (!body) problems.push("body")
  if (body.length > 1024) problems.push("bodyTooLong")
  if (draft.footerText.trim().length > 60) problems.push("footerTooLong")
  const placeholders = draftPlaceholders(draft.bodyText)
  if (placeholders.some((_, index) => !draft.sampleValues[index]?.trim())) problems.push("samples")
  return problems
}

/** The draft as the customer's app will show it (lib/whatsapp-template-text). */
export function draftPreview(draft: TemplateDraft): string {
  const shape: TemplateShape = {
    name: draft.name,
    language: draft.language,
    category: draft.category,
    headerType: null,
    headerText: null,
    bodyText: draft.bodyText,
    footerText: draft.footerText.trim() || null,
    variables: draftPlaceholders(draft.bodyText),
  }
  return renderTemplateMessage(shape, draft.sampleValues)
}

/** A starter, ready to send: its own words, its own examples, a name Meta accepts. */
export function draftFromReady(ready: ReadyTemplate, locale: TemplateLocale): TemplateDraft {
  return {
    name: ready.name,
    language: locale,
    category: ready.category,
    bodyText: ready.body[locale],
    footerText: "",
    sampleValues: [...ready.samples[locale]],
  }
}

/** An empty draft for «my own text», in the language of the person writing it. */
export function emptyDraft(locale: TemplateLocale): TemplateDraft {
  return { name: "", language: locale, category: "UTILITY", bodyText: "", footerText: "", sampleValues: [] }
}
