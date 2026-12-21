import type { Locale } from "@/i18n/routing"
import { formatInTimezone } from "@/lib/timezone"

/**
 * What a campaign may say to one recipient: the fields a text can name and
 * the values they take.
 *
 * Until 2026-12-04 a campaign email filled two fields — the recipient's name
 * and `manager_name`, which was always «LeadDrive Team» — while the template
 * editor offered ten. Every other `{{company}}`, `{{date}}` or `{{service}}`
 * reached the customer as written, braces and all. An SMS filled none.
 *
 * The rule now: every field a campaign can fill is filled the same way in every
 * channel, and a text that still names a field nobody can fill is not sent at
 * all — the send is refused before the first message leaves, and the refusal
 * names the fields. A half-filled letter to the whole base is worse than none.
 */

/** `{{ name }}` — a field reference, spaces inside the braces allowed. */
const FIELD = /\{\{\s*([A-Za-z_][\w.]*)\s*\}\}/g

/** Fields a campaign fills for each recipient (aliases included). */
export const CAMPAIGN_FIELDS = [
  "client_name", "name", "full_name",
  // «Здравствуйте, Aynur!» — or «Здравствуйте!» when the card has no name; the
  // wizard's letters open with it (lib/campaigns/wizard-letter).
  "greeting",
  "client_email", "email",
  "phone", "telegram",
  "company",
  "campaign_name",
  "manager_name",
  "date", "month", "year",
] as const

const FILLABLE = new Set<string>(CAMPAIGN_FIELDS)

export type CampaignRecipientFields = {
  fullName: string
  email?: string | null
  phone?: string | null
  telegramTo?: string | null
  company?: string | null
}

/** Per-campaign facts the fields need: who sends, in which language and zone. */
export type CampaignSenderFields = {
  campaignName: string
  /** The person who made the campaign, else the organization's name. */
  senderName: string
  locale: Locale
  timezone: string
  now: Date
}

const MONTHS: Record<Locale, readonly string[]> = {
  az: ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"],
  ru: ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
}

/** Day, month and year of `now` on the organization's clock. */
function calendarParts(now: Date, timezone: string): { day: string; month: number; year: string } {
  const iso = formatInTimezone(now, timezone, { year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA")
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!match) {
    return { day: String(now.getUTCDate()).padStart(2, "0"), month: now.getUTCMonth(), year: String(now.getUTCFullYear()) }
  }
  return { year: match[1], month: Number(match[2]) - 1, day: match[3] }
}

/** The greeting a campaign letter opens with, in the organization's language. */
export const GREETING: Record<Locale, { named: (name: string) => string; plain: string }> = {
  az: { named: (name) => `Salam, ${name}!`, plain: "Salam!" },
  ru: { named: (name) => `Здравствуйте, ${name}!`, plain: "Здравствуйте!" },
  en: { named: (name) => `Hello, ${name}!`, plain: "Hello!" },
}

export function campaignGreeting(fullName: string | null | undefined, locale: Locale): string {
  const name = (fullName || "").trim()
  return name ? GREETING[locale].named(name) : GREETING[locale].plain
}

export function campaignFieldValues(recipient: CampaignRecipientFields, sender: CampaignSenderFields): Record<string, string> {
  const { day, month, year } = calendarParts(sender.now, sender.timezone)
  const name = recipient.fullName || ""
  const email = recipient.email || ""
  return {
    client_name: name,
    name,
    full_name: name,
    greeting: campaignGreeting(name, sender.locale),
    client_email: email,
    email,
    phone: recipient.phone || "",
    telegram: recipient.telegramTo || "",
    company: recipient.company || "",
    campaign_name: sender.campaignName,
    manager_name: sender.senderName,
    date: `${day}.${String(month + 1).padStart(2, "0")}.${year}`,
    month: MONTHS[sender.locale][month],
    year,
  }
}

/**
 * Field names in `texts` that a campaign cannot fill, each once, in the order
 * they first appear. Empty — every field has a value.
 */
export function unfilledCampaignFields(texts: readonly (string | null | undefined)[]): string[] {
  const missing: string[] = []
  for (const text of texts) {
    if (!text) continue
    for (const match of text.matchAll(FIELD)) {
      const field = match[1]
      if (!FILLABLE.has(field) && !missing.includes(field)) missing.push(field)
    }
  }
  return missing
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * Fill every known field. `html: true` escapes the values (a contact named
 * `<b>` must not become markup); a field the campaign cannot fill is left as
 * written — callers refuse such a text before sending, see
 * `unfilledCampaignFields`.
 */
export function fillCampaignText(text: string, values: Record<string, string>, options: { html?: boolean } = {}): string {
  return text.replace(FIELD, (whole, field: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, field)) return whole
    const value = values[field] ?? ""
    return options.html ? escapeHtml(value) : value
  })
}

/** The footer link of every campaign email, in the organization's language. */
export const UNSUBSCRIBE_LABEL: Record<Locale, string> = {
  az: "Bu məktubları almaq istəmirsinizsə, abunəlikdən çıxın",
  ru: "Не хотите получать эти письма — отпишитесь",
  en: "Don't want these emails? Unsubscribe",
}
