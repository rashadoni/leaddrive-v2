/**
 * What the panel of «Склад», the shelves of documents and the steps of a document read from the database (the owner's
 * mock-up docs/mockups/erp-ux). Nothing is written here: a document goes through `documents-store.ts`.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { fromUnits, SCALE, toUnits, type VatRate } from "@/lib/erp/document-math"
import { hasSums, STOCK_DIRECTION, WITH_COUNTERPARTY, type DocumentKind, type DocumentState } from "@/lib/erp/documents"
import { organizationNow, ratesOn } from "@/lib/erp/documents-store"
import { countLateEqaime } from "@/lib/erp/eqaime-store"
import { linePrices } from "@/lib/erp/nomenclature-store"
import { stockOfWarehouse } from "@/lib/erp/posting-store"
import { readWarehouses } from "@/lib/erp/warehouses-store"
import { foldForSearch } from "@/lib/products/picker-groups"
import {
  kindsGoing, weekOf, type DayCount, type DocumentGlance, type Shelf, type StepItem, type StepItems, type StockGlance, type UsualParty, type WarehouseSummary,
} from "@/lib/erp/warehouse-work"

const quantity = (value: unknown) => fromUnits(toUnits(String(value), SCALE.quantity), SCALE.quantity)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? 0), SCALE.money), SCALE.money)
const startOf = (day: string) => new Date(`${day}T00:00:00.000Z`)
const endOf = (day: string) => new Date(`${day}T23:59:59.000Z`)
const daysBefore = (day: string, days: number) => new Date(startOf(day).getTime() - days * 86_400_000).toISOString().slice(0, 10)
/** The kinds that hold an e-qaimə (rule E-03). */
const WITH_EQAIME: DocumentKind[] = ["receipt", "sale"]
/** Names of goods a line of a feed says; the rest is a number. */
const NAMES_A_DOCUMENT = 4

interface GlanceRow {
  id: string; kind: DocumentKind; number: string; date: Date; state: DocumentState; counterpartyId: string | null
  warehouseId: string | null; toWarehouseId: string | null; incomingNumber: string
}
const GLANCE = { id: true, kind: true, number: true, date: true, state: true, counterpartyId: true, warehouseId: true, toWarehouseId: true, incomingNumber: true }

