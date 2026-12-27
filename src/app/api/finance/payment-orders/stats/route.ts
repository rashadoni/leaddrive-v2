import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { cents } from "@/lib/finance/open-items"

// GET — payment orders in figures. Money is a row a currency: a sum of manats and dollars, with drafts and rejected
// orders in it, was what an assistant connected to CRM read out as «the orders' total».
export const GET = withRlsAuth("finance", "read", async (_req, { orgId }) => {
  const rows = await prisma.paymentOrder.groupBy({
    by: ["status", "currency"], where: { organizationId: orgId }, _count: { _all: true }, _sum: { amount: true },
  }) as unknown as Array<{ status: string; currency: string; _count: { _all: number }; _sum: { amount: number | null } }>
  const count = (status: string) => rows.filter((row) => row.status === status).reduce((all, row) => all + row._count._all, 0)
  const sum = (currency: string, statuses: string[]) => cents(rows.filter((row) => row.currency === currency && statuses.includes(row.status)).reduce((all, row) => all + (row._sum.amount ?? 0), 0))

  return NextResponse.json({
    data: {
      totalDraft: count("draft"),
      totalPending: count("pending_approval"),
      totalApproved: count("approved"),
      totalExecuted: count("executed"),
      byCurrency: [...new Set(rows.map((row) => row.currency))].sort().map((currency) => ({
        currency, toPay: sum(currency, ["pending_approval", "approved"]), executed: sum(currency, ["executed"]),
      })),
    },
  })
})
