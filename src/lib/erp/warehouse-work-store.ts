/**
 * What the panel of «Склад», the shelves of documents and the steps of a document read from the database (the owner's
 * mock-up docs/mockups/erp-ux). Nothing is written here: a document goes through `documents-store.ts`.
 */
import { lastPrices } from "@/lib/erp/cost-store"
import type { ErpRights } from "@/lib/erp/access"
import { seesSums } from "@/lib/erp/warehouse-rights"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { fromUnits, SCALE, toUnits, type VatRate } from "@/lib/erp/document-math"
import { hasSums, PRODUCTION_KIND, RETURN_KINDS, STOCK_DIRECTION, WAREHOUSE_DOCUMENT_KINDS, WITH_COUNTERPARTY, type BookKind, type DocumentKind, type DocumentState, type StockKind } from "@/lib/erp/documents"
import { shelfFor, type Shelf as KeptShelf } from "@/lib/erp/reserve-store"
import { ratesOn } from "@/lib/erp/vat-rates-on"
import { organizationNow } from "@/lib/erp/organization-clock"
import { countLateEqaime } from "@/lib/erp/eqaime-store"
import { countIncoming } from "@/lib/erp/eqaime-receipt-store"
import { linePrices } from "@/lib/erp/nomenclature-store"
import { pricesFor, purchasesOf } from "@/lib/erp/prices-store"
import { stockOfWarehouse } from "@/lib/erp/posting-store"
import { readWarehouses } from "@/lib/erp/warehouses-store"
import { foldForSearch } from "@/lib/products/picker-groups"
import {
  kindsGoing, weekOf, type DayCount, type DocumentGlance, type ItemStory, type Shelf, type StepItem, type StepItems, type StockGlance, type StockShelf, type StockView, type UsualParty, type WarehouseStart, type WarehouseSummary,
} from "@/lib/erp/warehouse-work"

const quantity = (value: unknown) => fromUnits(toUnits(String(value), SCALE.quantity), SCALE.quantity)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? 0), SCALE.money), SCALE.money)
const startOf = (day: string) => new Date(`${day}T00:00:00.000Z`)
const endOf = (day: string) => new Date(`${day}T23:59:59.000Z`)
const daysBefore = (day: string, days: number) => new Date(startOf(day).getTime() - days * 86_400_000).toISOString().slice(0, 10)
/** The documents of the warehouse: «Операция» of «Бухгалтерия» is not one of them, though the storno of a document moves its goods. */
const OWN: { kind: { in: StockKind[] } } = { kind: { in: [...WAREHOUSE_DOCUMENT_KINDS, ...RETURN_KINDS, PRODUCTION_KIND] } }
/** The kinds that hold an e-qaimə (rule E-03). */
const WITH_EQAIME: StockKind[] = ["receipt", "sale", ...RETURN_KINDS]
const lessBefore = (sum: { total: unknown; totalBefore: unknown } | undefined) => fromUnits(toUnits(money(sum?.total), SCALE.money) - toUnits(money(sum?.totalBefore), SCALE.money), SCALE.money)
/** Names of goods a line of a feed says; the rest is a number. */
const NAMES_A_DOCUMENT = 4

interface GlanceRow {
  id: string; kind: StockKind; number: string; date: Date; state: DocumentState; counterpartyId: string | null
  warehouseId: string | null; toWarehouseId: string | null; incomingNumber: string; currency: string
}
const GLANCE = { id: true, kind: true, number: true, date: true, state: true, counterpartyId: true, warehouseId: true, toWarehouseId: true, incomingNumber: true, currency: true }

