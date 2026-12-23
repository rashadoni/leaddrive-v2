import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { runWithTenant, runWithRlsBypass } from "@/lib/rls-context"
import { recordTouchpointsSafe, touchpointSourceKey } from "@/lib/marketing-attribution/touchpoint-recorder"
import { clientIp } from "@/lib/request-ip"
import { publicEmailAbuseKey } from "@/lib/public-email-abuse-key"
import {
  consumePublicRateLimit,
  releasePublicActionReservation,
  reservePublicAction,
} from "@/lib/public-abuse-guard"
import { sendEventConfirmation } from "@/lib/events/event-mail"
import { refreshEventCounts } from "@/lib/events/event-store"
import { hasSignedUp, takesRegistrations } from "@/lib/events/participants"
import { findRegistrant, leadFromRegistrant } from "@/lib/events/registrant"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"

/**
 * An event's public page: what it says and the guest's own registration (/events/<id>/register).
 *
 * The page words every refusal by its `code`; `error` is for API clients. The link to join an online
 * event is given to a registered guest only, never to whoever opens the page.
 */

/** How long the guest's page waits for the confirmation letter before it answers without it. */
const LETTER_WAIT_MS = 8000

// GET — public event info (no auth required)
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  // RLS phase 1 — org resolution: public event id arrives with no tenant
  // context, so the lookup runs bypass-scoped. Only DB access in GET.
  const found = await runWithRlsBypass(async () => {
    const event = await prisma.event.findFirst({
      where: { id },
      select: {
        id: true, organizationId: true, name: true, description: true, type: true, status: true,
        startDate: true, endDate: true, location: true, isOnline: true,
        maxParticipants: true, registeredCount: true, tags: true,
      },
    })
    if (!event) return null
    const organization = await prisma.organization.findUnique({ where: { id: event.organizationId }, select: { name: true, settings: true } })
    return { event, organization }
  })
  if (!found) return NextResponse.json({ error: "Event not found", code: "NOT_FOUND" }, { status: 404 })

  const { organizationId: _organizationId, ...event } = found.event
  return NextResponse.json({
    success: true,
    data: {
      ...event,
      organizer: found.organization?.name ?? "",
      // The hour the doors open, wherever the guest reads it from.
      timezone: organizationTimezone(found.organization?.settings) ?? "Asia/Baku",
      canRegister: takesRegistrations(event),
      isFull: event.maxParticipants ? event.registeredCount >= event.maxParticipants : false,
    },
  })
}

// POST — self-register for event (no auth required)
const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(200),
  email: z.string().trim().email("Valid email required").max(320),
  phone: z.string().trim().max(60).optional(),
  company: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(2000).optional(),
})

// Unauthenticated write with no ceiling until the 2026-08 re-test. A repeat
// POST with the same address hits the "already registered" branch below, but
// plus-addressing (a+1@…, a+2@…) sidesteps that: every variant took a seat,
// inflated registeredCount and sent a confirmation email. Two gates, matching
// public/portal-auth/register: per-IP for volume, per-recipient so rotating
// proxies cannot turn a public event into a mail cannon aimed at one inbox.
const REGISTER_IP_LIMIT = { maxRequests: 10, windowSeconds: 60 }
const REGISTER_RECIPIENT_POLICY = {
  cooldownSeconds: 60,
  maxActions: 5,
  windowSeconds: 60 * 60,
}

function registrationRateLimited(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: "Too many requests. Please try again later.", code: "TOO_MANY_REQUESTS" },
    { status: 429, headers: { "Retry-After": String(Math.max(1, retryAfterSeconds)) } },
  )
}

const ALREADY_REGISTERED = { error: "You are already registered for this event", code: "ALREADY_REGISTERED" } as const
const EVENT_FULL = { error: "Event is full", code: "EVENT_FULL" } as const

