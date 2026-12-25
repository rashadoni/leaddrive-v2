/**
 * What the reports of the warehouse read (ERP cards 019, 028): the book of quantities itself, by the day the goods moved,
 * and the entries on the accounts of goods for the sums. Every version of a document is in them with its storno, so
 * what comes out is what is in force. Nothing is written.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { readChart } from "@/lib/erp/chart-store"
import { readCostFrom } from "@/lib/erp/cost-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { FIRST_DAY } from "@/lib/erp/entries-store"
import { chartOf, within } from "@/lib/erp/ledger-reports"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { StockReportData } from "@/lib/erp/report-sheet"
import {
  goodsMovement, negativeStock, readPeriod, stockCheck, stockOnDate, warehouseTurnover,
  type CheckSums, type DocumentSums, type GoodsSums, type PlaceSums, type ReportPeriod, type StockCheck, type StockReport,
} from "@/lib/erp/stock-reports"

/** «Организация», «Склад», «Номенклатура», «Счёт» of a report; none — all of them. An account is meant with its subaccounts. */
export interface ReportFilters { legalEntityId?: string; warehouseId?: string; itemId?: string; account?: string }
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

/** The accounts of goods, as the chart numbers them. */
const OF_GOODS = "^20[1-9]([.]|$)"

/**
 * The sums on the accounts of goods, by warehouse, item and account (rules B-802, B-804). The cost is one for the
 * organization and an entry names no warehouse: its sum goes to the warehouses of its own document by the quantities
 * that moved there, to the kopeck. A transfer takes the sum from one warehouse and brings it to the other.
 */
