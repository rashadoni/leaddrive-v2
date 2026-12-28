/**
 * When the CRM itself reminds a customer of an unpaid invoice («CRM özü xatırladır» on the invoice, owner 2026-12-27,
 * docs/mockups/invoices): days from the due date — before it (negative) or after. Kept on the invoice; an invoice nobody
 * switched it on for is never written to. Pure: the card, the route and the job ask the same functions.
 */
export interface ReminderPlan {
  on: boolean
  days: number[]
  /** Days a person took out for this invoice alone: «Getməsin». */
  skip?: number[]
  /** The customer answered and a person said when to write again (YYYY-MM-DD): nothing before it. */
  again?: string
  /** When the person decided: an answer that came before it no longer holds the plan. */
  since?: string
}

export const PLAN_DAYS: readonly number[] = [-3, 3, 14]
export const PLAN_MAX_STEPS = 5
/** The farthest a reminder may stand from the due date, either way. */
export const PLAN_FAR = 60
/** A day the job did not come on (a night of repairs, a weekend of the host) is still kept for this long, and no longer. */
export const PLAN_GRACE_DAYS = 2

/** As stored; anything unreadable is a plan that is off. */
export function readReminderPlan(value: unknown): ReminderPlan {
  const plan = (value ?? {}) as { on?: unknown; days?: unknown }
  const days = Array.isArray(plan.days) ? tidyDays(plan.days) : null
  const kept = value as { skip?: unknown; again?: unknown; since?: unknown } | null
  const skip = Array.isArray(kept?.skip) ? tidyDays(kept.skip) : []
  return {
    on: plan.on === true && !!days?.length, days: days?.length ? days : [...PLAN_DAYS],
    ...(skip.length > 0 ? { skip } : {}),
    ...(typeof kept?.again === "string" && /^\d{4}-\d{2}-\d{2}$/.test(kept.again) ? { again: kept.again } : {}),
    ...(typeof kept?.since === "string" && !Number.isNaN(Date.parse(kept.since)) ? { since: kept.since } : {}),
  }
}

function tidyDays(days: readonly unknown[]): number[] {
  const whole = days.filter((day): day is number => typeof day === "number" && Number.isInteger(day) && Math.abs(day) <= PLAN_FAR)
  return [...new Set(whole)].sort((a, b) => a - b).slice(0, PLAN_MAX_STEPS)
}

/** What a person sends; null — not a plan. */
export function acceptReminderPlan(value: unknown): ReminderPlan | null {
  const plan = value as { on?: unknown; days?: unknown } | null
  if (!plan || typeof plan.on !== "boolean" || !Array.isArray(plan.days)) return null
  const days = tidyDays(plan.days)
  return days.length > 0 && days.length === plan.days.length ? { on: plan.on, days } : null
}

const DAY = 86_400_000
export const addDays = (day: string, count: number): string => new Date(Date.parse(`${day}T00:00:00.000Z`) + count * DAY).toISOString().slice(0, 10)
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY)

/** The days still to be written on, by a plan a person may have moved: `again` stands instead of everything before it. */
function daysAhead(plan: ReminderPlan, dueOn: string): number[] {
  const again = plan.again ? daysBetween(dueOn, plan.again) : null
  const days = plan.days.filter((day) => !plan.skip?.includes(day) && (again === null || day > again))
  return again === null ? days : [again, ...days]
}

/**
 * The day of the plan to write on today, or null. One a run: of two that came while the job stood still, the later one —
 * a customer does not get two letters in one morning. A day already claimed is not asked for again.
 */
export function duePlanDay(plan: ReminderPlan, dueOn: string, today: string, claimed: readonly number[]): number | null {
  if (!plan.on) return null
  const passed = daysBetween(dueOn, today)
  const waiting = daysAhead(plan, dueOn).filter((day) => day <= passed && passed - day <= PLAN_GRACE_DAYS)
  const last = waiting.at(-1)
  return last === undefined || claimed.includes(last) ? null : last
}

/** What the plan writes next: today when its day has come and is not yet claimed, else the first day ahead. */
export function nextPlanDay(plan: ReminderPlan, dueOn: string, today: string, claimed: readonly number[]): { day: number; on: string } | null {
  if (!plan.on) return null
  const due = duePlanDay(plan, dueOn, today, claimed)
  if (due !== null) return { day: due, on: today }
  const passed = daysBetween(dueOn, today)
  const next = daysAhead(plan, dueOn).find((day) => day > passed && !claimed.includes(day))
  return next === undefined ? null : { day: next, on: addDays(dueOn, next) }
}

/** The customer answered after the last reminder and nobody has decided yet: the CRM keeps silent. */
export const heldByAnswer = (plan: ReminderPlan, repliedAt: Date | string | null | undefined): boolean =>
  !!repliedAt && (!plan.since || new Date(repliedAt).getTime() > Date.parse(plan.since))

/**
 * What a person said after the customer's answer still stands: the day to write again, or `never`. One press over all the
 * late ones does not tick such an invoice by itself — the customer was given that time. Null — nothing was said, or the day
 * has come.
 */
export function putOff(plan: ReminderPlan, repliedAt: Date | string | null | undefined, today: string): string | null {
  if (!repliedAt || !plan.since || heldByAnswer(plan, repliedAt)) return null
  if (plan.again) return plan.again > today ? plan.again : null
  return plan.on ? null : "never"
}
