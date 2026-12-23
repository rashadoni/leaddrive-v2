import { z } from "zod"
import { nonNegativeFinancialAmountSchema } from "@/lib/validation/numeric"
import { EVENT_STATUSES } from "./participants"
import { parseEventTime } from "./event-time"

/** The fields staff write on an event — one schema for creating and for editing. */
const fields = {
  name: z.string().trim().min(1).max(300),
  description: z.string().max(10000),
  type: z.enum(["conference", "webinar", "workshop", "meetup", "exhibition", "other"]),
  status: z.enum(EVENT_STATUSES),
  startDate: z.string().min(1),
  // An empty value clears it.
  endDate: z.string().nullable(),
  location: z.string().max(500),
  isOnline: z.boolean(),
  meetingUrl: z.string().trim().max(2000).refine((value) => value === "" || /^https?:\/\//i.test(value), "The link must start with http:// or https://"),
  budget: nonNegativeFinancialAmountSchema,
  expectedRevenue: nonNegativeFinancialAmountSchema,
  // null — no limit.
  maxParticipants: z.number().finite().int().min(1).max(100000).nullable(),
  responsibleId: z.string(),
  tags: z.array(z.string().max(60)).max(50),
  campaignId: z.string().nullable(),
}

export const createEventSchema = z.object({
  name: fields.name,
  description: fields.description.optional(),
  type: fields.type.default("conference"),
  status: fields.status.default("planned"),
  startDate: fields.startDate,
  endDate: fields.endDate.optional(),
  location: fields.location.optional(),
  isOnline: fields.isOnline.default(false),
  meetingUrl: fields.meetingUrl.optional(),
  budget: fields.budget.default(0),
  expectedRevenue: fields.expectedRevenue.default(0),
  maxParticipants: fields.maxParticipants.optional(),
  responsibleId: fields.responsibleId.optional(),
  tags: fields.tags.default([]),
  campaignId: fields.campaignId.optional(),
})

export const updateEventSchema = z.object({
  ...fields,
  // What the event really cost and brought: known only once it is over, so the form asks on editing.
  actualCost: nonNegativeFinancialAmountSchema,
  actualRevenue: nonNegativeFinancialAmountSchema,
}).partial()

export type EventTimes = { startDate?: Date; endDate?: Date | null }

/**
 * Reads the two dates against each other. `current` — what the event has now, for an edit that names only
 * one of them. The counts are not here: they are taken from the guest list (`refreshEventCounts`).
 */
export function readEventTimes(
  input: { startDate?: string; endDate?: string | null },
  timezone: string,
  current?: { startDate: Date; endDate: Date | null },
): { times: EventTimes } | { problem: { code: "START_INVALID" | "END_INVALID" | "END_BEFORE_START"; error: string } } {
  const times: EventTimes = {}
  if (input.startDate !== undefined) {
    const start = parseEventTime(input.startDate, timezone)
    if (!start) return { problem: { code: "START_INVALID", error: "The start is not a date" } }
    times.startDate = start
  }
  if (input.endDate !== undefined) {
    if (!input.endDate) times.endDate = null
    else {
      const end = parseEventTime(input.endDate, timezone)
      if (!end) return { problem: { code: "END_INVALID", error: "The end is not a date" } }
      times.endDate = end
    }
  }
  const start = times.startDate ?? current?.startDate
  const end = times.endDate === undefined ? current?.endDate : times.endDate
  if (start && end && end.getTime() <= start.getTime()) {
    return { problem: { code: "END_BEFORE_START", error: "The event ends before it starts" } }
  }
  return { times }
}
