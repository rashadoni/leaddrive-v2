/**
 * The sequences of one person, as the card of that person shows them
 * (owner 2026-12-08, mockup «Ssenari kartda, sövdələşmədə və menyuda» — «Давай, делай»).
 *
 * A lead or contact card shows which sequence the person is in, every step with
 * its day, and the touch to do now; the manager closes it there with the same
 * routes the touch queue uses (complete-step, send-email, snooze). This module
 * only reads: who, which step, when each of the next steps falls.
 */
import { prisma } from "@/lib/prisma"
import { computeNextStepAt } from "@/lib/sequences"
import { loadOrganizationZone } from "@/lib/ticketing/customer-locale"
import { stepResults, undoable, type StepResult } from "@/lib/sequence-step-log"

export type EntityKind = "lead" | "contact"
export type StepState = "done" | "current" | "next" | "off"

export interface EntitySequenceStep {
  type: string
  subject: string | null
  body: string | null
  /** When the step falls: the due date for the current step, the planned day for
   *  the next ones (each after the previous by its delay), null for a done step. */
  plannedAt: string | null
  state: StepState
  /** How a finished step ended and when (src/lib/sequence-step-log.ts); null for one made before 2026-12-13. */
  result?: StepResult | null
  doneAt?: string | null
}

export interface EntitySequence {
  enrollmentId: string
  sequenceId: string
  sequenceName: string
  status: string
  exitReason: string | null
  currentStep: number
  stepCount: number
  nextStepAt: string | null
  /** Due before the viewer's today started. */
  overdue: boolean
  /** Due by the end of the viewer's today (overdue included). */
  dueNow: boolean
  ownerId: string | null
  ownerName: string | null
  dealId: string | null
  /** When it stopped or finished. */
  endedAt: string | null
  /** The reader's own last press can still be taken back (POST …/enrollments/[id]/undo). */
  canUndo: boolean
  steps: EntitySequenceStep[]
}

export interface EntitySequenceView {
  entity: { type: EntityKind; id: string; name: string; company: string | null; email: string | null; phone: string | null }
  sequences: EntitySequence[]
  /** The organization's zone, by which its weekend is skipped. */
  timeZone: string
}

/** The viewer's day bounds, from Date.getTimezoneOffset() (UTC+4 → -240). */
export function viewerDayBounds(now: Date, tzOffsetMin: number): { start: Date; end: Date } {
  const offsetMs = tzOffsetMin * 60_000
  const local = new Date(now.getTime() - offsetMs)
  const startLocal = new Date(local)
  startLocal.setUTCHours(0, 0, 0, 0)
  const endLocal = new Date(local)
  endLocal.setUTCHours(23, 59, 59, 999)
  return { start: new Date(startLocal.getTime() + offsetMs), end: new Date(endLocal.getTime() + offsetMs) }
}

interface StepRow { type: string; subject: string | null; body: string | null; delayDays: number }

/** Each step's state and day. Pure — `lib-sequence-entity-view.test.ts`. */
export function planSteps(input: {
  steps: StepRow[]
  currentStep: number
  status: string
  nextStepAt: Date | null
  workdaysOnly: boolean
  stepLog?: unknown
  /** Given: a late step moves the ones after it, as closing it today would. */
  now?: Date
  /** The organization's zone: whose weekend is skipped. */
  timeZone?: string
}): EntitySequenceStep[] {
  const results = stepResults(input.stepLog)
  const live = input.status === "active" || input.status === "paused"
  let previous: Date | null = input.nextStepAt && input.now && input.nextStepAt < input.now ? input.now : input.nextStepAt
  return input.steps.map((step, index) => {
    if (index < input.currentStep) {
      const ended = results.get(index)
      return { type: step.type, subject: step.subject, body: step.body, plannedAt: null, state: "done" as const, result: ended?.result ?? null, doneAt: ended?.at ?? null }
    }
    if (!live) {
      return { type: step.type, subject: step.subject, body: step.body, plannedAt: null, state: "off" as const }
    }
    if (index === input.currentStep) {
      return {
        type: step.type, subject: step.subject, body: step.body,
        plannedAt: input.nextStepAt ? input.nextStepAt.toISOString() : null,
        state: "current" as const,
      }
    }
    const at: Date | null = previous ? computeNextStepAt(previous, step.delayDays, { workdaysOnly: input.workdaysOnly, timeZone: input.timeZone }) : null
    previous = at
    return { type: step.type, subject: step.subject, body: step.body, plannedAt: at ? at.toISOString() : null, state: "next" as const }
  })
}

const LIVE = ["active", "paused"]

/**
 * The person's live sequences (active, paused), and — when there is none — the
 * last one that ended, so the card can say how it ended. Null when the person
 * is not this organization's.
 */
