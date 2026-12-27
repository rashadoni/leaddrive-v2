import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { BILL_INCLUDE, billRefused, billView, newBillSchema } from "@/lib/finance/bill-http"
import { createBill } from "@/lib/finance/bill-store"
import { normalizeBillRow } from "@/lib/prisma-decimal"

// GET — list all bills
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const status = req.nextUrl.searchParams.get("status")

  const bills = await prisma.bill.findMany({
    where: { organizationId: orgId, ...(status ? { status } : {}) },
    include: BILL_INCLUDE,
    orderBy: { createdAt: "desc" },
  })

  return NextResponse.json({ data: bills.map(billView) })
})

// POST — create a bill
export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId, role }) => {
  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  const parsed = newBillSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", details: parsed.error.flatten().fieldErrors }, { status: 400 })
  }
  try {
    const bill = await createBill(orgId, userId || null, parsed.data, { role })
    return NextResponse.json({ data: normalizeBillRow(bill) }, { status: 201 })
  } catch (error) {
    return billRefused(error)
  }
})
