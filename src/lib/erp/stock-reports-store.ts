/**
 * What the reports of the warehouse read (ERP card 019): the book of quantities itself, by the day the goods moved. Every
 * version of a document is in it with its storno, so the sums are of what is in force. Nothing is written.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { StockReportData } from "@/lib/erp/report-sheet"
import {
  negativeStock, readPeriod, stockOnDate, warehouseTurnover, type DocumentSums, type PlaceSums, type ReportPeriod, type StockReport,
} from "@/lib/erp/stock-reports"

/** «Организация», «Склад», «Номенклатура» of a report; none — all of them. */
export interface ReportFilters { legalEntityId?: string; warehouseId?: string; itemId?: string }
/** So many rows of documents a statement shows; a longer one is asked for a shorter period. */
export const REPORT_DOCUMENTS_LIMIT = 10_000

const chosen = ({ legalEntityId, warehouseId, itemId }: ReportFilters) => Prisma.sql`
  ${legalEntityId ? Prisma.sql`AND m."legalEntityId" = ${legalEntityId}` : Prisma.empty}
  ${warehouseId ? Prisma.sql`AND m."warehouseId" = ${warehouseId}` : Prisma.empty}
  ${itemId ? Prisma.sql`AND m."itemId" = ${itemId}` : Prisma.empty}`
/** «На дату» has no start: everything before its end is what was there. */
const start = (period: ReportPeriod) => `${period.from ?? "9999-12-31"}T00:00:00`

export async function readPlaceSums(orgId: string, period: ReportPeriod, filters: ReportFilters): Promise<PlaceSums[]> {
  return (await prisma.$queryRaw`
    SELECT s."warehouseId", COALESCE(w."name", '') AS "warehouseName", s."itemId", COALESCE(p."name", '') AS "itemName", COALESCE(p."unit", '') AS "unit",
           s."opening"::text AS "opening", s."income"::text AS "income", s."expense"::text AS "expense"
      FROM (
        SELECT m."warehouseId", m."itemId",
               COALESCE(SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END) FILTER (WHERE m."date" < ${start(period)}::timestamp), 0) AS "opening",
               COALESCE(SUM(m."quantity") FILTER (WHERE m."date" >= ${start(period)}::timestamp AND m."direction" = 'in'), 0) AS "income",
               COALESCE(SUM(m."quantity") FILTER (WHERE m."date" >= ${start(period)}::timestamp AND m."direction" = 'out'), 0) AS "expense"
          FROM "wh_stock_moves" m
         WHERE m."organizationId" = ${orgId} AND m."date" <= ${`${period.to}T23:59:59`}::timestamp ${chosen(filters)}
         GROUP BY m."warehouseId", m."itemId"
      ) s
      LEFT JOIN "erp_warehouses" w ON w."organizationId" = ${orgId} AND w."id" = s."warehouseId"
      LEFT JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = s."itemId"
     WHERE s."opening" <> 0 OR s."income" <> 0 OR s."expense" <> 0`) as PlaceSums[]
}

/** The documents of the period behind those sums («Детализация до регистратора»). */
export async function readDocumentSums(orgId: string, period: ReportPeriod, filters: ReportFilters): Promise<DocumentSums[]> {
  const rows = (await prisma.$queryRaw`
    SELECT s."warehouseId", s."itemId", s."documentId", d."kind", d."number", to_char(s."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date",
           s."income"::text AS "income", s."expense"::text AS "expense"
      FROM (
        SELECT m."warehouseId", m."itemId", m."documentId", m."date",
               COALESCE(SUM(m."quantity") FILTER (WHERE m."direction" = 'in'), 0) AS "income",
               COALESCE(SUM(m."quantity") FILTER (WHERE m."direction" = 'out'), 0) AS "expense"
          FROM "wh_stock_moves" m
         WHERE m."organizationId" = ${orgId} AND m."date" >= ${start(period)}::timestamp AND m."date" <= ${`${period.to}T23:59:59`}::timestamp ${chosen(filters)}
         GROUP BY m."warehouseId", m."itemId", m."documentId", m."date"
      ) s
      JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = s."documentId"
     WHERE s."income" <> 0 OR s."expense" <> 0
     ORDER BY s."date", d."number", s."documentId"
     LIMIT ${REPORT_DOCUMENTS_LIMIT + 1}`) as DocumentSums[]
  if (rows.length > REPORT_DOCUMENTS_LIMIT) throw new ErpRefusal("REPORT_TOO_LONG", 409, { max: REPORT_DOCUMENTS_LIMIT })
  return rows
}

/** The names of what was chosen, for the head of the sheet; something that is not the tenant's own is refused. */
async function chosenNames(orgId: string, { legalEntityId, warehouseId, itemId }: ReportFilters): Promise<StockReportData["chosen"]> {
  const [organization, warehouse, item] = await Promise.all([
    legalEntityId ? prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { name: true } }) : null,
    warehouseId ? prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: warehouseId }, select: { name: true } }) : null,
    itemId ? prisma.product.findFirst({ where: { organizationId: orgId, id: itemId }, select: { name: true } }) : null,
  ]) as ({ name: string } | null)[]
  if (legalEntityId && !organization) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  if (warehouseId && !warehouse) throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404)
  if (itemId && !item) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  return { organization: organization?.name ?? "", warehouse: warehouse?.name ?? "", item: item?.name ?? "" }
}

/** A report formed («Сформировать»): what the book says for the period and the choice. */
export async function formStockReport(orgId: string, report: StockReport, period: ReportPeriod, filters: ReportFilters, detail: boolean): Promise<StockReportData> {
  const withDocuments = report === "turnover" && detail
  const [chosen, places, documents] = await Promise.all([
    chosenNames(orgId, filters), readPlaceSums(orgId, period, filters), withDocuments ? readDocumentSums(orgId, period, filters) : [],
  ])
  return {
    report, period, chosen, detail: withDocuments,
    warehouses: report === "stock" ? stockOnDate(places) : report === "turnover" ? warehouseTurnover(places, documents) : [],
    items: report === "negative" ? negativeStock(places) : [],
  }
}

/** What the address asks for; null — the period is not one. */
export function reportRequest(report: StockReport, params: URLSearchParams): { period: ReportPeriod; filters: ReportFilters; detail: boolean } | null {
  const period = readPeriod(report, params)
  if (!period) return null
  const one = (name: string) => params.get(name)?.trim() || undefined
  return { period, filters: { ...legalEntityFilter(params), warehouseId: one("warehouse"), itemId: one("item") }, detail: params.get("detail") === "1" }
}
