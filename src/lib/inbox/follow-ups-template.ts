/**
 * «Susan müştərilər» — the paid step: which approved WhatsApp template can go by itself, in which
 * language, and what the customer reads (lib/inbox/follow-ups, `late.template`).
 *
 * Nobody stands beside this send, so only a template the CRM can fill on its own is offered: plain words
 * with at most one gap, and that gap is the customer's name. A picture in the header, a second gap or a
 * button with a changing address needs values nobody would give it, and Meta refuses such a message.
 *
 * One function answers for the screen and for the pass — what the administrator reads in the preview is
 * what the customer gets. Pure and client-safe.
 */
import { applySnippetVariables } from "@/lib/inbox/snippet-vars"
import { FOLLOW_UP_LANGUAGES, sayableName, type FollowUpLanguage } from "@/lib/inbox/follow-ups"
import { renderTemplateMessage, templateValueCount, type TemplateShape } from "@/lib/whatsapp-template-text"
import { writtenIn } from "@/lib/inbox/whatsapp-reply-language"

export type StoredTemplate = TemplateShape & { buttons?: unknown }

/** «az», «ru», «en» of a Meta language code («en_US», «ru»); null — a language reminders do not write. */
export function languageOfTemplate(code: string): FollowUpLanguage | null {
  const base = code.toLowerCase().split(/[_-]/)[0]
  return (FOLLOW_UP_LANGUAGES as readonly string[]).includes(base) ? (base as FollowUpLanguage) : null
}

const GAP = /\{\{\s*([^}\s]+)\s*\}\}/g

/** Whether the CRM can send this template by itself. */
export function templateGoesByItself(template: StoredTemplate): boolean {
  if ((template.category ?? "").toUpperCase() === "AUTHENTICATION") return false
  if (!languageOfTemplate(template.language) || !template.bodyText?.trim()) return false
  if (template.headerType && template.headerType !== "TEXT") return false
  if (/\{\{/.test(template.headerText ?? "")) return false
  if (/\{\{/.test(JSON.stringify(template.buttons ?? null))) return false
  const gaps = [...template.bodyText.matchAll(GAP)].map((match) => match[1])
  // A named gap is sent to Meta in another form, which the conversation sender does not write.
  return gaps.every((gap) => gap === "1") && templateValueCount(template) <= 1
}

/** Which language of the template goes: the one the customer writes, else Azerbaijani, else what there is. */
export function pickTemplateLanguage<T extends Pick<TemplateShape, "language">>(variants: readonly T[], customerText: string | null | undefined): T | null {
  const written = customerText ? writtenIn(customerText) : null
  const of = (language: FollowUpLanguage | null) => variants.find((variant) => languageOfTemplate(variant.language) === language)
  return (written ? of(written) : undefined) ?? of("az") ?? variants[0] ?? null
}

/** Said in the gap when the channel gave no name a person can be called by: Meta refuses an empty value. */
const NAMELESS: Record<FollowUpLanguage, string> = { az: "dəyərli müştəri", ru: "уважаемый клиент", en: "dear customer" }

/** What fills the template's gap: the customer's first name, or a polite word when there is none. */
export function templateValues(template: TemplateShape, customerName: string | null | undefined): string[] {
  if (templateValueCount(template) === 0) return []
  const name = sayableName(customerName)
  const first = name ? applySnippetVariables("{{contact.first_name}}", { contact: { name, email: null } }).trim() : ""
  return [first || NAMELESS[languageOfTemplate(template.language) ?? "az"]]
}

/** The message as the customer reads it. */
export const templateReminderText = (template: TemplateShape, customerName: string | null | undefined): string =>
  renderTemplateMessage(template, templateValues(template, customerName))
