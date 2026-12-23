import { eventEnd } from "./participants"

/**
 * «Как прошли мероприятия» — the events' report, every number from the events and their guest lists.
 *
 * Until 2026-12-23 the tab drew numbers written into the code — eight invented guests, an invented budget
 * with an ROI of 261 % and an invented calendar — to every company that opened it.
 */

export const REPORT_PERIODS = [90, 365, 0] as const
/** Days back from today; 0 — since the beginning. */
export type ReportPeriod = (typeof REPORT_PERIODS)[number]

export type ReportEventInput = {
  id: string
  name: string
  status: string
  startDate: Date
  endDate: Date | null
  maxParticipants: number | null
  budget: number
  actualCost: number
  actualRevenue: number
}

/** One line of the guest lists grouped by event, answer and letter. */
export type ReportGuestGroup = { eventId: string; status: string; inviteStatus: string; count: number }

export type ReportRow = {
  id: string
  name: string
  startDate: string
  /** Letters that went out. */
  invited: number
  /** On the list with no letter yet and no answer. */
  notInvited: number
  signedUp: number
  /** null — nobody has marked who came. */
  attended: number | null
  maxParticipants: number | null
  budget: number
  cost: number
  revenue: number
}

export type EventsReport = {
  period: ReportPeriod
  totals: {
    held: number
    invited: number
    signedUp: number
    attended: number
    /** Of those who signed up for the events where attendance was marked; null — it was marked at none. */
    attendancePercent: number | null
    /** Held events nobody marked attendance at. */
    unmarked: number
    cost: number
    revenue: number
    /** Held events with neither a cost nor a revenue written down. */
    withoutMoney: number
  }
  upcoming: ReportRow[]
  held: ReportRow[]
}

const DAY = 24 * 60 * 60 * 1000

export function buildEventsReport(events: readonly ReportEventInput[], guests: readonly ReportGuestGroup[], period: ReportPeriod, now: Date = new Date()): EventsReport {
  const byEvent = new Map<string, ReportGuestGroup[]>()
  for (const group of guests) byEvent.set(group.eventId, [...(byEvent.get(group.eventId) ?? []), group])

  const since = period === 0 ? null : new Date(now.getTime() - period * DAY)
  const upcoming: ReportRow[] = []
  const held: ReportRow[] = []

  for (const event of events) {
    if (event.status === "cancelled") continue
    const groups = byEvent.get(event.id) ?? []
    const sum = (matches: (group: ReportGuestGroup) => boolean) => groups.filter(matches).reduce((total, group) => total + group.count, 0)
    const attended = sum((group) => group.status === "attended")
    const noShow = sum((group) => group.status === "no_show")
    const row = {
      id: event.id,
      name: event.name,
      startDate: event.startDate.toISOString(),
      invited: sum((group) => group.inviteStatus === "sent" || group.inviteStatus === "opened" || group.inviteStatus === "declined"),
      notInvited: sum((group) => group.status === "invited" && group.inviteStatus !== "sent" && group.inviteStatus !== "opened" && group.inviteStatus !== "declined"),
      signedUp: sum((group) => ["registered", "confirmed", "attended", "no_show"].includes(group.status)),
      attended: attended + noShow > 0 ? attended : null,
      maxParticipants: event.maxParticipants,
      budget: event.budget,
      cost: event.actualCost,
      revenue: event.actualRevenue,
    }
    const over = event.status === "completed" || eventEnd(event).getTime() <= now.getTime()
    if (!over) upcoming.push(row)
    else if (!since || event.startDate.getTime() >= since.getTime()) held.push(row)
  }

  upcoming.sort((a, b) => a.startDate.localeCompare(b.startDate))
  held.sort((a, b) => b.startDate.localeCompare(a.startDate))

  const total = (pick: (row: ReportRow) => number) => held.reduce((sum, row) => sum + pick(row), 0)
  const marked = held.filter((row) => row.attended !== null)
  const markedSignedUp = marked.reduce((sum, row) => sum + row.signedUp, 0)
  const attended = marked.reduce((sum, row) => sum + (row.attended ?? 0), 0)

  return {
    period,
    totals: {
      held: held.length,
      invited: total((row) => row.invited),
      signedUp: total((row) => row.signedUp),
      attended,
      attendancePercent: markedSignedUp > 0 ? Math.round((attended / markedSignedUp) * 100) : null,
      unmarked: held.length - marked.length,
      cost: total((row) => row.cost),
      revenue: total((row) => row.revenue),
      withoutMoney: held.filter((row) => row.cost === 0 && row.revenue === 0).length,
    },
    upcoming,
    held,
  }
}

export function readReportPeriod(value: string | null): ReportPeriod {
  const number = value === null || value === "" ? 365 : Number(value)
  return (REPORT_PERIODS as readonly number[]).includes(number) ? (number as ReportPeriod) : 365
}
