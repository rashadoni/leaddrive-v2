import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { cents, codeOf, currenciesOf } from "@/lib/finance/open-items"

type CurrencySum = { direction: string; currency: string | null; _sum: { amount: number | null } }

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

  const [entries, total, sums, own, pendingOrders] = await Promise.all([
    prisma.paymentRegistryEntry.findMany({
      where,
      orderBy: { paymentDate: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.paymentRegistryEntry.count({ where }),
    prisma.paymentRegistryEntry.groupBy({ by: ["direction", "currency"], where: { organizationId: orgId }, _sum: { amount: true } }) as unknown as Promise<CurrencySum[]>,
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
    data: entries,
    stats: {
      byCurrency,
      pendingOrdersCount: pendingOrders,
    },
    total,
    page,
    limit,
  })
})
