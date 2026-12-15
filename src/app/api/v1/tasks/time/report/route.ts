import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { readTimeReport } from "@/lib/tasks/time-report-request"

/** «Vaxt hesabatı» — hours by person, board, task type or client (src/lib/tasks/time-store.ts says who sees what). */
export const GET = withRlsAuth("tasks", "read", async (req, auth) => {
  const read = await readTimeReport(req.url, { ...auth, userId: auth.userId ?? "" })
  if ("refusal" in read) return read.refusal
  const { lines: _lines, ...report } = read.report
  return NextResponse.json({ success: true, data: report })
})
