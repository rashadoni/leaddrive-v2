/**
 * «People» of a company in figures (owner 2026-12-27, mock-up docs/mockups/people-analytics — «Давай, строй»): the page of
 * Kadr uçotu and the block «People» of «Analytics» count with these functions and nothing else.
 *
 * - **Facts, never a reason.** What the timesheet and the orders say; why it is so nobody here guesses.
 * - **Joined and left are the days written in the cards.** Whoever has no hire date stands in every month alike and is
 *   named beside the chart, so the line always moves by exactly who came and who went.
 * - **«Before» is shown only when the company was already marking then**: a first month against an empty one says nothing.
 * - **An absence whose explanation was accepted is explained**: it is not «without a reason».
 */
import { addDays, type DayRange } from "@/lib/reports/home/period"

export interface PeopleCard { id: string; name: string; unit: string | null }
/** `on`: the first working day of a hire, the last one of a leaving. */
export interface EmploymentStep { agentId: string; kind: "in" | "out"; on: string }
export interface DayMark { agentId: string; name: string; unit: string | null; on: string; kind: "late" | "absent" }
export interface UnitCount { unit: string | null; count: number }
export interface PersonCount extends PeopleCard { count: number }
export interface MonthPeople { month: string; count: number; joined: number; left: number }
export interface LeaveBar { id: string; name: string; unit: string | null; from: string; to: string }
/** The days on which the most people of one unit are away together. */
export interface LeaveClash { unit: string; people: number; of: number; from: string; to: string }
export interface PayMonth { month: string; people: number; gross: number; units: Array<{ unit: string | null; gross: number }>; joined: number; left: number; raised: number }

export const inRange = (day: string, range: DayRange) => day >= range.from && day <= range.to
/** «2026-12» and −1 → «2026-11». */
export const monthAfter = (month: string, by: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7)
export const monthEnd = (month: string) => addDays(`${monthAfter(month, 1)}-01`, -1)
export const monthsUpTo = (last: string, count: number) => Array.from({ length: count }, (_, index) => monthAfter(last, index - count + 1))

const byAgent = (steps: readonly EmploymentStep[]) => {
  const groups = new Map<string, EmploymentStep[]>()
  for (const step of steps) groups.set(step.agentId, [...(groups.get(step.agentId) ?? []), step])
  for (const own of groups.values()) own.sort((a, b) => a.on.localeCompare(b.on) || (a.kind === b.kind ? 0 : a.kind === "in" ? -1 : 1))
  return groups
}
/** Whether the person worked on this day. No date at all, or a leaving with no hire before it — worked until then. */
export function workedOn(steps: readonly EmploymentStep[], day: string): boolean {
  const passed = steps.filter((step) => step.kind === "in" ? step.on <= day : step.on < day).at(-1)
  return passed ? passed.kind === "in" : steps[0]?.kind !== "in"
}
export function headcount(cards: readonly PeopleCard[], steps: readonly EmploymentStep[], day: string): PeopleCard[] {
  const groups = byAgent(steps)
  return cards.filter((card) => workedOn(groups.get(card.id) ?? [], day))
}
export const stepsIn = (steps: readonly EmploymentStep[], kind: EmploymentStep["kind"], range: DayRange) => steps.filter((step) => step.kind === kind && inRange(step.on, range))

export function peopleByMonth(cards: readonly PeopleCard[], steps: readonly EmploymentStep[], today: string, months = 12): MonthPeople[] {
  return monthsUpTo(today.slice(0, 7), months).map((month) => {
    const end = monthEnd(month) < today ? monthEnd(month) : today, range = { from: `${month}-01`, to: end }
    return { month, count: headcount(cards, steps, end).length, joined: stepsIn(steps, "in", range).length, left: stepsIn(steps, "out", range).length }
  })
}

export function countUnits(rows: ReadonlyArray<{ unit: string | null }>): UnitCount[] {
  const counts = new Map<string | null, number>()
  for (const { unit } of rows) counts.set(unit, (counts.get(unit) ?? 0) + 1)
  return [...counts].map(([unit, count]) => ({ unit, count })).sort((a, b) => b.count - a.count || (a.unit ?? "\uffff").localeCompare(b.unit ?? "\uffff", "az"))
}
export function countPeople(marks: readonly DayMark[]): PersonCount[] {
  const people = new Map<string, PersonCount>()
  for (const mark of marks) people.set(mark.agentId, { id: mark.agentId, name: mark.name, unit: mark.unit, count: (people.get(mark.agentId)?.count ?? 0) + 1 })
  return [...people.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "az"))
}
/** Monday first. */
export function countWeekdays(marks: readonly DayMark[]): number[] {
  const days = [0, 0, 0, 0, 0, 0, 0]
  for (const { on } of marks) days[(new Date(`${on}T00:00:00Z`).getUTCDay() + 6) % 7] += 1
  return days
}

/** At least two people of a unit away on one day, and at least a quarter of it; the largest share is named. */
export function leaveClash(bars: readonly LeaveBar[], sizes: ReadonlyMap<string, number>, range: DayRange): LeaveClash | null {
  let worst: LeaveClash | null = null
  for (const [unit, of] of sizes) {
    const own = bars.filter((bar) => bar.unit === unit)
    if (own.length < 2) continue
    let run: LeaveClash | null = null
    for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
      const people = new Set(own.filter((bar) => bar.from <= day && bar.to >= day).map((bar) => bar.id)).size
      if (people < 2 || people / of < 0.25) { run = null; continue }
      run = run && run.people === people ? { ...run, to: day } : { unit, people, of, from: day, to: day }
      const better: boolean = !worst || run.people / run.of > worst.people / worst.of || (run.people / run.of === worst.people / worst.of && run.unit === worst.unit && run.from === worst.from)
      if (better) worst = run
    }
  }
  return worst
}

export interface PeopleAnalytics {
  today: string
  range: { now: DayRange; before: DayRange }
  /** An administrator or HR: their page opens cards, names the reasons of leaving and what ends soon. */
  manages: boolean
  staff: PeopleCard[]
  yearAgo: number
  months: MonthPeople[]
  noHireDate: number
  joined: { now: number; before: number; people: Array<PeopleCard & { on: string }> }
  left: { now: number; before: number; people: Array<PeopleCard & { on: string; reason: string | null }> }
  /** null — nobody has marked a day yet. */
  marks: {
    late: { now: number; before: number | null; units: UnitCount[]; weekdays: number[]; people: PersonCount[] }
    absent: { now: number; before: number | null; months: Array<{ month: string; days: number }>; people: PersonCount[] }
  } | null
  leave: { range: DayRange; people: number; bars: LeaveBar[]; clash: LeaveClash | null; saved: Array<PeopleCard & { days: number }> } | null
  /** null — this reader does not see salaries. */
  pay: { currency: string; months: PayMonth[]; other: boolean } | null
  probation: Array<{ id: string; name: string; on: string }> | null
}
