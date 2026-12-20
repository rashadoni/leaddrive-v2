/**
 * POST /api/v1/conversation-insights/answers/[id] — one answer of a call's quality checklist.
 *
 *   { action: "change", answer: "yes" | "no" | "na" | "unknown" } a supervisor's answer instead of the AI's
 *                                                                («unknown» only gives the AI's own «no answer» back)
 *   { action: "dispute", note }                                  the operator of the call disagrees, once
 *   { action: "decide", accept, answer?, reply? }                a supervisor accepts (and names the answer) or declines
 *
 * The AI proposes, people decide — and each of them under their own name, so a key cannot do any of it.
 * Who may do which is decided in src/lib/call-quality/checklist-store.ts; an answer of a call this person
 * may not see answers 404, the same as one that does not exist.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { ANSWER_VALUES, DECIDED_ANSWERS, DISPUTE_NOTE_MAX_CHARS, DISPUTE_NOTE_MIN_CHARS } from "@/lib/call-quality/checklist"
import { changeAnswer, decideDispute, disputeAnswer } from "@/lib/call-quality/checklist-store"

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("change"), answer: z.enum(ANSWER_VALUES) }).strict(),
  z.object({ action: z.literal("dispute"), note: z.string().trim().min(DISPUTE_NOTE_MIN_CHARS).max(DISPUTE_NOTE_MAX_CHARS) }).strict(),
  z.object({
    action: z.literal("decide"),
    accept: z.boolean(),
    answer: z.enum(DECIDED_ANSWERS).optional(),
    reply: z.string().trim().max(DISPUTE_NOTE_MAX_CHARS).nullish(),
  }).strict(),
])

const REFUSALS: Record<string, { status: number; code: string; error: string }> = {
  not_found: { status: 404, code: "ANSWER_NOT_FOUND", error: "Answer not found" },
  forbidden: { status: 403, code: "ANSWER_MANAGER_ONLY", error: "Only a manager changes an answer" },
  invalid: { status: 400, code: "ANSWER_INVALID", error: "A person answers yes, no or no occasion" },
  dispute_open: { status: 409, code: "DISPUTE_OPEN", error: "A disagreement about this answer waits for a decision" },
  moved: { status: 409, code: "ANSWER_MOVED", error: "The answer was changed meanwhile" },
  not_yours: { status: 403, code: "DISPUTE_NOT_YOUR_CALL", error: "Only the operator of the call may disagree" },
  already: { status: 409, code: "DISPUTE_EXISTS", error: "This answer has already been disputed" },
  not_open: { status: 409, code: "DISPUTE_NOT_OPEN", error: "There is no open disagreement about this answer" },
  answer_required: { status: 400, code: "DISPUTE_ANSWER_REQUIRED", error: "Accepting a disagreement names another answer" },
}

type RouteContext = { params: Promise<{ id: string }> }

export const POST = withRlsAuth<RouteContext>("voip", "write", async (req, auth, ctx) => {
  if (auth.principalType !== "session" || !auth.userId) {
    return NextResponse.json({ error: "A person decides this", code: "PERSON_ONLY" }, { status: 403 })
  }
  const body = Body.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: "Invalid body", code: "INVALID_BODY" }, { status: 400 })
  const { id } = await ctx.params
  const reader = { organizationId: auth.orgId, role: auth.role, userId: auth.userId, answerId: id }
  try {
    const outcome = body.data.action === "change"
      ? await changeAnswer({ ...reader, answer: body.data.answer })
      : body.data.action === "dispute"
        ? await disputeAnswer({ ...reader, note: body.data.note })
        : await decideDispute({ ...reader, accept: body.data.accept, answer: body.data.answer, reply: body.data.reply })
    if (outcome !== "ok") {
      const refusal = REFUSALS[outcome]
      return NextResponse.json({ error: refusal.error, code: refusal.code }, { status: refusal.status })
    }
    return NextResponse.json({ success: true, data: { id } })
  } catch (error) {
    console.error("[conversation-insights] answer not written", error instanceof Error ? error.name : "unknown")
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
