/**
 * GET /api/v1/conversation-insights/calls/[id]
 *
 * One call as the analysis read it: the turns, the customer's mood along them, the turning points with what
 * the operator had said just before, the signals with their quotes, what was only counted, and the company's
 * checklist as answered for it. A call this person may not see answers 404, the same as a call that does not exist.
 *
 * POST /api/v1/conversation-insights/calls/[id]  { reviewed: boolean } | { example: boolean }
 *
 * A supervisor's two marks on a call: «I went through its checklist» (what they did not change, they agreed
 * with — it is what the AI's agreement with people is counted from) and «keep it as an example for the team».
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { keepExample, mayManageChecklist, reviewChecklist } from "@/lib/call-quality/checklist-store"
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

const Mark = z.union([z.object({ reviewed: z.boolean() }).strict(), z.object({ example: z.boolean() }).strict()])

export const POST = withRlsAuth<RouteContext>("voip", "write", async (req, auth, ctx) => {
  if (auth.principalType !== "session" || !mayManageChecklist(auth.role)) {
    return NextResponse.json({ error: "Only a manager marks a call", code: "MARK_MANAGER_ONLY" }, { status: 403 })
  }
  const body = Mark.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: "Invalid body", code: "INVALID_BODY" }, { status: 400 })
  const { id } = await ctx.params
  const reader = { organizationId: auth.orgId, role: auth.role, userId: auth.userId, callId: id }
  try {
    const outcome = "reviewed" in body.data ? await reviewChecklist({ ...reader, reviewed: body.data.reviewed }) : await keepExample({ ...reader, example: body.data.example })
    if (outcome !== "ok") return NextResponse.json({ error: "Call not found", code: "CALL_NOT_FOUND" }, { status: 404 })
    return NextResponse.json({ success: true, data: { id, ...body.data } })
  } catch (error) {
    console.error("[conversation-insights] call not marked", error instanceof Error ? error.name : "unknown")
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
