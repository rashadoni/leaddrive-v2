/**
 * GET /api/v1/conversation-insights/calls/[id]
 *
 * One call as the analysis read it: the turns, the customer's mood along them, the turning points with what
 * the operator had said just before, the signals with their quotes, and what was only counted. A call this
 * person may not see answers 404, the same as a call that does not exist.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { readCallCard } from "@/lib/call-quality/store"

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<RouteContext>("voip", "read", async (_req, auth, ctx) => {
  const { id } = await ctx.params
  try {
    const card = await readCallCard({ organizationId: auth.orgId, role: auth.role, userId: auth.userId, callId: id })
    if (!card) return NextResponse.json({ error: "Call not found", code: "CALL_NOT_FOUND" }, { status: 404 })
    return NextResponse.json({ success: true, data: card })
  } catch (error) {
    console.error("[conversation-insights] call not read", error instanceof Error ? error.name : "unknown")
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
