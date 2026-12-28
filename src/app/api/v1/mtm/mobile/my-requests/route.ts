import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withMobileRls } from "@/lib/with-mobile-rls"
import { loadOwnAgentRequests } from "@/lib/mtm/agent-requests"

/**
 * GET /api/v1/mtm/mobile/my-requests — «Daha çox → Sorğularım» (owner
 * 2026-12-28): every request this agent sent — a new doctor, a doctor's
 * workplace or data, a place, a pin, hours, a route change — and what the
 * manager answered. Only his own.
 */
export const GET = withMobileRls(async (req, auth) => {
  if (!auth.agentId) return NextResponse.json({ error: "Forbidden", code: "MTM_ROUTE_FIELD_AGENT_REQUIRED" }, { status: 403 })
  const days = Number(new URL(req.url).searchParams.get("days"))
  const data = await loadOwnAgentRequests(prisma, auth.orgId, auth.agentId, Number.isFinite(days) && days > 0 ? Math.min(days, 180) : 60)
  return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } })
})
