import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { canSeeProcurementCosts, canWriteProcurement } from "@/lib/procurement/access"
import { createAuction, listAuctions } from "@/lib/procurement/auction/store"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"

export const GET = withRlsAuth("procurement", "read", async (req, { orgId, role }) => {
  const requestId = new URL(req.url).searchParams.get("request") ?? undefined, sums = canSeeProcurementCosts(role)
  const auctions = await listAuctions(orgId, { requestId })
  return NextResponse.json({ success: true, data: { auctions: sums ? auctions : auctions.map((one) => ({ ...one, best: null })), mayWrite: canWriteProcurement(role) } })
})

const schema = z.object({
  requestId: z.string().min(1).max(64), title: z.string().trim().min(1).max(200), startAt: z.string().datetime({ offset: true }).nullable(), minutes: z.number().int().min(10).max(7 * 24 * 60), stepPct: z.number().min(0.1).max(50),
  suppliers: z.array(z.object({ supplierId: z.string().min(1).max(64), email: z.string().max(200).nullable().optional() }).strict()).max(30), message: z.string().max(2000).nullable().optional(), lang: z.enum(["az", "ru", "en"]).optional(),
}).strict()
export const POST = withRlsAuth("procurement", "write", async (req, { orgId, userId }) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "INVALID", code: "INVALID" }, { status: 400 })
  try {
    return NextResponse.json({ success: true, data: await createAuction(orgId, userId, { ...parsed.data, startAt: parsed.data.startAt ? new Date(parsed.data.startAt) : null }) }, { status: 201 })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
