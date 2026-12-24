import type { Prisma } from "@prisma/client"
import { SIGNED_UP_STATUSES } from "./participants"

type Db = Pick<Prisma.TransactionClient, "event" | "eventParticipant">

/** Takes the event's two counts again from its guest list: who signed up and who came. */
export async function refreshEventCounts(db: Db, orgId: string, eventId: string): Promise<{ registeredCount: number; attendedCount: number }> {
  const [registeredCount, attendedCount] = await Promise.all([
    db.eventParticipant.count({ where: { eventId, status: { in: [...SIGNED_UP_STATUSES] } } }),
    db.eventParticipant.count({ where: { eventId, status: "attended" } }),
  ])
  await db.event.updateMany({ where: { id: eventId, organizationId: orgId }, data: { registeredCount, attendedCount } })
  return { registeredCount, attendedCount }
}
