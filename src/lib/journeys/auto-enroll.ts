import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { segmentContactWhere } from "@/lib/campaigns/audience"

/**
 * A journey starts by itself (marketing & loyalty audit, step 5; owner «оба», 2026-12-06).
 *
 * Until today the trigger of a journey — «Новый лид», «Новый контакт», «Смена стадии сделки» — was
 * a label on the card: nothing enrolled anybody but the «Записать лида» button. Now the journeys
 * runner (POST /api/v1/journeys/process, every minute) first reads, for every switched-on journey
 * with such a trigger, what happened since its cursor, and enrolls it on the first step.
 *
 * - Only what happens after the journey was switched on (`activatedAt`, set on every switch-on).
 *   A journey that was «active» before 2026-12-06 has none and enrolls nobody until it is
 *   switched on again: its trigger was never tried, and it must not start writing to customers on
 *   the day of the release.
 * - The cursor is a time and an id (ties in one millisecond). It does not read the last
 *   `SETTLE_MS`: a lead whose transaction is still open would otherwise be passed by the cursor
 *   before it becomes visible, and never enrolled.
 * - One enrollment per event and journey: `triggerKey` (lead:<id>, contact:<id>,
 *   deal:<id>:<stage change ms>) is unique per journey in the database, so a re-read or two
 *   runners at once enroll it once. A person already in the journey (active or paused) is not
 *   enrolled a second time — the partial unique indexes of 2026-08-11 say so.
 * - The segment of a journey applies to contacts (contact and deal triggers); a segment that was
 *   deleted lets nobody in, like a campaign's (src/lib/campaigns/audience.ts).
 * - A deal enrolls its contact; a deal without one enrolls nobody (there is nobody to write to).
 *
 * Runs inside the journey's tenant (runWithTenant): every read below names the organization too.
 */

export const AUTO_TRIGGERS = ["lead_created", "contact_created", "deal_stage_change"] as const
export type AutoTrigger = (typeof AUTO_TRIGGERS)[number]

export function isAutoTrigger(value: string | null | undefined): value is AutoTrigger {
  return (AUTO_TRIGGERS as readonly string[]).includes(value || "")
}

/** At most this many events per journey and pass; the rest on the next minute. */
export const AUTO_ENROLL_BATCH = 100
/** The newest few seconds are left for the next pass (see above). */
export const SETTLE_MS = 10_000
/** Past every id (cuid and uuid are letters, digits and «-»): the whole millisecond was read. */
const PAST_EVERY_ID = "~"

export type AutoEnrollJourney = {
  id: string
  organizationId: string
  triggerType: string
  triggerConditions: unknown
  segmentId: string | null
  activatedAt: Date | null
  autoEnrollCursorAt: Date | null
  autoEnrollCursorId: string | null
}

/** «Смена стадии сделки»: the stage it must reach; none — any stage. Matches the name or the label. */
export function dealTriggerStages(conditions: unknown): string[] {
  if (!conditions || typeof conditions !== "object" || Array.isArray(conditions)) return []
  const record = conditions as Record<string, unknown>
  return [record.stage, record.stageLabel]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim().toLowerCase())
}

type Candidate = { at: Date; id: string; triggerKey: string; target: { leadId: string } | { contactId: string } | null }

/** Created after the cursor (time, then id) and before `until`. */
function createdAfter(at: Date, id: string, until: Date) {
  return {
    AND: [
      { createdAt: { lte: until } },
      { OR: [{ createdAt: { gt: at } }, { createdAt: at, id: { gt: id } }] },
    ],
  }
}

async function readCandidates(journey: AutoEnrollJourney, at: Date, id: string, until: Date): Promise<Candidate[]> {
  const orgId = journey.organizationId
  if (journey.triggerType === "lead_created") {
    const leads = await prisma.lead.findMany({
      where: { organizationId: orgId, ...createdAfter(at, id, until) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: AUTO_ENROLL_BATCH,
      select: { id: true, createdAt: true },
    })
    return leads.map((lead: { id: string; createdAt: Date }) => ({
      at: lead.createdAt, id: lead.id, triggerKey: `lead:${lead.id}`, target: { leadId: lead.id },
    }))
  }
  if (journey.triggerType === "contact_created") {
    const contacts = await prisma.contact.findMany({
      where: { organizationId: orgId, ...createdAfter(at, id, until) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: AUTO_ENROLL_BATCH,
      select: { id: true, createdAt: true, isActive: true },
    })
    return contacts.map((contact: { id: string; createdAt: Date; isActive: boolean }) => ({
      at: contact.createdAt,
      id: contact.id,
      triggerKey: `contact:${contact.id}`,
      target: contact.isActive ? { contactId: contact.id } : null,
    }))
  }
  // deal_stage_change
  const stages = dealTriggerStages(journey.triggerConditions)
  const deals = await prisma.deal.findMany({
    where: {
      organizationId: orgId,
      AND: [
        { stageChangedAt: { lte: until } },
        { OR: [{ stageChangedAt: { gt: at } }, { stageChangedAt: at, id: { gt: id } }] },
      ],
    },
    orderBy: [{ stageChangedAt: "asc" }, { id: "asc" }],
    take: AUTO_ENROLL_BATCH,
    select: { id: true, stageChangedAt: true, stage: true, contactId: true },
  })
  return deals.map((deal: { id: string; stageChangedAt: Date | null; stage: string; contactId: string | null }) => {
    const changedAt = deal.stageChangedAt as Date
    const stageMatches = stages.length === 0 || stages.includes((deal.stage || "").trim().toLowerCase())
    return {
      at: changedAt,
      id: deal.id,
      triggerKey: `deal:${deal.id}:${changedAt.getTime()}`,
      target: stageMatches && deal.contactId ? { contactId: deal.contactId } : null,
    }
  })
}

/** Contacts of these the journey's segment lets in (all, when it names none). */
async function contactsInSegment(journey: AutoEnrollJourney, contactIds: string[]): Promise<Set<string>> {
  if (contactIds.length === 0) return new Set()
  const orgId = journey.organizationId
  let segmentWhere: Prisma.ContactWhereInput | null = null
  if (journey.segmentId) {
    segmentWhere = await segmentContactWhere(orgId, journey.segmentId)
    if (!segmentWhere) return new Set()
  }
  const rows = await prisma.contact.findMany({
    where: {
      organizationId: orgId,
      id: { in: contactIds },
      isActive: true,
      ...(segmentWhere ? { AND: [segmentWhere] } : {}),
    },
    select: { id: true },
  })
  return new Set(rows.map((row: { id: string }) => row.id))
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown })?.code === "P2002"
}

