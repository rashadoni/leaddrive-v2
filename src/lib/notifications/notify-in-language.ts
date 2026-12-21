import { locales, type Locale } from "@/i18n/routing"
import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { loadOrganizationLocale } from "@/lib/ticketing/customer-locale"
import type { NoticeText } from "@/lib/notifications/crm-notice-text"

/**
 * A notice in the language of whoever reads it. A personal one («Вам назначен лид») — in the person's own
 * `User.preferredLanguage`, and most people never set one; then, and for a notice the whole organization gets, in the
 * organization's (`settings.language`). The words come from `crm-notice-text.ts`.
 *
 * Runs inside the caller's tenant scope. A language that could not be read never costs the notice itself.
 */

type NoticeInput = Parameters<typeof createNotification>[0]
type LocalizedNotice = Omit<NoticeInput, "title" | "message" | "userId"> & { text: NoticeText }

async function ownLanguages(organizationId: string, userIds: string[]): Promise<Map<string, Locale>> {
  const own = new Map<string, Locale>()
  if (userIds.length === 0) return own
  try {
    const people: Array<{ id: string; preferredLanguage: string | null }> = await prisma.user.findMany({
      where: { id: { in: userIds }, organizationId },
      select: { id: true, preferredLanguage: true },
    })
    for (const person of people) {
      if ((locales as readonly string[]).includes(person.preferredLanguage ?? "")) own.set(person.id, person.preferredLanguage as Locale)
    }
  } catch (error) {
    console.error("[notify-in-language] a person's own language was not read:", error)
  }
  return own
}

/**
 * The language each of these people reads in: their own, else the organization's. For a sender that writes its rows
 * itself (inside a transaction, or many at once); the rest call the two functions below.
 */
export async function readersLanguages(organizationId: string, userIds: string[]): Promise<(userId: string) => Locale> {
  const [own, organization] = await Promise.all([ownLanguages(organizationId, userIds), loadOrganizationLocale(organizationId)])
  return (userId) => own.get(userId) ?? organization
}

/** One notice: to `userId` when there is one, else to the whole organization. */
export async function notifyInLanguage({ text, ...notice }: LocalizedNotice & { userId?: string }) {
  const own = await ownLanguages(notice.organizationId, notice.userId ? [notice.userId] : [])
  const locale = own.get(notice.userId ?? "") ?? await loadOrganizationLocale(notice.organizationId)
  return createNotification({ ...notice, ...text(locale) })
}

/** The same notice to several people, each in their own language. One that fails does not stop the others. */
export async function notifyPeopleInLanguage({ text, userIds, ...notice }: LocalizedNotice & { userIds: string[] }): Promise<void> {
  if (userIds.length === 0) return
  const languageOf = await readersLanguages(notice.organizationId, userIds)
  await Promise.all(userIds.map(async (userId) => {
    try {
      await createNotification({ ...notice, userId, ...text(languageOf(userId)) })
    } catch (error) {
      console.error("[notify-in-language] notice was not written:", error)
    }
  }))
}
