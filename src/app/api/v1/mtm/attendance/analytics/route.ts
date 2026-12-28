/** Personnel → «Analitika»: the company's people in figures (src/lib/mtm/people-analytics-store.ts). */
import { NextResponse } from "next/server"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer } from "@/lib/mtm/employee-documents-http"
import { readPeopleAnalytics } from "@/lib/mtm/people-analytics-store"
import { isHomePeriod } from "@/lib/reports/home/period"

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  const period = req.nextUrl.searchParams.get("period") ?? "month"
  if (!isHomePeriod(period)) return NextResponse.json({ error: "Invalid period" }, { status: 400 })
  try {
    const page = await readPeopleAnalytics(documentsReviewer(auth), period)
    return page ? attendanceRequestResponse(page) : NextResponse.json({ error: "Forbidden", code: "MTM_ATTENDANCE_FORBIDDEN" }, { status: 403 })
  } catch (error) { return documentsFailure(error) }
})
