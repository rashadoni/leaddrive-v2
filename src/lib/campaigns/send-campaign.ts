import { resolveWhatsAppCampaignConfig } from "./whatsapp-config"
import { readNumberHealth } from "./whatsapp-number-health"
import { choosePace, DAY_MS, daysNeeded, suggestedPerDay, type NumberHealth, type WhatsAppPace } from "./whatsapp-pace"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { sendSms, isSmsConfigured } from "@/lib/sms"
import { withSignedRedirect } from "@/lib/tracking-link"
import { countCampaignPeople, enqueueWhatsAppCampaign, normalizeCampaignPhone, type WhatsAppDispatchRecipient, type WhatsAppDispatchPayload } from "@/lib/campaigns/whatsapp-dispatch"
import { sendTelegramText } from "@/lib/telegram"
import { campaignSentNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage } from "@/lib/notifications/notify-in-language"
import { trackContactEvent } from "@/lib/contact-events"
import { recordTouchpointsSafe, touchpointSourceKey } from "@/lib/marketing-attribution/touchpoint-recorder"
import { parseWhatsAppTemplateConfig, type WhatsAppTemplateConfig } from "@/lib/campaigns/social-broadcast"
import { phoneKey } from "@/lib/inbox/contact-link"
import {
  channelNotRefused,
  emailKey,
  missingAudience,
  oncePerAddress,
  segmentContactWhere,
  smsStoppedPhones,
  SEGMENT_MISSING,
  type AudienceRefusal,
} from "@/lib/campaigns/audience"
import { campaignFieldValues, fillCampaignText, unfilledCampaignFields, type CampaignSenderFields } from "@/lib/campaigns/content"
import { buildCampaignEmail, loadCampaignSender } from "@/lib/campaigns/email-message"
import { readWizardLetter, renderWizardLetterHtml, wizardLetterIsEmpty, wizardLetterTexts, type LetterFooter } from "@/lib/campaigns/wizard-letter"
import { emailSenderStatus, MAIL_NOT_CONNECTED } from "@/lib/email-sender"

/**
 * Campaign send logic, shared by the manual «Send Campaign» route
 * (`/api/v1/campaigns/[id]/send`) and the scheduled-send cron
 * (`src/lib/campaigns/scheduled-send-job.ts`).
 *
 * The caller owns tenancy (it must already be inside an RLS tenant scope for
 * `orgId`) and owns the claim that makes a send happen once: this module only
 * sends and writes the campaign's final status.
 */

type CampaignSendChannel = "email" | "sms" | "whatsapp" | "telegram"

/** HTTP-shaped outcome so the manual route can return it unchanged. */
export type CampaignSendResult = { status: number; body: Record<string, unknown> }

function sendResult(body: Record<string, unknown>, init?: { status: number }): CampaignSendResult {
  return { status: init?.status ?? 200, body }
}

export type CampaignRecord = {
  id: string
  name: string
  type: string
  subject: string | null
  templateId: string | null
  recipientMode: string
  recipientIds: unknown
  recipientSource: string | null
  segmentId: string | null
  flowData: unknown
  isAbTest: boolean
  testPercentage: number | null
  /** Who made the campaign — `{{manager_name}}` signs with this person's name. */
  createdBy?: string | null
}

export type CampaignRecipient = {
  id: string
  fullName: string
  kind?: "contact" | "lead"
  email?: string | null
  phone?: string | null
  whatsAppTo?: string | null
  telegramTo?: string | null
  company?: string | null
}

type LeadRecipientRow = {
  id: string
  email: string | null
  contactName: string
  companyName?: string | null
  phone?: string | null
  phoneWhatsApp?: string | null
  telegramHandle?: string | null
}

type ContactRecipientRow = {
  id: string
  fullName: string
  email?: string | null
  phone?: string | null
  company?: { name: string } | null
}

type TelegramMessageRow = {
  contactId: string | null
  metadata: unknown
}

type CampaignVariantRow = {
  id: string
  subject: string | null
  templateId: string | null
  htmlBody: string | null
  percentage: number
}

type CampaignSendContext = {
  campaign: CampaignRecord
  campaignId: string
  orgId: string
}

type CampaignPreparedPayload = {
  /** Who signs, in which language and on which clock — the values of the campaign fields. */
  sender: CampaignSenderFields
  htmlBody?: string
  smsBody?: string
  messageBody?: string
  whatsAppTemplate?: WhatsAppTemplateConfig | null
  whatsAppChannelConfigId?: string
  /** What Meta says of the sending number, read for this send. */
  whatsAppHealth?: NumberHealth
  whatsAppStart?: { pace: WhatsAppPace; used: number }
  whatsAppTemplateSpec?: { language: string; variables: string[]; header?: NonNullable<WhatsAppDispatchPayload["template"]>["header"] }
  telegramChannelConfigId?: string | null
}

type CampaignPrepareResult = { prepared: CampaignPreparedPayload } | { response: CampaignSendResult }
type CampaignRecipientResult = { recipients: CampaignRecipient[] } | { response: CampaignSendResult }

type CampaignChannelAdapter = {
  channel: CampaignSendChannel
  maxBatchSize: number
  prepare: (ctx: CampaignSendContext) => Promise<CampaignPrepareResult>
  resolveRecipients: (ctx: CampaignSendContext) => Promise<CampaignRecipientResult>
  send: (ctx: CampaignSendContext & {
    prepared: CampaignPreparedPayload
    recipients: CampaignRecipient[]
  }) => Promise<CampaignSendResult>
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function getRecipientIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []
}

function renderCampaignText(template: string, sender: CampaignSenderFields, recipient: CampaignRecipient): string {
  return fillCampaignText(template, campaignFieldValues({
    fullName: recipient.fullName,
    email: recipient.email,
    phone: recipient.phone || recipient.whatsAppTo,
    telegramTo: recipient.telegramTo,
    company: recipient.company,
  }, sender))
}

function renderWhatsAppTemplateVariables(
  variables: Record<string, string> | string[] | undefined,
  sender: CampaignSenderFields,
  recipient: CampaignRecipient,
): Record<string, string> | string[] | undefined {
  if (!variables) return undefined
  if (Array.isArray(variables)) {
    return variables.map((value) => renderCampaignText(value, sender, recipient))
  }
  return Object.fromEntries(
    Object.entries(variables).map(([key, value]) => [key, renderCampaignText(value, sender, recipient)]),
  )
}

function refuse(refusal: AudienceRefusal | { code: string; error: string; [key: string]: unknown }, status = 422): { response: CampaignSendResult } {
  return { response: sendResult({ ...refusal }, { status }) }
}

/**
 * A text that still names a field the campaign cannot fill is not sent: the
 * customer would read «{{service}}». The refusal names the fields.
 */
function refuseUnfilledFields(texts: readonly (string | null | undefined)[]): { response: CampaignSendResult } | null {
  const fields = unfilledCampaignFields(texts)
  if (fields.length === 0) return null
  return refuse({
    code: "UNFILLED_FIELDS",
    error: `The text names fields a campaign cannot fill: ${fields.map((field) => `{{${field}}}`).join(", ")}. Remove them or write the text in; nothing was sent.`,
    fields,
  })
}

