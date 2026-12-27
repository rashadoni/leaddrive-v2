/** GET — a year of money by month and what it went on, in one currency (lib/finance/money): the chart of the panel. */
import { NextResponse } from "next/server"
import { loadMoneyYear } from "@/lib/finance/money/store"
import { withRlsAuth } from "@/lib/with-rls"

export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const year = Number(req.nextUrl.searchParams.get("year"))
  return NextResponse.json({ data: await loadMoneyYear(orgId, { year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null, currency: req.nextUrl.searchParams.get("currency") }) })
})
