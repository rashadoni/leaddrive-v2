/** POST — confirm every line the CRM is sure of (`{ lineIds }`): each its own transaction. */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { confirmSure } from "@/lib/finance/bank-statement/store"

export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = z.object({ lineIds: z.array(z.string().min(1).max(100)).min(1).max(300) }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  return NextResponse.json({ data: await confirmSure(orgId, userId || null, parsed.data.lineIds) })
})
