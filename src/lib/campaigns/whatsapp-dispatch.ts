import { randomUUID } from "node:crypto"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { resolveWhatsAppConfig } from "@/lib/whatsapp"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { campaignPausedNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage } from "@/lib/notifications/notify-in-language"
import { readNumberHealth } from "./whatsapp-number-health"
import { DAY_MS, portionDay, qualityStop, readPace, stopReasonOf, withPace, type PauseReason, type WhatsAppPace } from "./whatsapp-pace"

export const WHATSAPP_DISPATCH_BATCH = 100
const LEASE_MS = 120_000
const MAX_ATTEMPTS = 3
/** How old the number's quality may be when a portion goes on. */
const QUALITY_MAX_AGE_MS = 10 * 60_000
/**
 * People already written to are counted over less than a day when a portion goes on: the next portion starts exactly a
 * day after the previous one, whose last messages went minutes later. Portions stand 24 hours apart, so a window of
 * 20 holds a whole one only when two came due together (the dispatcher stood still) — and then the second waits.
 */
const PORTION_WINDOW_MS = 20 * 60 * 60_000

export function normalizeCampaignPhone(value: string | null | undefined): string | null {
  const phone = (value || "").replace(/[\s()+.-]/g, "").replace(/^00/, "")
  return /^[1-9]\d{6,14}$/.test(phone) ? phone : null
}

const headerSchema = z.union([
  z.object({ type: z.literal("text"), text: z.string().min(1).max(60), parameter_name: z.string().optional() }),
  z.object({ type: z.enum(["image", "video", "document"]), link: z.url().refine(value => {
    const url = new URL(value)
    return url.protocol === "https:" && !url.username && !url.password
  }, "Use a public HTTPS media URL without credentials") }),
])
const payloadSchema = z.object({
  body: z.string().max(4096),
  template: z.object({
    name: z.string().min(1).max(512),
    language: z.string().min(2).max(20),
    header: headerSchema.optional(),
    parameters: z.array(z.object({
      type: z.literal("text"), text: z.string().max(1024), parameter_name: z.string().optional(),
    })).max(100),
  }).optional(),
})
export type WhatsAppDispatchPayload = z.infer<typeof payloadSchema>
export type WhatsAppDispatchRecipient = {
  phone: string
  contactId?: string
  leadId?: string
  payload: WhatsAppDispatchPayload
}

/** Atomic snapshot: a crash cannot expose a partially-created audience to the worker. */
export async function enqueueWhatsAppCampaign(
  orgId: string, campaignId: string, channelConfigId: string, recipients: WhatsAppDispatchRecipient[],
  /** `used` — people of today's portion already taken; `flowData` — the campaign's, which the pace is kept in. */
  start?: { pace: WhatsAppPace; used: number; flowData: unknown },
) {
  const unique = new Map<string, WhatsAppDispatchRecipient>()
  for (const recipient of recipients) {
    const phone = normalizeCampaignPhone(recipient.phone)
    if (phone && !unique.has(phone)) unique.set(phone, { ...recipient, phone, payload: payloadSchema.parse(recipient.payload) })
  }
  if (!unique.size) throw new Error("No valid WhatsApp recipients")
  const rows = [...unique.values()]
  const now = Date.now()
  await prisma.$transaction(async (tx: typeof prisma) => {
    for (let offset = 0; offset < rows.length; offset += 250) {
      await tx.whatsAppCampaignDelivery.createMany({
        data: rows.slice(offset, offset + 250).map((row, index) => ({
          ...(start?.pace.perDay ? { nextAttemptAt: new Date(now + DAY_MS * portionDay(offset + index, start.pace.perDay, start.used)) } : {}),
          id: randomUUID(), organizationId: orgId, campaignId, channelConfigId,
          recipientPhone: row.phone, contactId: row.contactId, leadId: row.leadId, payload: row.payload,
        })),
      })
    }
    const campaign = await tx.campaign.updateMany({
      where: { id: campaignId, organizationId: orgId, status: "sending" },
      data: { totalRecipients: rows.length, totalSent: 0, ...(start ? { flowData: withPace(start.flowData, start.pace) } : {}) },
    })
    if (campaign.count !== 1) throw new Error("Campaign is no longer sending")
  }, { timeout: 30_000 })
  return rows.length
}