/** Segment / source mode without its segment or source, or a segment that is gone. */
async function audienceWhere(
  orgId: string,
  campaign: CampaignRecord,
  base: Prisma.ContactWhereInput,
): Promise<{ where: Prisma.ContactWhereInput } | { response: CampaignSendResult }> {
  const missing = missingAudience(campaign)
  if (missing) return refuse(missing)
  const mode = campaign.recipientMode || "all"
  if (mode === "segment") {
    const segment = await segmentContactWhere(orgId, campaign.segmentId)
    if (!segment) return refuse(SEGMENT_MISSING)
    return { where: { AND: [segment, base] } }
  }
  if (mode === "source") return { where: { ...base, source: campaign.recipientSource! } }
  if (mode === "manual") return { where: { ...base, id: { in: getRecipientIds(campaign.recipientIds) } } }
  return { where: base }
}

function contactCompany(contact: ContactRecipientRow): string | null {
  return contact.company?.name ?? null
}

function leadDisplayName(lead: LeadRecipientRow): string {
  return lead.contactName || lead.email || lead.phoneWhatsApp || lead.phone || lead.telegramHandle || "Lead"
}

function extractTelegramChatId(metadata: unknown): string | null {
  if (!isObjectRecord(metadata)) return null
  const chatId = metadata.chatId
  if (typeof chatId === "string" && chatId) return chatId
  if (typeof chatId === "number") return String(chatId)
  return null
}

function socialContactOptInWhere(orgId: string, channel: "whatsapp" | "telegram"): Prisma.ContactWhereInput {
  return {
    channelPreferences: {
      none: { organizationId: orgId, channel, isOptedIn: false },
    },
  }
}

function mapContactToWhatsAppRecipient(contact: ContactRecipientRow): CampaignRecipient {
  return {
    id: contact.id,
    kind: "contact",
    fullName: contact.fullName,
    email: contact.email,
    phone: contact.phone,
    whatsAppTo: contact.phone,
    company: contactCompany(contact),
  }
}

function mapLeadToWhatsAppRecipient(lead: LeadRecipientRow): CampaignRecipient {
  const to = lead.phoneWhatsApp || lead.phone || null
  return {
    id: lead.id,
    kind: "lead",
    fullName: leadDisplayName(lead),
    email: lead.email,
    phone: lead.phone || lead.phoneWhatsApp || null,
    whatsAppTo: to,
    company: lead.companyName ?? null,
  }
}

function mapLeadToTelegramRecipient(lead: LeadRecipientRow): CampaignRecipient {
  return {
    id: lead.id,
    kind: "lead",
    fullName: leadDisplayName(lead),
    email: lead.email,
    phone: lead.phone,
    telegramTo: lead.telegramHandle || null,
    company: lead.companyName ?? null,
  }
}

async function prepareSmsCampaign({ orgId, campaign }: CampaignSendContext): Promise<CampaignPrepareResult> {
  const smsOk = await isSmsConfigured(orgId)
  if (!smsOk) {
    return {
      response: sendResult(
        { code: "CHANNEL_NOT_CONNECTED", channel: "sms", error: "SMS provider not configured. Go to Settings → VoIP to set up Twilio, Vonage or ATL first." },
        { status: 422 }
      ),
    }
  }

  const smsBody = campaign.subject || campaign.name
  const unfilled = refuseUnfilledFields([smsBody])
  if (unfilled) return unfilled
  return { prepared: { smsBody, sender: await loadCampaignSender(orgId, campaign) } }
}

/**
 * SMS goes to contacts and — in «all» and «leads only» — to leads, as the form
 * says («All contacts + leads», «Leads only»); until 2026-12-04 «Leads only»
 * sent to every contact with a phone. Skipped: a contact that turned SMS off on
 * its card, and any number that answered STOP (the inbound SMS webhook writes
 * it as an organization-wide opt-out). One SMS per number.
 */
async function resolveSmsRecipients({ campaign, orgId }: CampaignSendContext): Promise<CampaignRecipientResult> {
  const mode = campaign.recipientMode || "all"
  if (mode === "manual" && getRecipientIds(campaign.recipientIds).length === 0) {
    return { response: sendResult({ code: "NO_RECIPIENTS", error: "No recipients selected" }, { status: 400 }) }
  }

  const contactSelect = { id: true, phone: true, fullName: true, email: true, company: { select: { name: true } } } as const
  const leadSelect = { id: true, phone: true, contactName: true, email: true, companyName: true } as const
  const base: Prisma.ContactWhereInput = { organizationId: orgId, phone: { not: null }, NOT: { phone: "" }, ...channelNotRefused(orgId, "sms") }

  let contacts: ContactRecipientRow[] = []
  let leads: LeadRecipientRow[] = []
  if (mode !== "leads") {
    const audience = await audienceWhere(orgId, campaign, base)
    if ("response" in audience) return audience
    contacts = await prisma.contact.findMany({ where: audience.where, select: contactSelect })
  }
  if (mode === "leads" || mode === "all") {
    leads = await prisma.lead.findMany({
      where: { organizationId: orgId, phone: { not: null }, NOT: { phone: "" } },
      select: leadSelect,
    })
  }

  const stopped = await smsStoppedPhones(orgId)
  const recipients: CampaignRecipient[] = [
    ...contacts.map((contact) => ({ id: contact.id, kind: "contact" as const, fullName: contact.fullName, email: contact.email, phone: contact.phone, company: contactCompany(contact) })),
    ...leads.map((lead) => ({ id: lead.id, kind: "lead" as const, fullName: leadDisplayName(lead), email: lead.email, phone: lead.phone ?? null, company: lead.companyName ?? null })),
  ].filter((recipient) => {
    const key = phoneKey(recipient.phone)
    return !key || !stopped.has(key)
  })
  return { recipients: oncePerAddress(recipients, (recipient) => phoneKey(recipient.phone) ?? (recipient.phone || null)) }
}

