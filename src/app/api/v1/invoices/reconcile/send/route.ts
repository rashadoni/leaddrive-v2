import { NextResponse } from "next/server"
import { z } from "zod"
import { SEND_MAX, sendActs } from "@/lib/invoices/reconcile/acts"
import { withRlsAuth } from "@/lib/with-rls"

const body = z.object({
  period: z.string().max(10),
  targets: z.array(z.object({ key: z.string().min(3).max(300), currency: z.string().min(3).max(8) }).strict()).min(1).max(SEND_MAX),
  /** In the place of the act the customer already has. */
  again: z.boolean().optional(),
}).strict()

/** The act of a period by letter to each of these customers: who did not get it is named with the reason. The screen sends many in parts. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId, userId }) => {
  const asked = body.safeParse(await req.json().catch(() => null))
  if (!asked.success) return NextResponse.json({ error: "Name the customers" }, { status: 400 })
  try {
    const outcome = await sendActs(orgId, userId || null, asked.data)
    // Of one customer the reason is the answer; of many it stands beside each.
    const [only] = asked.data.targets.length === 1 ? outcome.failed : []
    if (only) return NextResponse.json({ error: only.code, code: only.code }, { status: only.code === "NOT_FOUND" ? 404 : only.code === "MAIL_FAILED" ? 502 : only.code === "SENT_ALREADY" ? 409 : 422 })
    return NextResponse.json({ success: true, data: outcome })
  } catch (error) {
    console.error("[invoices/reconcile/send]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
