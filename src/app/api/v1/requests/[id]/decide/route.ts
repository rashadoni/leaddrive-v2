/** «Təsdiqlə» or «İmtina» (with a reason) on the step the person saw. */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { loadRequest } from "@/lib/requests/view"
import { refusal, requestReader } from "@/lib/requests/server"
import { decideRequest } from "@/lib/requests/store"
import { notifyDecision } from "@/lib/requests/notify"
import { settleOutcome } from "@/lib/requests/outcome"

const schema = z.strictObject({ stepId: z.string().min(1).max(64), decision: z.enum(["approve", "reject"]), text: z.string().max(2000).optional() })

export const POST = withRlsAuth("requests", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "INVALID" }, { status: 400 })
  // whoever does not see the request is told it is not there, not that it is somebody else's
  if (!(await loadRequest(requestReader(auth), id))) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  try {
    const { stepId, decision, text } = parsed.data
    const decided = await decideRequest({ orgId: auth.orgId, person: { userId: auth.userId, role: auth.role }, requestId: id, stepId, decision, text, via: "crm" })
    if (decided.status === "approved") await settleOutcome(auth.orgId, id)
    await notifyDecision(auth.orgId, id, { status: decided.status, deciderId: auth.userId, text: text?.trim() || null })
    return NextResponse.json({ success: true, data: await loadRequest(requestReader(auth), id) })
  } catch (error) {
    return refusal(error, "requests decide")
  }
})
