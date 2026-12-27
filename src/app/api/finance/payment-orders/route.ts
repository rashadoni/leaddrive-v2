import { NextResponse } from "next/server"
import { z, ZodError } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { createPaymentOrder, orderRefused } from "@/lib/finance/payment-orders"
import { parseMoneyAmount } from "@/lib/finance/bill-payment"

const createSchema = z.object({
  counterpartyName: z.string().min(1).max(200),
  counterpartyId: z.string().max(100).optional(),
  billId: z.string().max(100).optional(),
  bankAccountId: z.string().max(100).optional(),
  amount: z.union([z.string().min(1), z.number().min(0.01)]),
  currency: z.string().max(10).optional(),
  purpose: z.string().min(1).max(2000),
  paymentMethod: z.string().max(50).optional(),
  bankDetails: z.string().max(2000).optional(),
}).strict()

// GET — list payment orders
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const { searchParams } = new URL(req.url)
  const status = searchParams.get("status")

  const where: any = { organizationId: orgId }
  if (status) where.status = status

  const orders = await prisma.paymentOrder.findMany({
    where,
    orderBy: { createdAt: "desc" },
  })

  return NextResponse.json({ data: orders })
})

// POST — create payment order
export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  let body
  try { body = await req.json() } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  let data
  try { data = createSchema.parse(body) } catch (e) {
    if (e instanceof ZodError) return NextResponse.json({ error: "Validation failed", details: e.flatten().fieldErrors }, { status: 400 })
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }

  let amount: number
  try {
    amount = parseMoneyAmount(data.amount).toNumber()
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Invalid amount" }, { status: 400 })
  }

  try {
    const order = await createPaymentOrder(orgId, userId || null, { ...data, amount })
    return NextResponse.json({ data: order }, { status: 201 })
  } catch (e) {
    return orderRefused(e)
  }
})
