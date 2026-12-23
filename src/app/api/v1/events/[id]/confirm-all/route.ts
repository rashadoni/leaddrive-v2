import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { sendEventConfirmation } from "@/lib/events/event-mail"
import { LETTERS_PER_CALL, eventEnd } from "@/lib/events/participants"

/**
 * Confirms everybody who signed up and is waiting (`registered`), and writes to each with the calendar
 * file. A guest who has only been invited, cancelled or already came is left as they are: until
 * 2026-12-23 this button turned all of them into «confirmed».
 *
 * One request takes `LETTERS_PER_CALL` people and says how many are left; the screen asks again.
 */
export const POST = withRlsAuth("events", "write", async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const event = await prisma.event.findFirst({ where: { id, organizationId: orgId } })
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 })
  if (event.status === "cancelled" || eventEnd(event).getTime() < Date.now()) {
    return NextResponse.json({ error: "The event is over or cancelled; nobody was written to", code: "EVENT_OVER" }, { status: 409 })
  }

  const waiting = await prisma.eventParticipant.findMany({
    where: { eventId: id, status: "registered" },
    orderBy: { registeredAt: "asc" },
    take: LETTERS_PER_CALL,
  })
  let confirmed = 0
  let emailed = 0
  for (const guest of waiting) {
    const changed = await prisma.eventParticipant.updateMany({ where: { id: guest.id, status: "registered" }, data: { status: "confirmed" } })
    if (changed.count === 0) continue
    confirmed += 1
    if (await sendEventConfirmation(event, guest)) emailed += 1
  }
  const remaining = await prisma.eventParticipant.count({ where: { eventId: id, status: "registered" } })
  return NextResponse.json({ success: true, data: { confirmed, emailed, remaining } })
})