async function sendSmsCampaign({
  campaign,
  orgId,
  prepared,
  recipients,
}: CampaignSendContext & { prepared: CampaignPreparedPayload; recipients: CampaignRecipient[] }): Promise<CampaignSendResult> {
  const smsBody = prepared.smsBody || campaign.subject || campaign.name
  let sentSms = 0
  const smsErrors: string[] = []
  const deliveredContactIds: string[] = []

  // C9 #16 — wrap the first link in the body with the sms-click tracker so a
  // click records an `sms_clicked` touchpoint. Per-recipient (contactId in
  // the link). No link in the body → nothing to wrap (no sms_clicked).
  // Trim trailing punctuation the greedy match would otherwise swallow
  // (e.g. "visit https://x.com/y." → drop the period from the link).
  const firstUrl = smsBody.match(/https?:\/\/[^\s]+/)?.[0]?.replace(/[.,;:!?)\]}]+$/, "") ?? null
  const trackBase = (process.env.NEXT_PUBLIC_APP_URL || "https://app.leaddrivecrm.org").replace(/\/$/, "")
  // The tracked link carries a contact; a lead's SMS keeps the plain link.
  const wrapSmsBody = (recipient: CampaignRecipient) => {
    const body = renderCampaignText(smsBody, prepared.sender, recipient)
    return firstUrl && recipient.kind !== "lead"
      ? body.replace(
          firstUrl,
          withSignedRedirect(`${trackBase}/api/v1/tracking/sms-click?c=${campaign.id}&k=${recipient.id}&url=${encodeURIComponent(firstUrl)}`, firstUrl),
        )
      : body
  }

  for (const recipient of recipients) {
    if (!recipient.phone) continue
    const res = await sendSms({ to: recipient.phone, message: wrapSmsBody(recipient), organizationId: orgId })
    if (res.success) {
      sentSms++
      if (recipient.kind !== "lead") {
        deliveredContactIds.push(recipient.id)
        trackContactEvent(orgId, recipient.id, "sms_sent", { campaignId: campaign.id, messageId: res.messageId }).catch(() => {})
      }
    } else if (smsErrors.length < 3) {
      smsErrors.push(`${recipient.phone}: ${res.error}`)
    }
  }

  // SMS attribution for segmentation (TT §3.3 "SMS kampaniyaları" source).
  // Stamps lastSmsCampaignId + lastSmsAt on every contact that successfully
  // received this blast so segments can filter "received SMS campaign X".
  if (deliveredContactIds.length > 0) {
    await prisma.contact.updateMany({
      where: { organizationId: orgId, id: { in: deliveredContactIds } },
      data: { lastSmsCampaignId: campaign.id, lastSmsAt: new Date() },
    }).catch((e: unknown) => console.error("[campaigns/send] SMS attribution update failed:", e))

    // C9 #16 — sms_sent attribution touchpoints, one per delivered contact.
    // Idempotent per (campaign, contact); fire-and-forget so a touchpoint
    // failure can't break the send response. (sms_sent carries engagement
    // weight 0.2 from #12 — a delivery is a weak signal vs a click.)
    const now = new Date()
    void recordTouchpointsSafe(orgId, deliveredContactIds.map((contactId) => ({
      contactId,
      campaignId: campaign.id,
      channel: "sms",
      touchpointType: "sms_sent",
      occurredAt: now,
      sourceKey: touchpointSourceKey.smsSent(campaign.id, contactId),
      metadata: { campaignName: campaign.name },
    })))
  }

  await prisma.campaign.update({
    where: { id: campaign.id },
    data: {
      status: sentSms > 0 ? "sent" : "draft",
      sentAt: sentSms > 0 ? new Date() : undefined,
      totalSent: sentSms,
      totalRecipients: recipients.length,
    },
  })

  notifyInLanguage({
    organizationId: orgId,
    userId: "",
    type: sentSms > 0 ? "success" : "warning",
    text: campaignSentNotice({ name: campaign.name, channel: "sms", sent: sentSms, total: recipients.length }),
    entityType: "campaign",
    entityId: campaign.id,
  }).catch(() => {})

  return sendResult({
    success: sentSms > 0,
    data: { sent: sentSms, total: recipients.length, errors: smsErrors, channel: "sms" },
  })
}

export const LETTER_EMPTY = {
  code: "LETTER_EMPTY",
  error: "The letter has neither a heading nor a text. Write the letter; nothing was sent.",
} as const

/** The name and address at the foot of a wizard letter: «Our requisites», else the organization. */
export async function letterFooter(orgId: string): Promise<LetterFooter> {
  const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
  const settings = isObjectRecord(organization?.settings) ? organization.settings : {}
  const invoice = isObjectRecord(settings.invoice) ? settings.invoice : {}
  const companyName = typeof invoice.companyName === "string" && invoice.companyName.trim() ? invoice.companyName.trim() : organization?.name || ""
  const address = typeof invoice.companyAddress === "string" ? invoice.companyAddress.trim() : ""
  return { companyName, address }
}

/**
 * The letter of an e-mail campaign before it is filled for a recipient: the
 * wizard's letter when the campaign has one, else its template, else a line
 * with the subject. The send and the test letter to oneself read it here.
 */
export async function campaignEmailBody(
  orgId: string,
  campaign: Pick<CampaignRecord, "subject" | "name" | "templateId" | "flowData">,
): Promise<{ htmlBody: string; texts: (string | null)[] } | { refusal: Record<string, unknown> }> {
  const letter = readWizardLetter(campaign.flowData)
  if (letter) {
    if (wizardLetterIsEmpty(letter)) return { refusal: { ...LETTER_EMPTY } }
    const htmlBody = renderWizardLetterHtml(letter, await letterFooter(orgId))
    return { htmlBody, texts: [campaign.subject, ...wizardLetterTexts(letter)] }
  }
  let htmlBody = `<p>${campaign.subject || campaign.name}</p>`
  if (campaign.templateId) {
    const template = await prisma.emailTemplate.findFirst({
      where: { id: campaign.templateId, organizationId: orgId },
    })
    if (template?.htmlBody) htmlBody = template.htmlBody
  }
  return { htmlBody, texts: [campaign.subject, htmlBody] }
}

async function prepareEmailCampaign({ campaign, orgId }: CampaignSendContext): Promise<CampaignPrepareResult> {
  // No way out for mail — nothing is tried. Before 2026-12-05 every letter
  // failed on its own and the campaign reported «sent 0 of N».
  const sender = await emailSenderStatus(orgId)
  if (!sender.ready) return refuse({ ...MAIL_NOT_CONNECTED })

  // Load the letter before recipient resolution to preserve the old route order.
  const body = await campaignEmailBody(orgId, campaign)
  if ("refusal" in body) return refuse(body.refusal as { code: string; error: string })
  const htmlBody = body.htmlBody

  // Every text that can reach a recipient — the A/B variants included — is
  // checked before the first letter leaves.
  const texts: (string | null)[] = [...body.texts]
  if (campaign.isAbTest) {
    const variants = await prisma.campaignVariant.findMany({ where: { campaignId: campaign.id }, select: { subject: true, htmlBody: true, templateId: true } })
    for (const variant of variants) {
      texts.push(variant.subject, variant.htmlBody)
      if (!variant.htmlBody && variant.templateId) {
        const template = await prisma.emailTemplate.findFirst({ where: { id: variant.templateId, organizationId: orgId }, select: { htmlBody: true } })
        texts.push(template?.htmlBody ?? null)
      }
    }
  }
  const unfilled = refuseUnfilledFields(texts)
  if (unfilled) return unfilled

  return { prepared: { htmlBody, sender: await loadCampaignSender(orgId, campaign) } }
}

/**
 * Contacts with an address that did not turn e-mail off on their card, leads
 * in «all» and «leads only». One letter per address: a contact and a lead with
 * the same e-mail used to get it twice. The organization-wide opt-out (the
 * unsubscribe link) is checked by `sendEmail` itself, before every letter.
 */
async function resolveEmailRecipients({ campaign, orgId }: CampaignSendContext): Promise<CampaignRecipientResult> {
  const mode = campaign.recipientMode || "all"
  if (mode === "manual" && getRecipientIds(campaign.recipientIds).length === 0) {
    return { response: sendResult({ code: "NO_RECIPIENTS", error: "Не выбраны получатели" }, { status: 400 }) }
  }

  const base: Prisma.ContactWhereInput = { organizationId: orgId, email: { not: null }, NOT: { email: "" }, ...channelNotRefused(orgId, "email") }
  let contacts: ContactRecipientRow[] = []
  let leads: LeadRecipientRow[] = []
  if (mode !== "leads") {
    const audience = await audienceWhere(orgId, campaign, base)
    if ("response" in audience) return audience
    contacts = await prisma.contact.findMany({
      where: audience.where,
      select: { id: true, email: true, fullName: true, company: { select: { name: true } } },
    })
  }
  if (mode === "leads" || mode === "all") {
    leads = await prisma.lead.findMany({
      where: { organizationId: orgId, email: { not: null }, NOT: { email: "" } },
      select: { id: true, email: true, contactName: true, companyName: true },
    })
  }

  const recipients: CampaignRecipient[] = [
    ...contacts.map((contact) => ({ id: contact.id, kind: "contact" as const, fullName: contact.fullName, email: contact.email, company: contactCompany(contact) })),
    ...leads.map((lead) => ({ id: lead.id, kind: "lead" as const, fullName: lead.contactName, email: lead.email, company: lead.companyName ?? null })),
  ]
  return { recipients: oncePerAddress(recipients, (recipient) => emailKey(recipient.email)) }
}