export async function readGoodsSums(orgId: string, period: ReportPeriod, filters: ReportFilters, codes: readonly string[] | null): Promise<GoodsSums[]> {
  const entity = filters.legalEntityId ? Prisma.sql`AND x."legalEntityId" = ${filters.legalEntityId}` : Prisma.empty
  const ofItem = filters.itemId ? Prisma.sql`AND x."itemId" = ${filters.itemId}` : Prisma.empty
  const goods = (side: string) => (codes ? Prisma.sql`${Prisma.raw(side)} = ANY(${[...codes]}::text[])` : Prisma.sql`${Prisma.raw(side)} ~ ${OF_GOODS}`)
  return (await prisma.$queryRaw`
    WITH entry AS (
      SELECT * FROM acc_reflection(${orgId}, ${FIRST_DAY}::date, ${period.to}::date) x WHERE x."debit" IS NOT NULL AND x."credit" IS NOT NULL ${entity} ${ofItem}
    ), side AS (
      SELECT "documentId", "itemId", "date", 'in' AS "direction", "debit" AS "account", SUM("amount") AS "amount" FROM entry WHERE ${goods('"debit"')} GROUP BY 1, 2, 3, 4, 5
      UNION ALL
      SELECT "documentId", "itemId", "date", 'out', "credit", SUM("amount") FROM entry WHERE ${goods('"credit"')} GROUP BY 1, 2, 3, 4, 5
    ), moved AS (
      SELECT m."documentId", m."itemId", m."date", m."direction", m."warehouseId", SUM(m."quantity") AS "quantity"
        FROM "wh_stock_moves" m WHERE m."organizationId" = ${orgId} AND m."date" <= ${`${period.to}T23:59:59`}::timestamp
       GROUP BY 1, 2, 3, 4, 5 HAVING SUM(m."quantity") <> 0
    ), placed AS (
      SELECT s."itemId", s."date", s."direction", s."account", COALESCE(m."warehouseId", '') AS "warehouseId", 0::numeric AS "pieces",
             CASE WHEN m."warehouseId" IS NULL THEN s."amount"
               ELSE round(s."amount" * SUM(m."quantity") OVER upto / SUM(m."quantity") OVER whole, 2) - round(s."amount" * (SUM(m."quantity") OVER upto - m."quantity") / SUM(m."quantity") OVER whole, 2) END AS "amount"
        FROM side s LEFT JOIN moved m ON m."documentId" = s."documentId" AND m."itemId" = s."itemId" AND m."date" = s."date" AND m."direction" = s."direction"
      WINDOW whole AS (PARTITION BY s."documentId", s."itemId", s."date", s."direction", s."account"),
             upto AS (PARTITION BY s."documentId", s."itemId", s."date", s."direction", s."account" ORDER BY m."warehouseId" ROWS UNBOUNDED PRECEDING)
      UNION ALL
      SELECT x."itemId", x."date", x."direction", x."account", '', CASE x."direction" WHEN 'in' THEN x."quantity" ELSE -x."quantity" END, x."amount"
        FROM (SELECT e."legalEntityId", e."date"::timestamp AS "date", v."direction", v."account", v."quantity", e."amount",
                     COALESCE((SELECT a.value ->> 'id' FROM jsonb_array_elements(v."about") a WHERE a.value ->> 'kind' = 'items' LIMIT 1), '') AS "itemId"
                FROM "acc_entries" e CROSS JOIN LATERAL (VALUES ('in', e."debit", e."debitAbout", e."debitQuantity"), ('out', e."credit", e."creditAbout", e."creditQuantity")) v("direction", "account", "about", "quantity")
               WHERE e."organizationId" = ${orgId} AND e."date" < ${period.to}::date + 1 AND ${goods('v."account"')}) x
       WHERE true ${entity} ${ofItem}
    )
    SELECT s."warehouseId", COALESCE(w."name", '') AS "warehouseName", COALESCE(s."itemId", '') AS "itemId", COALESCE(p."name", '') AS "itemName", COALESCE(p."unit", '') AS "unit", s."account",
           s."opening"::text AS "opening", s."income"::text AS "income", s."expense"::text AS "expense", s."pieces"::text AS "pieces"
      FROM (
        SELECT "warehouseId", "itemId", "account", SUM("pieces") AS "pieces",
               COALESCE(SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END) FILTER (WHERE "date" < ${start(period)}::timestamp), 0) AS "opening",
               COALESCE(SUM("amount") FILTER (WHERE "date" >= ${start(period)}::timestamp AND "direction" = 'in'), 0) AS "income",
               COALESCE(SUM("amount") FILTER (WHERE "date" >= ${start(period)}::timestamp AND "direction" = 'out'), 0) AS "expense"
          FROM placed WHERE ${filters.warehouseId ?? null}::text IS NULL OR "warehouseId" = ${filters.warehouseId ?? null}::text
         GROUP BY "warehouseId", "itemId", "account"
      ) s
      LEFT JOIN "erp_warehouses" w ON w."organizationId" = ${orgId} AND w."id" = s."warehouseId"
      LEFT JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = s."itemId"
     WHERE s."opening" <> 0 OR s."income" <> 0 OR s."expense" <> 0 OR s."pieces" <> 0`) as GoodsSums[]
}

/** The quantities by warehouse, item and the account the goods stand on (rule B-806): the account the rules give for the day of the move, for a storno — of the document it takes back. */
async function readPlacesByAccount(orgId: string, period: ReportPeriod, filters: ReportFilters, codes: readonly string[] | null): Promise<PlaceSums[]> {
  return (await prisma.$queryRaw`
    WITH moved AS (
      SELECT m."legalEntityId", m."warehouseId", m."itemId", m."date", m."direction", m."quantity", COALESCE(p."erpKind", 'goods') AS "itemKind", COALESCE(o."date", m."date")::date AS "day"
        FROM "wh_stock_moves" m
        JOIN "erp_documents" d ON d."organizationId" = m."organizationId" AND d."id" = m."documentId"
        LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = d."organizationId" AND o."id" = d."basedOnId"
        LEFT JOIN "products" p ON p."organizationId" = m."organizationId" AND p."id" = m."itemId"
       WHERE m."organizationId" = ${orgId} AND m."date" <= ${`${period.to}T23:59:59`}::timestamp ${chosen(filters)}
    ), account AS (
      SELECT k.*, COALESCE(acc_account_for(${orgId}, 'stock', k."legalEntityId", k."itemKind", k."day"), '') AS "account" FROM (SELECT DISTINCT "legalEntityId", "itemKind", "day" FROM moved) k
    )
    SELECT m."warehouseId", '' AS "warehouseName", m."itemId", COALESCE(p."name", '') AS "itemName", COALESCE(p."unit", '') AS "unit", a."account",
           COALESCE(SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END) FILTER (WHERE m."date" < ${start(period)}::timestamp), 0)::text AS "opening",
           COALESCE(SUM(m."quantity") FILTER (WHERE m."date" >= ${start(period)}::timestamp AND m."direction" = 'in'), 0)::text AS "income",
           COALESCE(SUM(m."quantity") FILTER (WHERE m."date" >= ${start(period)}::timestamp AND m."direction" = 'out'), 0)::text AS "expense"
      FROM moved m
      JOIN account a ON a."legalEntityId" = m."legalEntityId" AND a."itemKind" = m."itemKind" AND a."day" = m."day"
      LEFT JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = m."itemId"
     WHERE ${codes === null}::boolean OR a."account" = ANY(${[...(codes ?? [])]}::text[])
     GROUP BY m."warehouseId", m."itemId", p."name", p."unit", a."account"`) as PlaceSums[]
}

