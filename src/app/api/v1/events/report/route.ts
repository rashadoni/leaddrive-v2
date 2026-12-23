import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { buildEventsReport, readReportPeriod } from "@/lib/events/report"

/** «Как прошли мероприятия» — the numbers of the events' report (src/lib/events/report.ts). */
export const GET = withRlsAuth("events", "read", async (req, { orgId }) => {
  const period = readReportPeriod(new URL(req.url).searchParams.get("days"))
  const [events, groups] = await Promise.all([
    prisma.event.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, status: true, startDate: true, endDate: true, maxParticipants: true, budget: true, actualCost: true, actualRevenue: true },
    }),
    // The guest list has no organization of its own: it is reached through the event.
    prisma.eventParticipant.groupBy({
      by: ["eventId", "status", "inviteStatus"],
      where: { event: { organizationId: orgId } },
      _count: { _all: true },
    }),
  ])
  const report = buildEventsReport(
    events,
    groups.map((group) => ({ eventId: group.eventId, status: group.status, inviteStatus: group.inviteStatus, count: group._count._all })),
    period,
  )
  return NextResponse.json({ success: true, data: report })
})