export type EmailAudiencePreview = {
  /** Contacts and leads in the chosen group. */
  total: number
  /** Who gets the letter — what the send reaches. */
  eligible: number
  /** No address, or not an address. */
  noAddress: number
  /** Turned e-mail off on their card. */
  refused: number
  /** Left the list from an earlier letter. */
  unsubscribed: number
  /** One address on two cards — the letter goes once. */
  duplicates: number
  /** Of those who get it: no name, so the greeting has none. */
  noName: number
  /** The first few who get it. */
  sample: { name: string; company: string | null }[]
}

const SURVEY_UNSUBSCRIBE_CHUNK = 5000

/**
 * Who an e-mail campaign would reach, and why the rest would not — read with
 * the send's own rules (`resolveEmailRecipients` and the opt-out `sendEmail`
 * checks), so the number the wizard shows is the number that goes out.
 */
export async function previewEmailAudience(
  orgId: string,
  input: Pick<CampaignRecord, "recipientMode" | "recipientIds" | "recipientSource" | "segmentId">,
): Promise<{ preview: EmailAudiencePreview } | { refusal: Record<string, unknown> }> {
  const record: CampaignRecord = {
    id: "", name: "", type: "email", subject: null, templateId: null, flowData: null, isAbTest: false, testPercentage: null,
    ...input,
  }
  const mode = record.recipientMode || "all"
  if (mode === "manual" && getRecipientIds(record.recipientIds).length === 0) {
    return { refusal: { code: "NO_RECIPIENTS", error: "Не выбраны получатели" } }
  }

  type Row = CampaignRecipient & { refusedEmail?: boolean }
  const contacts: Row[] = []
  const leads: Row[] = []
  if (mode !== "leads") {
    const audience = await audienceWhere(orgId, record, { organizationId: orgId })
    if ("response" in audience) return { refusal: audience.response.body }
    const rows = await prisma.contact.findMany({
      where: audience.where,
      select: {
        id: true, email: true, fullName: true, company: { select: { name: true } },
        channelPreferences: { where: { organizationId: orgId, channel: "email", isOptedIn: false }, select: { id: true }, take: 1 },
      },
      orderBy: { createdAt: "asc" },
    })
    for (const row of rows) {
      contacts.push({
        id: row.id, kind: "contact", fullName: row.fullName, email: row.email, company: row.company?.name ?? null,
        refusedEmail: row.channelPreferences.length > 0,
      })
    }
  }
  if (mode === "leads" || mode === "all") {
    const rows = await prisma.lead.findMany({
      where: { organizationId: orgId },
      select: { id: true, email: true, contactName: true, companyName: true },
      orderBy: { createdAt: "asc" },
    })
    for (const row of rows) leads.push({ id: row.id, kind: "lead", fullName: row.contactName, email: row.email, company: row.companyName ?? null })
  }

  let noAddress = 0
  let refused = 0
  const candidates: Row[] = []
  for (const row of [...contacts, ...leads]) {
    if (!emailKey(row.email)) noAddress++
    else if (row.refusedEmail) refused++
    else candidates.push(row)
  }
  const unique = oncePerAddress(candidates, (row) => emailKey(row.email))

  // `sendEmail` skips an address that left the list, comparing it in lower case.
  const left = new Set<string>()
  const addresses = Array.from(new Set(unique.map((row) => (row.email || "").toLowerCase())))
  for (let offset = 0; offset < addresses.length; offset += SURVEY_UNSUBSCRIBE_CHUNK) {
    const chunk = addresses.slice(offset, offset + SURVEY_UNSUBSCRIBE_CHUNK)
    const rows = await prisma.surveyUnsubscribe.findMany({
      where: { organizationId: orgId, surveyId: null, email: { in: chunk } },
      select: { email: true },
    })
    for (const row of rows) if (row.email) left.add(row.email)
  }
  const eligible = unique.filter((row) => !left.has((row.email || "").toLowerCase()))

  return {
    preview: {
      total: contacts.length + leads.length,
      eligible: eligible.length,
      noAddress,
      refused,
      unsubscribed: unique.length - eligible.length,
      duplicates: candidates.length - unique.length,
      noName: eligible.filter((row) => !row.fullName.trim()).length,
      sample: eligible.slice(0, 4).map((row) => ({ name: row.fullName, company: row.company ?? null })),
    },
  }
}

/** How the A/B holdout remembers a recipient: a contact by its id, a lead as `lead:<id>`. */
export function holdoutRef(recipient: Pick<CampaignRecipient, "id" | "kind">): string {
  return recipient.kind === "lead" ? `lead:${recipient.id}` : recipient.id
}

/** Send one campaign letter; the caller counts the outcome. Also sends the A/B winner to the rest. */
export async function sendCampaignLetter(args: {
  orgId: string
  campaign: CampaignRecord
  sender: CampaignSenderFields
  recipient: CampaignRecipient
  subject: string
  html: string
  templateId?: string
  variantId?: string
}) {
  const { orgId, campaign, recipient } = args
  const message = buildCampaignEmail({
    orgId,
    to: recipient.email!,
    subject: args.subject,
    html: args.html,
    recipient: { fullName: recipient.fullName, email: recipient.email, phone: recipient.phone, company: recipient.company },
    sender: args.sender,
  })
  const result = await sendEmail({
    to: recipient.email!,
    subject: message.subject,
    html: message.html,
    headers: message.headers,
    organizationId: orgId,
    campaignId: campaign.id,
    templateId: args.templateId,
    ...(recipient.kind === "lead" ? { leadId: recipient.id } : { contactId: recipient.id }),
    variantId: args.variantId,
    // A campaign leaves only from the company's verified domain (owner 2026-12-05: «Только своя почта»).
    companyMailOnly: true,
  })
  if (result.success && recipient.kind !== "lead") {
    trackContactEvent(orgId, recipient.id, "email_sent", { campaignId: campaign.id, ...(args.variantId ? { variantId: args.variantId } : {}) }).catch(() => {})
  }
  return result
}

