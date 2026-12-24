/**
 * Personnel → «Yaxınlaşan müddətlər»: the days HR must not find out about afterwards (owner 2026-12-24, step 4 of
 * docs/module-plans/hr-pay-and-orders.md — «Давай, шаг 4»; the store is personnel-deadlines-store.ts).
 *
 *   probation  the last day of the trial: the hire date and the months of the personal file;
 *   contract   the last day of a fixed-term contract;
 *   document   the day the identity document runs out.
 *
 * The days are read from the card and the personal file every time: write a new term there and the old one is gone. HR are
 * told a month before and once more a week before; what is dealt with is marked so, and nobody is told again.
 *
 * Pure.
 */
import { addLeaveMonths } from "@/lib/mtm/leave-year"
import type { EmployeeDossier } from "@/lib/mtm/employee-dossier"

export const DEADLINE_KINDS = ["probation", "contract", "document"] as const
export type DeadlineKind = (typeof DEADLINE_KINDS)[number]
export const DEADLINE_AHEAD_DAYS = 30
export const DEADLINE_AGAIN_DAYS = 7
/** One that passed unnoticed is shown this long: older than that it is history, not a thing to do. */
export const DEADLINE_PAST_DAYS = 30
const DAY = 86_400_000
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

export interface Deadline { kind: DeadlineKind; dueOn: string }
export function deadlinesOf(input: { hiredOn: string | null; contract: Pick<EmployeeDossier["contract"], "term" | "endsOn" | "probationMonths">; docExpiresOn: string | null }): Deadline[] {
  const list: Deadline[] = []
  if (input.hiredOn && input.contract.probationMonths) {
    const next = addLeaveMonths(input.hiredOn, input.contract.probationMonths)
    list.push({ kind: "probation", dueOn: new Date(Date.parse(`${next}T00:00:00Z`) - DAY).toISOString().slice(0, 10) })
  }
  if (input.contract.term === "fixed" && input.contract.endsOn) list.push({ kind: "contract", dueOn: input.contract.endsOn })
  if (input.docExpiresOn) list.push({ kind: "document", dueOn: input.docExpiresOn })
  return list
}
/** Near enough to be shown: a month ahead, or passed no longer than a month ago. */
export const deadlineNear = (dueOn: string, today: string) => { const left = daysBetween(today, dueOn); return left <= DEADLINE_AHEAD_DAYS && left >= -DEADLINE_PAST_DAYS }
/** What HR is told now: `first` — a month before, `again` — a week before; passed ones are only shown. */
export function deadlineNotice(dueOn: string, today: string, told: { toldAt: unknown; toldAgainAt: unknown }): "first" | "again" | null {
  const left = daysBetween(today, dueOn)
  if (left < 0 || left > DEADLINE_AHEAD_DAYS) return null
  if (left <= DEADLINE_AGAIN_DAYS) return told.toldAgainAt ? null : "again"
  return told.toldAt ? null : "first"
}
