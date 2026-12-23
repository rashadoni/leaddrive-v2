import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { createInvoiceAnswer } from "@/lib/invoices/create-invoice"
import { normalizeInvoiceRow, normalizeInvoiceItemRow, normalizeInvoicePaymentRow } from "@/lib/prisma-decimal"

export const GET = withRls(async (req, { orgId }) => {
  const { searchParams } = new URL(req.url)
  const search = searchParams.get("search") || ""
  const page = parseInt(searchParams.get("page") || "1")
  const limit = parseInt(searchParams.get("limit") || "50")
  const status = searchParams.get("status")
  const companyId = searchParams.get("companyId")
  const dealId = searchParams.get("dealId")
  const contractId = searchParams.get("contractId")
  const dateFrom = searchParams.get("dateFrom")
  const dateTo = searchParams.get("dateTo")
  // The analytics tab asks for the recorded payments: they are the only record
  // of how much came in and when. Other callers get the rows they always got.
  const withPayments = searchParams.get("include") === "payments"

  try {
    const where: Record<string, unknown> = { organizationId: orgId }
    if (search) where.title = { contains: search, mode: "insensitive" }
    if (status) where.status = status
    if (companyId) where.companyId = companyId
    if (dealId) where.dealId = dealId
    if (contractId) where.contractId = contractId
    if (dateFrom || dateTo) {
      where.issueDate = {
        ...(dateFrom ? { gte: new Date(dateFrom) } : {}),
        ...(dateTo ? { lte: new Date(dateTo) } : {}),
      }
    }

    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: { company: { select: { id: true, name: true } }, items: true },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      prisma.invoice.count({ where }),
    ])

    const paymentsByInvoice = new Map<string, { amount: number; currency: string; paymentDate: Date }[]>()
    if (withPayments && invoices.length > 0) {
      const payments: { invoiceId: string; amount: Prisma.Decimal; currency: string; paymentDate: Date }[] = await prisma.invoicePayment.findMany({
        where: { organizationId: orgId, invoiceId: { in: invoices.map((inv: { id: string }) => inv.id) } },
        select: { invoiceId: true, amount: true, currency: true, paymentDate: true },
        orderBy: { paymentDate: "asc" },
      })
      for (const { invoiceId, ...payment } of payments) {
        const list = paymentsByInvoice.get(invoiceId) ?? []
        list.push(normalizeInvoicePaymentRow(payment))
        paymentsByInvoice.set(invoiceId, list)
      }
    }

    const normalizedInvoices = invoices.map(
      (inv: Prisma.InvoiceGetPayload<{ include: { company: { select: { id: true; name: true } }; items: true } }>) => ({
        ...normalizeInvoiceRow(inv),
        items: inv.items.map(normalizeInvoiceItemRow),
        ...(withPayments ? { payments: paymentsByInvoice.get(inv.id) ?? [] } : {}),
      }),
    )
    return NextResponse.json({
      success: true,
      data: { invoices: normalizedInvoices, total, page, limit },
    })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRls(async (req, { orgId }) => createInvoiceAnswer(await req.json(), orgId))