async function sendEmailCampaign({
  campaign,
  orgId,
  prepared,
  recipients,
}: CampaignSendContext & { prepared: CampaignPreparedPayload; recipients: CampaignRecipient[] }): Promise<CampaignSendResult> {
  const htmlBody = prepared.htmlBody || `<p>${campaign.subject || campaign.name}</p>`
  let sentCount = 0
  let unsubscribedCount = 0
  const errors: string[] = []

  // Check if A/B test.
  const variants: CampaignVariantRow[] = campaign.isAbTest
    ? await prisma.campaignVariant.findMany({ where: { campaignId: campaign.id }, orderBy: { createdAt: "asc" } })
    : []

  if (campaign.isAbTest && variants.length >= 2) {
    // === A/B TEST MODE ===
    // The test part goes now; the rest («holdout») gets the winning variant
    // from the scheduled-send cron when the test time is over
    // (`src/lib/campaigns/ab-test-winner.ts`).
    const testPct = campaign.testPercentage ?? 20
    const testSize = Math.max(2, Math.floor(recipients.length * testPct / 100))

    // Shuffle contacts.
    for (let i = recipients.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [recipients[i], recipients[j]] = [recipients[j], recipients[i]]
    }

    const testContacts = recipients.slice(0, testSize)
    const holdoutContacts = recipients.slice(testSize)

    // Distribute test contacts among variants by percentage. The last variant
    // takes what rounding left over — before, those recipients got nothing at
    // all: not a variant, and not the winner either.
    const totalPct = variants.reduce((sum, variant) => sum + variant.percentage, 0) || 100
    let offset = 0

    for (const [index, variant] of variants.entries()) {
      const last = index === variants.length - 1
      const variantSize = last
        ? Math.max(0, testContacts.length - offset)
        : Math.max(1, Math.floor(testContacts.length * variant.percentage / totalPct))
      const variantContacts = testContacts.slice(offset, offset + variantSize)
      offset += variantSize

      // Load variant template if specified.
      let variantHtml = htmlBody
      if (variant.htmlBody) {
        variantHtml = variant.htmlBody
      } else if (variant.templateId) {
        const vTemplate = await prisma.emailTemplate.findFirst({ where: { id: variant.templateId, organizationId: orgId } })
        if (vTemplate?.htmlBody) variantHtml = vTemplate.htmlBody
      }

      let variantSentCount = 0
      for (const contact of variantContacts) {
        if (!contact.email) continue
        const result = await sendCampaignLetter({
          orgId, campaign, sender: prepared.sender, recipient: contact,
          subject: variant.subject ?? campaign.subject ?? campaign.name,
          html: variantHtml,
          templateId: variant.templateId ?? campaign.templateId ?? undefined,
          variantId: variant.id,
        })
        if (result.success) {
          sentCount++
          variantSentCount++
        } else if (result.error === "Recipient unsubscribed") {
          unsubscribedCount++
        } else if (errors.length < 3) {
          errors.push(`${contact.email}: ${result.error}`)
        }
      }

      // Accurate variant stats — actually-delivered count, not attempted.
      await prisma.campaignVariant.update({
        where: { id: variant.id },
        data: { totalSent: variantSentCount },
      })
    }

    // The rest wait for the winner. A lead is stored as `lead:<id>`, a contact
    // as its bare id — the format older campaigns already have
    // (`holdoutRecipientRefs` in `ab-test-winner.ts` reads both).
    const holdoutIds = holdoutContacts.map((recipient) => holdoutRef(recipient))

    await prisma.campaign.update({
      where: { id: campaign.id },
      data: {
        status: "ab_testing",
        sentAt: new Date(),
        totalSent: sentCount,
        totalRecipients: recipients.length,
        totalUnsubscribed: unsubscribedCount,
        holdoutIds,
      },
    })
  } else {
    // === NORMAL MODE ===
    for (const contact of recipients) {
      if (!contact.email) continue
      const result = await sendCampaignLetter({
        orgId, campaign, sender: prepared.sender, recipient: contact,
        subject: campaign.subject || campaign.name,
        html: htmlBody,
        templateId: campaign.templateId || undefined,
      })
      if (result.success) {
        sentCount++
      } else if (result.error === "Recipient unsubscribed") {
        unsubscribedCount++
      } else if (errors.length < 3) {
        errors.push(`${contact.email}: ${result.error}`)
      }
    }

    // Update campaign stats — totalUnsubscribed reflects how many recipients
    // had a global opt-out and were skipped by sendEmail's compliance layer.
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: {
        status: sentCount > 0 ? "sent" : "draft",
        sentAt: sentCount > 0 ? new Date() : undefined,
        totalSent: sentCount,
        totalRecipients: recipients.length,
        totalUnsubscribed: unsubscribedCount,
      },
    })
  }

  // Notify org about campaign sent.
  notifyInLanguage({
    organizationId: orgId,
    userId: "",
    type: sentCount > 0 ? "success" : "warning",
    text: campaignSentNotice({ name: campaign.name, channel: "email", sent: sentCount, total: recipients.length }),
    entityType: "campaign",
    entityId: campaign.id,
  }).catch(() => {})

  return sendResult({
    success: sentCount > 0,
    data: { sent: sentCount, total: recipients.length, unsubscribed: unsubscribedCount, errors },
  })
}

async function prepareWhatsAppCampaign({ orgId, campaign }: CampaignSendContext): Promise<CampaignPrepareResult> {
  const config = await resolveWhatsAppCampaignConfig(orgId, campaign.flowData)
  if (!config) {
    return {
      response: sendResult(
        { code: "CHANNEL_NOT_CONNECTED", channel: "whatsapp", error: "WhatsApp provider not configured or sender not selected. Select an active sending channel; configure it in Settings → Channels → WhatsApp." },
        { status: 422 },
      ),
    }
  }

  const template = parseWhatsAppTemplateConfig(campaign.flowData)
  let spec: CampaignPreparedPayload["whatsAppTemplateSpec"]
  if (template) {
    const stored = await prisma.whatsAppTemplate.findFirst({ where: {
      organizationId: orgId, channelConfigId: config.id, name: template.name, status: "APPROVED",
      ...(template.languageCode ? { language: template.languageCode } : {}),
    } })
    if (!stored) return { response: sendResult({ error: "Sync and select an approved WhatsApp template for the sending number." }, { status: 422 }) }
    let header: NonNullable<WhatsAppDispatchPayload["template"]>["header"]
    const headerKey = stored.headerText?.match(/{{\s*([\w]+)\s*}}/)?.[1]
    if (stored.headerType === "TEXT" && headerKey) {
      if (!template.headerValue?.trim() || template.headerValue.length > 60) return { response: sendResult({ error: "Enter the template header value (up to 60 characters)." }, { status: 422 }) }
      header = { type: "text", text: template.headerValue, ...(/^\d+$/.test(headerKey) ? {} : { parameter_name: headerKey }) }
    } else if (["IMAGE", "VIDEO", "DOCUMENT"].includes(stored.headerType || "")) {
      let url: URL
      try { url = new URL(template.headerValue || "") } catch { return { response: sendResult({ error: "Enter a public HTTPS media URL for the template header." }, { status: 422 }) } }
      if (url.protocol !== "https:" || url.username || url.password) return { response: sendResult({ error: "The template media URL must use HTTPS without credentials." }, { status: 422 }) }
      header = { type: stored.headerType.toLowerCase() as "image" | "video" | "document", link: url.toString() }
    } else if (stored.headerType && stored.headerType !== "TEXT") {
      return { response: sendResult({ error: "This template header is not supported by campaigns. Select a text, image, video or document template." }, { status: 422 }) }
    }
    const needsButtonParameters = Array.isArray(stored.buttons) && stored.buttons.some((button: unknown) => {
      if (!isObjectRecord(button)) return false
      return button.type === "COPY_CODE" || String(button.url || "").includes("{{")
    })
    if (needsButtonParameters) {
      return { response: sendResult({ error: "This template needs dynamic button values. Select a template with static buttons." }, { status: 422 }) }
    }
    const variables = template.variables
    if ((stored.variables || []).some((key: string, index: number) => !String(Array.isArray(variables) ? variables[index] ?? "" : variables?.[key] ?? "").trim())) {
      return { response: sendResult({ error: "Fill all WhatsApp template variables before sending." }, { status: 422 }) }
    }
    spec = { language: stored.language, variables: stored.variables || [], header }
  }
  const messageBody = campaign.subject || campaign.name
  const templateValues = template?.variables ? (Array.isArray(template.variables) ? template.variables : Object.values(template.variables)) : []
  const unfilled = refuseUnfilledFields([
    ...(template ? [] : [messageBody]),
    ...templateValues,
    spec?.header?.type === "text" ? spec.header.text : null,
  ])
  if (unfilled) return unfilled
  return { prepared: {
    messageBody, whatsAppTemplate: template,
    whatsAppChannelConfigId: config.id, whatsAppTemplateSpec: spec, whatsAppHealth: await readNumberHealth(config),
    sender: await loadCampaignSender(orgId, campaign),
  } }
}

