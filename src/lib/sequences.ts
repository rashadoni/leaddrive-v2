/**
 * S3 Sales Sequences — shared helpers
 */

/**
 * Compute when the next step should fire.
 * Uses UTC millisecond arithmetic to avoid DST-shift by ±24h in local TZ.
 *
 * @param base      Reference date (enrollment time or previous step executed at)
 * @param delayDays Days offset from base (1 day = 86 400 000 ms)
 * @param opts.workdaysOnly  If true, a due date landing on Sat/Sun rolls forward
 *                           to the next Monday.
 * @param opts.timeZone      Whose Saturday it is: the organization's zone (`loadOrganizationZone`).
 *                           Until 2026-12-14 it was UTC's: at 03:08 on a Monday in Baku a new
 *                           enquiry's «call within an hour» was planned for Tuesday.
 */
export function computeNextStepAt(base: Date, delayDays: number, opts?: { workdaysOnly?: boolean; timeZone?: string }): Date {
  const d = new Date(base.getTime() + delayDays * 86_400_000)
  if (opts?.workdaysOnly) {
    const day = weekdayIn(d, opts.timeZone)
    if (day === "Sat") d.setUTCDate(d.getUTCDate() + 2)
    else if (day === "Sun") d.setUTCDate(d.getUTCDate() + 1)
  }
  return d
}

function weekdayIn(date: Date, timeZone = "UTC"): string {
  const format = (zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" }).format(date)
  try {
    return format(timeZone)
  } catch {
    return format("UTC") // an unknown zone in the settings must not stop a sequence
  }
}

/** Step types allowed in a sequence */
export const STEP_TYPES = ["email", "call", "task"] as const
export type SequenceStepType = (typeof STEP_TYPES)[number]

/** Enrollment statuses */
export const ENROLLMENT_STATUSES = ["active", "paused", "completed", "stopped"] as const
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number]
