/** POST { text } — the company writes back to what the customer said on the page of the invoice (src/lib/invoices/answers-store.ts). */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { REPLY_MAX } from "@/lib/invoices/answers"
import { replyToAnswer } from "@/lib/invoices/answers-store"

type RouteContext = { params: Promise<{ id: string; answerId: string }> }
const body = z.object({ text: z.string().trim().min(1).max(REPLY_MAX) }).strict()

export const POST = withRlsAuth<RouteContext>("invoices", "write", async (req, { orgId, userId }, { params }) => {
  const { id, answerId } = await params
  const asked = body.safeParse(await req.json().catch(() => null))
  if (!asked.success) return NextResponse.json({ error: "Text required", code: "ANSWER_TEXT" }, { status: 400 })
  const outcome = await replyToAnswer(orgId, userId || null, id, answerId, asked.data.text)
  if (outcome.ok) return NextResponse.json({ success: true, data: { mailedTo: outcome.mailedTo, mailFailed: outcome.mailFailed } })
  return NextResponse.json({ error: outcome.code, code: outcome.code === "ALREADY_ANSWERED" ? "ANSWER_TAKEN" : outcome.code === "TEXT" ? "ANSWER_TEXT" : "NOT_FOUND" }, { status: outcome.code === "ALREADY_ANSWERED" ? 409 : outcome.code === "TEXT" ? 400 : 404 })
})