/** A report of production is named by what it made: what went into it is its inside (card 047a). */
const MADE = { OR: [{ part: null }, { part: "product" }] }
async function glances(orgId: string, rows: readonly GlanceRow[], may: ErpRights): Promise<DocumentGlance[]> {
  if (!rows.length) return []
  const ids = rows.map((row) => row.id)
  const known = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => Boolean(value)))]
  const [sums, lines, parties, warehouses] = await Promise.all([
    prisma.erpDocumentLine.groupBy({ by: ["documentId"], where: { organizationId: orgId, documentId: { in: ids }, ...MADE }, _count: { _all: true }, _sum: { total: true, totalBefore: true } }) as Promise<{ documentId: string; _count: { _all: number }; _sum: { total: unknown; totalBefore: unknown } }[]>,
    prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: ids }, lineNo: { lte: NAMES_A_DOCUMENT }, ...MADE }, select: { documentId: true, itemId: true }, orderBy: { lineNo: "asc" } }) as Promise<{ documentId: string; itemId: string }[]>,
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: known(rows.map((row) => row.counterpartyId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
  ])
  const items = (await prisma.product.findMany({ where: { organizationId: orgId, id: { in: known(lines.map((line) => line.itemId)) } }, select: { id: true, name: true } })) as { id: string; name: string }[]
  const itemName = new Map(items.map((one) => [one.id, one.name]))
  const services = new Map(((await prisma.$queryRaw`
    SELECT l."documentId" AS "id", COUNT(*)::int AS "count" FROM "erp_document_lines" l JOIN "products" p ON p."organizationId" = l."organizationId" AND p."id" = l."itemId" AND p."erpKind" = 'services'
     WHERE l."organizationId" = ${orgId} AND l."documentId" = ANY(${ids}::text[]) GROUP BY 1`) as { id: string; count: number }[]).map((one) => [one.id, one.count]))
  const partyName = new Map(parties.map((one) => [one.id, one.name]))
  const warehouseName = new Map(warehouses.map((one) => [one.id, one.name]))
  const sumOf = new Map(sums.map((one) => [one.documentId, one]))
  const named = new Map<string, string[]>()
  for (const line of lines) named.set(line.documentId, [...(named.get(line.documentId) ?? []), itemName.get(line.itemId) ?? ""])
  return rows.map((row) => ({
    id: row.id, kind: row.kind, number: row.number, date: row.date.toISOString().slice(0, 19), state: row.state,
    counterpartyName: row.counterpartyId ? partyName.get(row.counterpartyId) ?? "" : "",
    warehouseName: row.warehouseId ? warehouseName.get(row.warehouseId) ?? "" : "", toWarehouseName: row.toWarehouseId ? warehouseName.get(row.toWarehouseId) ?? "" : "",
    items: (named.get(row.id) ?? []).filter(Boolean), count: sumOf.get(row.id)?._count._all ?? 0, ...(services.has(row.id) ? { services: services.get(row.id) } : {}),
    // A correction is worth what it changed the invoice by.
    total: hasSums(row.kind) && seesSums(may, row.kind) ? lessBefore(sumOf.get(row.id)?._sum) : null,
    needsEqaime: row.state === "posted" && WITH_EQAIME.includes(row.kind) && !row.incomingNumber && row.currency === "AZN",
  }))
}

/** What stands on a shelf; for one warehouse a transfer is a leaving or an arrival there. */
function shelfWhere(orgId: string, shelf: Shelf, warehouseId: string | null, day: string | null, legalEntityId?: string) {
  const here = warehouseId ? { OR: [{ warehouseId }, { toWarehouseId: warehouseId }] } : {}
  const going = (way: "in" | "out") => ({
    state: "posted",
    OR: [
      { kind: { in: kindsGoing(way) }, ...(warehouseId ? { warehouseId } : {}) },
      ...(warehouseId ? [{ kind: "transfer", ...(way === "in" ? { toWarehouseId: warehouseId } : { warehouseId }) }] : []),
    ],
  })
  const own = {
    all: here, in: going("in"), out: going("out"),
    eqaime: { AND: [here, { state: "posted", kind: { in: WITH_EQAIME }, /** A supplier abroad writes none (card 047j). */ currency: "AZN", incomingNumber: "" }] },
    draft: { AND: [here, { state: "draft" }] },
  }[shelf]
  return { AND: [{ organizationId: orgId, ...OWN, ...(legalEntityId ? { legalEntityId } : {}) }, own, ...(day ? [{ state: "posted", date: { gte: startOf(day), lte: endOf(day) } }] : [])] }
}

/** So many documents a shelf gives at a time. */
export const SHELF_PAGE = 30

