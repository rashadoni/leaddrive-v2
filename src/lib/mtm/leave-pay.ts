/**
 * What the CRM knows about paying a leave, for the month of pay (payroll-facts.ts) and for the last month of somebody who
 * leaves (final-settlement-store.ts): the average of the months before it, and what the salary of its first day is compared
 * by. The rule itself is `leaveDue` in payroll-rules.ts. Unused days paid as money at a leaving are another thing and are
 * counted in final-settlement.ts by the average alone. Pure.
 */
import { monthPay, part } from "@/lib/mtm/final-settlement"
import { addDateKeyDays } from "@/lib/mtm/mobile-week"
import { payMonthAfter, payMonthEnd } from "@/lib/mtm/payroll"
import type { LeavePart } from "@/lib/mtm/payroll-rules"
import type { Pay } from "@/lib/mtm/positions"

export interface EarnedKnown {
  pay: { salaries: ReadonlyArray<{ from: string; pay: Pay }>; additions: ReadonlyArray<{ from: string; to: string; pay: Pay }> }
  currency: string
  works: (day: string) => boolean
  hired: string | null
  bonuses: ReadonlyArray<{ month: string; cents: number }>
}
const daysOf = (from: string, to: string) => { const days: string[] = []; for (let day = from; day <= to; day = addDateKeyDays(day, 1)) days.push(day); return days }

/** What a person earned in a month by the salaries on file, for the working days they were employed; null — on one of them no salary is written. */
export function earnedIn(month: string, known: EarnedKnown, without?: ReadonlySet<string>): { cents: number | null; days: number; full: boolean } {
  const first = `${month}-01`, last = payMonthEnd(month), from = known.hired && known.hired > first ? known.hired : first, all = daysOf(first, last).filter(known.works), own = all.filter((day) => day >= from && !without?.has(day))
  if (from > last || !own.length) return { cents: 0, days: 0, full: false }
  const pay = monthPay(month, { salaries: known.pay.salaries, additions: known.pay.additions, currency: known.currency, works: known.works }, from, last)
  const bonus = known.bonuses.reduce((sum, one) => sum + (one.month === month ? one.cents : 0), 0)
  return { cents: pay && part(pay.salary + pay.addition, own.length, all.length) + bonus, days: own.length, full: from === first }
}

/** The average of the full months among the twelve before the month the leave began in; that month is one for the whole leave, however many it runs over. Null — there is none. */
export function leaveAverage(start: string, known: EarnedKnown): number | null {
  const months = Array.from({ length: 12 }, (_, index) => earnedIn(payMonthAfter(start.slice(0, 7), index - 12), known)).filter((one) => one.full && one.cents !== null)
  return months.length ? part(months.reduce((sum, one) => sum + one.cents!, 0), 1, months.length) : null
}

/** Each leave of a month: its charged days there, the working days among them, and the salary in force when it began — not today's. */
export function leavePartsOf(leaves: ReadonlyArray<{ from: string; /** The days of this month it is charged for. */ days: ReadonlySet<string> }>, known: Pick<EarnedKnown, "pay" | "currency" | "works">): LeavePart[] {
  const seen = new Set<string>()
  return leaves.flatMap(({ from, days }): LeavePart[] => {
    const own = [...days].filter((day) => !seen.has(day)), pay = known.pay.salaries.filter((one) => one.from <= from).at(-1)?.pay
    for (const day of own) seen.add(day)
    return own.length ? [{ from, days: own.length, workDays: own.filter(known.works).length, last: pay && pay.currency === known.currency ? pay.cents : null }] : []
  })
}
