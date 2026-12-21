import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { orderNumberOf, orderPrefix } from "@/lib/finance/payment-order-number"

// GET — find gaps in payment order numbering (e.g. ÖT-001, ÖT-003 → gap at ÖT-002), in the organization's prefix
export const GET = withRlsAuth("finance", "read", async (_req, { orgId }) => {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const prefix = orderPrefix(org?.settings)
  const orders = await prisma.paymentOrder.findMany({
    where: { organizationId: orgId },
    select: { orderNumber: true, status: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  })

  // Extract numbers from order numbers (ПП-001 → 1, ПП-012 → 12)
  const numbers = orders
    .map((o: any) => {
      const match = o.orderNumber.match(/(\d+)$/)
      return match ? parseInt(match[1]) : null
    })
    .filter((n: any): n is number => n !== null)
    .sort((a: number, b: number) => a - b)

  if (numbers.length === 0) {
    return NextResponse.json({ data: { gaps: [], totalOrders: 0, lastNumber: 0 } })
  }

  const gaps: number[] = []
  const maxNum = numbers[numbers.length - 1]
  const numSet = new Set(numbers)

  for (let i = 1; i <= maxNum; i++) {
    if (!numSet.has(i)) gaps.push(i)
  }

  return NextResponse.json({
    data: {
      gaps: gaps.map((n) => orderNumberOf(prefix, n)),
      totalOrders: orders.length,
      lastNumber: maxNum,
      nextNumber: orderNumberOf(prefix, maxNum + 1),
    },
  })
})
