import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { conflict, canSeeProcurementCosts, notFound } from "@/lib/procurement/access"
import { linkOfOrder } from "@/lib/procurement/order-link/store"
import { orderPageState } from "@/lib/procurement/order-link/rules"

/** The supplier's own link to this order, for a person who sends it in WhatsApp. It shows the prices: only for those who see them. */
export const POST = withRlsAuth("procurement", "write", async (_req, { orgId, role }, { params }: { params: Promise<{ id: string }> }) => {
  if (!canSeeProcurementCosts(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const { id } = await params
  const order = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: orgId }, select: { status: true } })
  if (!order) return notFound()
  if (!orderPageState(order.status)) return conflict("Only an approved order is shown to the supplier", "NOT_APPROVED")
  return NextResponse.json({ success: true, data: { link: await linkOfOrder(orgId, id) } })
})
