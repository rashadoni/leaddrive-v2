/**
 * POST /api/v1/conversation-insights/signals/[id]  { status: "confirmed" | "dismissed" | "open" }
 *
 * The supervisor's word on one signal: it was right, it was a mistake, or back to undecided. The AI proposes,
 * a person decides — and the share of confirmed signals of each kind is what the board shows as its trust in
 * that kind. Only a manager or an administrator: the person a signal is about does not rule on it.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { mayReviewSignals, reviewSignal } from "@/lib/call-quality/store"

const Body = z.object({ status: z.enum(["confirmed", "dismissed", "open"]) }).strict()

type RouteContext = { params: Promise<{ id: string }> }

export const POST = withRlsAuth<RouteContext>("voip", "write", async (req, auth, ctx) => {
  // A person decides: a key has no name to put next to the decision.
  if (auth.principalType !== "session" || !mayReviewSignals(auth.role)) {
    return NextResponse.json({ error: "Only a manager reviews signals", code: "REVIEW_MANAGER_ONLY" }, { status: 403 })
  }
  const body = Body.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: "Invalid body", code: "INVALID_BODY" }, { status: 400 })
  const { id } = await ctx.params
  try {
    const changed = await reviewSignal({ organizationId: auth.orgId, role: auth.role, userId: auth.userId, signalId: id, status: body.data.status })
    if (!changed) return NextResponse.json({ error: "Signal not found", code: "SIGNAL_NOT_FOUND" }, { status: 404 })
    return NextResponse.json({ success: true, data: { id, status: body.data.status } })
  } catch (error) {
    console.error("[conversation-insights] signal not reviewed", error instanceof Error ? error.name : "unknown")
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