export type AutoEnrollOutcome = { journeyId: string; read: number; enrolled: number }

/**
 * One pass of one journey: read the events after its cursor, enroll who may enter, move the
 * cursor. The first steps run in the same runner pass right after (they are due now).
 */
export async function autoEnrollJourney(journey: AutoEnrollJourney, now: Date = new Date()): Promise<AutoEnrollOutcome> {
  const orgId = journey.organizationId
  const start = journey.autoEnrollCursorAt ?? journey.activatedAt
  if (!isAutoTrigger(journey.triggerType) || !start) return { journeyId: journey.id, read: 0, enrolled: 0 }
  const cursorId = journey.autoEnrollCursorAt ? journey.autoEnrollCursorId || "" : ""
  const until = new Date(now.getTime() - SETTLE_MS)
  if (until <= start) return { journeyId: journey.id, read: 0, enrolled: 0 }

  const firstStep = await prisma.journeyStep.findFirst({
    where: { journeyId: journey.id },
    orderBy: { stepOrder: "asc" },
    select: { id: true },
  })

  const candidates = await readCandidates(journey, start, cursorId, until)
  const allowed = journey.triggerType === "lead_created"
    ? null
    : await contactsInSegment(journey, candidates.flatMap((candidate) =>
        candidate.target && "contactId" in candidate.target ? [candidate.target.contactId] : []))

  let enrolled = 0
  if (firstStep) {
    for (const candidate of candidates) {
      const target = candidate.target
      if (!target) continue
      if ("contactId" in target && allowed && !allowed.has(target.contactId)) continue
      try {
        await prisma.journeyEnrollment.create({
          data: {
            organizationId: orgId,
            journeyId: journey.id,
            ...target,
            triggerKey: candidate.triggerKey,
            currentStepId: firstStep.id,
            status: "active",
            nextActionAt: now,
          },
        })
        enrolled++
      } catch (error) {
        // Already enrolled by this event, or the person is in the journey right now.
        if (!isUniqueViolation(error)) throw error
      }
    }
    if (enrolled > 0) {
      await prisma.journey.updateMany({
        where: { id: journey.id, organizationId: orgId },
        data: { entryCount: { increment: enrolled }, activeCount: { increment: enrolled } },
      })
      await prisma.journeyStep.update({
        where: { id: firstStep.id },
        data: { statsEntered: { increment: enrolled } },
      })
    }
  }

  // A full batch stops at its last event; a short one has read everything up to `until`.
  const last = candidates[candidates.length - 1]
  const cursor = candidates.length === AUTO_ENROLL_BATCH && last
    ? { at: last.at, id: last.id }
    : { at: until, id: PAST_EVERY_ID }
  // Only while the journey is still on from the same switch-on: switched off and on meanwhile, the
  // new cursor (that switch-on) wins.
  await prisma.journey.updateMany({
    where: {
      id: journey.id,
      organizationId: orgId,
      status: "active",
      activatedAt: journey.activatedAt,
      autoEnrollCursorAt: journey.autoEnrollCursorAt,
    },
    data: { autoEnrollCursorAt: cursor.at, autoEnrollCursorId: cursor.id },
  })
  return { journeyId: journey.id, read: candidates.length, enrolled }
}

/** The journeys the runner reads triggers for: switched on, with an event trigger, the longest-waiting first. */
export async function journeysToAutoEnroll(limit = 50): Promise<AutoEnrollJourney[]> {
  return prisma.journey.findMany({
    where: { status: "active", triggerType: { in: [...AUTO_TRIGGERS] }, activatedAt: { not: null } },
    orderBy: [{ autoEnrollCursorAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
    take: limit,
    select: {
      id: true,
      organizationId: true,
      triggerType: true,
      triggerConditions: true,
      segmentId: true,
      activatedAt: true,
      autoEnrollCursorAt: true,
      autoEnrollCursorId: true,
    },
  })
}
