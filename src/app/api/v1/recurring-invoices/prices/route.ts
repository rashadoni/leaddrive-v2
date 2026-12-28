import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { RAISE_MAX, raisePrices } from "@/lib/invoices/monthly-change"

const bodySchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(RAISE_MAX),
  percent: z.number().finite().min(0.1).max(100),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Write to the customers: what it was, what it will be and from which day. */
  tell: z.boolean(),
}).strict()

/** «Qiymətləri qaldır»: one percent for many schedules, from one month. Invoices already made keep their sum. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId, userId }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "INVALID" }, { status: 400 })
  try {
    const outcome = await raisePrices(orgId, parsed.data, userId)
    if ("code" in outcome) return NextResponse.json({ error: outcome.code, code: outcome.code }, { status: 409 })
    return NextResponse.json({ success: true, data: outcome })
  } catch (error) {
    console.error("[recurring-invoices/prices]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
