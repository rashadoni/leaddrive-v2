import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { eventCalendarFile } from "@/lib/events/event-letters"

/** The event as a calendar file — the same one a confirmed guest gets with the letter. */
export const GET = withRlsAuth("events", "read", async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const event = await prisma.event.findFirst({ where: { id, organizationId: orgId } })
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 })
  return new NextResponse(eventCalendarFile(event, { host: new URL(req.url).host }), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="event.ics"', "Cache-Control": "no-store" },
  })
})