async function resolveWhatsAppRecipients({ campaign, orgId }: CampaignSendContext): Promise<CampaignRecipientResult> {
  const mode = campaign.recipientMode || "all"
  const missing = missingAudience(campaign)
  if (missing) return refuse(missing)
  const contactBaseWhere = {
    organizationId: orgId,
    phone: { not: null },
    ...socialContactOptInWhere(orgId, "whatsapp"),
  } satisfies Prisma.ContactWhereInput

  if (mode === "manual") {
    const ids = getRecipientIds(campaign.recipientIds)
    if (ids.length === 0) return { response: sendResult({ code: "NO_RECIPIENTS", error: "No recipients selected" }, { status: 400 }) }
    const contacts = await prisma.contact.findMany({
      where: { ...contactBaseWhere, id: { in: ids } },
      select: { id: true, phone: true, fullName: true, email: true, company: { select: { name: true } } },
    })
    return { recipients: contacts.map(mapContactToWhatsAppRecipient) }
  }

  if (mode === "segment") {
    const audience = await audienceWhere(orgId, campaign, contactBaseWhere)
    if ("response" in audience) return audience
    const contacts = await prisma.contact.findMany({
      where: audience.where,
      select: { id: true, phone: true, fullName: true, email: true, company: { select: { name: true } } },
    })
    return { recipients: contacts.map(mapContactToWhatsAppRecipient) }
  }

  if (mode === "source" && campaign.recipientSource) {
    const contacts = await prisma.contact.findMany({
      where: { ...contactBaseWhere, source: campaign.recipientSource },
      select: { id: true, phone: true, fullName: true, email: true, company: { select: { name: true } } },
    })
    return { recipients: contacts.map(mapContactToWhatsAppRecipient) }
  }

  if (mode === "contacts") {
    const contacts = await prisma.contact.findMany({
      where: contactBaseWhere,
      select: { id: true, phone: true, fullName: true, email: true, company: { select: { name: true } } },
    })
    return { recipients: contacts.map(mapContactToWhatsAppRecipient) }
  }

  if (mode === "leads") {
    const leads: LeadRecipientRow[] = await prisma.lead.findMany({
      where: { organizationId: orgId, OR: [{ phoneWhatsApp: { not: null } }, { phone: { not: null } }] },
      select: { id: true, email: true, contactName: true, companyName: true, phone: true, phoneWhatsApp: true },
    })
    return { recipients: leads.map(mapLeadToWhatsAppRecipient).filter((recipient) => recipient.whatsAppTo) }
  }

  const [contacts, leads] = await Promise.all([
    prisma.contact.findMany({
      where: contactBaseWhere,
      select: { id: true, phone: true, fullName: true, email: true, company: { select: { name: true } } },
    }),
    prisma.lead.findMany({
      where: { organizationId: orgId, OR: [{ phoneWhatsApp: { not: null } }, { phone: { not: null } }] },
      select: { id: true, email: true, contactName: true, companyName: true, phone: true, phoneWhatsApp: true },
    }),
  ])
  const leadRecipients: CampaignRecipient[] = leads
    .map(mapLeadToWhatsAppRecipient)
    .filter((recipient: CampaignRecipient) => Boolean(recipient.whatsAppTo))

  return {
    recipients: [
      ...contacts.map(mapContactToWhatsAppRecipient),
      ...leadRecipients,
    ],
  }
}

/** Every number that ever wrote to the company: these people know it, the rest have only its word for their consent. */
async function numbersThatWrote(orgId: string): Promise<Set<string>> {
  // `from` of an inbound row is the customer's profile name; the number is `metadata.waPhone` (rows without it kept it in `from`).
  const senders: Array<{ phone: string | null }> = await prisma.$queryRaw`
    SELECT DISTINCT COALESCE(NULLIF(metadata->>'waPhone', ''), "from") AS phone
    FROM "channel_messages"
    WHERE "organizationId" = ${orgId} AND "channelType" = 'whatsapp' AND direction = 'inbound'`
  return new Set(senders.map(sender => normalizeCampaignPhone(sender.phone)).filter((phone): phone is string => Boolean(phone)))
}

function campaignPhones(recipients: CampaignRecipient[]): string[] {
  return [...new Set(recipients.map(recipient => normalizeCampaignPhone(recipient.whatsAppTo)).filter((phone): phone is string => Boolean(phone)))]
}

const peopleLastDay = (orgId: string, channelConfigId: string) =>
  countCampaignPeople(orgId, { channelConfigId }, new Date(Date.now() - DAY_MS))

export type WhatsAppSendCheck = {
  people: number
  /** Of them, never wrote to the company on WhatsApp. */
  neverWrote: number
  health: NumberHealth
  usedToday: number
  suggestedPerDay: number | null
}

/** What the person sees before a WhatsApp campaign goes: the send's own reading of the audience and of the number. */
export async function checkWhatsAppSend(campaign: CampaignRecord, orgId: string): Promise<{ check: WhatsAppSendCheck } | { response: CampaignSendResult }> {
  const ctx: CampaignSendContext = { campaign, campaignId: campaign.id, orgId }
  const prepared = await prepareWhatsAppCampaign(ctx)
  if ("response" in prepared) return prepared
  const resolved = await resolveWhatsAppRecipients(ctx)
  if ("response" in resolved) return resolved
  const phones = campaignPhones(resolved.recipients)
  if (!phones.length) return { response: sendResult({ code: "NO_RECIPIENTS", error: "No eligible recipients" }, { status: 422 }) }
  const [wrote, usedToday] = await Promise.all([numbersThatWrote(orgId), peopleLastDay(orgId, prepared.prepared.whatsAppChannelConfigId!)])
  const health = prepared.prepared.whatsAppHealth!
  return { check: {
    people: phones.length, neverWrote: phones.filter(phone => !wrote.has(phone)).length,
    health, usedToday, suggestedPerDay: suggestedPerDay(health),
  } }
}

