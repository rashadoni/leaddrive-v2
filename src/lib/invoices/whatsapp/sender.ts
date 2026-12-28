/**
 * The company's own WhatsApp number as the sender of payment reminders: whether it is switched on, what Meta says of its
 * texts, who may be written to, and the one message itself. Runs in the tenant scope of its caller.
 *
 * One setting of the company, `settings.invoice.whatsappReminders`; off until an administrator switches it on. While it is
 * off, waits for Meta, or cannot reach a customer, the reminder goes by letter: nothing is lost by switching it on.
 */
import { prisma } from "@/lib/prisma"
import { resolveWhatsAppConfig, type WhatsAppConfig } from "@/lib/whatsapp"
import { signerCountryCode, signerPhone } from "@/lib/esign/signer-contact"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { organizationToday } from "@/lib/finance/today"
import { sendIsRetryable } from "@/lib/loyalty/whatsapp-notices"
import { GRAPH_API_BASE } from "@/lib/loyalty/whatsapp-templates"
import { reminderLocale, type ReminderFacts, type ReminderLocale } from "@/lib/invoices/reminder-words"
import {
  kindOf, reminderSentence, REMINDER_LOCALES, TEXT_KINDS, TEXT_NAMES, textBody, textDefinition, textFooter, textValues, type TextKind,
} from "@/lib/invoices/whatsapp/texts"

type Fetch = typeof fetch
export interface SendDeps { fetch?: Fetch; retryDelayMs?: number }

export interface WhatsappSetting { on: boolean; channelConfigId: string | null; by: string | null; readyAt: string | null }

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)

export function readWhatsappSetting(settings: unknown): WhatsappSetting {
  const value = record(record(record(settings).invoice).whatsappReminders)
  return { on: value.on === true, channelConfigId: text(value.channelConfigId), by: text(value.by), readyAt: text(value.readyAt) }
}

/** Meta's word on one text in one language. `missing` — it was never handed in, or Meta did not answer. */
export type TextState = "approved" | "pending" | "refused" | "missing"
export interface TextRow { kind: TextKind; locale: ReminderLocale; state: TextState; category: string | null; seenAt: Date | null }

const stateOf = (status: string): TextState => (status === "APPROVED" ? "approved" : ["REJECTED", "DISABLED", "PAUSED"].includes(status) ? "refused" : "pending")

export async function storedTexts(orgId: string, channelConfigId: string): Promise<TextRow[]> {
  const rows: { name: string; language: string; status: string; category: string; lastSyncAt: Date }[] = await prisma.whatsAppTemplate.findMany({
    where: { organizationId: orgId, channelConfigId, name: { in: Object.values(TEXT_NAMES) } }, select: { name: true, language: true, status: true, category: true, lastSyncAt: true },
  })
  return REMINDER_LOCALES.flatMap((locale) => TEXT_KINDS.map((kind): TextRow => {
    const row = rows.find((one) => one.name === TEXT_NAMES[kind] && one.language === locale)
    return { kind, locale, state: row ? stateOf(row.status) : "missing", category: row?.category ?? null, seenAt: row?.lastSyncAt ?? null }
  }))
}

/** Both texts of a language are needed: an invoice that was not yet due is late a week after. */
export const readyLocales = (texts: readonly TextRow[]): ReminderLocale[] => REMINDER_LOCALES.filter((locale) => texts.filter((row) => row.locale === locale && row.state === "approved").length === TEXT_KINDS.length)

export type WhatsappState = "off" | "no_number" | "waiting" | "refused" | "working"
export function whatsappState(setting: WhatsappSetting, config: WhatsAppConfig | null, texts: readonly TextRow[]): WhatsappState {
  if (!setting.on) return "off"
  if (!config) return "no_number"
  if (readyLocales(texts).length > 0) return "working"
  return texts.every((row) => row.state === "refused") ? "refused" : "waiting"
}

/** Where the button of the message opens the invoice. */
export const linkOrigin = () => (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || process.env.NEXTAUTH_URL || "").replace(/\/$/, "")

/* ─── The texts at Meta ─────────────────────────────────────────────── */

interface MetaText { id?: unknown; name?: unknown; language?: unknown; status?: unknown; category?: unknown }