export async function readShelf(orgId: string, shelf: Shelf, { warehouseId = null, day = null, skip = 0, legalEntityId, may }: { may: ErpRights;  warehouseId?: string | null; day?: string | null; skip?: number; /** «Организация:» over the feed (rule A-04). */ legalEntityId?: string }): Promise<{ documents: DocumentGlance[]; counts: Record<Shelf, number>; more: boolean }> {
  const count = (one: Shelf) => prisma.erpDocument.count({ where: shelfWhere(orgId, one, warehouseId, null, legalEntityId) }) as Promise<number>
  const [rows, all, came, went, eqaime, draft] = await Promise.all([
    prisma.erpDocument.findMany({ where: shelfWhere(orgId, shelf, warehouseId, day, legalEntityId), orderBy: [{ date: "desc" }, { number: "desc" }], skip, take: SHELF_PAGE + 1, select: GLANCE }) as Promise<GlanceRow[]>,
    count("all"), count("in"), count("out"), count("eqaime"), count("draft"),
  ])
  return { documents: await glances(orgId, rows.slice(0, SHELF_PAGE), may), counts: { all, in: came, out: went, eqaime, draft }, more: rows.length > SHELF_PAGE }
}

/** «Haradan başlayaq?»: only while nothing but the opening stock has been posted. */
async function startOfWork(orgId: string, posted: readonly GlanceRow[]): Promise<WarehouseStart | null> {
  if (posted.some((one) => one.kind !== "opening")) return null
  const [moved, organizations, goodsCount] = await Promise.all([
    prisma.erpDocument.count({ where: { organizationId: orgId, state: "posted", kind: { in: OWN.kind.in.filter((kind) => kind !== "opening") } } }) as Promise<number>,
    prisma.erpLegalEntity.count({ where: { organizationId: orgId } }) as Promise<number>,
    prisma.product.count({ where: { organizationId: orgId, isActive: true, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] } }) as Promise<number>,
  ])
  return moved ? null : { organization: organizations > 0, goods: goodsCount, opening: posted.length > 0 }
}

export async function readWarehouseSummary(orgId: string, userId: string, may: ErpRights): Promise<WarehouseSummary> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const week = weekOf(today)
  const monthAgo = startOf(daysBefore(today, 30))
  const withEqaime = { organizationId: orgId, kind: { in: WITH_EQAIME }, currency: "AZN", state: "posted" }
  const [{ warehouses }, stock, [there], days, missing, withNumber, late, lateRows, draftCount, draftRows, recentRows, incoming] = await Promise.all([
    readWarehouses(orgId, userId),
    prisma.$queryRaw`
      SELECT s."warehouseId", COUNT(*) FILTER (WHERE s."sum" <> 0)::int AS "items", COUNT(*) FILTER (WHERE s."sum" < 0)::int AS "negative"
        FROM (SELECT "warehouseId", "itemId", SUM("quantity") AS "sum" FROM "wh_balances" WHERE "organizationId" = ${orgId} GROUP BY "warehouseId", "itemId") s
       GROUP BY s."warehouseId"` as Promise<{ warehouseId: string; items: number; negative: number }[]>,
    prisma.$queryRaw`SELECT COUNT(DISTINCT "itemId")::int AS "items" FROM "wh_balances" WHERE "organizationId" = ${orgId} AND "quantity" <> 0` as Promise<{ items: number }[]>,
    prisma.$queryRaw`
      SELECT to_char("date", 'YYYY-MM-DD') AS "day", "kind", "warehouseId", "toWarehouseId", COUNT(*)::int AS "count" FROM "erp_documents"
       WHERE "organizationId" = ${orgId} AND "state" = 'posted' AND "date" >= ${`${week[0]}T00:00:00`}::timestamp AND "date" <= ${`${today}T23:59:59`}::timestamp
       GROUP BY 1, 2, 3, 4` as Promise<DayCount[]>,
    prisma.erpDocument.count({ where: { ...withEqaime, incomingNumber: "" } }) as Promise<number>,
    prisma.erpDocument.count({ where: { ...withEqaime, incomingNumber: { not: "" }, date: { gte: monthAgo } } }) as Promise<number>,
    countLateEqaime(orgId),
    prisma.erpDocument.findMany({
      where: { ...withEqaime, incomingNumber: "", date: { lt: startOf(today) } }, orderBy: { date: "asc" }, take: 3, select: { counterpartyId: true },
    }) as Promise<{ counterpartyId: string | null }[]>,
    prisma.erpDocument.count({ where: { organizationId: orgId, state: "draft" } }) as Promise<number>,
    prisma.erpDocument.findMany({ where: { organizationId: orgId, state: "draft" }, orderBy: { updatedAt: "desc" }, take: 3, select: GLANCE }) as Promise<GlanceRow[]>,
    prisma.erpDocument.findMany({ where: { organizationId: orgId, ...OWN, state: "posted" }, orderBy: [{ date: "desc" }, { number: "desc" }], take: 6, select: GLANCE }) as Promise<GlanceRow[]>,
    countIncoming(orgId),
  ])
  const lateParties = [...new Set(lateRows.map((row) => row.counterpartyId).filter((id): id is string => Boolean(id)))]
  const [start, first, recent, names] = await Promise.all([
    startOfWork(orgId, recentRows),
    glances(orgId, draftRows, may), glances(orgId, recentRows, may),
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: lateParties } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
  ])
  const nameOf = new Map<string, string>(names.map((one) => [one.id, one.name]))
  const held = new Map(stock.map((one) => [one.warehouseId, one]))
  return {
    today,
    warehouses: warehouses.map(({ id, name }) => ({ id, name, items: held.get(id)?.items ?? 0, negative: held.get(id)?.negative ?? 0 })),
    items: there?.items ?? 0, negative: stock.reduce((sum, one) => sum + one.negative, 0), days,
    eqaime: { missing, withNumber, late, lateNames: lateParties.map((id) => nameOf.get(id) ?? "").filter(Boolean) },
    start, incoming,
    drafts: { count: draftCount, first }, recent, mayWrite: may.stock || may.sell,
  }
}