async function sendWhatsAppCampaign({ campaign, orgId, prepared, recipients }: CampaignSendContext & {
  prepared: CampaignPreparedPayload; recipients: CampaignRecipient[]
}): Promise<CampaignSendResult> {
  const template = prepared.whatsAppTemplate
  const spec = prepared.whatsAppTemplateSpec
  const audience: WhatsAppDispatchRecipient[] = recipients.flatMap(recipient => {
    const phone = normalizeCampaignPhone(recipient.whatsAppTo)
    if (!phone) return []
    const variables = template && renderWhatsAppTemplateVariables(template.variables, prepared.sender, recipient)
    return [{ phone, ...(recipient.kind === "lead" ? { leadId: recipient.id } : { contactId: recipient.id }),
      payload: {
        body: renderCampaignText(prepared.messageBody || campaign.name, prepared.sender, recipient),
        ...(template && spec ? { template: {
          name: template.name, language: spec.language,
          ...(spec.header ? { header: spec.header.type === "text" ? { ...spec.header, text: renderCampaignText(spec.header.text, prepared.sender, recipient) } : spec.header } : {}),
          parameters: spec.variables.map((key, index) => ({
            type: "text" as const,
            text: String(Array.isArray(variables) ? variables[index] ?? "" : variables?.[key] ?? ""),
            ...(/^\d+$/.test(key) ? {} : { parameter_name: key }),
          })),
        } } : {}),
      },
    }]
  })
  const total = await enqueueWhatsAppCampaign(orgId, campaign.id, prepared.whatsAppChannelConfigId!, audience,
    prepared.whatsAppStart && { ...prepared.whatsAppStart, flowData: campaign.flowData })
  const perDay = prepared.whatsAppStart?.pace.perDay ?? null
  return sendResult({ success: true, data: {
    queued: total, total, sent: 0, channel: "whatsapp",
    ...(perDay ? { perDay, days: daysNeeded(total, perDay, prepared.whatsAppStart!.used) } : {}),
  } }, { status: 202 })
}

async function prepareTelegramCampaign({ orgId, campaign }: CampaignSendContext): Promise<CampaignPrepareResult> {
  const channel = await prisma.channelConfig.findFirst({
    where: { organizationId: orgId, channelType: "telegram", isActive: true },
    select: { id: true, botToken: true },
  })
  if (!channel?.botToken) {
    return {
      response: sendResult({ code: "CHANNEL_NOT_CONNECTED", channel: "telegram", error: "Telegram бот не настроен" }, { status: 422 }),
    }
  }

  const messageBody = campaign.subject || campaign.name
  const unfilled = refuseUnfilledFields([messageBody])
  if (unfilled) return unfilled
  return { prepared: { messageBody, telegramChannelConfigId: channel.id, sender: await loadCampaignSender(orgId, campaign) } }
}

async function hydrateTelegramContactRecipients(
  orgId: string,
  contacts: ContactRecipientRow[],
): Promise<CampaignRecipient[]> {
  if (contacts.length === 0) return []

  const messages: TelegramMessageRow[] = await prisma.channelMessage.findMany({
    where: {
      organizationId: orgId,
      channelType: "telegram",
      contactId: { in: contacts.map((contact) => contact.id) },
    },
    orderBy: { createdAt: "desc" },
    select: { contactId: true, metadata: true },
  })
  const chatByContact = new Map<string, string>()
  for (const message of messages) {
    if (!message.contactId || chatByContact.has(message.contactId)) continue
    const chatId = extractTelegramChatId(message.metadata)
    if (chatId) chatByContact.set(message.contactId, chatId)
  }

  return contacts.flatMap((contact) => {
    const chatId = chatByContact.get(contact.id)
    if (!chatId) return []
    return [{
      id: contact.id,
      kind: "contact" as const,
      fullName: contact.fullName,
      email: contact.email,
      phone: contact.phone,
      telegramTo: chatId,
      company: contactCompany(contact),
    }]
  })
}

async function resolveTelegramRecipients({ campaign, orgId }: CampaignSendContext): Promise<CampaignRecipientResult> {
  const mode = campaign.recipientMode || "all"
  const missing = missingAudience(campaign)
  if (missing) return refuse(missing)
  const contactBaseWhere = {
    organizationId: orgId,
    ...socialContactOptInWhere(orgId, "telegram"),
  } satisfies Prisma.ContactWhereInput

  if (mode === "manual") {
    const ids = getRecipientIds(campaign.recipientIds)
    if (ids.length === 0) return { response: sendResult({ code: "NO_RECIPIENTS", error: "No recipients selected" }, { status: 400 }) }
    const contacts = await prisma.contact.findMany({
      where: { ...contactBaseWhere, id: { in: ids } },
      select: { id: true, fullName: true, email: true, phone: true, company: { select: { name: true } } },
    })
    return { recipients: await hydrateTelegramContactRecipients(orgId, contacts) }
  }

  if (mode === "segment") {
    const audience = await audienceWhere(orgId, campaign, contactBaseWhere)
    if ("response" in audience) return audience
    const contacts = await prisma.contact.findMany({
      where: audience.where,
      select: { id: true, fullName: true, email: true, phone: true, company: { select: { name: true } } },
    })
    return { recipients: await hydrateTelegramContactRecipients(orgId, contacts) }
  }

  if (mode === "source" && campaign.recipientSource) {
    const contacts = await prisma.contact.findMany({
      where: { ...contactBaseWhere, source: campaign.recipientSource },
      select: { id: true, fullName: true, email: true, phone: true, company: { select: { name: true } } },
    })
    return { recipients: await hydrateTelegramContactRecipients(orgId, contacts) }
  }

  if (mode === "contacts") {
    const contacts = await prisma.contact.findMany({
      where: contactBaseWhere,
      select: { id: true, fullName: true, email: true, phone: true, company: { select: { name: true } } },
    })
    return { recipients: await hydrateTelegramContactRecipients(orgId, contacts) }
  }

  if (mode === "leads") {
    const leads: LeadRecipientRow[] = await prisma.lead.findMany({
      where: { organizationId: orgId, telegramHandle: { not: null } },
      select: { id: true, email: true, contactName: true, companyName: true, phone: true, telegramHandle: true },
    })
    return { recipients: leads.map(mapLeadToTelegramRecipient).filter((recipient) => recipient.telegramTo) }
  }

  const [contacts, leads] = await Promise.all([
    prisma.contact.findMany({
      where: contactBaseWhere,
      select: { id: true, fullName: true, email: true, phone: true, company: { select: { name: true } } },
    }),
    prisma.lead.findMany({
      where: { organizationId: orgId, telegramHandle: { not: null } },
      select: { id: true, email: true, contactName: true, companyName: true, phone: true, telegramHandle: true },
    }),
  ])
  const contactRecipients = await hydrateTelegramContactRecipients(orgId, contacts)
  const leadRecipients: CampaignRecipient[] = leads
    .map(mapLeadToTelegramRecipient)
    .filter((recipient: CampaignRecipient) => Boolean(recipient.telegramTo))

  return {
    recipients: [
      ...contactRecipients,
      ...leadRecipients,
    ],
  }
}

