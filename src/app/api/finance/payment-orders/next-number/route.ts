import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { nextOrderNumber, orderPrefix } from "@/lib/finance/payment-order-number"

// GET — next available order number
export const GET = withRlsAuth("finance", "read", async (_req, { orgId }) => {
  const [org, numbers] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId }, select: { orderNumber: true } }),
  ])
  const nextNumber = nextOrderNumber(orderPrefix(org?.settings), numbers.map((order: { orderNumber: string }) => order.orderNumber))
  return NextResponse.json({ data: { nextNumber } })
})
