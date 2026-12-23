import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { readEventTimes, updateEventSchema } from "@/lib/events/event-input"
import { loadOrganizationLocale, loadOrganizationZone } from "@/lib/ticketing/customer-locale"
import { emailSenderStatus } from "@/lib/email-sender"
import { defaultInvitationSubject } from "@/lib/events/event-letters"
import { takesRegistrations } from "@/lib/events/participants"

type Params = { params: Promise<{ id: string }> }

export const GET = withRlsAuth("events", "read", async (_req, { orgId }, { params }: Params) => {
  const { id } = await params
  const event = await prisma.event.findFirst({
    where: { id, organizationId: orgId },
    include: { participants: { orderBy: { registeredAt: "desc" } } },
  })
  if (!event) return NextResponse.json({ error: "Not found" }, { status: 404 })
  // What the invitation window says before anything is pressed: whether a letter can leave, from whom and with which subject.
  const [sender, locale] = await Promise.all([emailSenderStatus(orgId), loadOrganizationLocale(orgId)])
  return NextResponse.json({
    success: true,
    data: {
      ...event,
      takesRegistrations: takesRegistrations(event),
      invitation: {
        mailReady: sender.ready,
        fromName: sender.fromName,
        fromEmail: sender.fromEmail,
        subject: defaultInvitationSubject(event.name, locale),
      },
    },
  })
})

export const PUT = withRlsAuth("events", "write", async (req, { orgId }, { params }: Params) => {
  const { id } = await params
  const parsed = updateEventSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })

  // Org-validate a non-null campaign link (a cross-org campaignId must not attach; null just clears).
  if (parsed.data.campaignId) {
    const camp = await prisma.campaign.findFirst({ where: { id: parsed.data.campaignId, organizationId: orgId }, select: { id: true } })
    if (!camp) return NextResponse.json({ error: "Invalid campaignId" }, { status: 400 })
  }

  const current = await prisma.event.findFirst({ where: { id, organizationId: orgId }, select: { startDate: true, endDate: true } })
  if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const read = readEventTimes(parsed.data, await loadOrganizationZone(orgId), current)
  if ("problem" in read) return NextResponse.json(read.problem, { status: 400 })

  const { startDate: _start, endDate: _end, ...data } = parsed.data
  await prisma.event.updateMany({ where: { id, organizationId: orgId }, data: { ...data, ...read.times } })
  const updated = await prisma.event.findFirst({ where: { id, organizationId: orgId } })
  return NextResponse.json({ success: true, data: updated })
})

/** Deleting takes the guest list with it, so it asks for the right to delete events, not to edit them. */
export const DELETE = withRlsAuth("events", "delete", async (_req, { orgId }, { params }: Params) => {
  const { id } = await params
  const result = await prisma.event.deleteMany({ where: { id, organizationId: orgId } })
  if (result.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: { deleted: id } })
})