/** Read-only preflight also used immediately before each send, so a later opt-out wins. */
/** The customer said STOP in WhatsApp or refused the channel on the card. Campaigns and journeys ask the same. */
export async function recipientIsSuppressed(orgId: string, phone: string, contactId?: string | null) {
  const conversationOptOut = await prisma.socialConversation.findFirst({
    where: { organizationId: orgId, platform: "whatsapp", metadata: { path: ["whatsappOptedOut"], equals: true },
      OR: [{ externalId: phone }, { externalId: `+${phone}` }] },
    select: { id: true },
  })
  if (conversationOptOut) return true
  const optedOut = await prisma.contact.findMany({
    where: {
      organizationId: orgId,
      channelPreferences: { some: { organizationId: orgId, channel: "whatsapp", isOptedIn: false } },
    },
    select: { id: true, phone: true, phones: true },
  })
  return optedOut.some((contact: { id: string; phone: string | null; phones?: string[] }) =>
    contact.id === contactId || [contact.phone, ...(contact.phones || [])].some(value => normalizeCampaignPhone(value) === phone))
}

export type DispatchOutcome = { status: "accepted" | "failed" | "unknown" | "pending" | "skipped"; messageId?: string; errorCode?: string; /** Meta refused the number or the template: the campaign waits for a person. */ stop?: PauseReason }