async function keepText(orgId: string, config: WhatsAppConfig, kind: TextKind, locale: ReminderLocale, meta: MetaText) {
  const values = {
    status: text(meta.status) ?? "PENDING", category: text(meta.category) ?? "UTILITY", bodyText: textBody(kind, locale), footerText: textFooter(locale),
    buttons: textDefinition(kind, locale, linkOrigin()).components[2].buttons, variables: ["1", "2", "3", "4"], lastSyncAt: new Date(),
    ...(typeof meta.id === "string" || typeof meta.id === "number" ? { metaTemplateId: String(meta.id) } : {}),
  }
  const key = { organizationId: orgId, channelConfigId: config.id, name: TEXT_NAMES[kind], language: locale }
  await prisma.whatsAppTemplate.upsert({ where: { organizationId_channelConfigId_name_language: key }, update: values, create: { ...key, ...values } })
}

/** A text Meta would not take is handed in again no sooner than this: the answer would be the same. */
const HAND_IN_AGAIN_MS = 24 * 3_600_000

/**
 * What Meta holds of our texts is read again, and what it does not hold is handed in. Never throws: a text that is not
 * there simply does not go, and the reminder is a letter.
 */
export async function refreshTexts(orgId: string, config: WhatsAppConfig, deps: SendDeps = {}): Promise<TextRow[]> {
  const doFetch = deps.fetch ?? fetch
  const origin = linkOrigin()
  const before = await storedTexts(orgId, config.id)
  if (!config.businessAccountId || !origin) return before
  const headers = { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" }
  let held: MetaText[]
  try {
    const response = await doFetch(`${GRAPH_API_BASE}/${config.businessAccountId}/message_templates?name=ld_invoice_reminder&fields=id,name,status,category,language&limit=50`, { headers, signal: AbortSignal.timeout(10_000) })
    const body = record(await response.json().catch(() => null))
    // Nothing is handed in blindly: without Meta's list we do not know what is there.
    if (!response.ok || !Array.isArray(body.data)) return before
    held = body.data as MetaText[]
  } catch { return before }
  for (const row of before) {
    const own = held.find((one) => one.name === TEXT_NAMES[row.kind] && one.language === row.locale)
    if (own) { await keepText(orgId, config, row.kind, row.locale, own); continue }
    if (row.state === "refused" && row.seenAt && Date.now() - row.seenAt.getTime() < HAND_IN_AGAIN_MS) continue
    try {
      const response = await doFetch(`${GRAPH_API_BASE}/${config.businessAccountId}/message_templates`, { method: "POST", headers, body: JSON.stringify(textDefinition(row.kind, row.locale, origin)), signal: AbortSignal.timeout(20_000) })
      const body = record(await response.json().catch(() => null))
      if (!response.ok) console.warn("[invoice-whatsapp] text not taken", JSON.stringify({ name: TEXT_NAMES[row.kind], language: row.locale, code: record(body.error).code ?? response.status }))
      await keepText(orgId, config, row.kind, row.locale, response.ok ? body : { status: "REJECTED" })
    } catch (error) {
      console.warn("[invoice-whatsapp] text not handed in", error instanceof Error ? error.name : typeof error)
    }
  }
  return storedTexts(orgId, config.id)
}

/** Meta: the number has no WhatsApp. */
const NO_WHATSAPP = "meta_131026"

/* ─── Who is written to ─────────────────────────────────────────────── */

export interface ReminderSender {
  orgId: string
  company: string
  /** The organization's own day, midnight UTC. */
  today: Date
  setting: WhatsappSetting
  config: WhatsAppConfig | null
  state: WhatsappState
  ready: ReadonlySet<ReminderLocale>
  category: (kind: TextKind, locale: ReminderLocale) => string
  country: string | null
  /** Digits of the numbers that wrote STOP or refused WhatsApp on their card, and the ids of those contacts. */
  stopped: ReadonlySet<string>
  /** Digits Meta said have no WhatsApp, these ninety days. */
  absent: ReadonlySet<string>
}

const digitsOf = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "")

async function whoStopped(orgId: string, country: string | null): Promise<Set<string>> {
  const [chats, people]: [{ externalId: string | null }[], { id: string; phone: string | null; phones: string[] }[]] = await Promise.all([
    prisma.socialConversation.findMany({ where: { organizationId: orgId, platform: "whatsapp", metadata: { path: ["whatsappOptedOut"], equals: true } }, select: { externalId: true }, take: 20_000 }),
    prisma.contact.findMany({ where: { organizationId: orgId, channelPreferences: { some: { organizationId: orgId, channel: "whatsapp", isOptedIn: false } } }, select: { id: true, phone: true, phones: true }, take: 20_000 }),
  ])
  return new Set([
    ...chats.map((chat) => digitsOf(chat.externalId)),
    ...people.flatMap((person) => [person.id, ...[person.phone, ...(person.phones ?? [])].map((phone) => digitsOf(signerPhone(phone, country)))]),
  ].filter(Boolean))
}

