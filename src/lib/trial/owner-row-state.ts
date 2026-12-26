/**
 * What a trial's row says about its company at a glance (the platform's «Управление клиентами»):
 * asks for a plan → over → has just registered → nobody comes in → working. In that order: the
 * first that is true is the one worth acting on. Pure, so the card and its test read one rule.
 */
export type TrialRowState = "asked" | "over" | "new" | "quiet" | "active"

const DAY_MS = 24 * 60 * 60_000
/** Days without a sign-in after which a trial is «quiet». */
export const TRIAL_QUIET_DAYS = 3

export function trialRowState(
  row: { asked: string | null; ended: boolean; day: number; leads: number; deals: number; contacts: number; employees: number; lastSeenAt: string | null },
  now: number,
): { state: TrialRowState; quietDays: number | null } {
  const quietDays = row.lastSeenAt ? Math.max(0, Math.floor((now - Date.parse(row.lastSeenAt)) / DAY_MS)) : null
  if (row.asked) return { state: "asked", quietDays }
  if (row.ended) return { state: "over", quietDays }
  if (row.day <= 1 && row.leads + row.deals + row.contacts + row.employees === 0) return { state: "new", quietDays }
  if (quietDays !== null && quietDays >= TRIAL_QUIET_DAYS) return { state: "quiet", quietDays }
  return { state: "active", quietDays }
}
