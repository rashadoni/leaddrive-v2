import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { discussionMentionKind, discussionNoticeEntity, discussionNoticeId } from "./model"
import type { RecordHead, RecordRef, SentMessage } from "./store"

/**
 * Who hears about a message. Called with @ — the bell, the push and the employee bot, at once: somebody waits for
 * them. A follower — the bell alone, and ONE row per discussion however many messages came: the row he has not
 * read yet is renewed. What was said is never in the notice: a push lies on a locked screen.
 */
const WORDS = {
  az: { called: (name: string) => `${name} sizi çağırdı`, wrote: (name: string) => `${name} yazdı`, someone: "Həmkarınız" },
  ru: { called: (name: string) => `${name}: вас позвали в обсуждение`, wrote: (name: string) => `${name}: новое сообщение`, someone: "Коллега" },
  en: { called: (name: string) => `${name} mentioned you`, wrote: (name: string) => `${name} wrote a message`, someone: "A colleague" },
} as const

export async function tellAboutMessage(ref: RecordRef, head: RecordHead, author: { id: string; name: string }, sent: Pick<SentMessage, "messageId" | "mentioned" | "followers">): Promise<void> {
  if (sent.mentioned.length === 0 && sent.followers.length === 0) return
  const organization = await prisma.organization.findUnique({ where: { id: ref.orgId }, select: { settings: true } })
  const locale = organizationLocale(organization?.settings)
  const words = WORDS[locale === "ru" || locale === "en" ? locale : "az"]
  const name = author.name.trim() || words.someone
  const entityType = discussionNoticeEntity(ref.record)
  const message = head.title || "—"

  await Promise.all([
    ...sent.mentioned.map((person) => createNotification({
      organizationId: ref.orgId, userId: person.id, type: "info", title: words.called(name), message,
      entityType, entityId: discussionNoticeId(ref.recordId, sent.messageId), kind: discussionMentionKind(ref.record), push: true, awaitPush: true,
    }).catch(() => undefined)),
    ...sent.followers.map(async (userId) => {
      const row = { title: words.wrote(name), message }
      const renewed = await prisma.notification.updateMany({
        where: { organizationId: ref.orgId, userId, entityType, entityId: ref.recordId, isRead: false }, data: { ...row, createdAt: new Date() },
      })
      if (renewed.count > 0) return
      await createNotification({ organizationId: ref.orgId, userId, type: "info", ...row, entityType, entityId: ref.recordId })
    }).map((work) => work.catch(() => undefined)),
  ])
}
