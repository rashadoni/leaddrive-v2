import crypto from "crypto"
import { buildCampaignEmail } from "@/lib/campaigns/email-message"
import { letterFooter } from "@/lib/campaigns/send-campaign"
import { renderWizardLetterHtml } from "@/lib/campaigns/wizard-letter"
import { selectWhatsAppTicketChannel } from "@/lib/channels/whatsapp-settings-channel"
import { sendEmail } from "@/lib/email"
import { phoneKey } from "@/lib/inbox/contact-link"
import { prisma } from "@/lib/prisma"
import { sendSms } from "@/lib/sms"
import { claimInvitations, claimTicketInvitation, settleInvitation, surveyLink, type InvitationChannel, type InvitationReason } from "@/lib/surveys/invitations"
import { surveyLetterWords, surveySms } from "@/lib/surveys/survey-texts"
import { loadCustomerLanguage } from "@/lib/ticketing/customer-locale"

/**
 * Asking a client: one invitation, one link, whichever channel carries it.
 *
 * Every sender first takes an invitation (src/lib/surveys/invitations.ts), which is where «not twice» is
 * decided, then sends it here and settles what became of it. Everything the client reads is in their own
 * language when the CRM knows it, else in the organization's.
 */

interface SendInviteInput {
  surveyId: string
  organizationId: string
  invitationId: string
  email?: string | null
  phone?: string | null
  name?: string | null
  contactId?: string | null
  ticketId?: string | null
  channel?: InvitationChannel
  // For channel=web_chat — the session the bot should post into
  webChatSessionId?: string | null
  /** A survey sent to many people is a mailing: only from the company's own mail, like a campaign. */
  companyMailOnly?: boolean
  /** The second letter to somebody who has not answered: it says so. */
  reminder?: boolean
  baseUrl?: string
}

/** The address a survey's link starts with. */
export function surveyAppUrl(): string {
  return process.env.NEXTAUTH_URL || process.env.APP_URL || ""
}

function signUnsubToken(orgId: string, surveyId: string, email: string): string {
  const secret = process.env.NEXTAUTH_SECRET || "ld-survey-unsub"
  return crypto
    .createHmac("sha256", secret)
    .update(`${orgId}:${surveyId}:${email.toLowerCase()}`)
    .digest("hex")
    .slice(0, 32)
}

