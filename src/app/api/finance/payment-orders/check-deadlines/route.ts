import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"

// GET — get upcoming deadlines (bills/invoices due within N days). Telling people of them is the finance job's work
// (src/lib/finance/due-notices.ts): it marks what it told of, and a second sender would say it all again.
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const { searchParams } = new URL(req.url)
  const daysAhead = parseInt(searchParams.get("days") || "7")

  const now = new Date()
  const deadline = new Date(now.getTime() + daysAhead * 86400000)

  const [upcomingBills, upcomingInvoices] = await Promise.all([
    prisma.bill.findMany({
      where: { organizationId: orgId, dueDate: { gte: now, lte: deadline }, status: { notIn: ["paid", "cancelled"] }, balanceDue: { gt: 0 } },
      orderBy: { dueDate: "asc" },
    }),
    prisma.invoice.findMany({
      where: { organizationId: orgId, dueDate: { gte: now, lte: deadline }, status: { notIn: ["paid", "cancelled", "refunded"] }, balanceDue: { gt: 0 } },
      select: { id: true, invoiceNumber: true, totalAmount: true, balanceDue: true, dueDate: true, status: true, recipientName: true, company: { select: { name: true } } },
      orderBy: { dueDate: "asc" },
    }),
  ])

  return NextResponse.json({ data: {
    upcomingBills,
    upcomingInvoices: upcomingInvoices.map((inv: typeof upcomingInvoices[number]) => ({
      ...inv,
      totalAmount: decimalToNumber(inv.totalAmount),
      balanceDue: decimalToNumber(inv.balanceDue),
    })),
    daysAhead,
  } })
})