interface ItemRow { id: string; name: string; sku: string | null; unit: string | null }
/** The goods that may stand in a line, by name; «qehve» finds «Qəhvə», as in the list of products of a quote. */
async function goods(orgId: string, search: string): Promise<ItemRow[]> {
  const words = foldForSearch(search.trim())
  const rows: ItemRow[] = await prisma.product.findMany({
    where: { organizationId: orgId, isActive: true, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] },
    select: { id: true, name: true, sku: true, unit: true }, orderBy: { name: "asc" }, take: 5000,
  })
  return words ? rows.filter((row) => foldForSearch(row.name).includes(words) || foldForSearch(row.sku ?? "").includes(words)) : rows
}

/** «Mal axtar» of the panel: an item and what each warehouse holds of it now. */
export async function searchStock(orgId: string, search: string): Promise<StockGlance[]> {
  if (!search.trim()) return []
  const found = (await goods(orgId, search)).slice(0, 6)
  if (!found.length) return []
  const rows = (await prisma.$queryRaw`
    SELECT "itemId", "warehouseId", SUM("quantity")::text AS "quantity" FROM "wh_balances"
     WHERE "organizationId" = ${orgId} AND "itemId" IN (${Prisma.join(found.map((row) => row.id))})
     GROUP BY "itemId", "warehouseId" HAVING SUM("quantity") <> 0`) as { itemId: string; warehouseId: string; quantity: string }[]
  return found.map((row) => ({
    id: row.id, name: row.name, unit: row.unit ?? "",
    places: rows.filter((one) => one.itemId === row.id).map((one) => ({ warehouseId: one.warehouseId, quantity: quantity(one.quantity) })),
  }))
}

/** So many goods «Qalıqlar» gives at a time, and documents of an item's story. */
const STOCK_PAGE = 60
const STORY_PAGE = 12
interface PlaceFilter { warehouseId?: string | null; legalEntityId?: string }
const placed = ({ warehouseId, legalEntityId }: PlaceFilter, table: string) => Prisma.sql`
  ${warehouseId ? Prisma.sql`AND ${Prisma.raw(`${table}."warehouseId"`)} = ${warehouseId}` : Prisma.empty}
  ${legalEntityId ? Prisma.sql`AND ${Prisma.raw(`${table}."legalEntityId"`)} = ${legalEntityId}` : Prisma.empty}`