/** «Сверка» (rule B-807): both books on the date item by item, and the totals of each against its own lines. */
async function readStockCheck(orgId: string, day: string, { legalEntityId, itemId }: ReportFilters, onlyDiffering: boolean): Promise<StockCheck> {
  const end = `${day}T23:59:59`
  const ofBook = Prisma.sql`${legalEntityId ? Prisma.sql`AND b."legalEntityId" = ${legalEntityId}` : Prisma.empty} ${itemId ? Prisma.sql`AND b."itemId" = ${itemId}` : Prisma.empty}`
  const signed = (what: string) => Prisma.raw(`CASE b."direction" WHEN 'in' THEN b."${what}" ELSE -b."${what}" END`)
  const [sums, [totals], [book], goods] = [
    (await prisma.$queryRaw`
      SELECT s."legalEntityId", COALESCE(e."name", '') AS "legalEntityName", s."itemId", COALESCE(p."name", '') AS "itemName", COALESCE(p."unit", '') AS "unit", SUM(s."stock")::text AS "stock", SUM(s."cost")::text AS "cost"
        FROM (SELECT b."legalEntityId", b."itemId", ${signed("quantity")} AS "stock", 0 AS "cost" FROM "wh_stock_moves" b WHERE b."organizationId" = ${orgId} AND b."date" <= ${end}::timestamp ${ofBook}
              UNION ALL SELECT b."legalEntityId", b."itemId", 0, ${signed("quantity")} FROM "wh_value_entries" b WHERE b."organizationId" = ${orgId} AND b."date" <= ${end}::timestamp ${ofBook}) s
        LEFT JOIN "erp_legal_entities" e ON e."organizationId" = ${orgId} AND e."id" = s."legalEntityId"
        LEFT JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = s."itemId"
       GROUP BY s."legalEntityId", e."name", s."itemId", p."name", p."unit" HAVING SUM(s."stock") <> 0 OR SUM(s."cost") <> 0`) as CheckSums[],
    (await prisma.$queryRaw`
      SELECT (SELECT COUNT(*)::int FROM (SELECT 1 FROM (
                SELECT b."legalEntityId", b."itemId", b."warehouseId", ${signed("quantity")} AS "quantity" FROM "wh_stock_moves" b WHERE b."organizationId" = ${orgId}
                UNION ALL SELECT "legalEntityId", "itemId", "warehouseId", -"quantity" FROM "wh_balances" WHERE "organizationId" = ${orgId}) q
               GROUP BY q."legalEntityId", q."itemId", q."warehouseId" HAVING SUM(q."quantity") <> 0) one) AS "quantity",
             (SELECT COUNT(*)::int FROM (SELECT 1 FROM (
                SELECT b."legalEntityId", b."itemId", b."layerId", ${signed("quantity")} AS "quantity", ${signed("amount")} AS "amount" FROM "wh_value_entries" b WHERE b."organizationId" = ${orgId}
                UNION ALL SELECT "legalEntityId", "itemId", "layerId", -"quantity", -"amount" FROM "wh_value_balances" WHERE "organizationId" = ${orgId}) q
               GROUP BY q."legalEntityId", q."itemId", q."layerId" HAVING SUM(q."quantity") <> 0 OR SUM(q."amount") <> 0) one) AS "value"`) as { quantity: number; value: number }[],
    (await prisma.$queryRaw`SELECT COALESCE(SUM(${signed("amount")}), 0)::text AS "amount" FROM "wh_value_entries" b WHERE b."organizationId" = ${orgId} AND b."date" <= ${end}::timestamp ${ofBook}`) as { amount: string }[],
    await readGoodsSums(orgId, { from: null, to: day }, { legalEntityId, itemId }, null),
  ]
  const units = (amount: string) => toUnits(amount, SCALE.money)
  return stockCheck(sums, onlyDiffering, {
    totals, book: fromUnits(units(book.amount), SCALE.money), accounts: fromUnits(goods.reduce((sum, one) => sum + units(one.opening) + units(one.income) - units(one.expense), 0n), SCALE.money),
  })
}

