import { NextResponse } from "next/server"
import { loadHomeRecords } from "@/lib/reports/home/figures"
import { isHomePeriod } from "@/lib/reports/home/period"
import { withRls } from "@/lib/with-rls"

/** The records behind one figure of «Analytics», or behind one month of its sales chart. */
export const GET = withRls(async (req, { orgId, session }) => {
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const search = new URL(req.url).searchParams
  const period = search.get("period") ?? "month"
  const month = search.get("month")
  if (!isHomePeriod(period) || (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))) return NextResponse.json({ error: "Invalid period" }, { status: 400 })
  const records = await loadHomeRecords({ ...session, orgId }, { figure: search.get("figure") ?? "", period, month, currency: search.get("currency") })
  if (!records) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ records })
})
