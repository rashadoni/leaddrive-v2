import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { z } from "zod"
import { allowBill, ORDER_BILL_STATUS, OrderBillError, tieBillToOrder } from "@/lib/finance/order-bills"
import { logAudit, prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"

type Ctx = { params: Promise<{ id: string }> }
const schema = z.union([
  /** The bill is for this order; null — for none. */
  z.object({ orderId: z.string().min(1).max(64).nullable() }).strict(),
  /** Why it may be paid although it does not agree with the order. */
  z.object({ allow: z.string().max(500) }).strict(),
])

export const PUT = withRlsAuth("finance", "write", async (req, auth, { params }: Ctx) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed", code: "INVALID" }, { status: 400 })
  const said = parsed.data
  try {
    if ("allow" in said) await allowBill(auth, id, said.allow)
    else {
      await prisma.$transaction((tx: Prisma.TransactionClient) => tieBillToOrder(tx, auth.orgId, id, said.orderId))
      logAudit(auth.orgId, "update", "bill", id, id, { newValue: { purchaseOrderId: said.orderId }, userId: auth.userId ?? undefined })
    }
    return NextResponse.json({ data: { ok: true } })
  } catch (error) {
    if (error instanceof OrderBillError) return NextResponse.json({ error: error.code, code: error.code }, { status: ORDER_BILL_STATUS[error.code] })
    throw error
  }
})
