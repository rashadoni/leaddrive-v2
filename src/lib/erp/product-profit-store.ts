/**
 * What «Məhsul üzrə qazanc» of «Analytics» reads (rules — lib/reports/product-profit): the revenue and the cost of goods sold,
 * from the facts of the posted documents. Every version of a document is in them with its storno, so what comes out is
 * what is in force. Nothing is written. A service has no cost of its own in the books, so it is not among the products.
 *
 * The revenue is without VAT whichever way the sale was posted: with the VAT split off it stands so already; not split, the
 * VAT is its own fact of the same document (`sale.vat`, of a return — `return.vatExpense`) and is taken off. The books tell
 * the two apart by the VAT recognized on the day of the sale (movements-store).
 */
import { prisma } from "@/lib/prisma"
import { BOOK_CURRENCY } from "@/lib/erp/sale-invoice"
import { profitDays, profitReport, type ProfitPeriod, type ProfitReport, type SoldRow } from "@/lib/reports/product-profit"

export async function readProductProfit(orgId: string, period: ProfitPeriod, today: string): Promise<ProfitReport> {
  const days = profitDays(period, today)
  const rows = (await prisma.$queryRaw`
    SELECT s."itemId", COALESCE(p."name", '') AS "name", COALESCE(p."unit", '') AS "unit",
           s."quantity"::text AS "quantity", s."revenue"::text AS "revenue", s."costed"::text AS "costed", s."cost"::text AS "cost"
      FROM (
        SELECT f."documentId", f."itemId",
               COALESCE(SUM(f."quantity") FILTER (WHERE f."kind" = 'sale.revenue'), 0) AS "quantity",
               COALESCE(SUM(f."amount") FILTER (WHERE f."kind" = 'sale.revenue'), 0)
                 - COALESCE(SUM(f."amount") FILTER (WHERE f."kind" = 'return.vatExpense'), 0)
                 - CASE WHEN EXISTS (SELECT 1 FROM "erp_vat_events" v WHERE v."organizationId" = ${orgId} AND v."documentId" = f."documentId" AND v."event" = 'recognized')
                        THEN COALESCE(SUM(f."amount") FILTER (WHERE f."kind" = 'sale.vat'), 0) ELSE 0 END AS "revenue",
               COALESCE(SUM(f."quantity") FILTER (WHERE f."kind" = 'sale.cost'), 0) AS "costed",
               COALESCE(SUM(f."amount") FILTER (WHERE f."kind" = 'sale.cost'), 0) AS "cost"
          FROM "erp_facts" f
         WHERE f."organizationId" = ${orgId} AND f."itemId" IS NOT NULL AND f."kind" IN ('sale.revenue', 'sale.vat', 'sale.cost', 'return.vatExpense')
           AND f."date" >= ${`${days.from}T00:00:00`}::timestamp AND f."date" <= ${`${days.to}T23:59:59`}::timestamp
         GROUP BY f."documentId", f."itemId"
      ) s
      LEFT JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = s."itemId"
     WHERE (s."quantity" <> 0 OR s."revenue" <> 0 OR s."cost" <> 0) AND p."erpKind" IS DISTINCT FROM 'services'`) as Record<keyof SoldRow, string>[]
  return profitReport(rows.map((row) => ({ ...row, quantity: Number(row.quantity), revenue: Number(row.revenue), costed: Number(row.costed), cost: Number(row.cost) })), days, BOOK_CURRENCY)
}