/** A provider timeout/invalid response is ambiguous; never retry it automatically. */
export async function deliverWhatsAppCampaignRecipient(row: {
  id?: string; campaignId?: string;
  organizationId: string; channelConfigId: string; recipientPhone: string;
  contactId?: string | null; leadId?: string | null; payload: unknown; attempts: number;
}): Promise<DispatchOutcome> {
  const parsed = payloadSchema.safeParse(row.payload)
  if (!parsed.success) return { status: "failed", errorCode: "invalid_payload" }
  const organization = await prisma.organization.findFirst({ where: { id: row.organizationId, isActive: true }, select: { id: true } })
  if (!organization) return { status: "skipped", errorCode: "organization_inactive" }
  const config = await resolveWhatsAppConfig(row.organizationId, { channelConfigId: row.channelConfigId })
  if (!config) return { status: "skipped", errorCode: "channel_unavailable" }
  if (await recipientIsSuppressed(row.organizationId, row.recipientPhone, row.contactId)) {
    return { status: "skipped", errorCode: "recipient_opted_out" }
  }
  const payload = parsed.data
  if (!payload.template) {
    const inbound = await prisma.channelMessage.findFirst({
      where: {
        organizationId: row.organizationId, channelConfigId: row.channelConfigId,
        channelType: "whatsapp", direction: "inbound",
        // Imported history opens no Cloud API window (lib/whatsapp-history-import).
        historyImportedAt: null,
        createdAt: { gte: new Date(Date.now() - 23 * 60 * 60 * 1000) },
        OR: [{ from: row.recipientPhone }, { from: `+${row.recipientPhone}` },
          { metadata: { path: ["waPhone"], equals: row.recipientPhone } }],
      }, select: { id: true },
    })
    if (!inbound) return { status: "skipped", errorCode: "outside_window_no_template" }
  }
  const components: Array<Record<string, unknown>> = []
  if (payload.template?.header) {
    const header = payload.template.header
    components.push({ type: "header", parameters: [header.type === "text" ? header : { type: header.type, [header.type]: { link: header.link } }] })
  }
  if (payload.template?.parameters.length) components.push({ type: "body", parameters: payload.template.parameters })
  const message = payload.template ? {
    type: "template", template: {
      name: payload.template.name, language: { code: payload.template.language },
      ...(components.length ? { components } : {}),
    },
  } : { type: "text", text: { body: payload.body } }
  let outcome: DispatchOutcome
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${config.phoneNumberId}/messages`, {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: row.recipientPhone,
        ...(row.id ? { biz_opaque_callback_data: `campaign:${row.id}` } : {}), ...message }),
    })
    const data = await res.json()
    if (!res.ok) {
      const code = Number(data?.error?.code)
      // Retry only explicit provider rejections for throughput, never a transport/server ambiguity.
      const stop = res.status < 500 ? stopReasonOf(code) : null
      // Meta said «not this one» before taking it: the recipient waits with the rest of the campaign.
      if (stop) return { status: "pending", errorCode: `meta_${code}`, stop }
      const retryable = res.status === 429 || [130429, 131056].includes(code)
      outcome = { status: res.status >= 500 ? "unknown" : retryable && row.attempts < MAX_ATTEMPTS ? "pending" : "failed", errorCode: Number.isFinite(code) ? `meta_${code}` : `http_${res.status}` }
    } else if (typeof data?.messages?.[0]?.id === "string") {
      outcome = { status: "accepted", messageId: data.messages[0].id }
    } else outcome = { status: "unknown", errorCode: "missing_provider_message_id" }
  } catch {
    return { status: "unknown", errorCode: "provider_outcome_unknown" }
  }
  if (outcome.status === "accepted") {
    const preview = payload.template ? `[template:${payload.template.name}]` : payload.body
    // Campaigns enter the shared inbox, but never mark an outbound message unread
    // or reopen a conversation that an operator already resolved.
    const conversation = await (async () => {
      const existing = await prisma.socialConversation.findFirst({
        where: { organizationId: row.organizationId, platform: "whatsapp",
          OR: [{ externalId: row.recipientPhone }, { externalId: `+${row.recipientPhone}` }] },
        select: { id: true, channelConfigId: true },
      })
      // The legacy inbox identity is unique per organization/phone, not per
      // sending number. Never attach B's message to a thread routed through A.
      if (existing && existing.channelConfigId !== config.id) return null
      if (existing) return prisma.socialConversation.update({ where: { id: existing.id },
        data: { lastMessage: preview.slice(0, 500), lastMessageAt: new Date() }, select: { id: true } })
      return prisma.socialConversation.upsert({
        where: { organizationId_platform_externalId: { organizationId: row.organizationId, platform: "whatsapp", externalId: row.recipientPhone } },
        create: { organizationId: row.organizationId, platform: "whatsapp", externalId: row.recipientPhone,
          channelConfigId: config.id, contactId: row.contactId || undefined, unreadCount: 0,
          lastMessage: preview.slice(0, 500), metadata: row.leadId ? { leadId: row.leadId } : {} },
        update: { lastMessage: preview.slice(0, 500), lastMessageAt: new Date() }, select: { id: true },
      })
    })().catch(() => null)
    // Logging failure cannot turn a provider-accepted send into a retry.
    await prisma.channelMessage.create({ data: {
      organizationId: row.organizationId, channelConfigId: config.id, channelType: "whatsapp",
      direction: "outbound", from: config.phoneNumberId, to: row.recipientPhone,
      contactId: row.contactId || undefined, leadId: row.leadId || undefined,
      conversationId: conversation?.id, body: preview,
      status: "sent", externalId: outcome.messageId,
      metadata: { waPhone: row.recipientPhone, waMessageId: outcome.messageId, campaignDispatch: true, campaignId: row.campaignId, dispatchId: row.id },
    } }).catch(() => {})
  }
  return outcome
}

export async function getWhatsAppCampaignProgress(orgId: string, campaignId: string, db: typeof prisma = prisma) {
  const groups = await db.whatsAppCampaignDelivery.groupBy({
    by: ["status"], where: { organizationId: orgId, campaignId }, _count: { _all: true },
  })
  const counts = Object.fromEntries(groups.map((g: { status: string; _count: { _all: number } }) => [g.status, g._count._all]))
  return counts as Record<string, number>
}

async function updateCampaignProgress(orgId: string, campaignId: string) {
  // Serialize recomputation before reading aggregates: a slower worker must not
  // overwrite a later receipt's counters or terminal state with an old snapshot.
  await prisma.$transaction(async (tx: typeof prisma) => {
    await tx.$queryRaw`SELECT id FROM campaigns WHERE id = ${campaignId} AND "organizationId" = ${orgId} FOR UPDATE`
    const counts = await getWhatsAppCampaignProgress(orgId, campaignId, tx)
    const totalSent = await tx.whatsAppCampaignDelivery.count({
      where: { organizationId: orgId, campaignId, acceptedAt: { not: null } },
    })
    const active = (counts.pending || 0) + (counts.sending || 0)
    await tx.campaign.updateMany({
      where: { id: campaignId, organizationId: orgId, status: { in: ["cancelled", "paused"] } }, data: { totalSent },
    })
    await tx.campaign.updateMany({
      where: { id: campaignId, organizationId: orgId, status: { in: ["sending", "sent", "failed"] } },
      data: { totalSent, ...(active === 0 ? { status: totalSent ? "sent" : "failed" } : {}) },
    })
    if (active === 0) await tx.campaign.updateMany({
      where: { id: campaignId, organizationId: orgId, sentAt: null, status: { in: ["sent", "failed"] } }, data: { sentAt: new Date() },
    })
  })
}

export async function recordWhatsAppCampaignStatus(orgId: string, externalId: string, status: string, callbackData?: string, providerCode?: unknown) {
  const deliveryId = callbackData?.match(/^campaign:([a-f\d-]{36})$/i)?.[1]
  const from: Record<string, string[]> = {
    sent: ["sending", "unknown"], delivered: ["sending", "unknown", "accepted"],
    read: ["sending", "unknown", "accepted", "delivered"], failed: ["sending", "unknown", "accepted"],
  }
  if (!from[status]) return
  const match = { organizationId: orgId, ...(deliveryId ? { id: deliveryId } : { externalId }) }
  await prisma.whatsAppCampaignDelivery.updateMany({
    where: { ...match, status: { in: from[status] } },
    data: { status: status === "sent" ? "accepted" : status, externalId, acceptedAt: new Date(),
      errorCode: status === "failed" ? "provider_delivery_failed" : null },
  })
  const row = await prisma.whatsAppCampaignDelivery.findFirst({ where: match, select: { campaignId: true } })
  if (row) await updateCampaignProgress(orgId, row.campaignId)
  const stop = status === "failed" ? stopReasonOf(providerCode) : null
  if (row && stop) await pauseCampaign(orgId, row.campaignId, stop)
}

/** People this number's campaigns wrote to since `since`. */
export async function countCampaignPeople(orgId: string, where: { channelConfigId?: string; campaignId?: string }, since: Date): Promise<number> {
  return prisma.whatsAppCampaignDelivery.count({ where: { organizationId: orgId, ...where, acceptedAt: { gte: since } } })
}

/** Stops the queue where it stands. Whoever flips the status tells the team, so it is told once. */
async function pauseCampaign(orgId: string, campaignId: string, reason: PauseReason) {
  const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, organizationId: orgId }, select: { name: true, flowData: true } })
  if (!campaign) return
  const pace: WhatsAppPace = { ...(readPace(campaign.flowData) ?? { perDay: null, quality: null }), reason, pausedAt: new Date().toISOString() }
  const paused = await prisma.campaign.updateMany({
    where: { id: campaignId, organizationId: orgId, status: "sending" },
    data: { status: "paused", flowData: withPace(campaign.flowData, pace) },
  })
  if (!paused.count) return
  await notifyInLanguage({
    organizationId: orgId, userId: "", type: "warning", text: campaignPausedNotice({ name: campaign.name, reason }),
    entityType: "campaign", entityId: campaignId,
  }).catch(() => {})
}

/** Lays the waiting recipients out again from now, in their order, `used` of today's portion being taken. */
async function layOutPortions(db: typeof prisma, orgId: string, campaignId: string, perDay: number | null, used: number, now: Date) {
  // The column has no time zone and the database's own zone is not UTC: the moment goes in as UTC words.
  const start = now.toISOString().replace("Z", "")
  const size = perDay ?? 1_000_000_000
  const taken = perDay === null ? 0 : Math.min(Math.max(0, used), perDay)
  await db.$executeRaw`
    UPDATE "whatsapp_campaign_deliveries" AS d
    SET "nextAttemptAt" = ${start}::timestamp + floor((q.n - 1 + ${taken}::int) / ${size}::int) * interval '24 hours'
    FROM (
      SELECT id, row_number() OVER (ORDER BY "nextAttemptAt", id)::int AS n
      FROM "whatsapp_campaign_deliveries"
      WHERE "organizationId" = ${orgId} AND "campaignId" = ${campaignId} AND status = 'pending'
    ) AS q
    WHERE d.id = q.id`
}

export type ResumeOutcome = "resumed" | "not_paused" | "channel_unavailable" | "quality_red"

/** A person decided to go on. Refused while Meta still rates the number low: the first message would stop it again. */
export async function resumeWhatsAppCampaign(orgId: string, campaignId: string, now = new Date()): Promise<ResumeOutcome> {
  const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, organizationId: orgId, type: "whatsapp", status: "paused" }, select: { flowData: true } })
  const waiting = campaign && await prisma.whatsAppCampaignDelivery.findFirst({ where: { organizationId: orgId, campaignId }, select: { channelConfigId: true } })
  if (!campaign || !waiting) return "not_paused"
  const config = await resolveWhatsAppConfig(orgId, { channelConfigId: waiting.channelConfigId })
  if (!config) return "channel_unavailable"
  const health = await readNumberHealth(config)
  if (health.quality === "RED") return "quality_red"
  const pace = readPace(campaign.flowData) ?? { perDay: null, quality: null }
  const used = pace.perDay ? await countCampaignPeople(orgId, { channelConfigId: config.id }, new Date(now.getTime() - DAY_MS)) : 0
  const resumed = await prisma.$transaction(async (tx: typeof prisma) => {
    const flipped = await tx.campaign.updateMany({
      where: { id: campaignId, organizationId: orgId, status: "paused" },
      data: { status: "sending", flowData: withPace(campaign.flowData, { ...pace, quality: health.quality, pausedAt: null, reason: null }) },
    })
    if (flipped.count) await layOutPortions(tx, orgId, campaignId, pace.perDay, used, now)
    return flipped.count === 1
  })
  if (!resumed) return "not_paused"
  // The pause may have come with the last recipient: then nothing waits, and the campaign is over.
  await updateCampaignProgress(orgId, campaignId)
  return "resumed"
}

/**
 * How many of a campaign's due recipients may go in this pass. 0 — none: it has just been paused, or today's portion
 * is out and the rest was moved to the next days. A campaign started before 2026-12-26 has no pace and goes as before.
 */
async function roomNow(orgId: string, campaignId: string, channelConfigId: string, now: Date): Promise<number> {
  const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, organizationId: orgId }, select: { status: true, flowData: true } })
  const pace = campaign?.status === "sending" ? readPace(campaign.flowData) : null
  if (!pace) return Infinity
  const config = await resolveWhatsAppConfig(orgId, { channelConfigId })
  const health = config ? await readNumberHealth(config, { maxAgeMs: QUALITY_MAX_AGE_MS }) : null
  const stop = health ? qualityStop(pace.quality, health.quality) : null
  if (stop) {
    await pauseCampaign(orgId, campaignId, stop)
    return 0
  }
  if (pace.perDay === null) return Infinity
  const sent = await countCampaignPeople(orgId, { campaignId }, new Date(now.getTime() - PORTION_WINDOW_MS))
  if (sent < pace.perDay) return pace.perDay - sent
  await layOutPortions(prisma, orgId, campaignId, pace.perDay, pace.perDay, now)
  return 0
}

/** The paused or portioned part of a campaign's page: when the next message goes, and why it stands. */
export async function getWhatsAppCampaignPace(orgId: string, campaign: { id: string; status: string; flowData: unknown }) {
  const pace = readPace(campaign.flowData)
  if (!pace) return null
  const next = campaign.status === "sending"
    ? await prisma.whatsAppCampaignDelivery.findFirst({ where: { organizationId: orgId, campaignId: campaign.id, status: "pending" }, orderBy: { nextAttemptAt: "asc" }, select: { nextAttemptAt: true } })
    : null
  return { perDay: pace.perDay, reason: campaign.status === "paused" ? pace.reason ?? null : null, nextAt: next?.nextAttemptAt ?? null }
}

/** Bounded work, claimed per recipient. Restart resumes pending rows; expired claims become unknown. */
export async function runWhatsAppCampaignDispatch(now = new Date()) {
  const rows = await runWithRlsBypass(() => prisma.whatsAppCampaignDelivery.findMany({
    // A paused campaign keeps its recipients in the queue, and they must not stand in front of everybody else's.
    where: { campaign: { status: { not: "paused" } }, OR: [{ status: "pending", nextAttemptAt: { lte: now } }, { status: "sending", claimedAt: { lt: new Date(now.getTime() - LEASE_MS) } }] },
    orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }], take: WHATSAPP_DISPATCH_BATCH,
  }))
  const summary = { processed: 0, accepted: 0, failed: 0, unknown: 0, retried: 0, skipped: 0 }
  const startedAt = Date.now()
  const room = new Map<string, number>()
  for (const row of rows) {
    if (Date.now() - startedAt > 40_000) break
    await runWithTenant(row.organizationId, async () => {
      if (row.status === "sending") {
        const expired = await prisma.whatsAppCampaignDelivery.updateMany({
          where: { id: row.id, organizationId: row.organizationId, status: "sending", claimedAt: { lt: new Date(now.getTime() - LEASE_MS) } },
          data: { status: "unknown", errorCode: "worker_interrupted" },
        })
        if (expired.count) { summary.unknown++; await updateCampaignProgress(row.organizationId, row.campaignId) }
        return
      }
      if (!room.has(row.campaignId)) {
        // A check that failed holds nothing back for good: the next pass asks again.
        room.set(row.campaignId, await roomNow(row.organizationId, row.campaignId, row.channelConfigId, now).catch(() => 0))
      }
      const left = room.get(row.campaignId)!
      if (left <= 0) return
      const claim = await prisma.whatsAppCampaignDelivery.updateMany({
        where: { id: row.id, organizationId: row.organizationId, status: "pending", nextAttemptAt: { lte: now } },
        data: { status: "sending", claimedAt: now, attempts: { increment: 1 } },
      })
      if (!claim.count) return
      room.set(row.campaignId, left - 1)
      let outcome: DispatchOutcome
      try {
        const campaign = await prisma.campaign.findFirst({ where: { id: row.campaignId, organizationId: row.organizationId }, select: { status: true } })
        outcome = campaign?.status === "sending"
          ? await deliverWhatsAppCampaignRecipient({ ...row, attempts: row.attempts + 1 })
          : { status: "skipped", errorCode: "campaign_inactive" }
      } catch {
        outcome = { status: "unknown", errorCode: "dispatch_interrupted" }
      }
      await prisma.whatsAppCampaignDelivery.updateMany({
        where: { id: row.id, organizationId: row.organizationId, status: "sending", claimedAt: now },
        data: { status: outcome.status, externalId: outcome.messageId, errorCode: outcome.errorCode,
          ...(outcome.status === "accepted" ? { acceptedAt: new Date() } : {}),
          ...(outcome.stop ? { attempts: row.attempts } : outcome.status === "pending" ? { nextAttemptAt: new Date(now.getTime() + 60_000 * 2 ** row.attempts) } : {}) },
      })
      summary.processed++
      summary[outcome.status === "pending" ? "retried" : outcome.status]++
      await updateCampaignProgress(row.organizationId, row.campaignId)
      if (outcome.stop) {
        room.set(row.campaignId, 0)
        await pauseCampaign(row.organizationId, row.campaignId, outcome.stop)
      }
    })
  }
  return summary
}