export function verifyUnsubToken(orgId: string, surveyId: string, email: string, token: string): boolean {
  const expected = signUnsubToken(orgId, surveyId, email)
  const a = Buffer.from(expected)
  const b = Buffer.from(token)
  if (a.length !== b.length) return false
  try {
    return crypto.timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/** Whether the client asked us, on their card or by STOP, not to write this way. */
async function refuses(orgId: string, surveyId: string, person: { contactId?: string | null; email?: string | null; phone?: string | null }, channel: InvitationChannel): Promise<boolean> {
  if (person.contactId && channel !== "web_chat") {
    const off = await prisma.channelPreference.findFirst({ where: { organizationId: orgId, contactId: person.contactId, channel, isOptedIn: false }, select: { id: true } })
    if (off) return true
  }
  const scope = [{ surveyId: null }, { surveyId }]
  if (channel === "email" && person.email) {
    return Boolean(await prisma.surveyUnsubscribe.findFirst({ where: { organizationId: orgId, email: person.email.trim().toLowerCase(), OR: scope }, select: { id: true } }))
  }
  if (channel === "sms" && person.phone) {
    // «+994 50 …» and «050 …» are one number.
    const rows: Array<{ phone: string | null }> = await prisma.surveyUnsubscribe.findMany({ where: { organizationId: orgId, phone: { not: null }, OR: scope }, select: { phone: true } })
    const key = phoneKey(person.phone)
    return rows.some((row) => (key ? phoneKey(row.phone) === key : row.phone === person.phone))
  }
  return false
}

/** Sends one invitation by one channel. The caller settles it: one invitation may go by two channels. */
export async function sendSurveyInvite({
  surveyId,
  organizationId,
  invitationId,
  email,
  phone,
  name,
  contactId,
  ticketId,
  channel = "email",
  webChatSessionId,
  companyMailOnly,
  reminder,
  baseUrl,
}: SendInviteInput): Promise<{ ok: boolean; error?: string }> {
  const survey = await prisma.survey.findFirst({
    where: { id: surveyId, organizationId, status: "active" },
  })
  if (!survey) return { ok: false, error: "survey not active" }
  if (await refuses(organizationId, surveyId, { contactId, email, phone }, channel)) return { ok: false, error: "unsubscribed" }

  const { locale, timezone } = await loadCustomerLanguage({ organizationId, contactId })
  const link = surveyLink({ appUrl: baseUrl || surveyAppUrl(), slug: survey.publicSlug, invitationId, locale })

  if (channel === "whatsapp") {
    if (!phone) return { ok: false, error: "no phone" }
    try {
      // Survey invites go out via a pre-approved Meta template when the
      // tenant has configured ChannelConfig.settings.whatsappSurveyTemplate.
      // Without a template, fall back to plain text inside the 23h session
      // window — the library itself blocks free-form text outside the
      // window, so this is safe (no policy violation).
      // A ticket's survey goes out from the number the ticket came in on, when the ticket knows it.
      let ticketSourceMeta: unknown = null
      if (ticketId) {
        try {
          const row = await prisma.ticket.findFirst({ where: { id: ticketId, organizationId }, select: { sourceMeta: true } })
          ticketSourceMeta = row?.sourceMeta ?? null
        } catch {
          // The older rule below still picks a number without it.
        }
      }
      const selection = await selectWhatsAppTicketChannel(organizationId, phone, ticketSourceMeta)
      if (!selection.id) return { ok: false, error: selection.error || "WhatsApp not configured" }
      const waConfig = await prisma.channelConfig.findFirst({
        where: { id: selection.id, organizationId, channelType: "whatsapp", isActive: true },
        select: { settings: true },
      })
      const settings = waConfig?.settings as Record<string, unknown> | null
      const templateName = typeof settings?.whatsappSurveyTemplate === "string" ? settings.whatsappSurveyTemplate : ""
      if (settings && Object.hasOwn(settings, "whatsappSurveyTemplate") && !templateName) {
        return { ok: false, error: "WhatsApp survey notifications disabled" }
      }
      const { sendWhatsAppMessage } = await import("@/lib/whatsapp")

      const fallbackText = `${survey.name}\n${link}`

      const r = templateName
        ? await sendWhatsAppMessage({
            to: phone,
            message: `[template:${templateName}]`,
            templateName,
            templateLanguage: typeof settings?.whatsappSurveyTemplateLanguage === "string" ? settings.whatsappSurveyTemplateLanguage || undefined : undefined,
            templateVariables: {
              "1": survey.name,
              "2": link,
              survey_name: survey.name,
              survey_link: link,
            },
            organizationId,
            channelConfigId: selection.id,
            contactId: contactId || undefined,
          })
        : await sendWhatsAppMessage({
            to: phone,
            message: fallbackText,
            organizationId,
            channelConfigId: selection.id,
            contactId: contactId || undefined,
          })

      if (!(r as { success?: boolean }).success) return { ok: false, error: (r as { error?: string })?.error || "whatsapp send failed" }
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "whatsapp error" }
    }
  }

  if (channel === "web_chat") {
    if (!webChatSessionId) return { ok: false, error: "no web-chat session" }
    try {
      const body = `${survey.name}\n${link}`
      await prisma.webChatMessage.create({
        data: {
          organizationId,
          sessionId: webChatSessionId,
          fromRole: "bot",
          text: body,
        },
      })
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "web-chat error" }
    }
  }

  if (channel === "sms") {
    if (!phone) return { ok: false, error: "no phone" }

    const result = await sendSms({ to: phone, message: surveySms(survey.name, link, locale), organizationId })
    return result.success ? { ok: true } : { ok: false, error: result.error || "sms send failed" }
  }

  if (!email) return { ok: false, error: "no email" }
  try {
    const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } })
    const words = surveyLetterWords(locale, reminder)
    // The company's own letter, with the way out of the list in it and in its headers.
    const letter = buildCampaignEmail({
      orgId: organizationId,
      to: email,
      subject: survey.name,
      html: renderWizardLetterHtml(
        { kind: "thanks", heading: survey.name, body: (reminder ? null : survey.description?.trim()) || words.text, buttonText: words.button, buttonUrl: link, preheader: words.text },
        await letterFooter(organizationId),
      ),
      recipient: { fullName: name ?? "", email },
      sender: { campaignName: survey.name, senderName: organization?.name || "", locale, timezone: timezone ?? "Asia/Baku", now: new Date() },
    })
    const result = await sendEmail({
      to: email,
      subject: letter.subject,
      html: letter.html,
      headers: letter.headers,
      organizationId,
      contactId: contactId || undefined,
      companyMailOnly,
    })
    return result.success ? { ok: true } : { ok: false, error: result.error === "Recipient unsubscribed" ? "unsubscribed" : result.error || "send failed" }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "send error" }
  }
}

