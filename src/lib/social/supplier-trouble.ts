import { prisma } from "@/lib/prisma"
import { searchSupplierTroubleNotice, type SearchSupplierTrouble } from "@/lib/notifications/crm-notice-text"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { writeSocialCoverageAlerts } from "@/lib/social/coverage-alerts"

const REMIND_AFTER_MS = 7 * 24 * 3_600_000

/**
 * The cheap search supplier failed or answers differently: the company's administrators hear it once a week per place
 * and reason, instead of the brand quietly showing nothing (`apidojo-supplier.ts`). Never throws: the search goes on.
 */
export async function reportSearchSupplierTrouble(input: {
  organizationId: string
  sourceId: string
  platform: string
  trouble: SearchSupplierTrouble
  detail?: string | null
}): Promise<void> {
  try {
    const now = new Date()
    const written = await writeSocialCoverageAlerts(input.organizationId, [{
      rule: "provider_status_failure",
      severity: "warning",
      message: `${input.platform} search supplier: ${input.trouble}${input.detail ? ` (${input.detail})` : ""}`,
      dedupeKey: `search_supplier:${input.platform}:${input.trouble}`,
      suppressIfAlertedSince: new Date(now.getTime() - REMIND_AFTER_MS),
      metadata: { sourceId: input.sourceId, platform: input.platform, trouble: input.trouble, detail: input.detail ?? null },
    }], now)
    if (written === 0) return
    const admins: Array<{ id: string }> = await prisma.user.findMany({
      where: { organizationId: input.organizationId, role: { in: ["admin", "manager"] }, isActive: true },
      select: { id: true },
    })
    await notifyPeopleInLanguage({
      organizationId: input.organizationId,
      userIds: admins.map(admin => admin.id),
      type: "warning",
      text: searchSupplierTroubleNotice({ platform: input.platform, trouble: input.trouble }),
      entityType: "social_mention",
      entityId: "coverage",
      push: true,
      kind: "social.coverage",
      awaitPush: true,
    })
  } catch (error) {
    console.error("[social-monitoring] search supplier trouble could not be reported", error)
  }
}
