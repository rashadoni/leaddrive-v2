/**
 * Tells an organization's administrators that its monthly AI limit is used up:
 * a row in the bell and an e-mail, once per month per limit. Why — in
 * budget-exhausted-notification.ts.
 *
 * `checkAiBudget` calls `noteAiBudgetExhausted` whenever it finds the limit
 * reached, and that is every AI path there is (the gateway and the thirty-odd
 * callers that check before they build a prompt), so the first refused call of
 * the month is the one that tells people. A raised limit that runs out again
 * in the same month is a new notice: the key carries the limit.
 */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { createNotification } from "@/lib/notifications"
import { AI_BUDGET_NOTIFICATION_ENTITY, aiBudgetNotificationText } from "./budget-exhausted-notification"

type Exhausted = { limit: number; resetsAt: string }

const key = (organizationId: string, budget: Exhausted) =>
  `ai-budget-exhausted:${organizationId}:${budget.resetsAt.slice(0, 7)}:${Math.round(budget.limit * 100)}`

/**
 * What this process has already told. The database key below is what makes the
 * notice exact across the web, jobs and line processes; this only spares every
 * further refused call of the month a round of refused inserts.
 */
const told = new Set<string>()

/** Never throws and never waits: a notice must not cost the caller its answer. */
export function noteAiBudgetExhausted(organizationId: string, budget: Exhausted): void {
  const once = key(organizationId, budget)
  if (told.has(once)) return
  told.add(once)
  void notifyAiBudgetExhausted(organizationId, budget).catch((error) => {
    // Not told: let the next refused call try again.
    told.delete(once)
    console.error("[ai budget] exhausted notice failed:", error)
  })
}

/** The administrators of the organization are told; resolves to how many rows were written. */
export async function notifyAiBudgetExhausted(organizationId: string, budget: Exhausted): Promise<number> {
  return runWithTenant(organizationId, async () => {
    const admins: { id: string; preferredLanguage: string | null }[] = await prisma.user.findMany({
      where: { organizationId, isActive: true, role: "admin" },
      orderBy: { id: "asc" },
      select: { id: true, preferredLanguage: true },
    })
    let written = 0
    for (const admin of admins) {
      const words = aiBudgetNotificationText(admin.preferredLanguage, budget)
      const row = await createNotification({
        organizationId,
        userId: admin.id,
        type: "warning",
        title: words.title,
        message: words.message,
        entityType: AI_BUDGET_NOTIFICATION_ENTITY,
        entityId: organizationId,
        // The bell and the inbox: the two places an administrator is sure to look. No browser
        // push — that is a per-section preference, and this is not a notice to opt out of.
        email: true,
        idempotencyKey: key(organizationId, budget),
      })
      if (row) written += 1
    }
    return written
  })
}

/** For tests: forget what this process told. */
export function forgetAiBudgetNotices(): void {
  told.clear()
}
