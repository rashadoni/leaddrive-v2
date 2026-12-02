/**
 * What the deadline routes accept (src/lib/clm/contract-deadlines.ts), and the refusals in a form the
 * card shows in words: `code` names the field, never the database's message.
 */
import { z } from "zod"
import { MAX_REMIND_DAYS } from "@/lib/clm/contract-deadlines"

const VALID_STATUSES = ["pending", "in_progress", "completed", "cancelled"] as const

const shape = {
  label: z.string().trim().min(1).max(500),
  description: z.string().max(5000).nullable(),
  dueAt: z.coerce.date().nullable(),
  status: z.enum(VALID_STATUSES),
  ownerUserId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  party: z.enum(["ours", "counterparty"]),
  repeat: z.enum(["monthly"]).nullable(),
  eventText: z.string().trim().min(1).max(500).nullable(),
  afterEventDays: z.number().int().min(0).max(365).nullable(),
  afterEventWorkingDays: z.boolean(),
  remindDaysBefore: z.number().int().min(0).max(MAX_REMIND_DAYS).nullable(),
  clauseRef: z.string().trim().max(40).nullable(),
}

export const createDeadlineSchema = z.object({
  ...shape,
  description: shape.description.optional(),
  dueAt: shape.dueAt.optional(),
  status: shape.status.optional(),
  ownerUserId: shape.ownerUserId.optional(),
  metadata: shape.metadata.optional(),
  party: shape.party.optional(),
  repeat: shape.repeat.optional(),
  eventText: shape.eventText.optional(),
  afterEventDays: shape.afterEventDays.optional(),
  afterEventWorkingDays: shape.afterEventWorkingDays.optional(),
  remindDaysBefore: shape.remindDaysBefore.optional(),
  clauseRef: shape.clauseRef.optional(),
})

export const patchDeadlineSchema = z.object(shape).partial()

export type DeadlineRefusal = "DEADLINE_DATE" | "DEADLINE_REPEAT" | "OWNER_NOT_FOUND" | "DEADLINE_INVALID"

/**
 * The row a write would leave, checked against the migration's rules before the database refuses it:
 * a day unless it waits for an event, a monthly one from a day.
 */
export function deadlineRowProblem(row: { dueAt: Date | null; eventText: string | null; eventAt: Date | null; repeat: string | null }): DeadlineRefusal | null {
  if (row.dueAt === null && !(row.eventText !== null && row.eventAt === null)) return "DEADLINE_DATE"
  if (row.repeat !== null && row.dueAt === null) return "DEADLINE_REPEAT"
  return null
}

/** A CHECK of the migration refused the write (a race past the check above). */
export function isDeadlineCheckViolation(error: unknown): boolean {
  return /contract_milestones_\w+_check/.test(String((error as { message?: unknown })?.message ?? error))
}
