import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { cents, codeOf, currenciesOf } from "@/lib/finance/open-items"

type CurrencySum = { direction: string; currency: string | null; _sum: { amount: number | null } }

type Entry = { sourceType: string; sourceId: string; invoiceId: string | null; billId: string | null; counterpartyName: string; [key: string]: unknown }

/**
 * What each row paid, for the screen to say in the reader's language: the stored description was Russian for every
 * company («Оплата по инвойсу INV-…»), an invoice payment was by «Unknown» when the invoice named no recipient,
 * and the source showed as «invoice payment». The row keeps what it stored; `about` names the document and its
 * number, and an unnamed payer is read from the invoice's company.
 */
async function withWhatEachPaid(orgId: string, entries: Entry[]) {
  const ids = (kind: string, field: "invoiceId" | "billId" | "sourceId") =>
    [...new Set(entries.filter((entry) => entry.sourceType === kind).map((entry) => entry[field]).filter((id): id is string => Boolean(id)))]
  const invoiceIds = [...ids("invoice_payment", "invoiceId"), ...ids("erp_payment", "invoiceId")], billIds = ids("bill_payment", "billId"), orderIds = ids("payment_order", "sourceId")
  const none = Promise.resolve([] as Array<{ id: string }>)
  const [invoices, bills, orders] = await Promise.all([
    invoiceIds.length ? prisma.invoice.findMany({ where: { organizationId: orgId, id: { in: invoiceIds } }, select: { id: true, invoiceNumber: true, recipientName: true, company: { select: { name: true } } } }) : none,
    billIds.length ? prisma.bill.findMany({ where: { organizationId: orgId, id: { in: billIds } }, select: { id: true, billNumber: true } }) : none,
    orderIds.length ? prisma.paymentOrder.findMany({ where: { organizationId: orgId, id: { in: orderIds } }, select: { id: true, orderNumber: true } }) : none,
  ])
  const invoice = new Map(invoices.map((row: { id: string }) => [row.id, row]))
  const bill = new Map(bills.map((row: { id: string }) => [row.id, row]))
  const order = new Map(orders.map((row: { id: string }) => [row.id, row]))
  return entries.map((entry) => {
    const paidInvoice = entry.invoiceId ? invoice.get(entry.invoiceId) as { invoiceNumber: string; recipientName: string | null; company: { name: string } | null } | undefined : undefined
    const unnamed = !entry.counterpartyName || entry.counterpartyName === "Unknown"
    const counterpartyName = unnamed ? paidInvoice?.company?.name || paidInvoice?.recipientName || "—" : entry.counterpartyName
    const about = (entry.sourceType === "invoice_payment" || entry.sourceType === "erp_payment") && paidInvoice ? { kind: "invoice", number: paidInvoice.invoiceNumber }
      : entry.sourceType === "bill_payment" && entry.billId && bill.has(entry.billId) ? { kind: "bill", number: (bill.get(entry.billId) as { billNumber: string }).billNumber }
      : entry.sourceType === "payment_order" && order.has(entry.sourceId) ? { kind: "order", number: (order.get(entry.sourceId) as { orderNumber: string }).orderNumber }
      : null
    return { ...entry, counterpartyName, about }
  })
}

// GET — payment registry with filters and stats
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const { searchParams } = new URL(req.url)
  const direction = searchParams.get("direction")
  const dateFrom = searchParams.get("dateFrom")
  const dateTo = searchParams.get("dateTo")
  const category = searchParams.get("category")
  const counterparty = searchParams.get("counterparty")
  const sourceType = searchParams.get("sourceType")
  const page = parseInt(searchParams.get("page") || "1")
  const limit = Math.min(parseInt(searchParams.get("limit") || "50"), 100)

  const where: any = { organizationId: orgId }
  if (direction) where.direction = direction
  if (category) where.category = category
  if (sourceType) where.sourceType = sourceType
  if (counterparty) where.counterpartyName = { contains: counterparty, mode: "insensitive" }
  if (dateFrom || dateTo) {
    where.paymentDate = {}
    if (dateFrom) where.paymentDate.gte = new Date(dateFrom)
    if (dateTo) where.paymentDate.lte = new Date(dateTo + "T23:59:59Z")
  }

  // The cards count what the list shows, less the transfers between the company's own accounts: they are neither money
  // in nor money out, and with them the cards never met the overview (lib/finance/overview-store).
  const counted = { AND: [where, { OR: [{ category: null }, { category: { not: "bank:transfer" } }] }] }
  const [entries, total, sums, own, pendingOrders] = await Promise.all([
    prisma.paymentRegistryEntry.findMany({
      where,
      orderBy: { paymentDate: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.paymentRegistryEntry.count({ where }),
    prisma.paymentRegistryEntry.groupBy({ by: ["direction", "currency"], where: counted, _sum: { amount: true } }) as unknown as Promise<CurrencySum[]>,
    resolveOrgDefaultCurrency(orgId),
    prisma.paymentOrder.count({
      where: { organizationId: orgId, status: { in: ["pending_approval", "approved"] } },
    }),
  ])

  // One row a currency: manats and dollars in one total are a sum of nothing.
  const byCurrency = currenciesOf(sums, own).map((currency) => {
    const moved = (direction: string) => cents(sums
      .filter((row) => row.direction === direction && codeOf(row, own) === currency)
      .reduce((all, row) => all + (row._sum.amount ?? 0), 0))
    const incoming = moved("incoming")
    const outgoing = moved("outgoing")
    return { currency, incoming, outgoing, net: cents(incoming - outgoing) }
  })

  return NextResponse.json({
    data: await withWhatEachPaid(orgId, entries),
    stats: {
      byCurrency,
      pendingOrdersCount: pendingOrders,
    },
    total,
    page,
    limit,
  })
})