/**
 * Pick the best closed-loop channel for a survey invite based on the
 * ticket's original source. Mirrors the per-source logic used by both the
 * immediate `triggerSurveysOnTicketResolved` path and the catch-up cron
 * — keep them in sync via this helper.
 *
 * Returns null when no usable channel exists for the contact.
 */
/** Type guard: does this unknown value look like `{ sessionId: string }`? */
function hasSessionId(v: unknown): v is { sessionId: string } {
  return (
    typeof v === "object" &&
    v !== null &&
    "sessionId" in v &&
    typeof (v as { sessionId: unknown }).sessionId === "string" &&
    (v as { sessionId: string }).sessionId.length > 0
  )
}

export function pickInviteChannel(input: {
  source: string | null | undefined
  sourceMeta: unknown
  contact: { email: string | null; phone: string | null }
  skipWhatsApp?: boolean
}): { channel: "email" | "whatsapp" | "web_chat" | "sms"; webChatSessionId: string | null } | null {
  const { source, sourceMeta, contact, skipWhatsApp } = input
  if (source === "whatsapp" && contact.phone && !skipWhatsApp) {
    return { channel: "whatsapp", webChatSessionId: null }
  }
  if (source === "web_chat" && hasSessionId(sourceMeta)) {
    return { channel: "web_chat", webChatSessionId: sourceMeta.sessionId }
  }
  if (contact.email) return { channel: "email", webChatSessionId: null }
  if (contact.phone) return { channel: "sms", webChatSessionId: null }
  return null
}

type Contact = { id: string; fullName: string | null; email: string | null; phone: string | null }

function triggersOf(survey: { triggers: unknown }): Record<string, unknown> {
  return survey.triggers && typeof survey.triggers === "object" && !Array.isArray(survey.triggers) ? (survey.triggers as Record<string, unknown>) : {}
}

/**
 * Carries one taken invitation to the client: the first channel, e-mail when that one fails, and an SMS beside
 * it when the survey asks for one. The same link everywhere, so it is still one answer.
 */
export async function deliverInvitation(input: {
  orgId: string
  surveyId: string
  invitationId: string
  contact: Contact
  channel: InvitationChannel
  webChatSessionId?: string | null
  ticketId?: string | null
  smsBackup?: boolean
}): Promise<boolean> {
  const send = (channel: InvitationChannel) => sendSurveyInvite({
    surveyId: input.surveyId,
    organizationId: input.orgId,
    invitationId: input.invitationId,
    email: input.contact.email,
    phone: input.contact.phone,
    name: input.contact.fullName,
    contactId: input.contact.id,
    ticketId: input.ticketId,
    channel,
    webChatSessionId: input.webChatSessionId,
  }).catch((error: unknown) => ({ ok: false, error: error instanceof Error ? error.message : "send error" }))

  let by: InvitationChannel | null = (await send(input.channel)).ok ? input.channel : null
  if (!by && input.channel !== "email" && input.contact.email) by = (await send("email")).ok ? "email" : null
  if (input.smsBackup && input.contact.phone && input.channel !== "sms" && (await send("sms")).ok) by ??= "sms"
  await settleInvitation({ orgId: input.orgId, surveyId: input.surveyId, invitationId: input.invitationId, sent: by !== null, channel: by ?? undefined })
  return by !== null
}

