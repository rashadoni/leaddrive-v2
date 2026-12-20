/**
 * What an approved WhatsApp template says once its placeholders are filled.
 *
 * Outside Meta's 24-hour window a template is the ONLY thing a business may send, and the words
 * leave the CRM as a template name plus a list of values — nobody sees the sentence. So one reader
 * builds it for all three places that must agree: the preview in the composer, the message row the
 * thread shows afterwards, and the count of values the operator still has to type. A thread that
 * said «[template:order_update]» would leave the operator guessing what the customer received.
 *
 * Client-safe: no prisma, no server imports.
 */

/** A template as it is stored (WhatsAppTemplate) — only the parts that make the sentence. */
export interface TemplateShape {
  name: string
  language: string
  category?: string | null
  headerType?: string | null
  headerText?: string | null
  bodyText?: string | null
  footerText?: string | null
  /** Placeholder names as Meta returned them: positional («1», «2») or named. */
  variables: string[]
}

/** `{{1}}`, `{{name}}` — Meta accepts both shapes in one template. */
const PLACEHOLDER = /\{\{\s*([^}\s]+)\s*\}\}/g

/**
 * Fill a template's body with values, in the order the template declares its placeholders.
 * A value that was not typed stays as its own placeholder, so a half-filled preview reads as a
 * half-filled sentence instead of silently losing a word.
 */
export function renderTemplateBody(bodyText: string | null | undefined, values: string[]): string {
  const body = typeof bodyText === "string" ? bodyText : ""
  if (!body) return ""
  let index = 0
  return body.replace(PLACEHOLDER, (whole) => {
    const value = values[index]
    index += 1
    return typeof value === "string" && value.trim() ? value : whole
  })
}

/** The whole message as the customer's app shows it: header, body, footer. */
export function renderTemplateMessage(template: TemplateShape, values: string[]): string {
  const header = template.headerType === "TEXT" && template.headerText ? template.headerText.trim() : ""
  const body = renderTemplateBody(template.bodyText, values).trim()
  const footer = template.footerText ? template.footerText.trim() : ""
  return [header, body, footer].filter(Boolean).join("\n\n")
}

/** How many values this template needs — the count of placeholders in its body. */
export function templateValueCount(template: TemplateShape): number {
  const declared = template.variables.filter((name) => typeof name === "string" && name.trim()).length
  const inBody = (typeof template.bodyText === "string" ? template.bodyText.match(PLACEHOLDER)?.length : 0) ?? 0
  // Meta does not always return the variable list; the body is the honest source.
  return Math.max(declared, inBody)
}

/** The placeholders still empty, by their number as the operator sees them (1-based). */
export function missingTemplateValues(template: TemplateShape, values: string[]): number[] {
  const needed = templateValueCount(template)
  const missing: number[] = []
  for (let i = 0; i < needed; i += 1) {
    const value = values[i]
    if (typeof value !== "string" || !value.trim()) missing.push(i + 1)
  }
  return missing
}