/** The names of what was chosen, for the head of the sheet; something that is not the tenant's own is refused. */
async function chosenNames(orgId: string, { legalEntityId, warehouseId, itemId, account }: ReportFilters): Promise<StockReportData["chosen"]> {
  const [organization, warehouse, item] = await Promise.all([
    legalEntityId ? prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { name: true } }) : null,
    warehouseId ? prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: warehouseId }, select: { name: true } }) : null,
    itemId ? prisma.product.findFirst({ where: { organizationId: orgId, id: itemId }, select: { name: true } }) : null,
  ]) as ({ name: string } | null)[]
  if (legalEntityId && !organization) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  if (warehouseId && !warehouse) throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404)
  if (itemId && !item) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  return { organization: organization?.name ?? "", warehouse: warehouse?.name ?? "", item: item?.name ?? "", ...(account ? { account } : {}) }
}

/** What is asked beside the period and the choice. */
export interface ReportWishes { /** «Детализация до регистратора». */ detail: boolean; /** «Отображать только различия». */ differing: boolean; /** The person sees what the goods cost. */ sums: boolean }

/** A report formed («Сформировать»): what the books say for the period and the choice. */
export async function formStockReport(orgId: string, report: StockReport, period: ReportPeriod, filters: ReportFilters, wishes: ReportWishes): Promise<StockReportData> {
  const withDocuments = report === "turnover" && wishes.detail
  // Before the cost is kept a document carries a quantity and nothing else: there are no sums to show.
  const costed = report === "turnover" || report === "negative" ? false : Boolean(await readCostFrom(prisma, orgId))
  if ((report === "movement" || report === "check") && !costed) throw new ErpRefusal("COST_NOT_KEPT", 409)
  const sums = report === "stock" && wishes.sums && costed
  await ensureAccountRules(orgId)
  const codes = filters.account ? within(chartOf(await readChart(orgId)), filters.account) : null
  if (codes && !codes.length) throw new ErpRefusal("REPORT_ACCOUNT", 400)
  const chosen = await chosenNames(orgId, filters)
  const formed: StockReportData = { report, period, chosen, detail: withDocuments, sums, warehouses: [], items: [], movement: null, check: null }
  switch (report) {
    case "stock": return { ...formed, warehouses: stockOnDate(await readPlaceSums(orgId, period, filters), sums ? await readGoodsSums(orgId, period, filters, null) : null) }
    case "turnover": return { ...formed, warehouses: warehouseTurnover(await readPlaceSums(orgId, period, filters), withDocuments ? await readDocumentSums(orgId, period, filters) : []) }
    case "movement": return { ...formed, movement: goodsMovement(await readGoodsSums(orgId, period, filters, codes)) }
    case "negative": return { ...formed, items: negativeStock(await readPlacesByAccount(orgId, period, filters, codes)) }
    case "check": return { ...formed, check: await readStockCheck(orgId, period.to, filters, wishes.differing) }
  }
}

/** What the address asks for; null — the period is not one. */
export function reportRequest(report: StockReport, params: URLSearchParams): { period: ReportPeriod; filters: ReportFilters; wishes: Omit<ReportWishes, "sums"> } | null {
  const period = readPeriod(report, params)
  if (!period) return null
  const one = (name: string) => params.get(name)?.trim() || undefined
  return { period, filters: { ...legalEntityFilter(params), warehouseId: one("warehouse"), itemId: one("item"), account: one("account") }, wishes: { detail: params.get("detail") === "1", differing: params.get("differing") === "1" } }
}