/**
 * Fire when a ticket transitions into "resolved": every active survey with the trigger asks the ticket's
 * client once about this ticket. The notice of the closing may already carry the invitation
 * (sendWhatsAppStatusNotification): then the ticket has asked, and nothing goes a second time.
 */
export async function triggerSurveysOnTicketResolved(
  orgId: string,
  ticket: { id: string; contactId: string | null; ticketNumber: string; source?: string | null; sourceMeta?: unknown },
  opts: { skipWhatsAppChannel?: boolean } = {},
): Promise<void> {
  if (!ticket.contactId) return
  const contact = await prisma.contact.findFirst({
    where: { id: ticket.contactId, organizationId: orgId },
    select: { email: true, phone: true, id: true, fullName: true },
  })
  if (!contact || (!contact.email && !contact.phone && !ticket.source)) return

  // The best channel by the shared helper — one rule with the catch-up job (`/api/cron/post-resolution-survey`).
  const picked = pickInviteChannel({ source: ticket.source, sourceMeta: ticket.sourceMeta, contact, skipWhatsApp: opts.skipWhatsAppChannel })
  if (!picked) return

  const surveys = await prisma.survey.findMany({ where: { organizationId: orgId, status: "active" } })
  for (const survey of surveys) {
    const triggers = triggersOf(survey)
    if (!triggers.afterTicketResolve) continue
    await askAboutTicket({ orgId, surveyId: survey.id, ticketId: ticket.id, contact, channel: picked.channel, webChatSessionId: picked.webChatSessionId, smsBackup: Boolean(triggers.smsBackup) })
  }
}

/** One survey about one ticket: null — this ticket has already asked. */
export async function askAboutTicket(input: {
  orgId: string
  surveyId: string
  ticketId: string
  contact: Contact
  channel: InvitationChannel
  webChatSessionId?: string | null
  smsBackup?: boolean
}): Promise<boolean | null> {
  const invitationId = await claimTicketInvitation({
    orgId: input.orgId,
    surveyId: input.surveyId,
    ticketId: input.ticketId,
    person: { contactId: input.contact.id, email: input.contact.email, phone: input.contact.phone },
    channel: input.channel,
  })
  return invitationId ? deliverInvitation({ ...input, invitationId }) : null
}

/**
 * A deal won, an invoice paid, a lead converted: every active survey with this trigger asks the client,
 * unless it asked them, or they answered it, in the last `REPEAT_DAYS`.
 */
async function runSurveyTrigger(
  orgId: string,
  triggerKey: "afterDealWon" | "afterInvoicePaid" | "afterLeadConverted",
  reason: InvitationReason,
  contactId: string | null,
): Promise<void> {
  if (!contactId) return
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, organizationId: orgId },
    select: { email: true, phone: true, id: true, fullName: true },
  })
  if (!contact?.email && !contact?.phone) return

  const surveys = await prisma.survey.findMany({ where: { organizationId: orgId, status: "active" } })
  for (const survey of surveys) {
    const triggers = triggersOf(survey)
    if (!triggers[triggerKey]) continue
    // An SMS costs money: it goes only to somebody without an e-mail.
    const channel: InvitationChannel = contact.email ? "email" : "sms"
    const { claimed } = await claimInvitations({
      orgId, surveyId: survey.id, reason, channel,
      people: [{ contactId: contact.id, email: contact.email, phone: contact.phone }],
    })
    if (claimed.length === 0) continue
    await deliverInvitation({ orgId, surveyId: survey.id, invitationId: claimed[0].invitationId, contact, channel, smsBackup: Boolean(triggers.smsBackup) })
  }
}

export async function triggerSurveysOnDealWon(orgId: string, contactId: string | null): Promise<void> {
  return runSurveyTrigger(orgId, "afterDealWon", "deal", contactId)
}

export async function triggerSurveysOnInvoicePaid(orgId: string, contactId: string | null): Promise<void> {
  return runSurveyTrigger(orgId, "afterInvoicePaid", "invoice", contactId)
}

export async function triggerSurveysOnLeadConverted(orgId: string, contactId: string | null): Promise<void> {
  return runSurveyTrigger(orgId, "afterLeadConverted", "lead", contactId)
}
