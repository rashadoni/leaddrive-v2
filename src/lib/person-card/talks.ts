/**
 * When somebody last spoke to each of these people — the same talks the card itself counts (read.ts): a call that was
 * answered, a talk or a meeting written down, a person's own message, a meeting that was held. For a list of people at once.
 */
import { prisma } from "@/lib/prisma"
import { outboundKind } from "@/lib/inbox/unanswered-alert"

export interface Talk { at: Date; by: string | null }

export async function talksSince(orgId: string, contactIds: readonly string[], since: Date, now: Date): Promise<Map<string, Talk>> {
  const last = new Map<string, Talk>()
  if (contactIds.length === 0) return last
  const person = { organizationId: orgId, contactId: { in: [...contactIds] } }
  const after = { createdAt: { gte: since } }
  const [calls, noted, messages, meetings] = (await Promise.all([
    prisma.callLog.findMany({ where: { ...person, ...after, OR: [{ wasAnswered: true }, { status: "completed", duration: { gt: 0 } }] }, select: { contactId: true, createdAt: true, startedAt: true, userId: true } }),
    prisma.activity.findMany({ where: { ...person, ...after, type: { in: ["call", "meeting"] }, OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] }, select: { contactId: true, createdAt: true, createdBy: true } }),
    prisma.channelMessage.findMany({ where: { ...person, ...after, direction: "outbound" }, orderBy: { createdAt: "desc" }, take: 2000, select: { contactId: true, createdAt: true, direction: true, status: true, metadata: true } }),
    prisma.booking.findMany({ where: { ...person, status: { in: ["confirmed", "completed"] }, startsAt: { gte: since, lt: now } }, select: { contactId: true, startsAt: true, hostUserId: true } }),
  ])) as [
    Array<{ contactId: string; createdAt: Date; startedAt: Date | null; userId: string | null }>,
    Array<{ contactId: string; createdAt: Date; createdBy: string | null }>,
    Array<{ contactId: string; createdAt: Date; direction: string; status: string; metadata: unknown }>,
    Array<{ contactId: string; startsAt: Date; hostUserId: string | null }>,
  ]
  const met = (contactId: string, at: Date, by: string | null) => { const known = last.get(contactId); if (!known || known.at < at) last.set(contactId, { at, by }) }
  for (const row of calls) met(row.contactId, row.startedAt ?? row.createdAt, row.userId)
  for (const row of noted) met(row.contactId, row.createdAt, row.createdBy)
  for (const row of messages) if (outboundKind(row as never) === "person") met(row.contactId, row.createdAt, null)
  for (const row of meetings) met(row.contactId, row.startsAt, row.hostUserId)
  return last
}
