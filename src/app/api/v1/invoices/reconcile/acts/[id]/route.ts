/** POST { text } — the company writes back to a customer whose act does not match (src/lib/invoices/reconcile/acts.ts). */
import { NextResponse } from "next/server"
import { z } from "zod"
import { replyToAct } from "@/lib/invoices/reconcile/acts"
import { REPLY_MAX } from "@/lib/invoices/reconcile/rules"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }
const body = z.object({ text: z.string().trim().min(1).max(REPLY_MAX) }).strict()

export const POST = withRlsAuth<RouteContext>("invoices", "write", async (req, { orgId, userId }, { params }) => {
  const asked = body.safeParse(await req.json().catch(() => null))
  if (!asked.success) return NextResponse.json({ error: "Text required", code: "ANSWER_TEXT" }, { status: 400 })
  const outcome = await replyToAct(orgId, userId || null, (await params).id, asked.data.text)
  if (!outcome.ok) return NextResponse.json({ error: outcome.code, code: outcome.code === "TEXT" ? "ANSWER_TEXT" : "NOT_FOUND" }, { status: outcome.code === "TEXT" ? 400 : 404 })
  return NextResponse.json({ success: true, data: { mailedTo: outcome.mailedTo, mailFailed: outcome.mailFailed } })
})
