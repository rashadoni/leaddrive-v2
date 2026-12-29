import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { canSeeProcurementCosts, canWriteProcurement, notFound } from "@/lib/procurement/access"
import { changeAuction, readAuction } from "@/lib/procurement/auction/store"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"

type Ctx = { params: Promise<{ id: string }> }
export const GET = withRlsAuth("procurement", "read", async (_req, { orgId, role }, { params }: Ctx) => {
  const write = canWriteProcurement(role), sums = canSeeProcurementCosts(role), card = await readAuction(orgId, (await params).id, { write, sums })
  return card ? NextResponse.json({ success: true, data: { ...card, mayWrite: write && sums, sums } }) : notFound()
})
const schema = z.discriminatedUnion("act", [z.object({ act: z.literal("decide"), inviteId: z.string().min(1).max(64), reason: z.string().max(2000).nullable().optional() }).strict(), z.object({ act: z.literal("cancel"), reason: z.string().max(2000) }).strict()])
export const PATCH = withRlsAuth("procurement", "write", async (req, { orgId, userId, role }, { params }: Ctx) => {
  if (!canSeeProcurementCosts(role)) return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 })
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "INVALID", code: "INVALID" }, { status: 400 })
  try {
    return NextResponse.json({ success: true, data: await changeAuction(orgId, userId, (await params).id, parsed.data) })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
