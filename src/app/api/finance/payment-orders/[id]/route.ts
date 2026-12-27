import { NextResponse } from "next/server"
import { z, ZodError } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { parseMoneyAmount } from "@/lib/finance/bill-payment"
import { orderRefused, updatePaymentOrder } from "@/lib/finance/payment-orders"

type RouteContext = { params: Promise<{ id: string }> }

const updateSchema = z.object({
  counterpartyName: z.string().min(1).max(200).optional(),
  counterpartyId: z.string().max(100).optional().nullable(),
  billId: z.string().max(100).optional().nullable(),
  bankAccountId: z.string().max(100).optional().nullable(),
  amount: z.union([z.string().min(1), z.number().min(0.01)]).optional(),
  currency: z.string().max(10).optional(),
  purpose: z.string().min(1).max(2000).optional(),
  paymentMethod: z.string().max(50).optional(),
  bankDetails: z.string().max(2000).optional().nullable(),
}).strict()

// GET — single payment order
export const GET = withRlsAuth<RouteContext>("finance", "read", async (_req, { orgId }, { params }) => {
  const { id } = await params

  const order = await prisma.paymentOrder.findFirst({
    where: { id, organizationId: orgId },
  })
  if (!order) return NextResponse.json({ error: "Not found" }, { status: 404 })

  return NextResponse.json({ data: order })
})

// PUT — correct an order nobody has approved yet; a rejected or a waiting one becomes a draft again
export const PUT = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId }, { params }) => {
  const { id } = await params

  let body
  try { body = await req.json() } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  let data
  try { data = updateSchema.parse(body) } catch (e) {
    if (e instanceof ZodError) return NextResponse.json({ error: "Validation failed", details: e.flatten().fieldErrors }, { status: 400 })
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }

  let amount: number | undefined
  try {
    amount = data.amount === undefined ? undefined : parseMoneyAmount(data.amount).toNumber()
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Invalid amount" }, { status: 400 })
  }

  try {
    return NextResponse.json({ data: await updatePaymentOrder(orgId, id, { ...data, amount }) })
  } catch (e) {
    return orderRefused(e)
  }
})

// DELETE — delete payment order (only draft)
export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, { orgId }, { params }) => {
  const { id } = await params

  const existing = await prisma.paymentOrder.findFirst({ where: { id, organizationId: orgId } })
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (existing.status !== "draft") {
    return NextResponse.json({ error: "Can only delete drafts" }, { status: 400 })
  }

  await prisma.paymentOrder.delete({ where: { id } })
  return NextResponse.json({ success: true })
})