const ABSENT_DAYS = 90

export async function loadReminderSender(orgId: string, now = new Date()): Promise<ReminderSender> {
  const org: { name: string; settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
  const setting = readWhatsappSetting(org?.settings)
  const country = signerCountryCode(organizationTimezone(org?.settings))
  const base = {
    orgId, company: text(record(record(org?.settings).invoice).companyName) ?? org?.name ?? "", today: organizationToday(org?.settings, now).today, setting, country,
  }
  // Only the number that was picked: a disconnected one does not hand the company's reminders to another its customers do not know.
  const config = setting.on && setting.channelConfigId ? await resolveWhatsAppConfig(orgId, { channelConfigId: setting.channelConfigId }) : null
  const texts = config ? await storedTexts(orgId, config.id) : []
  const state = whatsappState(setting, config, texts)
  const [stopped, absent] = state !== "working" ? [new Set<string>(), new Set<string>()] : await Promise.all([
    whoStopped(orgId, country),
    prisma.invoiceReminder.findMany({ where: { organizationId: orgId, waProblem: NO_WHATSAPP, createdAt: { gte: new Date(now.getTime() - ABSENT_DAYS * 86_400_000) } }, distinct: ["waPhone"], select: { waPhone: true } })
      .then((rows: { waPhone: string | null }[]) => new Set(rows.map((row) => digitsOf(row.waPhone)).filter(Boolean))),
  ])
  return { ...base, config, state, ready: new Set(readyLocales(texts)), category: (kind, locale) => texts.find((row) => row.kind === kind && row.locale === locale)?.category ?? "UTILITY", stopped, absent }
}

export interface WrittenInvoice {
  id: string; invoiceNumber: string; balanceDue: unknown; currency: string; dueDate: Date | null; documentLanguage: string | null
  company: { id: string; name: string; phone: string | null } | null
  contact: { id: string; fullName: string; phone: string | null } | null
}
export const factsOf = (invoice: Pick<WrittenInvoice, "invoiceNumber" | "balanceDue" | "currency" | "dueDate">, today: Date): ReminderFacts => ({
  number: invoice.invoiceNumber, balance: Number(invoice.balanceDue), currency: invoice.currency, dueDate: invoice.dueDate?.toISOString().slice(0, 10) ?? null,
  late: !!invoice.dueDate && invoice.dueDate.toISOString().slice(0, 10) < today.toISOString().slice(0, 10),
})

/** Why a reminder is a letter though the company writes in WhatsApp; null — WhatsApp is not what it writes in. */
export const LETTER_REASONS = ["no_due", "text_waits", "no_phone", "stopped", "no_whatsapp"] as const
export type LetterReason = (typeof LETTER_REASONS)[number]
/** What the row of a reminder keeps of it — our own reason, or Meta's code — in the words the screens have. */
export const letterReason = (kept: string | null): LetterReason | "refused" | null => (!kept ? null : (LETTER_REASONS as readonly string[]).includes(kept) ? kept as LetterReason : kept === NO_WHATSAPP ? "no_whatsapp" : "refused")
export type ReminderWay = { way: "whatsapp"; phone: string; locale: ReminderLocale; kind: TextKind } | { way: "email"; why: LetterReason | null }

export function wayOf(sender: ReminderSender, invoice: WrittenInvoice, to?: string): ReminderWay {
  if (sender.state !== "working") return { way: "email", why: null }
  const kind = kindOf(factsOf(invoice, sender.today))
  if (!kind) return { way: "email", why: "no_due" }
  const locale = reminderLocale(invoice.documentLanguage)
  if (!sender.ready.has(locale)) return { way: "email", why: "text_waits" }
  const phone = [to, invoice.contact?.phone, invoice.company?.phone].map((value) => signerPhone(value, sender.country)).find(Boolean)
  if (!phone) return { way: "email", why: "no_phone" }
  if (sender.stopped.has(digitsOf(phone)) || (invoice.contact && sender.stopped.has(invoice.contact.id))) return { way: "email", why: "stopped" }
  if (sender.absent.has(digitsOf(phone))) return { way: "email", why: "no_whatsapp" }
  return { way: "whatsapp", phone, locale, kind }
}

/* ─── The message ───────────────────────────────────────────────────── */

export type TextSend = { ok: true; messageId: string | null } | { ok: false; reason: string }

async function sendOnce(config: WhatsAppConfig, input: { to: string; kind: TextKind; locale: ReminderLocale; values: string[]; token: string; reminderId?: string }, doFetch: Fetch): Promise<TextSend> {
  let response: Response
  try {
    response = await doFetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        messaging_product: "whatsapp", to: digitsOf(input.to), type: "template",
        // Meta sends it back with every status, which may come before our own row knows the message's id.
        ...(input.reminderId ? { biz_opaque_callback_data: `invoice-reminder:${input.reminderId}` } : {}),
        template: {
          name: TEXT_NAMES[input.kind], language: { code: input.locale },
          components: [
            { type: "body", parameters: input.values.map((value) => ({ type: "text", text: value })) },
            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: input.token }] },
          ],
        },
      }),
    })
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") return { ok: false, reason: "timeout" }
    return { ok: false, reason: (error as { cause?: { code?: unknown } } | null)?.cause?.code === "ECONNREFUSED" ? "connect" : "network" }
  }
  const body = record(await response.json().catch(() => null))
  if (response.ok) return { ok: true, messageId: text(record((Array.isArray(body.messages) ? body.messages : [])[0]).id) }
  const code = record(body.error).code
  return { ok: false, reason: typeof code === "number" ? `meta_${code}` : `http_${response.status}` }
}

