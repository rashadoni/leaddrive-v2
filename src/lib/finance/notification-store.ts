/**
 * Writing `settings.financeNotifications`: one key of the organization's settings, changed in place under its row's lock.
 * Every press of the settings page is saved at once, so two of them meet, and the rest of the settings belong to others.
 */
import { prisma } from "@/lib/prisma"
import { readFinanceNotifSettings, type FinanceNotifSettings } from "@/lib/finance/notification-settings"

/** `change` returns the new settings, or null to leave them as they are. */
export async function changeFinanceNotifSettings(orgId: string, change: (saved: FinanceNotifSettings) => FinanceNotifSettings | null): Promise<{ before: FinanceNotifSettings; after: FinanceNotifSettings }> {
  return prisma.$transaction(async (tx: typeof prisma) => {
    const rows: Array<{ settings: unknown }> = await tx.$queryRawUnsafe(`SELECT settings FROM organizations WHERE id = $1 FOR UPDATE`, orgId)
    const before = readFinanceNotifSettings(rows[0]?.settings)
    const after = change(before)
    if (!after) return { before, after: before }
    await tx.$executeRawUnsafe(
      `UPDATE organizations SET settings = jsonb_set(COALESCE(settings::jsonb, '{}'::jsonb), '{financeNotifications}', $2::jsonb) WHERE id = $1`,
      orgId, JSON.stringify(after),
    )
    return { before, after }
  })
}
