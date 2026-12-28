import { NextResponse } from "next/server"
import { z } from "zod"
import { remindActs } from "@/lib/invoices/reconcile/acts"
import { withRlsAuth } from "@/lib/with-rls"

const body = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(25) }).strict()

/** A letter to customers who have not answered: once a day at most, and never to who has. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId }) => {
  const asked = body.safeParse(await req.json().catch(() => null))
  if (!asked.success) return NextResponse.json({ error: "Name the acts" }, { status: 400 })
  const outcome = await remindActs(orgId, asked.data.ids)
  if (outcome.sent === 0 && outcome.failed > 0) return NextResponse.json({ error: "Nothing was sent", code: outcome.code ?? "MAIL_FAILED" }, { status: outcome.code ? 422 : 502 })
  return NextResponse.json({ success: true, data: outcome })
})
