import { prisma } from "@/lib/prisma"
import { negativeSpikeNotice } from "@/lib/notifications/crm-notice-text"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { withSocialMonitoringTenantCollectionFence } from "@/lib/social/monitoring-import-fence"

/**
 * Detect unusual spikes of negative sentiment per organization.
 * Alert fires when the last-hour negative count exceeds Nx the trailing-24h hourly average
 * AND is at least Y mentions. Thresholds are per-org in `Organization.settings.socialSpike`:
 *   {
 *     minAbsolute: number    // default 5
 *     multiplier:  number    // default 3
 *   }
 * Idempotent per hour (audit log hash tag).
 */
const DEFAULT_MIN = 5
const DEFAULT_MULT = 3

/**
 * The Telegram poller once kept its offset among the mentions, in a row of this name; it is not a mention. Excluded by
 * the exact name, as everywhere else in the module, never by `startsWith: "__"`: Prisma does not escape `_`, which is
 * «any character» in LIKE, so that condition dropped every mention and the alarm never rang (2026-12-13).
 */
const POLLER_CURSOR_ROW = "__tg_offset__"

interface SpikeConfig {
  minAbsolute: number
  multiplier: number
}

function readConfig(settings: unknown): SpikeConfig {
  const record = settings && typeof settings === "object" && !Array.isArray(settings)
    ? settings as Record<string, unknown>
    : {}
  const s = record.socialSpike && typeof record.socialSpike === "object" && !Array.isArray(record.socialSpike)
    ? record.socialSpike as Record<string, unknown>
    : {}
  return {
    minAbsolute: typeof s.minAbsolute === "number" && Number.isFinite(s.minAbsolute)
      ? s.minAbsolute
      : DEFAULT_MIN,
    multiplier: typeof s.multiplier === "number" && Number.isFinite(s.multiplier)
      ? s.multiplier
      : DEFAULT_MULT,
  }
}

export async function detectNegativeSpikes(organizationId?: string): Promise<Array<{ orgId: string; hourCount: number; baseline: number }>> {
  const now = new Date()
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000)
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  // The scheduled pass opens a fence only for organizations with something negative this hour — most passes, none.
  const orgs = await prisma.organization.findMany({
    where: organizationId
      ? { id: organizationId }
      : { isActive: true, socialMentions: { some: { sentiment: "negative", publishedAt: { gt: hourAgo } } } },
    select: { id: true, settings: true },
  })
  const alerts: Array<{ orgId: string; hourCount: number; baseline: number }> = []

  for (const org of orgs) {
    const fenced = await withSocialMonitoringTenantCollectionFence(org.id, async () => {
      const { minAbsolute, multiplier } = readConfig(org.settings)
      const hourCount = await prisma.socialMention.count({
        where: {
          organizationId: org.id,
          sentiment: "negative",
          publishedAt: { gt: hourAgo },
          externalId: { not: POLLER_CURSOR_ROW },
          purgedAt: null,
          deletedAtSource: null,
        },
      })
      if (hourCount < minAbsolute) return null

      const dayCount = await prisma.socialMention.count({
        where: {
          organizationId: org.id,
          sentiment: "negative",
          publishedAt: { gt: dayAgo, lte: hourAgo },
          externalId: { not: POLLER_CURSOR_ROW },
          purgedAt: null,
          deletedAtSource: null,
        },
      })
      const baseline = dayCount / 23 // trailing 23 hours
      if (hourCount < baseline * multiplier) return null

      // Idempotency: only alert once per hour per org. The clean-slate tenant
      // fence also serializes concurrent detector passes around this check.
      const hourTag = `social-neg-spike:${now.getUTCFullYear()}-${now.getUTCMonth() + 1}-${now.getUTCDate()}-${now.getUTCHours()}`
      const existing = await prisma.auditLog.findFirst({
        where: { organizationId: org.id, action: hourTag },
        select: { id: true },
      }).catch(() => null)
      if (existing) return null

      const markerCreated = await prisma.auditLog.create({
        data: {
          organizationId: org.id,
          action: hourTag,
          entityType: "social_mention",
          entityId: "spike",
        },
      }).then(() => true).catch((error) => {
        console.error("[spike-alert] dedupe marker failed:", error)
        return false
      })
      if (!markerCreated) return null

      // Notify org admins while the same fence is still held, so reset cannot
      // finish and then receive a late notification from pre-reset findings.
      try {
        const admins = await prisma.user.findMany({
          where: { organizationId: org.id, role: { in: ["admin", "manager"] } },
          select: { id: true },
        })
        await notifyPeopleInLanguage({
          organizationId: org.id,
          userIds: admins.map((admin: { id: string }) => admin.id),
          type: "warning",
          text: negativeSpikeNotice({ count: hourCount, perHour: baseline.toFixed(1) }),
          entityType: "social_mention",
          entityId: "spike",
        })
      } catch (error) {
        console.error("[spike-alert] notify failed:", error)
      }

      return { orgId: org.id, hourCount, baseline }
    })
    if (fenced.allowed && fenced.value) alerts.push(fenced.value)
  }
  return alerts
}
