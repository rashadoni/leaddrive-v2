import { NextResponse } from "next/server"
import { z } from "zod"
import { savePayApproval } from "@/lib/finance/pay/actions"
import { withRlsAuth } from "@/lib/with-rls"

/** PUT — from which sum a payment needs a consent: an administrator's, as every right that is not the manager's. */
export const PUT = withRlsAuth("finance", "delete", async (req, { orgId, userId }) => {
  const parsed = z.object({ from: z.number().min(0).max(999_999_999).nullable() }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  await savePayApproval(orgId, userId || null, parsed.data.from)
  return NextResponse.json({ success: true })
})