/** «Qalıqlar»: every item that was ever here as a card, by folder and view; the same sums as the report «Остатки товаров» on today. */
export async function readStock(orgId: string, asked: PlaceFilter & { view: StockView; search?: string; folderId?: string | null; skip?: number }): Promise<Omit<StockShelf, "mayWrite">> {
  const [rows, folders, warehouses] = await Promise.all([
    prisma.$queryRaw`
      SELECT b."itemId", b."warehouseId", SUM(b."quantity")::text AS "quantity", COALESCE(p."name", '') AS "name", COALESCE(p."sku", '') AS "sku", COALESCE(p."unit", '') AS "unit", p."folderId"
        FROM "wh_balances" b LEFT JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = b."itemId"
       WHERE b."organizationId" = ${orgId} ${placed(asked, "b")}
       GROUP BY b."itemId", b."warehouseId", p."name", p."sku", p."unit", p."folderId"` as Promise<{ itemId: string; warehouseId: string; quantity: string; name: string; sku: string; unit: string; folderId: string | null }[]>,
    prisma.erpItemFolder.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<{ id: string; name: string }[]>,
  ])
  const goodsOf = new Map<string, { id: string; name: string; sku: string; unit: string; folderId: string | null; total: bigint; places: { warehouseId: string; quantity: string }[] }>()
  for (const row of rows) {
    const one = goodsOf.get(row.itemId) ?? { id: row.itemId, name: row.name, sku: row.sku, unit: row.unit, folderId: row.folderId, total: 0n, places: [] }
    const units = toUnits(row.quantity, SCALE.quantity)
    one.total += units
    if (units !== 0n) one.places.push({ warehouseId: row.warehouseId, quantity: fromUnits(units, SCALE.quantity) })
    goodsOf.set(row.itemId, one)
  }
  const words = foldForSearch((asked.search ?? "").trim())
  const all = [...goodsOf.values()].filter((one) => !words || foldForSearch(one.name).includes(words) || foldForSearch(one.sku).includes(words))
  const of: Record<StockView, (one: (typeof all)[number]) => boolean> = {
    there: (one) => one.places.length > 0, negative: (one) => one.places.some((place) => place.quantity.startsWith("-")), gone: (one) => one.places.length === 0,
  }
  const inView = all.filter(of[asked.view])
  const shown = inView.filter((one) => !asked.folderId || one.folderId === asked.folderId).sort((a, b) => a.name.localeCompare(b.name, "az"))
  const skip = asked.skip ?? 0
  return {
    items: shown.slice(skip, skip + STOCK_PAGE).map(({ id, name, unit, places, total }) => ({ id, name, unit, places, total: fromUnits(total, SCALE.quantity) })), more: shown.length > skip + STOCK_PAGE,
    counts: { there: all.filter(of.there).length, negative: all.filter(of.negative).length, gone: all.filter(of.gone).length },
    folders: folders.map((folder) => ({ ...folder, count: inView.filter((one) => one.folderId === folder.id).length })).filter((folder) => folder.count > 0),
    warehouses,
  }
}

