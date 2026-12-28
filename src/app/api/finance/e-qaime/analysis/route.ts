import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadEQaimeAnalysis } from "@/lib/finance/e-qaime-insight-store"

/** GET ?period=2026-12|2026&own=<VÖEN> — «Alış və satış» of the e-qaimə screen. */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const params = req.nextUrl.searchParams
  const own = params.get("own")
  return NextResponse.json({ data: await loadEQaimeAnalysis(orgId, { period: params.get("period"), own: own && /^\d{10}$/.test(own) ? own : null }) })
})