async function glances(orgId: string, rows: readonly GlanceRow[]): Promise<DocumentGlance[]> {
  if (!rows.length) return []
  const ids = rows.map((row) => row.id)
  const known = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => Boolean(value)))]
  const [sums, lines, parties, warehouses] = await Promise.all([
    prisma.erpDocumentLine.groupBy({ by: ["documentId"], where: { organizationId: orgId, documentId: { in: ids } }, _count: { _all: true }, _sum: { total: true } }) as Promise<{ documentId: string; _count: { _all: number }; _sum: { total: unknown } }[]>,
    prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: ids }, lineNo: { lte: NAMES_A_DOCUMENT } }, select: { documentId: true, itemId: true }, orderBy: { lineNo: "asc" } }) as Promise<{ documentId: string; itemId: string }[]>,
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: known(rows.map((row) => row.counterpartyId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
  ])
  const items = (await prisma.product.findMany({ where: { organizationId: orgId, id: { in: known(lines.map((line) => line.itemId)) } }, select: { id: true, name: true } })) as { id: string; name: string }[]
  const itemName = new Map(items.map((one) => [one.id, one.name]))
  const partyName = new Map(parties.map((one) => [one.id, one.name]))
  const warehouseName = new Map(warehouses.map((one) => [one.id, one.name]))
  const sumOf = new Map(sums.map((one) => [one.documentId, one]))
  const named = new Map<string, string[]>()
  for (const line of lines) named.set(line.documentId, [...(named.get(line.documentId) ?? []), itemName.get(line.itemId) ?? ""])
  return rows.map((row) => ({
    id: row.id, kind: row.kind, number: row.number, date: row.date.toISOString().slice(0, 19), state: row.state,
    counterpartyName: row.counterpartyId ? partyName.get(row.counterpartyId) ?? "" : "",
    warehouseName: row.warehouseId ? warehouseName.get(row.warehouseId) ?? "" : "", toWarehouseName: row.toWarehouseId ? warehouseName.get(row.toWarehouseId) ?? "" : "",
    items: (named.get(row.id) ?? []).filter(Boolean), count: sumOf.get(row.id)?._count._all ?? 0,
    total: hasSums(row.kind) ? money(sumOf.get(row.id)?._sum.total) : null,
    needsEqaime: row.state === "posted" && WITH_EQAIME.includes(row.kind) && !row.incomingNumber,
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
    eqaime: { AND: [here, { state: "posted", kind: { in: WITH_EQAIME }, incomingNumber: "" }] },
    draft: { AND: [here, { state: "draft" }] },
  }[shelf]
  return { AND: [{ organizationId: orgId, ...(legalEntityId ? { legalEntityId } : {}) }, own, ...(day ? [{ state: "posted", date: { gte: startOf(day), lte: endOf(day) } }] : [])] }
}

/** So many documents a shelf gives at a time. */
export const SHELF_PAGE = 30

export async function readShelf(orgId: string, shelf: Shelf, { warehouseId = null, day = null, skip = 0, legalEntityId }: { warehouseId?: string | null; day?: string | null; skip?: number; /** «Организация:» over the feed (rule A-04). */ legalEntityId?: string }): Promise<{ documents: DocumentGlance[]; counts: Record<Shelf, number>; more: boolean }> {
  const count = (one: Shelf) => prisma.erpDocument.count({ where: shelfWhere(orgId, one, warehouseId, null, legalEntityId) }) as Promise<number>
  const [rows, all, came, went, eqaime, draft] = await Promise.all([
    prisma.erpDocument.findMany({ where: shelfWhere(orgId, shelf, warehouseId, day, legalEntityId), orderBy: [{ date: "desc" }, { number: "desc" }], skip, take: SHELF_PAGE + 1, select: GLANCE }) as Promise<GlanceRow[]>,
    count("all"), count("in"), count("out"), count("eqaime"), count("draft"),
  ])
  return { documents: await glances(orgId, rows.slice(0, SHELF_PAGE)), counts: { all, in: came, out: went, eqaime, draft }, more: rows.length > SHELF_PAGE }
}

export async function readWarehouseSummary(orgId: string, userId: string, mayWrite: boolean): Promise<WarehouseSummary> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const week = weekOf(today)
  const monthAgo = startOf(daysBefore(today, 30))
  const sales = { organizationId: orgId, kind: "sale", state: "posted", date: { gte: monthAgo } }
  const [{ warehouses }, stock, [there], days, salesCount, withNumber, late, lateRows, draftCount, draftRows, recentRows] = await Promise.all([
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
    prisma.erpDocument.count({ where: sales }) as Promise<number>,
    prisma.erpDocument.count({ where: { ...sales, incomingNumber: { not: "" } } }) as Promise<number>,
    countLateEqaime(orgId),
    prisma.erpDocument.findMany({
      where: { organizationId: orgId, kind: { in: WITH_EQAIME }, state: "posted", incomingNumber: "", date: { lt: startOf(today) } }, orderBy: { date: "asc" }, take: 3, select: { counterpartyId: true },
    }) as Promise<{ counterpartyId: string | null }[]>,
    prisma.erpDocument.count({ where: { organizationId: orgId, state: "draft" } }) as Promise<number>,
    prisma.erpDocument.findMany({ where: { organizationId: orgId, state: "draft" }, orderBy: { updatedAt: "desc" }, take: 3, select: GLANCE }) as Promise<GlanceRow[]>,
    prisma.erpDocument.findMany({ where: { organizationId: orgId, state: "posted" }, orderBy: [{ date: "desc" }, { number: "desc" }], take: 6, select: GLANCE }) as Promise<GlanceRow[]>,
  ])
  const lateParties = [...new Set(lateRows.map((row) => row.counterpartyId).filter((id): id is string => Boolean(id)))]
  const [first, recent, names] = await Promise.all([
    glances(orgId, draftRows), glances(orgId, recentRows),
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: lateParties } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
  ])
  const nameOf = new Map(names.map((one) => [one.id, one.name]))
  const held = new Map(stock.map((one) => [one.warehouseId, one]))
  return {
    today,
    warehouses: warehouses.map(({ id, name }) => ({ id, name, items: held.get(id)?.items ?? 0, negative: held.get(id)?.negative ?? 0 })),
    items: there?.items ?? 0, negative: stock.reduce((sum, one) => sum + one.negative, 0), days,
    eqaime: { sales: salesCount, withNumber, late, lateNames: lateParties.map((id) => nameOf.get(id) ?? "").filter(Boolean) },
    drafts: { count: draftCount, first }, recent, mayWrite,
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

/** Whom this kind of document was last made with, each once, the latest first. */
export async function usualParties(orgId: string, kind: DocumentKind): Promise<UsualParty[]> {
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
    return name ? [{ id: row.counterpartyId, name, last: { date: row.date.toISOString().slice(0, 19), count: sumOf.get(row.id)?._count._all ?? 0, total: money(sumOf.get(row.id)?._sum.total) } }] : []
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
  asked: { counterpartyId?: string; search?: string; own?: readonly string[]; all?: boolean; first?: string }, seesCost: boolean): Promise<StepItems> {
  const taking = STOCK_DIRECTION[kind] === "out"
  const past: { id: string }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind, state: { not: "marked" }, ...(asked.counterpartyId ? { counterpartyId: asked.counterpartyId } : {}) },
    orderBy: { date: "desc" }, take: USUAL_DOCUMENTS, select: { id: true },
  })
  const [rows, stock, used, [settings]] = await Promise.all([
    goods(orgId, asked.search ?? ""), stockOfWarehouse(prisma, orgId, place),
    past.length
      ? (prisma.erpDocumentLine.groupBy({ by: ["itemId"], where: { organizationId: orgId, documentId: { in: past.map((one) => one.id) } }, _count: { _all: true } }) as Promise<{ itemId: string; _count: { _all: number } }[]>)
      : [],
    prisma.$queryRaw`SELECT "allowNegativeStock" AS "allowed" FROM "erp_posting_settings" WHERE "organizationId" = ${orgId}` as Promise<{ allowed: boolean }[]>,
  ])
  const times = new Map(used.map((one) => [one.itemId, one._count._all]))
  const there = (id: string) => (taking && toUnits(stock.get(id) ?? "0", SCALE.quantity) > 0n ? 1 : 0)
  // The usual goods stand first; the sort is stable, so equals stay by name.
  const ordered = [...rows].sort((a, b) => Number(b.id === asked.first) - Number(a.id === asked.first) || (times.get(b.id) ?? 0) - (times.get(a.id) ?? 0) || there(b.id) - there(a.id))
  const shown = ordered.slice(0, asked.all || asked.search ? STEP_ITEMS_ALL : STEP_ITEMS)
  const ids = shown.map((row) => row.id)
  const [rates, prices]: [Map<string, VatRate>, Map<string, string>] = await Promise.all([ratesOn(orgId, ids, place.at.slice(0, 10)), linePrices(orgId, kind, ids, seesCost)])
  const items: StepItem[] = shown.map((row) => ({
    id: row.id, name: row.name, unit: row.unit ?? "", vatRate: rates.get(row.id) ?? null, price: prices.get(row.id) ?? "", stock: stock.get(row.id) ?? "0.000", usual: times.has(row.id),
  }))
  return { items, total: rows.length, held: Object.fromEntries((asked.own ?? []).map((id) => [id, stock.get(id) ?? "0.000"])), guarded: taking && settings?.allowed !== true }
}