/** The story of an item: where it lies, its prices, and the posted documents that moved it, the latest first. A document cancelled or posted again counts as it is in force. */
export async function readItemStory(orgId: string, itemId: string, asked: PlaceFilter & { skip?: number }, sees: { sale: boolean; cost: boolean }): Promise<ItemStory | null> {
  const item = (await prisma.product.findFirst({ where: { organizationId: orgId, id: itemId }, select: { id: true, name: true, unit: true, sku: true } })) as { id: string; name: string; unit: string | null; sku: string | null } | null
  if (!item) return null
  const skip = asked.skip ?? 0
  const [places, moves, sale, purchase] = await Promise.all([
    prisma.$queryRaw`
      SELECT b."warehouseId", SUM(b."quantity")::text AS "quantity" FROM "wh_balances" b
       WHERE b."organizationId" = ${orgId} AND b."itemId" = ${itemId} ${placed({ legalEntityId: asked.legalEntityId }, "b")}
       GROUP BY b."warehouseId" HAVING SUM(b."quantity") <> 0` as Promise<{ warehouseId: string; quantity: string }[]>,
    prisma.$queryRaw`
      SELECT d."id" AS "documentId", d."kind", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", s."income"::text AS "income", s."expense"::text AS "expense",
             COALESCE(c."name", '') AS "counterpartyName", COALESCE(w."name", '') AS "warehouseName", COALESCE(t."name", '') AS "toWarehouseName"
        FROM (
          SELECT m."documentId", COALESCE(SUM(m."quantity") FILTER (WHERE m."direction" = 'in'), 0) AS "income", COALESCE(SUM(m."quantity") FILTER (WHERE m."direction" = 'out'), 0) AS "expense"
            FROM "wh_stock_moves" m WHERE m."organizationId" = ${orgId} AND m."itemId" = ${itemId} ${placed(asked, "m")}
           GROUP BY m."documentId"
        ) s
        JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = s."documentId"
        LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = ${orgId} AND o."id" = d."basedOnId"
        LEFT JOIN "companies" c ON c."organizationId" = ${orgId} AND c."id" = COALESCE(d."counterpartyId", o."counterpartyId")
        LEFT JOIN "erp_warehouses" w ON w."organizationId" = ${orgId} AND w."id" = d."warehouseId"
        LEFT JOIN "erp_warehouses" t ON t."organizationId" = ${orgId} AND t."id" = d."toWarehouseId"
       WHERE s."income" <> 0 OR s."expense" <> 0
       ORDER BY d."date" DESC, d."number" DESC, d."id" LIMIT ${STORY_PAGE + 1} OFFSET ${skip}` as Promise<{ documentId: string; kind: BookKind; number: string; date: string; income: string; expense: string; counterpartyName: string; warehouseName: string; toWarehouseName: string }[]>,
    linePrices(orgId, "sale", [itemId], sees.sale), linePrices(orgId, "receipt", [itemId], sees.cost),
  ])
  return {
    id: item.id, name: item.name, unit: item.unit ?? "", article: item.sku ?? "", salePrice: sale.get(itemId) ?? "", purchasePrice: purchase.get(itemId) ?? "",
    places: places.map((one) => ({ warehouseId: one.warehouseId, quantity: quantity(one.quantity) })),
    moves: moves.slice(0, STORY_PAGE).map(({ income, expense, ...one }) => {
      const [came, went] = [toUnits(income, SCALE.quantity), toUnits(expense, SCALE.quantity)]
      return { ...one, change: fromUnits(came - went, SCALE.quantity), moved: fromUnits(came < went ? came : went, SCALE.quantity) }
    }),
    more: moves.length > STORY_PAGE,
  }
}

/** Whom this kind of document was last made with, each once, the latest first. */
export async function usualParties(orgId: string, kind: DocumentKind, seesTotals: boolean): Promise<UsualParty[]> {
  if (!WITH_COUNTERPARTY.includes(kind)) return []
  const lately: { id: string; date: Date; counterpartyId: string }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind, state: { not: "marked" }, counterpartyId: { not: null } },
    orderBy: [{ date: "desc" }, { number: "desc" }], take: 200, select: { id: true, date: true, counterpartyId: true },
  })
  const rows = lately.filter((row, index) => lately.findIndex((one) => one.counterpartyId === row.counterpartyId) === index).slice(0, 6)
  if (!rows.length) return []
  const [companies, sums] = await Promise.all([
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: rows.map((row) => row.counterpartyId) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpDocumentLine.groupBy({ by: ["documentId"], where: { organizationId: orgId, documentId: { in: rows.map((row) => row.id) } }, _count: { _all: true }, _sum: { total: true } }) as Promise<{ documentId: string; _count: { _all: number }; _sum: { total: unknown } }[]>,
  ])
  const nameOf = new Map(companies.map((one) => [one.id, one.name]))
  const sumOf = new Map(sums.map((one) => [one.documentId, one]))
  return rows.flatMap((row) => {
    const name = nameOf.get(row.counterpartyId)
    return name ? [{ id: row.counterpartyId, name, last: { date: row.date.toISOString().slice(0, 19), count: sumOf.get(row.id)?._count._all ?? 0, total: seesTotals ? money(sumOf.get(row.id)?._sum.total) : null } }] : []
  })
}

/** Documents of the past that say what is usual, and the cards the second step shows at first. */
const USUAL_DOCUMENTS = 20
export const STEP_ITEMS = 9
const STEP_ITEMS_ALL = 120

/**
 * The goods of the second step: first what this counterparty usually brings or takes, then — for a document that takes —
 * what is there, then the rest by name.
 */