async function sendTelegramCampaign({
  campaign,
  orgId,
  prepared,
  recipients,
}: CampaignSendContext & { prepared: CampaignPreparedPayload; recipients: CampaignRecipient[] }): Promise<CampaignSendResult> {
  const bodyTemplate = prepared.messageBody || campaign.subject || campaign.name
  let sent = 0
  let skipped = 0
  const errors: string[] = []

  for (const recipient of recipients) {
    if (!recipient.telegramTo) {
      skipped++
      continue
    }
    const body = renderCampaignText(bodyTemplate, prepared.sender, recipient)
    const result = await sendTelegramText({
      organizationId: orgId,
      to: recipient.telegramTo,
      body,
      channelConfigId: prepared.telegramChannelConfigId,
      preferExplicitTo: true,
    })

    if (result.success) {
      sent++
      if (recipient.kind !== "lead") {
        trackContactEvent(orgId, recipient.id, "telegram_sent", {
          campaignId: campaign.id,
          messageId: result.messageId,
        }).catch(() => {})
      }
    } else {
      skipped++
      if (errors.length < 3) errors.push(`${recipient.telegramTo}: ${result.error || "Telegram send failed"}`)
    }
  }

  await prisma.campaign.update({
    where: { id: campaign.id },
    data: {
      status: sent > 0 ? "sent" : "draft",
      sentAt: sent > 0 ? new Date() : undefined,
      totalSent: sent,
      totalRecipients: recipients.length,
    },
  })

  notifyInLanguage({
    organizationId: orgId,
    userId: "",
    type: sent > 0 ? "success" : "warning",
    text: campaignSentNotice({ name: campaign.name, channel: "telegram", sent, total: recipients.length }),
    entityType: "campaign",
    entityId: campaign.id,
  }).catch(() => {})

  return sendResult({
    success: sent > 0,
    data: { sent, total: recipients.length, skipped, errors, channel: "telegram" },
  })
}

const emailCampaignAdapter: CampaignChannelAdapter = {
  channel: "email",
  maxBatchSize: 5000,
  prepare: prepareEmailCampaign,
  resolveRecipients: resolveEmailRecipients,
  send: sendEmailCampaign,
}

const smsCampaignAdapter: CampaignChannelAdapter = {
  channel: "sms",
  maxBatchSize: 1000,
  prepare: prepareSmsCampaign,
  resolveRecipients: resolveSmsRecipients,
  send: sendSmsCampaign,
}

const whatsAppCampaignAdapter: CampaignChannelAdapter = {
  channel: "whatsapp",
  maxBatchSize: 50_000,
  prepare: prepareWhatsAppCampaign,
  resolveRecipients: resolveWhatsAppRecipients,
  send: sendWhatsAppCampaign,
}

const telegramCampaignAdapter: CampaignChannelAdapter = {
  channel: "telegram",
  maxBatchSize: 1000,
  prepare: prepareTelegramCampaign,
  resolveRecipients: resolveTelegramRecipients,
  send: sendTelegramCampaign,
}

const campaignChannelAdapters = {
  email: emailCampaignAdapter,
  sms: smsCampaignAdapter,
  whatsapp: whatsAppCampaignAdapter,
  telegram: telegramCampaignAdapter,
} satisfies Record<CampaignSendChannel, CampaignChannelAdapter>

function getCampaignChannelAdapter(campaign: CampaignRecord): CampaignChannelAdapter {
  if (campaign.type === "sms") return campaignChannelAdapters.sms
  if (campaign.type === "whatsapp") return campaignChannelAdapters.whatsapp
  if (campaign.type === "telegram") return campaignChannelAdapters.telegram
  return campaignChannelAdapters.email
}

export type CampaignSendOutcome = CampaignSendResult & {
  /**
   * false — the campaign was refused before a single message left (channel not
   * configured, no recipients, a failure while loading them): its status was
   * NOT touched, and the caller decides what the campaign becomes.
   * true — the channel sender ran and wrote the final status itself
   * (sent / draft / ab_testing).
   */
  reachedSend: boolean
}

/**
 * Send one campaign. A throw from this function means it failed WHILE
 * sending — some recipients may already have their message — so a caller must
 * never retry it automatically.
 */
export async function sendCampaign(
  campaign: CampaignRecord,
  orgId: string,
  /** WhatsApp only, from the check before the send: people a day (null — all at once) and who vouched for their consent. */
  options: { perDay?: number | null; consentBy?: string | null } = {},
): Promise<CampaignSendOutcome> {
  const adapter = getCampaignChannelAdapter(campaign)
  const ctx: CampaignSendContext = { campaign, campaignId: campaign.id, orgId }

  let prepared: CampaignPreparedPayload
  let recipients: CampaignRecipient[]
  try {
    const preparedResult = await adapter.prepare(ctx)
    if ("response" in preparedResult) return { ...preparedResult.response, reachedSend: false }

    const recipientResult = await adapter.resolveRecipients(ctx)
    if ("response" in recipientResult) return { ...recipientResult.response, reachedSend: false }

    prepared = preparedResult.prepared
    if (recipientResult.recipients.length > adapter.maxBatchSize) {
      return { ...sendResult({ code: "AUDIENCE_TOO_LARGE", limit: adapter.maxBatchSize, error: `Campaign exceeds the ${adapter.maxBatchSize} recipient limit. Narrow the audience; no messages were sent.` }, { status: 422 }), reachedSend: false }
    }
    recipients = recipientResult.recipients
    if (!recipients.length || (adapter.channel === "whatsapp" && !recipients.some(r => normalizeCampaignPhone(r.whatsAppTo)))) {
      return { ...sendResult({ code: "NO_RECIPIENTS", error: "No eligible recipients" }, { status: 422 }), reachedSend: false }
    }
    if (adapter.channel === "whatsapp") {
      const used = await peopleLastDay(orgId, prepared.whatsAppChannelConfigId!)
      const health = prepared.whatsAppHealth ?? { quality: null, limit: null }
      const choice = choosePace({ requested: options.perDay, people: campaignPhones(recipients).length, used, health })
      if ("refusal" in choice) return { ...sendResult({ ...choice.refusal }, { status: 422 }), reachedSend: false }
      prepared.whatsAppStart = { used, pace: { perDay: choice.perDay, quality: health.quality, consentBy: options.consentBy ?? null } }
      if (choice.perDay) {
        // Those who know the company go first: a cold list shows its complaints on the later days, when it can be stopped.
        const wrote = await numbersThatWrote(orgId)
        const cold = (recipient: CampaignRecipient) => (wrote.has(normalizeCampaignPhone(recipient.whatsAppTo) ?? "") ? 0 : 1)
        recipients = [...recipients].sort((a, b) => cold(a) - cold(b))
      }
    }
  } catch (e) {
    console.error("[campaigns/send] failed before sending:", e)
    return { ...sendResult({ error: "Internal server error" }, { status: 500 }), reachedSend: false }
  }

  if (adapter.channel === "whatsapp") {
    try {
      return { ...await adapter.send({ ...ctx, prepared, recipients }), reachedSend: true }
    } catch {
      // A disconnected transaction response may still have committed. Reconcile
      // the durable ledger before returning the campaign to an editable state.
      const queued = await prisma.whatsAppCampaignDelivery.count({ where: { organizationId: orgId, campaignId: campaign.id } })
      if (queued) return { ...sendResult({ success: true, data: { queued, total: queued, sent: 0, channel: "whatsapp" } }, { status: 202 }), reachedSend: true }
      return { ...sendResult({ error: "Could not queue this campaign. No messages were sent." }, { status: 500 }), reachedSend: false }
    }
  }
  const result = await adapter.send({ ...ctx, prepared, recipients })
  return { ...result, reachedSend: true }
}
