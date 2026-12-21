/**
 * The language each CRM user reads a contract notice in — their own, else the
 * organization's (contractRecipientLocale). Read once for all the recipients of
 * one event. Runs in the caller's RLS context: the public signing routes run
 * under the bypass, the approval routes under the tenant.
 *
 * It never throws: a notice goes in the organization's language when a user
 * cannot be read, and in the default one when even the organization cannot —
 * the routes that call it decide a signature or an approval, and a language
 * must never fail them.
 */
import { prisma } from "@/lib/prisma"
import { defaultLocale, type Locale } from "@/i18n/routing"
import { contractOrganizationLocale, contractRecipientLocale } from "@/lib/contract-lifecycle/notification-text"

export async function recipientLocales(orgId: string, userIds: readonly string[]): Promise<(userId: string) => Locale> {
  let settings: unknown = null
  let fallback: Locale = defaultLocale
  try {
    const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    if (organization) {
      settings = organization.settings
      fallback = contractOrganizationLocale(settings)
    }
  } catch {
    // the default language
  }
  const byId = new Map<string, Locale>()
  const ids = [...new Set(userIds)].filter(Boolean)
  if (ids.length > 0) {
    try {
      const users: Array<{ id: string; preferredLanguage: string | null }> = await prisma.user.findMany({
        where: { organizationId: orgId, id: { in: ids } },
        select: { id: true, preferredLanguage: true },
      })
      for (const user of users) byId.set(user.id, contractRecipientLocale(user.preferredLanguage, settings))
    } catch {
      // the organization's language
    }
  }
  return (userId: string) => byId.get(userId) ?? fallback
}
