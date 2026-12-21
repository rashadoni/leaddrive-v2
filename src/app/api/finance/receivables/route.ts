import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { parseOptionalDateRange } from "@/lib/finance/date-range"
import { cents, chooseCurrency, codeOf, currenciesOf, daysOverdue, debtOf, openInvoicesWhere } from "@/lib/finance/open-items"
import { organizationToday } from "@/lib/finance/today"
import type { ReceivablesData } from "@/lib/finance/types"

type Row = {
  id: string; invoiceNumber: string; totalAmount: unknown; balanceDue: unknown; currency: string | null; dueDate: Date | null
  companyId: string | null; company: { name: string } | null; recipientName: string | null; contact: { fullName: string } | null
}

/** GET — what customers owe, in one currency (`?currency=`; else the organization's own). */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  // E-4.4: optional date range filter
  const rangeResult = parseOptionalDateRange(req)
  if (rangeResult.errorResponse) return rangeResult.errorResponse

  const [own, org, rows] = await Promise.all([
    resolveOrgDefaultCurrency(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    prisma.invoice.findMany({
      where: openInvoicesWhere(orgId, rangeResult.dateRangeFilter),
      select: {
        id: true, invoiceNumber: true, totalAmount: true, balanceDue: true, currency: true, dueDate: true,
        companyId: true, company: { select: { name: true } }, recipientName: true, contact: { select: { fullName: true } },
      },
      orderBy: { dueDate: "asc" },
    }) as Promise<Row[]>,
  ])
  const { today } = organizationToday(org?.settings, new Date())
  const currencies = currenciesOf(rows, own)
  const currency = chooseCurrency(req.nextUrl.searchParams.get("currency"), currencies)

  const invoices = rows.filter((row) => codeOf(row, own) === currency).map((row) => ({
    id: row.id,
    invoiceNumber: row.invoiceNumber,
    companyId: row.companyId,
    companyName: row.company?.name || row.recipientName || row.contact?.fullName || "",
    totalAmount: decimalToNumber(row.totalAmount),
    balanceDue: decimalToNumber(row.balanceDue),
    dueDate: row.dueDate,
    daysOverdue: daysOverdue(row.dueDate, today),
  }))

  const debtors = new Map<string, ReceivablesData["topDebtors"][number]>()
  for (const invoice of invoices) {
    const key = invoice.companyId ?? `name:${invoice.companyName}`
    const debtor = debtors.get(key) ?? { companyName: invoice.companyName, companyId: key, amount: 0, overdueAmount: 0, invoiceCount: 0 }
    debtor.amount = cents(debtor.amount + invoice.balanceDue)
    debtor.invoiceCount += 1
    if (invoice.daysOverdue > 0) debtor.overdueAmount = cents(debtor.overdueAmount + invoice.balanceDue)
    debtors.set(key, debtor)
  }

  return NextResponse.json({
    data: {
      currency,
      currencies,
      ...debtOf(invoices.map((invoice) => ({ balance: invoice.balanceDue, dueDate: invoice.dueDate })), today),
      topDebtors: [...debtors.values()].sort((a, b) => b.amount - a.amount).slice(0, 10),
      overdueInvoices: invoices.filter((invoice) => invoice.daysOverdue > 0 && invoice.balanceDue > 0).sort((a, b) => b.daysOverdue - a.daysOverdue).slice(0, 20),
    },
  })
})