export async function stepItems(orgId: string, kind: DocumentKind, place: { legalEntityId: string; warehouseId: string; at: string },
  asked: { counterpartyId?: string; search?: string; own?: readonly string[]; all?: boolean; first?: string; /** One item, found by its code (card 047e). */ only?: string; /** «Другая цена» of a sale (card 047g). */ priceKind?: string }, seesCost: boolean, seesPurchase = false): Promise<StepItems> {
  const taking = STOCK_DIRECTION[kind] === "out"
  const past: { id: string }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind, state: { not: "marked" }, ...(asked.counterpartyId ? { counterpartyId: asked.counterpartyId } : {}) },
    orderBy: { date: "desc" }, take: USUAL_DOCUMENTS, select: { id: true },
  })
  const [found, stock, used, [settings]] = await Promise.all([
    goods(orgId, asked.search ?? ""), stockOfWarehouse(prisma, orgId, place),
    past.length
      ? (prisma.erpDocumentLine.groupBy({ by: ["itemId"], where: { organizationId: orgId, documentId: { in: past.map((one) => one.id) } }, _count: { _all: true } }) as Promise<{ itemId: string; _count: { _all: number } }[]>)
      : [],
    prisma.$queryRaw`SELECT "allowNegativeStock" AS "allowed" FROM "erp_posting_settings" WHERE "organizationId" = ${orgId}` as Promise<{ allowed: boolean }[]>,
  ])
  const rows = asked.only ? found.filter((row) => row.id === asked.only) : found
  const times = new Map(used.map((one) => [one.itemId, one._count._all]))
  const there = (id: string) => (taking && toUnits(stock.get(id) ?? "0", SCALE.quantity) > 0n ? 1 : 0)
  // The usual goods stand first; the sort is stable, so equals stay by name.
  const ordered = [...rows].sort((a, b) => Number(b.id === asked.first) - Number(a.id === asked.first) || (times.get(b.id) ?? 0) - (times.get(a.id) ?? 0) || there(b.id) - there(a.id))
  const shown = ordered.slice(0, asked.all || asked.search ? STEP_ITEMS_ALL : STEP_ITEMS)
  const ids = shown.map((row) => row.id)
  const [rates, prices]: [Map<string, VatRate>, Map<string, string>] = await Promise.all([ratesOn(orgId, ids, place.at.slice(0, 10)), pricesFor(orgId, kind, ids, seesCost, { counterpartyId: asked.counterpartyId, kindId: asked.priceKind, day: place.at.slice(0, 10), legalEntityId: place.legalEntityId })])
  const kept = taking ? await shelfFor(orgId, place, ids, kind === "sale" ? asked.counterpartyId ?? null : null) : new Map<string, KeptShelf>()
  const items: StepItem[] = shown.map((row) => ({
    id: row.id, name: row.name, unit: row.unit ?? "", vatRate: rates.get(row.id) ?? null, price: prices.get(row.id) ?? "", stock: stock.get(row.id) ?? "0.000", usual: times.has(row.id),
    ...(/[1-9]/.test(kept.get(row.id)?.others ?? "") ? { free: kept.get(row.id)!.free } : {}),
  }))
  const last = kind === "surplus" && seesCost ? await lastPrices(prisma, orgId, place.legalEntityId, [...new Set([...ids, ...(asked.own ?? [])])]) : new Map<string, string>()
  const own = asked.own ?? []
  // A sale tells whoever sees it what its goods were bought for, and what those written already cost this customer.
  const bought = kind === "sale" && seesPurchase ? await purchasesOf(orgId, [...new Set([...ids, ...own])]) : undefined
  const again = kind === "sale" && own.length ? Object.fromEntries(await pricesFor(orgId, kind, [...own], seesCost, { counterpartyId: asked.counterpartyId, kindId: asked.priceKind, day: place.at.slice(0, 10) })) : undefined
  return { items, ...(bought ? { bought } : {}), ...(again ? { ownPrices: again } : {}), total: rows.length, lastPrices: Object.fromEntries(last), held: Object.fromEntries((asked.own ?? []).map((id) => [id, stock.get(id) ?? "0.000"])), guarded: taking && settings?.allowed !== true }
}
