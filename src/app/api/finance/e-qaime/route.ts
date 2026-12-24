import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { goodsLines, linesOfInvoice } from "@/lib/erp/eqaime-receipt"
import { E_QAIME_DIRECTIONS, eQaimeRow, eQaimeWhere, type EQaimeDirection } from "@/lib/finance/e-qaime"

const PAGE_SIZE = 50

/**
 * GET — the «E-qaimə» tab: one direction's invoices for the period, the tiles
 * for both directions, and the last time the extension brought anything in.
 *
 * Query: direction (inbox|outbox), from / to (YYYY-MM-DD, inclusive), q
 * (counterparty, VÖEN or number), status, own (the company's VÖEN), page.
 */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const params = req.nextUrl.searchParams
  const direction: EQaimeDirection = params.get("direction") === "outbox" ? "outbox" : "inbox"
  const page = Math.max(1, Math.min(1000, Number(params.get("page")) || 1))
  const where = eQaimeWhere(orgId, params)

  const [rows, total, sums, counts, lastSync, companies] = await Promise.all([
    prisma.eQaimeInvoice.findMany({
      where: { ...where, direction },
      include: { counterpartyCompany: { select: { id: true, name: true } }, bill: { select: { id: true, billNumber: true, status: true } } },
      orderBy: [{ issuedAt: "desc" }, { serialNumber: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.eQaimeInvoice.count({ where: { ...where, direction } }),
    // A cancelled invoice is not money owed either way: the tiles leave it out.
    prisma.eQaimeInvoice.groupBy({
      by: ["direction"],
      where: { ...where, status: { notIn: ["cancelled", "canceled", "cancelledBySystem", "deleted", "rejected"] } },
      _sum: { totalAmount: true, vatAmount: true },
      _count: { _all: true },
    }),
    prisma.eQaimeInvoice.groupBy({ by: ["direction"], where, _count: { _all: true } }),
    prisma.eQaimeInvoice.findFirst({
      where: { organizationId: orgId },
      orderBy: { portalSyncedAt: "desc" },
      select: { portalSyncedAt: true, ownVoen: true, ownName: true, importedByUserId: true },
    }),
    prisma.eQaimeInvoice.groupBy({ by: ["ownVoen", "ownName"], where: { organizationId: orgId }, _count: { _all: true } }),
  ])

  const importer = lastSync?.importedByUserId
    ? await prisma.user.findFirst({ where: { id: lastSync.importedByUserId, organizationId: orgId }, select: { name: true } })
    : null

  // The warehouse receipt of an invoice (ERP card 024a): one invoice, one receipt that is not marked for deletion.
  const receipts = (rows.length ? await prisma.erpDocument.findMany({
    where: { organizationId: orgId, eqaimeId: { in: rows.map((row: { id: string }) => row.id) }, state: { not: "marked" } }, select: { id: true, number: true, eqaimeId: true },
  }) : []) as { id: string; number: string; eqaimeId: string }[]
  const receiptOf = new Map(receipts.map((one) => [one.eqaimeId, { id: one.id, number: one.number }]))

  type DirectionSum = { direction: string; _count: { _all: number }; _sum: { totalAmount: Prisma.Decimal | null; vatAmount: Prisma.Decimal | null } }
  type DirectionCount = { direction: string; _count: { _all: number } }
  type OwnCompany = { ownVoen: string; ownName: string; _count: { _all: number } }
  const zero = new Prisma.Decimal(0)
  const tiles = Object.fromEntries(E_QAIME_DIRECTIONS.map((dir) => {
    const live = (sums as DirectionSum[]).find((row) => row.direction === dir)
    return [dir, {
      count: (counts as DirectionCount[]).find((row) => row.direction === dir)?._count._all ?? 0,
      liveCount: live?._count._all ?? 0,
      total: (live?._sum.totalAmount ?? zero).toString(),
      vat: (live?._sum.vatAmount ?? zero).toString(),
    }]
  }))

  return NextResponse.json({
    data: rows.map((row: Parameters<typeof eQaimeRow>[0] & { items: unknown }) => ({ ...eQaimeRow(row), receipt: receiptOf.get(row.id) ?? null, goods: goodsLines(linesOfInvoice(row.items)).length > 0 })),
    page,
    pageSize: PAGE_SIZE,
    total,
    tiles,
    companies: (companies as OwnCompany[]).map((row) => ({ voen: row.ownVoen, name: row.ownName, count: row._count._all })),
    lastSync: lastSync
      ? {
          at: lastSync.portalSyncedAt.toISOString(),
          ownVoen: lastSync.ownVoen,
          ownName: lastSync.ownName,
          by: importer?.name ?? null,
        }
      : null,
  })
})
