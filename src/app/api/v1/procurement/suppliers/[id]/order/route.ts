import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { canSeeProcurementCosts } from "@/lib/procurement/access"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"
import { orderByPrices } from "@/lib/procurement/supplier-card/store"

type Ctx = { params: Promise<{ id: string }> }
const schema = z.union([z.object({ requestId: z.string().min(1).max(64) }).strict(), z.object({ lines: z.array(z.object({ priceId: z.string().min(1).max(64), quantity: z.number().positive().max(1e9) }).strict()).min(1).max(200) }).strict()])
/** An order by the prices agreed with this supplier. */
export const POST = withRlsAuth("procurement", "write", async (req, { orgId, userId, role }, { params }: Ctx) => {
  if (!canSeeProcurementCosts(role)) return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 })
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "INVALID", code: "INVALID" }, { status: 400 })
  try {
    return NextResponse.json({ success: true, data: await orderByPrices(orgId, userId, (await params).id, parsed.data) }, { status: 201 })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