export async function readEntitySequences(input: {
  orgId: string
  entityType: EntityKind
  entityId: string
  now?: Date
  tzOffsetMin?: number
  /** Who reads: their own last press can be taken back. */
  userId?: string | null
}): Promise<EntitySequenceView | null> {
  const now = input.now ?? new Date()
  const { start, end } = viewerDayBounds(now, input.tzOffsetMin ?? 0)

  const entity =
    input.entityType === "lead"
      ? await prisma.lead.findFirst({
          where: { id: input.entityId, organizationId: input.orgId },
          select: { id: true, contactName: true, companyName: true, email: true, phone: true, phoneWhatsApp: true },
        }).then((l: { id: string; contactName: string; companyName: string | null; email: string | null; phone: string | null; phoneWhatsApp: string | null } | null) =>
          l ? { type: "lead" as const, id: l.id, name: l.contactName, company: l.companyName, email: l.email, phone: l.phone ?? l.phoneWhatsApp } : null)
      : await prisma.contact.findFirst({
          where: { id: input.entityId, organizationId: input.orgId },
          select: { id: true, fullName: true, email: true, phone: true, company: { select: { name: true } } },
        }).then((c: { id: string; fullName: string; email: string | null; phone: string | null; company: { name: string } | null } | null) =>
          c ? { type: "contact" as const, id: c.id, name: c.fullName, company: c.company?.name ?? null, email: c.email, phone: c.phone } : null)
  if (!entity) return null

  type Row = {
    id: string; sequenceId: string; status: string; exitReason: string | null; currentStep: number
    nextStepAt: Date | null; ownerId: string | null; dealId: string | null; updatedAt: Date
    stepLog: unknown; stoppedAt: Date | null; completedAt: Date | null
    sequence: { name: string; workdaysOnly: boolean; steps: StepRow[] }
  }
  const rows: Row[] = await prisma.sequenceEnrollment.findMany({
    where: { organizationId: input.orgId, entityType: input.entityType, entityId: input.entityId },
    select: {
      id: true, sequenceId: true, status: true, exitReason: true, currentStep: true, nextStepAt: true,
      ownerId: true, dealId: true, updatedAt: true, stepLog: true, stoppedAt: true, completedAt: true,
      sequence: {
        select: {
          name: true, workdaysOnly: true,
          steps: { where: { isActive: true }, orderBy: { stepOrder: "asc" }, select: { type: true, subject: true, body: true, delayDays: true } },
        },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: 20,
  })

  const live = rows.filter((r) => LIVE.includes(r.status))
  const shown = live.length > 0 ? live : rows.slice(0, 1)

  const ownerIds = [...new Set(shown.map((r) => r.ownerId).filter((v): v is string => !!v))]
  const owners: { id: string; name: string | null }[] = ownerIds.length
    ? await prisma.user.findMany({ where: { id: { in: ownerIds }, organizationId: input.orgId }, select: { id: true, name: true } })
    : []
  const ownerName = new Map(owners.map((o) => [o.id, o.name]))

  const timeZone = await loadOrganizationZone(input.orgId)
  return {
    entity,
    timeZone,
    sequences: shown.map((r) => {
      const due = r.status === "active" && r.nextStepAt != null && r.currentStep < r.sequence.steps.length
      return {
        enrollmentId: r.id,
        sequenceId: r.sequenceId,
        sequenceName: r.sequence.name,
        status: r.status,
        exitReason: r.exitReason,
        currentStep: r.currentStep,
        stepCount: r.sequence.steps.length,
        nextStepAt: r.nextStepAt ? r.nextStepAt.toISOString() : null,
        overdue: due && r.nextStepAt! < start,
        dueNow: due && r.nextStepAt! <= end,
        ownerId: r.ownerId,
        ownerName: r.ownerId ? ownerName.get(r.ownerId) ?? null : null,
        dealId: r.dealId,
        endedAt: (r.status === "stopped" ? r.stoppedAt : r.status === "completed" ? r.completedAt : null)?.toISOString() ?? null,
        canUndo: undoable(r, input.userId ?? null, now) !== null,
        steps: planSteps({
          steps: r.sequence.steps, currentStep: r.currentStep, status: r.status,
          nextStepAt: r.nextStepAt, workdaysOnly: r.sequence.workdaysOnly, stepLog: r.stepLog, now, timeZone,
        }),
      }
    }),
  }
}

/** How many touches are due for a person today, and how many of them are late — the menu's number. */
export async function countDueTouches(input: { orgId: string; ownerId: string; now?: Date; tzOffsetMin?: number }): Promise<{ due: number; overdue: number }> {
  const { start, end } = viewerDayBounds(input.now ?? new Date(), input.tzOffsetMin ?? 0)
  const where = {
    organizationId: input.orgId,
    ownerId: input.ownerId,
    status: "active",
    nextStepAt: { lte: end },
    sequence: { isActive: true },
  }
  const [due, overdue] = await Promise.all([
    prisma.sequenceEnrollment.count({ where }),
    prisma.sequenceEnrollment.count({ where: { ...where, nextStepAt: { lt: start } } }),
  ])
  return { due, overdue }
}
