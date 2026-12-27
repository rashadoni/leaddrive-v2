import type { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { logAudit, prisma } from "@/lib/prisma"
import { removeBillFiles } from "@/lib/finance/bill-files"
import { BILL_INCLUDE, billChangesSchema, billRefused, billView } from "@/lib/finance/bill-http"
import { updateBill } from "@/lib/finance/bill-store"
import { normalizeBillRow } from "@/lib/prisma-decimal"

type RouteContext = { params: Promise<{ id: string }> }

// GET — single bill
export const GET = withRlsAuth<RouteContext>("finance", "read", async (_req, { orgId }, { params }) => {
  const { id } = await params

  const bill = await prisma.bill.findFirst({ where: { id, organizationId: orgId }, include: BILL_INCLUDE })
  if (!bill) return NextResponse.json({ error: "Not found" }, { status: 404 })

  return NextResponse.json({ data: billView(bill) })
})

// PUT — correct a bill: what is sent changes, the rest stays
export const PUT = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId, userId, role }, { params }) => {
  const { id } = await params

  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  const parsed = billChangesSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", details: parsed.error.flatten().fieldErrors }, { status: 400 })
  }
  try {
    return NextResponse.json({ data: normalizeBillRow(await updateBill(orgId, userId || null, id, parsed.data, { role })) })
  } catch (error) {
    return billRefused(error)
  }
})

// DELETE — delete bill
export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, { orgId, userId }, { params }) => {
  const { id } = await params

  const existing = await prisma.bill.findFirst({ where: { id, organizationId: orgId } })
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const fileKeys = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // The bill goes first: deleting it waits for a payment that is being
    // recorded on it right now, so the registry rows removed below include
    // that payment's. Its files are read before it: their rows go with it.
    const files = await tx.billFile.findMany({ where: { billId: id, organizationId: orgId }, select: { fileKey: true } })
    await tx.bill.delete({ where: { id } })
    // The database deletes the bill's payments with it. Their registry rows
    // have no foreign key and would stay, still counted as money paid out.
    // An executed payment order's row is not one of them: the order outlives
    // the bill and its row describes the order.
    await tx.paymentRegistryEntry.deleteMany({
      where: { organizationId: orgId, sourceType: "bill_payment", billId: id },
    })
    await logAudit(orgId, "delete", "bill", id, existing.billNumber, {
      oldValue: { vendorName: existing.vendorName, totalAmount: String(existing.totalAmount), currency: existing.currency }, userId: userId || undefined,
    }, tx)
    return files.map((file) => file.fileKey)
  })
  await removeBillFiles(orgId, fileKeys)
  return NextResponse.json({ data: { success: true } })
})
