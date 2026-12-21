/** GET — the «Finance» panel: the three figures, what waits for a person, the tiles' figures (`?currency=`). */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadFinancePanel } from "@/lib/finance/panel"

export const GET = withRlsAuth("finance", "read", async (req, { orgId }) =>
  NextResponse.json({ data: await loadFinancePanel(orgId, req.nextUrl.searchParams.get("currency")) }))
