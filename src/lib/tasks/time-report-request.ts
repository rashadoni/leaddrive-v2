import { NextResponse } from "next/server"
import { MAX_REPORT_DAYS, TIME_GROUPS, TIME_PERIODS, daysBetween, isDay, periodDays, type TimeGroup, type TimePeriod } from "@/lib/tasks/time-entries"
import { dayOf, loadTimeReport, timeZoneOf, type TimeReader, type TimeReportRefusal } from "@/lib/tasks/time-store"

/**
 * One reading of the report's address for the screen and the Excel file, so
 * the file can never hold more than the screen would show:
 * `?period=week|month|lastMonth` or `?from=&to=`, `&groupBy=`, `&board=`.
 */
type Report = Exclude<Awaited<ReturnType<typeof loadTimeReport>>, TimeReportRefusal>

const STATUS: Record<TimeReportRefusal["refused"], number> = { REPORTS_CLOSED: 403, CLIENTS_CLOSED: 403, BOARD_NOT_FOUND: 404 }

export async function readTimeReport(url: string, reader: TimeReader): Promise<{ report: Report } | { refusal: NextResponse }> {
  const bad = (error: string) => ({ refusal: NextResponse.json({ error }, { status: 400 }) })
  const search = new URL(url).searchParams
  const groupBy = (search.get("groupBy") || "person") as TimeGroup
  if (!TIME_GROUPS.includes(groupBy)) return bad("Invalid groupBy")
  let from = search.get("from")
  let to = search.get("to")
  if (from || to) {
    if (!isDay(from) || !isDay(to) || from > to) return bad("Invalid period")
    if (daysBetween(from, to) > MAX_REPORT_DAYS) return bad("The period is too long")
  } else {
    const period = (search.get("period") || "month") as TimePeriod
    if (!TIME_PERIODS.includes(period)) return bad("Invalid period")
    ;({ from, to } = periodDays(period, dayOf(new Date(), await timeZoneOf(reader.orgId))))
  }
  const report = await loadTimeReport(reader, { from, to, groupBy, boardId: search.get("board") })
  if ("refused" in report) return { refusal: NextResponse.json({ error: "Not available", code: report.refused }, { status: STATUS[report.refused] }) }
  return { report }
}