class EventFullError extends Error {}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  // Fail closed, like every other public write guard here: a limiter that opens
  // when its backing store blinks is the first thing an attacker takes down.
  const ip = clientIp(req)
  const ipLimit = await consumePublicRateLimit("event-register:ip", ip, REGISTER_IP_LIMIT)
  if (ipLimit.unavailable) {
    return NextResponse.json(
      { error: "Service temporarily unavailable. Please try again later.", code: "UNAVAILABLE" },
      { status: 503, headers: { "Retry-After": "1" } },
    )
  }
  if (!ipLimit.allowed) return registrationRateLimited(ipLimit.retryAfterSeconds)

  // RLS phase 1 — org resolution: public event id, bypass-scoped lookup only.
  const event = await runWithRlsBypass(() => prisma.event.findFirst({ where: { id } }))
  if (!event) return NextResponse.json({ error: "Event not found", code: "NOT_FOUND" }, { status: 404 })
  if (!takesRegistrations(event)) {
    return NextResponse.json({ error: "Registration is closed for this event", code: "REGISTRATION_CLOSED" }, { status: 400 })
  }

  const parsed = registerSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    const field = String(parsed.error.issues[0].path[0] ?? "")
    return NextResponse.json(
      { error: parsed.error.issues[0].message, code: field === "email" ? "EMAIL_INVALID" : field === "name" ? "NAME_INVALID" : "INVALID" },
      { status: 400 },
    )
  }
  const guest = parsed.data
  const notes = [guest.company ? `Company: ${guest.company}` : "", guest.notes ?? ""].filter(Boolean).join("\n") || undefined

  // RLS phase 2 — all remaining registration work runs tenant-scoped.
  return await runWithTenant(event.organizationId, async () => {
    const orgId = event.organizationId
    const existing = await prisma.eventParticipant.findFirst({
      where: { eventId: id, email: { equals: guest.email, mode: "insensitive" } },
    })
    // The 409 costs nothing and sends nothing, so it is answered before the
    // recipient gate — otherwise a legitimate double-submit would come back as
    // "too many requests" instead of "you are already registered", and would
    // spend an allowance on a request that was never going to write anything.
    if (existing && hasSignedUp(existing.status) && existing.status !== "registered") {
      return NextResponse.json(ALREADY_REGISTERED, { status: 409 })
    }

    // Everything below here either takes a seat or sends mail to the address the
    // caller named. The abuse-only identity collapses plus tags (and Gmail dot
    // aliases) while storage and delivery keep the exact validated address. That
    // prevents rotating IPs plus victim+1/victim+2 variants from buying extra
    // sends to the same inbox.
    const recipientReservation = await reservePublicAction(
      "event-register:recipient",
      publicEmailAbuseKey(guest.email),
      REGISTER_RECIPIENT_POLICY,
    )
    if (!recipientReservation.allowed) {
      return registrationRateLimited(recipientReservation.retryAfterSeconds)
    }

    let participant: { id: string; contactId: string | null; leadId: string | null; registeredAt: Date; role: string }
    try {
      const link = existing?.contactId || existing?.leadId
        ? { contactId: existing.contactId, companyId: existing.companyId, leadId: existing.leadId }
        : await findRegistrant(orgId, guest.email)
      participant = await prisma.$transaction(async (tx) => {
        // The last seat goes to one person: everybody registering for this event waits here in turn.
        await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${id} FOR UPDATE`
        const holdsSeat = existing?.status === "registered"
        if (event.maxParticipants && !holdsSeat) {
          const { registeredCount } = await refreshEventCounts(tx, orgId, id)
          if (registeredCount >= event.maxParticipants) throw new EventFullError()
        }
        const row = existing
          ? await tx.eventParticipant.update({
              where: { id: existing.id },
              data: { ...link, status: "confirmed", name: guest.name, phone: guest.phone || existing.phone, notes: notes ?? existing.notes },
            })
          : await tx.eventParticipant.create({
              data: {
                ...link, eventId: id, name: guest.name, email: guest.email, phone: guest.phone || undefined,
                role: "attendee", status: "confirmed", source: "self_registered", notes,
              },
            })
        await refreshEventCounts(tx, orgId, id)
        return row
      })
    } catch (error) {
      // Nothing was written and no mail was sent on any of these paths, so give
      // the recipient's allowance back — as public/leads does. Without this, the
      // cheapest attack on the gate is to aim it at a victim: pick a full event,
      // POST their address five times, and every one of those 400s burns an hour
      // of the address's budget while costing us nothing to serve. It also
      // punishes the honest case, where someone tries a full event and then finds
      // they cannot register for a different one.
      await releasePublicActionReservation(recipientReservation)
      if (error instanceof EventFullError) return NextResponse.json(EVENT_FULL, { status: 400 })
      // Lost a race to the (eventId, email) unique constraint (#14): a concurrent
      // request registered this email between our findFirst and create. Treat as
      // already-registered rather than surfacing a 500.
      if ((error as { code?: string })?.code === "P2002") return NextResponse.json(ALREADY_REGISTERED, { status: 409 })
      throw error
    }

    // C9 attribution touchpoint — event participation (channel "event"). Needs
    // the event tied to a campaign + a known contact (a new lead has no
    // contactId, so it doesn't produce a touchpoint).
    if (event.campaignId && participant.contactId) {
      void recordTouchpointsSafe(orgId, [{
        contactId: participant.contactId,
        campaignId: event.campaignId,
        channel: "event",
        touchpointType: "event_registered",
        occurredAt: existing ? new Date() : participant.registeredAt ?? new Date(),
        sourceKey: touchpointSourceKey.eventRegistered(participant.id),
        metadata: { eventId: event.id, role: participant.role },
      }])
    }

    const leadId = participant.contactId || participant.leadId
      ? participant.leadId
      : await leadFromRegistrant(orgId, participant.id, event.name, guest)

    // The page tells the guest to look for a letter only when one really left.
    let timer: ReturnType<typeof setTimeout> | undefined
    const emailed = await Promise.race([
      sendEventConfirmation(event, { name: guest.name, email: guest.email, contactId: participant.contactId, leadId }),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), LETTER_WAIT_MS) }),
    ])
    clearTimeout(timer)

    return NextResponse.json(
      {
        success: true,
        data: { id: participant.id, emailed, meetingUrl: event.isOnline ? event.meetingUrl || null : null, message: "Registration successful!" },
      },
      { status: existing ? 200 : 201 },
    )
  }) // end runWithTenant (tenant-scoped handler body)
}
