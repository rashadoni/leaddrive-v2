import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { loadLateToRemind } from "@/lib/invoices/board-store"
import { remindOfMany } from "@/lib/invoices/remind"

/** «Kimə xatırladaq?»: the late invoices nobody was reminded of today. */
export const GET = withRlsAuth("invoices", "write", async (_req, { orgId }) => {
  const rows = await loadLateToRemind(orgId)
  return NextResponse.json({ success: true, data: { rows } })
})

const schema = z.object({ invoiceIds: z.array(z.string().min(1).max(64)).min(1).max(100) }).strict()

/** A letter to the customer of each: who was written to today is left out, and what did not go is named. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId, userId }) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Name the invoices" }, { status: 400 })
  try {
    const outcome = await remindOfMany(orgId, parsed.data.invoiceIds, userId)
    if (outcome.sent === 0 && outcome.failed[0]?.code === "MAIL_NOT_CONNECTED") return NextResponse.json({ error: "The company has no mail connected", code: "MAIL_NOT_CONNECTED" }, { status: 422 })
    return NextResponse.json({ success: true, data: outcome })
  } catch (error) {
    console.error("[invoices/remind]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
