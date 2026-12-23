import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { sendEventInvitations } from "@/lib/events/event-mail"
import { refreshEventCounts } from "@/lib/events/event-store"
import { findRegistrant } from "@/lib/events/registrant"
import { LETTERS_PER_CALL, PARTICIPANT_ROLES, PARTICIPANT_STATUSES, guestEmail, takesRegistrations } from "@/lib/events/participants"

type Params = { params: Promise<{ id: string }> }

/** How many guests one request adds; the screen's list is far shorter. */
const MAX_ADDED = 500

const addSchema = z.object({
  contactId: z.string().max(64).optional(),
  companyId: z.string().max(64).optional(),
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().max(320).optional(),
  phone: z.string().trim().max(60).optional(),
  role: z.enum(PARTICIPANT_ROLES).default("attendee"),
  // Somebody put on the list is invited until they answer; staff who know the answer set it.
  status: z.enum(PARTICIPANT_STATUSES).default("invited"),
  source: z.enum(["invited", "imported"]).default("invited"),
  notes: z.string().max(2000).optional(),
})

const emailSchema = z.string().email()

const patchSchema = z.object({
  participantId: z.string().min(1).max(64),
  status: z.enum(PARTICIPANT_STATUSES).optional(),
  role: z.enum(PARTICIPANT_ROLES).optional(),
})

const inviteSchema = z.object({
  action: z.literal("send_invites"),
  participantIds: z.array(z.string().min(1).max(64)).min(1).max(LETTERS_PER_CALL),
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().max(3000).optional(),
})

export const GET = withRlsAuth("events", "read", async (_req, { orgId }, { params }: Params) => {
  const { id } = await params
  const event = await prisma.event.findFirst({ where: { id, organizationId: orgId }, select: { id: true } })
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 })
  const participants = await prisma.eventParticipant.findMany({ where: { eventId: id }, orderBy: { registeredAt: "desc" } })
  return NextResponse.json({ success: true, data: participants })
})

export const POST = withRlsAuth("events", "write", async (req, { orgId }, { params }: Params) => {
  const { id } = await params
  const event = await prisma.event.findFirst({ where: { id, organizationId: orgId }, select: { id: true } })
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 })

  const body = await req.json().catch(() => null)
  const items = Array.isArray(body) ? body : [body]
  if (items.length > MAX_ADDED) return NextResponse.json({ error: `At most ${MAX_ADDED} guests at once`, code: "TOO_MANY" }, { status: 400 })

  const created = []
  // Each refused row says why, by code: the screen words it.
  const refused: Array<{ guest: string; code: "INVALID" | "EMAIL_INVALID" | "ALREADY_ON_LIST" | "CONTACT_NOT_FOUND" }> = []
  for (const item of items) {
    const parsed = addSchema.safeParse(item)
    if (!parsed.success) {
      refused.push({ guest: typeof item?.name === "string" ? item.name.slice(0, 200) : "", code: "INVALID" })
      continue
    }
    const guest = parsed.data
    const email = guestEmail(guest.email)
    if (email && !emailSchema.safeParse(email).success) {
      refused.push({ guest: guest.email || guest.name, code: "EMAIL_INVALID" })
      continue
    }
    if (email && await prisma.eventParticipant.findFirst({ where: { eventId: id, email: { equals: email, mode: "insensitive" } }, select: { id: true } })) {
      refused.push({ guest: email, code: "ALREADY_ON_LIST" })
      continue
    }
    let link: { contactId: string | null; companyId: string | null; leadId: string | null } = { contactId: null, companyId: null, leadId: null }
    if (guest.contactId) {
      const contact = await prisma.contact.findFirst({ where: { id: guest.contactId, organizationId: orgId }, select: { id: true, companyId: true } })
      if (!contact) {
        refused.push({ guest: guest.name, code: "CONTACT_NOT_FOUND" })
        continue
      }
      link = { contactId: contact.id, companyId: contact.companyId, leadId: null }
    } else if (email) {
      link = await findRegistrant(orgId, email)
    }
    try {
      created.push(await prisma.eventParticipant.create({
        data: {
          eventId: id, ...link, name: guest.name, email, phone: guest.phone || null,
          role: guest.role, status: guest.status, source: guest.source, notes: guest.notes,
        },
      }))
    } catch (error) {
      if ((error as { code?: string })?.code !== "P2002") throw error
      refused.push({ guest: email ?? guest.name, code: "ALREADY_ON_LIST" })
    }
  }

  if (created.length === 0) {
    return NextResponse.json({ success: false, error: "No guests were added", code: refused[0]?.code ?? "INVALID", refused }, { status: 400 })
  }
  await refreshEventCounts(prisma, orgId, id)
  return NextResponse.json({ success: true, data: created, refused }, { status: 201 })
})

export const PATCH = withRlsAuth("events", "write", async (req, auth, { params }: Params) => {
  const orgId = auth.orgId
  const { id } = await params
  const event = await prisma.event.findFirst({ where: { id, organizationId: orgId } })
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 })
  const body = await req.json().catch(() => null)

  if (body?.action === "send_invites") {
    const parsed = inviteSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    if (!takesRegistrations(event)) {
      return NextResponse.json({ error: "The event no longer takes registrations; nobody was written to", code: "REGISTRATION_CLOSED" }, { status: 409 })
    }
    const result = await sendEventInvitations({
      event,
      participantIds: parsed.data.participantIds,
      subject: parsed.data.subject,
      message: parsed.data.message,
      sentBy: auth.userId,
    })
    if ("refusal" in result) return NextResponse.json(result.refusal, { status: 422 })
    return NextResponse.json({ success: true, data: result })
  }

  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const { participantId, status, role } = parsed.data
  const changed = await prisma.eventParticipant.updateMany({ where: { id: participantId, eventId: id }, data: { ...(status ? { status } : {}), ...(role ? { role } : {}) } })
  if (changed.count === 0) return NextResponse.json({ error: "Participant not found" }, { status: 404 })
  await refreshEventCounts(prisma, orgId, id)
  return NextResponse.json({ success: true })
})

/** Taking a guest off the list is editing the event, so it asks for the same right. */
export const DELETE = withRlsAuth("events", "write", async (req, { orgId }, { params }: Params) => {
  const { id } = await params
  const body = await req.json().catch(() => null)
  const participantId = typeof body?.participantId === "string" ? body.participantId : ""
  if (!participantId) return NextResponse.json({ error: "participantId required" }, { status: 400 })
  const event = await prisma.event.findFirst({ where: { id, organizationId: orgId }, select: { id: true } })
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 })
  const removed = await prisma.eventParticipant.deleteMany({ where: { id: participantId, eventId: id } })
  if (removed.count === 0) return NextResponse.json({ error: "Participant not found" }, { status: 404 })
  const { registeredCount } = await refreshEventCounts(prisma, orgId, id)
  return NextResponse.json({ success: true, data: { remaining: registeredCount } })
})