/** One message; tried once more only when Meta plainly did not take it, so that one reminder is never two. */
export async function sendReminderText(config: WhatsAppConfig, input: Parameters<typeof sendOnce>[1], deps: SendDeps = {}): Promise<TextSend> {
  const doFetch = deps.fetch ?? fetch
  const first = await sendOnce(config, input, doFetch)
  if (first.ok || !sendIsRetryable(first.reason)) return first
  await new Promise((resolve) => setTimeout(resolve, deps.retryDelayMs ?? 1_500))
  return sendOnce(config, input, doFetch)
}

export const valuesOf = (sender: Pick<ReminderSender, "company" | "today">, invoice: WrittenInvoice, locale: ReminderLocale) => textValues(sender.company, factsOf(invoice, sender.today), locale)
export const sentenceOf = (sender: Pick<ReminderSender, "company" | "today">, invoice: WrittenInvoice, locale: ReminderLocale) => reminderSentence(sender.company, factsOf(invoice, sender.today), locale)

/**
 * The message in the customer's conversation of the number: people answer there, and the AI of the inbox reads what the
 * company said. Marked as the CRM's own word — it answers nobody, so the clock of an unanswered customer runs on.
 * Returns the conversation, where the customer's answer will come.
 */
export async function keepInConversation(sender: ReminderSender & { config: WhatsAppConfig }, invoice: WrittenInvoice, input: { phone: string; body: string; messageId: string | null }): Promise<string | null> {
  const { orgId, config } = sender
  const digits = digitsOf(input.phone)
  try {
    const last = { lastMessage: input.body.slice(0, 200), lastMessageAt: new Date() }
    const existing: { id: string; channelConfigId: string | null } | null = await prisma.socialConversation.findFirst({ where: { organizationId: orgId, platform: "whatsapp", externalId: { in: [digits, `+${digits}`] } }, select: { id: true, channelConfigId: true } })
    // The conversation belongs to the customer, not to a number: another number's thread is not given this number's message.
    const same = !existing || !existing.channelConfigId || existing.channelConfigId === config.id
    const conversation = existing
      ? (same ? await prisma.socialConversation.update({ where: { id: existing.id }, data: last, select: { id: true } }) : existing)
      : await prisma.socialConversation.create({ data: { organizationId: orgId, platform: "whatsapp", externalId: digits, channelConfigId: config.id, contactId: invoice.contact?.id ?? null, contactName: invoice.contact?.fullName ?? invoice.company?.name ?? "", ...last }, select: { id: true } })
    await prisma.channelMessage.create({ data: {
      organizationId: orgId, channelConfigId: config.id, channelType: "whatsapp", direction: "outbound", from: config.phoneNumberId, to: digits, body: input.body, status: "sent",
      contactId: invoice.contact?.id ?? null, externalId: input.messageId ?? undefined, conversationId: same ? conversation.id : null, createdAt: last.lastMessageAt,
      metadata: { channel: "whatsapp", waPhone: digits, ...(input.messageId ? { waMessageId: input.messageId } : {}), invoiceReminder: invoice.id },
    } })
    return conversation.id
  } catch (error) {
    // The customer has the message; only our own copy of it is missing.
    console.warn("[invoice-whatsapp] not written to the conversation", error instanceof Error ? error.name : typeof error)
    return null
  }
}
