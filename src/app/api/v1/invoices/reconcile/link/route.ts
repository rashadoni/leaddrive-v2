import { NextResponse } from "next/server"
import { z } from "zod"
import { linkOfAct } from "@/lib/invoices/reconcile/acts"
import { withRlsAuth } from "@/lib/with-rls"

const body = z.object({ period: z.string().max(10), key: z.string().min(3).max(300), currency: z.string().min(3).max(8), again: z.boolean().optional() }).strict()

/** The address of the customer's page of the act, to send it by one's own hand: from then on the act counts as sent. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId, userId }) => {
  const asked = body.safeParse(await req.json().catch(() => null))
  if (!asked.success) return NextResponse.json({ error: "Name the customer" }, { status: 400 })
  const outcome = await linkOfAct(orgId, userId || null, asked.data)
  return typeof outcome === "string" ? NextResponse.json({ error: outcome, code: outcome }, { status: outcome === "NOT_FOUND" ? 404 : 422 }) : NextResponse.json({ success: true, data: outcome })
})
