import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { badRequest, conflict, notFound } from "@/lib/procurement/access"
import { procurementNumber } from "@/lib/procurement/numbering"
import { recordOrderEvent } from "@/lib/procurement/orders"

type Ctx = { params: Promise<{ id: string }> }
const schema = z.object({ mark: z.number().int().min(1).max(3), note: z.string().trim().max(500).optional() }).strict()
/** «How were the goods?» — asked once something has arrived; a later answer replaces the former. */
export const POST = withRlsAuth("procurement", "write", async (req, { orgId, userId }, { params }: Ctx) => {
  const { id } = await params, parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return badRequest("Invalid input", "INVALID")
  const order = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: orgId }, select: { seq: true, status: true, qualityMark: true } })
  if (!order) return notFound()
  if (!["partially_received", "received"].includes(order.status)) return conflict("Nothing has arrived yet", "NOT_RECEIVED")
  const { mark, note } = parsed.data
  await prisma.$transaction(async (tx) => {
    await tx.purchaseOrder.update({ where: { id }, data: { qualityMark: mark, qualityNote: note || null, qualityAt: new Date(), qualityById: userId } })
    await recordOrderEvent(tx, { orgId, orderId: id, type: "quality", actorId: userId, data: { mark, note: note || null } })
  })
  logAudit(orgId, "update", "purchase_order", id, procurementNumber("order", order.seq), { oldValue: { quality: order.qualityMark }, newValue: { quality: mark, note: note || null }, userId })
  return NextResponse.json({ success: true })
})
