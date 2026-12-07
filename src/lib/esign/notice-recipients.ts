/**
 * Who in the organization hears what happened to a signature: signed, declined, or the code that
 * could not be delivered.
 *
 * These notices went to the contract's author and to nobody else, so a contract with no author —
 * most contracts made before the wizard recorded one — or whose author has left was signed or
 * declined in silence (lifecycle audit 2026-12-05). The rule is the one the renewal reminders follow
 * (src/app/api/cron/renewal-alerts): the author while that person is an active user of the
 * organization, otherwise its active administrators and managers.
 *
 * Callers run inside `runWithRlsBypass` — the signer has no tenant session.
 */
import { prisma } from "@/lib/prisma"

export async function signingNoticeRecipients(orgId: string, authorId: string | null | undefined): Promise<string[]> {
  if (authorId) {
    const author = await prisma.user.findFirst({
      where: { id: authorId, organizationId: orgId, isActive: true },
      select: { id: true },
    })
    if (author) return [author.id]
  }
  const fallback: Array<{ id: string }> = await prisma.user.findMany({
    where: { organizationId: orgId, role: { in: ["admin", "manager"] }, isActive: true },
    select: { id: true },
  })
  return fallback.map((user) => user.id)
}
