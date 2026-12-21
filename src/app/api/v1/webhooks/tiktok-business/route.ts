import { NextRequest, NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { runWithTenant, runWithRlsBypass } from "@/lib/rls-context"
import { lockTurns, withAdvisoryLock } from "@/lib/lock-turns"
import { scoreLeadNow } from "@/lib/ai/lead-scoring"
import { parseTikTokLeadAdWebhook, type ParsedTikTokLeadAdEvent } from "@/lib/channels/tiktok-webhook-events"
import { connectionCan, type ChannelConnectionLike } from "@/lib/channels/platform-connections"
import { ingestMentionWithResult } from "@/lib/social/ingest-mention"
import { matchInboundLeadId } from "@/lib/inbound-lead-match"
import { CONVERTED_STATUS } from "@/lib/social/mention-status"
import { executeWorkflows } from "@/lib/workflow-engine"
import { newLeadNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage } from "@/lib/notifications/notify-in-language"
import { fireWebhooks } from "@/lib/webhooks"
import { refreshProfileForSource } from "@/lib/unified-profile/profile-builder"
import { withSocialMonitoringTenantCollectionFence } from "@/lib/social/monitoring-import-fence"

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

async function resolveBusinessConnection(token: string): Promise<ChannelConnectionLike | null> {
  const row = await runWithRlsBypass(() =>
    prisma.channelConnection.findFirst({
      where: {
        platform: "tiktok",
        surface: "lead_ad",
        provider: "tiktok_business",
        status: "connected",
        OR: [
          { apiKey: token },
          { settings: { path: ["webhookSecret"], equals: token } },
        ],
      },
      orderBy: { updatedAt: "desc" },
    })
  )
  return row ? {
    ...(row as unknown as ChannelConnectionLike),
    capabilities: asRecord(row.capabilities),
    settings: asRecord(row.settings),
  } : null
}

function leadNotes(event: ParsedTikTokLeadAdEvent): string {
  return [
    "Source: TikTok Lead Ads",
    `TikTok lead id: ${event.tiktokLeadId}`,
    event.formId ? `Form: ${event.formId}` : null,
    event.campaignId ? `Campaign: ${event.campaignId}` : null,
    event.adGroupId ? `Ad group: ${event.adGroupId}` : null,
    event.adId ? `Ad: ${event.adId}` : null,
  ].filter(Boolean).join("\n")
}

async function linkMentionToLead(params: {
  organizationId: string
  mentionId: string
  leadId: string
  metadata: Record<string, unknown>
  status: "lead_created" | "duplicate_linked"
}) {
  await prisma.socialMention.updateMany({
    where: { id: params.mentionId, organizationId: params.organizationId, leadId: null },
    data: {
      leadId: params.leadId,
      status: CONVERTED_STATUS.leadId,
      handledAt: new Date(),
      sourceMetadata: {
        ...params.metadata,
        leadAd: {
          tiktokLeadId: params.metadata.tiktokLeadId,
          leadId: params.leadId,
          status: params.status,
          processedAt: new Date().toISOString(),
        },
      },
    },
  })
}

async function findTikTokLeadAdLead(
  organizationId: string,
  tiktokLeadId: string,
): Promise<{ id: string } | null> {
  const createdFromTikTok = await prisma.lead.findFirst({
    where: {
      organizationId,
      source: "tiktok:lead_ad",
      scoreDetails: {
        path: ["tiktokLeadId"],
        equals: tiktokLeadId,
      },
    },
    select: { id: true },
    orderBy: { createdAt: "desc" },
  })
  if (createdFromTikTok) return createdFromTikTok

  // A TikTok delivery can match a pre-existing CRM lead by phone/email. Keep
  // the provider event id on the duplicate-note audit so retries remain
  // idempotent without mutating that lead's own source metadata.
  const duplicateMarker = await prisma.activity.findFirst({
    where: {
      organizationId,
      type: "note",
      subject: `TikTok Lead Ads duplicate · ${tiktokLeadId}`,
      relatedType: "lead",
      relatedId: { not: null },
    },
    select: { relatedId: true },
    orderBy: { createdAt: "desc" },
  })
  if (!duplicateMarker?.relatedId) return null
  return prisma.lead.findFirst({
    where: { id: duplicateMarker.relatedId, organizationId },
    select: { id: true },
  })
}

/** The advisory lock every process takes for one TikTok lead of one organization. */
function leadAdLockKey(organizationId: string, tiktokLeadId: string): string {
  return `tiktok-business-lead-ad:${organizationId}:${tiktokLeadId}`
}

/**
 * While the organization's monitoring is paused for a clean-slate reset, each
 * delivery takes its leads' locks in lock transactions of its own, so it takes
 * the organization's turn in this process first and one of two slots
 * (`@/lib/lock-turns`): waiting for a lock must not keep a pooled connection.
 * Otherwise the social-monitoring fence queues the delivery itself and takes
 * the lead locks on its own transaction. Until 2026-10-19 a burst of as many
 * deliveries as the pool has connections waited for the fence holding one each
 * and left the delivery inside the fence none for its work.
 */
const leadAdTurns = lockTurns("tiktok-business-lead-ad", 2)

async function processLeadAdEvent(
  organizationId: string,
  event: ParsedTikTokLeadAdEvent,
  options: { includeSocialMention: boolean },
) {
  const mentionResult = options.includeSocialMention
    ? await ingestMentionWithResult({
        organizationId,
        accountId: null,
        platform: "tiktok",
        externalId: event.externalId,
        sourceType: "lead_ad",
        sourceProvider: "tiktok_business",
        sourceMetadata: event.sourceMetadata,
        text: `${event.contactName}${event.phone ? ` · ${event.phone}` : ""}${event.email ? ` · ${event.email}` : ""}`,
        sentiment: "neutral",
        matchedTerm: null,
        engagement: 0,
        reach: 0,
        url: null,
        authorName: event.contactName,
        authorHandle: null,
        authorAvatar: null,
        publishedAt: event.createdAt,
      })
    : null

  const mention = options.includeSocialMention
    ? await prisma.socialMention.findUnique({
        where: {
          organizationId_platform_externalId: {
            organizationId,
            platform: "tiktok",
            externalId: event.externalId,
          },
        },
        select: { id: true, leadId: true, sourceMetadata: true },
      })
    : null
  if (mention?.leadId) {
    return { mentionId: mention.id, leadId: mention.leadId, status: "already_linked" as const }
  }

  const existingTikTokLead = await findTikTokLeadAdLead(organizationId, event.tiktokLeadId)
  if (existingTikTokLead) {
    if (mention) {
      await linkMentionToLead({
        organizationId,
        mentionId: mention.id,
        leadId: existingTikTokLead.id,
        metadata: event.sourceMetadata,
        status: "duplicate_linked",
      })
    }
    return {
      mentionId: mention?.id ?? null,
      leadId: existingTikTokLead.id,
      status: "already_linked" as const,
    }
  }

  const existingLeadId = await matchInboundLeadId(organizationId, { phone: event.phone, email: event.email })
  if (existingLeadId) {
    if (mention) {
      await linkMentionToLead({
        organizationId,
        mentionId: mention.id,
        leadId: existingLeadId,
        metadata: event.sourceMetadata,
        status: "duplicate_linked",
      })
    }
    await prisma.activity.create({
      data: {
        organizationId,
        type: "note",
        subject: `TikTok Lead Ads duplicate · ${event.tiktokLeadId}`,
        description: leadNotes(event),
        relatedType: "lead",
        relatedId: existingLeadId,
        completedAt: new Date(),
      },
    }).catch(() => {})
    return { mentionId: mention?.id ?? null, leadId: existingLeadId, status: "duplicate_linked" as const }
  }

  const lead = await prisma.lead.create({
    data: {
      organizationId,
      contactName: event.contactName,
      email: event.email,
      phone: event.phone,
      phoneWhatsApp: event.phone,
      source: "tiktok:lead_ad",
      status: "new",
      priority: "medium",
      notes: leadNotes(event),
      scoreDetails: {
        tiktokLeadId: event.tiktokLeadId,
        formId: event.formId,
        campaignId: event.campaignId,
        adGroupId: event.adGroupId,
        adId: event.adId,
      },
    },
  })

  if (mention) {
    await linkMentionToLead({
      organizationId,
      mentionId: mention.id,
      leadId: lead.id,
      metadata: event.sourceMetadata,
      status: "lead_created",
    })
  }

  await logAudit(organizationId, "create", "lead", lead.id, lead.contactName)
  await executeWorkflows(
    organizationId,
    "lead",
    "created",
    lead,
    { awaitExternalSideEffects: true },
  ).catch((error) => {
    console.error("[tiktok-business-webhook] workflow execution failed", error)
  })
  await refreshProfileForSource(prisma, organizationId, "lead", lead.id).catch((error) => {
    console.error("[tiktok-business-webhook] profile refresh failed", error)
  })
  await notifyInLanguage({
    organizationId,
    type: "info",
    text: newLeadNotice({ name: lead.contactName, source: "TikTok Lead Ads" }),
    entityType: "lead",
    entityId: lead.id,
  }).catch((error) => {
    console.error("[tiktok-business-webhook] notification failed", error)
  })
  await fireWebhooks(organizationId, "lead.created", {
    id: lead.id,
    contactName: lead.contactName,
    companyName: lead.companyName,
  }, {
    awaitDelivery: true,
  }).catch((error) => {
    console.error("[tiktok-business-webhook] outbound webhook failed", error)
  })

  return { mentionId: mentionResult?.id ?? null, leadId: lead.id, status: "lead_created" as const }
}

/** One delivery's events: inside the organization's fence, or while it is paused under each lead's lock alone. */
async function processLeadAdEvents(organizationId: string, events: ParsedTikTokLeadAdEvent[]) {
  // Each event's lead lock is taken on the fence's own transaction: one
  // connection holds the fence and the locks.
  const fenced = await withSocialMonitoringTenantCollectionFence(
    organizationId,
    async () => {
      const results = []
      for (const event of events) {
        results.push(await processLeadAdEvent(organizationId, event, { includeSocialMention: true }))
      }
      return results
    },
    { lockKeys: events.map((event) => leadAdLockKey(organizationId, event.tiktokLeadId)) },
  )
  if (fenced.allowed) return { results: fenced.value, monitoringSkipped: null }

  // Lead Ads are CRM intake first. A clean-slate pause suppresses only the
  // SocialMention mirror; lead matching, creation and CRM side effects stay live.
  const results = await leadAdTurns.run(organizationId, async () => {
    const results = []
    for (const event of events) {
      results.push(await withAdvisoryLock(
        organizationId,
        leadAdLockKey(organizationId, event.tiktokLeadId),
        () => processLeadAdEvent(organizationId, event, { includeSocialMention: false }),
        { maxWait: 30_000, timeout: 5 * 60_000 },
      ))
    }
    return results
  })
  return { results, monitoringSkipped: fenced.reason }
}

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token")
  if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 })

  const connection = await resolveBusinessConnection(token)
  if (!connection || !connectionCan(connection, "webhook") || !connectionCan(connection, "importLead")) {
    return NextResponse.json({ ok: true, ignored: "no-connected-tiktok-business-lead-ads-connection" })
  }

  const body = await req.json().catch(() => null)
  const events = parseTikTokLeadAdWebhook(body)
  if (events.length === 0) return NextResponse.json({ ok: true, ignored: "no-valid-events" })

  const organizationId = connection.organizationId
  return runWithTenant(organizationId, async () => {
    const { results, monitoringSkipped } = await processLeadAdEvents(organizationId, events)

    // Scored once each event's lock transaction has committed, never inside it.
    // Only new leads: a matched existing lead keeps the score it already has.
    for (const result of results) {
      if (result.status === "lead_created") await scoreLeadNow(organizationId, result.leadId)
    }

    await prisma.channelConnection.updateMany({
      where: { id: connection.id, organizationId },
      data: {
        lastInboundAt: new Date(),
        lastHealthCheckAt: new Date(),
        lastError: null,
      },
    }).catch(() => {})

    return NextResponse.json({
      ok: true,
      data: {
        ingested: results.length,
        results,
        ...(monitoringSkipped ? { monitoringSkipped } : {}),
      },
    })
  })
}

export async function GET() {
  return NextResponse.json({ status: "ok", service: "tiktok-business-webhook", liveReplies: false })
}
