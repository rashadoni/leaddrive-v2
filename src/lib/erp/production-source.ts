/**
 * What the workshop has ready and what it is made of (ERP card 047a; rules B-498–B-499b): the orders of «Производство» with what each still has to hand
 * over, their materials against the warehouse, the composition of a product and the price a piece is planned at. Only reading.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { unitCosts } from "@/lib/erp/cost-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { ItemKind } from "@/lib/erp/nomenclature"
import { stockOn } from "@/lib/erp/posting-store"
import { leftOfOrder, normOf, piecesEnough, plannedByComposition, shortOf, type CompositionLine } from "@/lib/erp/production"
import { currentStage, productionNumber } from "@/lib/manufacturing/order-state"
import { readRecipe, withWaste } from "@/lib/manufacturing/recipe"
import { hourlyRateIn, readHourlyRate } from "@/lib/manufacturing/settings"
import { RECEIVABLE_STATUSES } from "@/lib/procurement/order-status"
import { foldForSearch } from "@/lib/products/picker-groups"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's client and its transaction client, as the other ERP stores take it
type Db = any

/** The books are kept in manats: a price or a rate in another currency says nothing here. */
const BOOKS_CURRENCY = "AZN"
const quantity = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.quantity), SCALE.quantity)
const unique = <T,>(values: (T | null | undefined)[]) => [...new Set(values.filter((one): one is T => Boolean(one)))]

export interface ItemGlance { id: string; name: string; unit: string; kind: ItemKind | null; groupId: string | null }
export async function itemGlances(db: Db, orgId: string, ids: readonly string[]): Promise<Map<string, ItemGlance>> {
  const rows: { id: string; name: string; unit: string | null; erpKind: string | null; nomenclatureGroupId: string | null }[] = ids.length
    ? await db.product.findMany({ where: { organizationId: orgId, id: { in: [...ids] } }, select: { id: true, name: true, unit: true, erpKind: true, nomenclatureGroupId: true } }) : []
  return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name, unit: row.unit ?? "", kind: row.erpKind as ItemKind | null, groupId: row.nomenclatureGroupId }]))
}
/** Goods of exactly this name: offered for a material nobody tied to the warehouse yet; two of one name are not guessed between. */
async function itemsByName(orgId: string, names: readonly string[]): Promise<Map<string, string>> {
  if (!names.length) return new Map()
  const rows: { id: string; name: string }[] = await prisma.product.findMany({ where: { organizationId: orgId, isActive: true, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] }, select: { id: true, name: true } })
  const wanted = new Set(names.map(foldForSearch)), found = new Map<string, string[]>()
  for (const row of rows) {
    const name = foldForSearch(row.name)
    if (wanted.has(name)) found.set(name, [...(found.get(name) ?? []), row.id])
  }
  return new Map([...found].flatMap(([name, ids]) => (ids.length === 1 ? [[name, ids[0]] as const] : [])))
}

// The orders of the workshop

interface OrderRow {
  id: string; seq: number; name: string; quantity: unknown; unit: string | null; status: string; dueDate: Date; customerName: string | null; currency: string; unitPrice: unknown; hourlyRate: unknown; specId: string | null; specVersion: number | null
  spec: { productId: string | null } | null; dealLineItem: { productId: string | null } | null; deal: { companyId: string | null } | null
  materials: { id: string; name: string; productId: string | null; quantity: unknown; unit: string | null; wastePct: unknown; unitCost: unknown }[]
  stages: { id: string; name: string; status: string; plannedMinutes: number }[]
}
const ORDER = {
  id: true, seq: true, name: true, quantity: true, unit: true, status: true, dueDate: true, customerName: true, currency: true, unitPrice: true, hourlyRate: true, specId: true, specVersion: true,
  spec: { select: { productId: true } }, dealLineItem: { select: { productId: true } }, deal: { select: { companyId: true } },
  materials: { orderBy: { sortOrder: "asc" }, select: { id: true, name: true, productId: true, quantity: true, unit: true, wastePct: true, unitCost: true } },
  stages: { orderBy: { sortOrder: "asc" }, select: { id: true, name: true, status: true, plannedMinutes: true } },
} as const

/** What the posted reports of an order handed over already (rule B-499a): the first line of its report is what the order is of. */
export async function handedOver(db: Db, orgId: string, orderIds: readonly string[], without = ""): Promise<Map<string, { quantity: string; itemId: string }>> {
  const rows = orderIds.length ? ((await db.$queryRaw`
    SELECT d."productionOrderId" AS "id", SUM(l."quantity")::text AS "quantity", (array_agg(l."itemId" ORDER BY d."date" DESC, d."number" DESC))[1] AS "itemId"
      FROM "erp_documents" d JOIN "erp_document_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id" AND l."lineNo" = 1 AND l."part" = 'product'
     WHERE d."organizationId" = ${orgId} AND d."kind" = 'production' AND d."state" = 'posted' AND d."id" <> ${without} AND d."productionOrderId" IN (${Prisma.join([...orderIds])})
     GROUP BY 1`) as { id: string; quantity: string; itemId: string }[]) : []
  return new Map(rows.map((row) => [row.id, { quantity: quantity(row.quantity), itemId: row.itemId }]))
}

const compositionOfOrder = (order: OrderRow, byName: ReadonlyMap<string, string>): CompositionLine[] => order.materials.map((one) => ({
  materialId: one.id, name: one.name, unit: one.unit ?? "", itemId: one.productId, offeredId: one.productId ? null : byName.get(foldForSearch(one.name)) ?? null,
  total: withWaste(Number(one.quantity), Number(one.wastePct)).toFixed(4), of: quantity(order.quantity),
}))
const itemOfOrder = (order: OrderRow, handed: ReadonlyMap<string, { itemId: string }>) => handed.get(order.id)?.itemId ?? order.spec?.productId ?? order.dealLineItem?.productId ?? null

export interface NeedGlance { materialId: string; name: string; unit: string; itemId: string | null; needed: string; stock: string }
export interface WorkshopOrder {
  id: string; number: string; name: string; unit: string; ordered: string; handed: string; left: string; customerName: string; status: string; due: string; itemId: string | null
  /** The stage it stands on now: its name, and which of how many. */
  stage: { name: string; place: number; of: number } | null
  /** What the rest of it asks for, against the warehouse. */
  needs: NeedGlance[]; unnamed: number; short: number; enough: string
}
const OPEN = ["planned", "in_work", "ready"]
const ORDERS = 60
/** The orders the workshop has open and has not handed over: the ready ones first, then by the day they are due. */
export async function readWorkshopOrders(orgId: string, place: { legalEntityId: string; warehouseId: string; at: string }, /** One order, whatever is left of it. */ only?: string): Promise<WorkshopOrder[]> {
  const rows: OrderRow[] = await prisma.productionOrder.findMany({ where: { organizationId: orgId, ...(only ? { id: only } : { status: { in: OPEN } }) }, orderBy: [{ dueDate: "asc" }, { seq: "asc" }], take: ORDERS, select: ORDER })
  const handed = await handedOver(prisma, orgId, rows.map((row) => row.id))
  const open = rows.filter((row) => only || /[1-9]/.test(leftOfOrder(quantity(row.quantity), handed.get(row.id)?.quantity ?? "0")))
  const items = unique(open.flatMap((row) => row.materials.map((one) => one.productId)))
  const stock = place.warehouseId ? await stockOn(prisma, orgId, place, items) : new Map<string, string>()
  const view = open.map((row): WorkshopOrder => {
    const ordered = quantity(row.quantity), done = handed.get(row.id)?.quantity ?? quantity(0), left = leftOfOrder(ordered, done)
    const needs = compositionOfOrder(row, new Map()).map((one): NeedGlance => ({ materialId: one.materialId ?? "", name: one.name, unit: one.unit, itemId: one.itemId, needed: normOf(one, left), stock: (one.itemId && stock.get(one.itemId)) || quantity(0) }))
    const asked = needs.flatMap((one) => (one.itemId ? [{ itemId: one.itemId, quantity: one.needed }] : []))
    const stage = currentStage(row.stages)
    return {
      id: row.id, number: productionNumber(row.seq), name: row.name, unit: row.unit ?? "", ordered, handed: done, left, customerName: row.customerName ?? "", status: row.status, due: row.dueDate.toISOString().slice(0, 10), itemId: itemOfOrder(row, handed),
      stage: stage ? { name: stage.name, place: row.stages.indexOf(stage) + 1, of: row.stages.length } : null,
      needs, unnamed: needs.filter((one) => !one.itemId).length, short: shortOf(asked, stock).length, enough: piecesEnough(left, asked, stock),
    }
  })
  return [...view.filter((one) => one.status === "ready"), ...view.filter((one) => one.status !== "ready")]
}

// The planned price (rule B-498)

export interface PlannedPrice { price: string | null; from: "last" | "composition" | null }
async function plannedPrice(orgId: string, asked: { itemId: string; legalEntityId: string; date: string; without: string; composition: readonly CompositionLine[]; recipePrices: ReadonlyMap<string, string>; minutes: number; hourlyRate: number | null }): Promise<PlannedPrice> {
  const [last] = asked.itemId ? ((await prisma.$queryRaw`
    SELECT l."price"::text AS "price" FROM "erp_document_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId"
     WHERE l."organizationId" = ${orgId} AND l."itemId" = ${asked.itemId} AND l."part" = 'product' AND l."amount" > 0 AND l."quantity" > 0
       AND d."kind" = 'production' AND d."state" = 'posted' AND d."legalEntityId" = ${asked.legalEntityId} AND d."id" <> ${asked.without}
     ORDER BY d."date" DESC, d."number" DESC LIMIT 1`) as { price: string }[]) : []
  const known = last ? fromUnits(toUnits(last.price, SCALE.price), SCALE.price) : null
  if (known && /[1-9]/.test(known)) return { price: known, from: "last" }
  if (!asked.composition.length) return { price: null, from: null }
  const costs = await unitCosts(prisma, orgId, { legalEntityId: asked.legalEntityId, date: asked.date }, unique(asked.composition.map((one) => one.itemId ?? one.offeredId)))
  const price = plannedByComposition(asked.composition.map((one) => ({ norm: normOf(one, "1"), unitCost: costs.get(one.itemId ?? one.offeredId ?? "") ?? asked.recipePrices.get(one.name) ?? null })), { minutes: asked.minutes, hourlyRate: asked.hourlyRate })
  return { price, from: price ? "composition" : null }
}
const pricesOf = (materials: readonly { name: string; unitCost: unknown }[], currency: string) =>
  new Map(currency === BOOKS_CURRENCY ? materials.flatMap((one) => (one.unitCost === null || one.unitCost === undefined ? [] : [[one.name, fromUnits(toUnits(Number(one.unitCost).toFixed(4), SCALE.price), SCALE.price)] as const])) : [])

// What is made, from the order or from the composition of a product

export interface ProductSource {
  /** What it is on the warehouse; null — nobody said yet. */
  itemId: string | null; offeredId: string | null; name: string; unit: string
  order: { id: string; number: string; unit: string; customerName: string; ordered: string; handed: string; left: string; status: string; unitPrice: string | null; companyId: string | null } | null
  specId: string | null; specVersion: number | null; composition: CompositionLine[]; planned: PlannedPrice
}
type At = { legalEntityId: string; date: string; without: string }

export async function sourceOfOrder(orgId: string, orderId: string, at: At): Promise<ProductSource> {
  const order: OrderRow | null = await prisma.productionOrder.findFirst({ where: { organizationId: orgId, id: orderId }, select: ORDER })
  if (!order) throw new ErpRefusal("PRODUCTION_ORDER_NOT_FOUND", 404, { field: "orderId" })
  const [handed, byName] = await Promise.all([handedOver(prisma, orgId, [order.id], at.without), itemsByName(orgId, [order.name, ...order.materials.filter((one) => !one.productId).map((one) => one.name)])])
  const composition = compositionOfOrder(order, byName), itemId = itemOfOrder(order, handed)
  const ordered = quantity(order.quantity), done = handed.get(order.id)?.quantity ?? quantity(0)
  const pieces = Number(order.quantity) || 1
  const offeredId = itemId ? null : byName.get(foldForSearch(order.name)) ?? null
  return {
    itemId, offeredId, name: order.name, unit: order.unit ?? "", specId: order.specId, specVersion: order.specVersion, composition,
    order: {
      id: order.id, number: productionNumber(order.seq), unit: order.unit ?? "", customerName: order.customerName ?? "", ordered, handed: done, left: leftOfOrder(ordered, done), status: order.status, companyId: order.deal?.companyId ?? null,
      unitPrice: order.unitPrice !== null && order.currency === BOOKS_CURRENCY ? fromUnits(toUnits(Number(order.unitPrice).toFixed(4), SCALE.price), SCALE.price) : null,
    },
    planned: await plannedPrice(orgId, {
      ...at, itemId: itemId ?? offeredId ?? "", composition, recipePrices: pricesOf(order.materials, order.currency), minutes: order.stages.reduce((sum, one) => sum + one.plannedMinutes, 0) / pieces,
      hourlyRate: order.hourlyRate !== null && order.currency === BOOKS_CURRENCY ? Number(order.hourlyRate) : null,
    }),
  }
}

/** The composition of a product as it stands today; a product without one is made of whatever the person writes. */
export async function sourceOfItem(orgId: string, itemId: string, at: At): Promise<ProductSource> {
  const item = (await itemGlances(prisma, orgId, [itemId])).get(itemId)
  if (!item) throw new ErpRefusal("LINE_PROBLEM", 400, { part: "product", line: 1, field: "itemId", problem: "unknown" })
  const spec: { id: string; version: number; currency: string } | null = await prisma.productionSpec.findFirst({ where: { organizationId: orgId, productId: itemId, archivedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, version: true, currency: true } })
  const recipe = spec ? readRecipe(await prisma.productionSpecVersion.findFirst({ where: { organizationId: orgId, specId: spec.id, version: spec.version }, select: { materials: true, stages: true } })) : { materials: [], stages: [] }
  const byName = await itemsByName(orgId, recipe.materials.filter((one) => !one.productId).map((one) => one.name))
  const composition = recipe.materials.map((one): CompositionLine => ({
    materialId: null, name: one.name, unit: one.unit ?? "", itemId: one.productId, offeredId: one.productId ? null : byName.get(foldForSearch(one.name)) ?? null, total: withWaste(one.quantity, one.wastePct).toFixed(4), of: quantity(1),
  }))
  const org = recipe.stages.length ? await prisma.organization.findFirst({ where: { id: orgId }, select: { settings: true } }) : null
  return {
    itemId, offeredId: null, name: item.name, unit: item.unit, order: null, specId: spec?.id ?? null, specVersion: spec?.version ?? null, composition,
    planned: await plannedPrice(orgId, { ...at, itemId, composition, recipePrices: pricesOf(recipe.materials, spec?.currency ?? BOOKS_CURRENCY), minutes: recipe.stages.reduce((sum, one) => sum + one.minutes, 0), hourlyRate: await hourlyRateIn(orgId, readHourlyRate(org?.settings), BOOKS_CURRENCY) }),
  }
}

/** What the workshop makes: the products that have a composition, and whatever was handed over before. */
export async function madeProducts(orgId: string): Promise<{ id: string; name: string; unit: string; composed: boolean }[]> {
  const [specs, made]: [{ productId: string | null }[], { itemId: string }[]] = await Promise.all([
    prisma.productionSpec.findMany({ where: { organizationId: orgId, archivedAt: null, productId: { not: null } }, select: { productId: true }, take: 1000 }),
    prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, part: "product" }, distinct: ["itemId"], select: { itemId: true }, take: 1000 }),
  ])
  const composed = new Set(specs.map((one) => one.productId))
  const items = await itemGlances(prisma, orgId, unique([...composed, ...made.map((one) => one.itemId)]))
  return [...items.values()].map(({ id, name, unit }) => ({ id, name, unit, composed: composed.has(id) })).sort((a, b) => a.name.localeCompare(b.name, "az"))
}

// Where else a material is (rule B-499b)

export interface Elsewhere { warehouses: { id: string; name: string; quantity: string }[]; coming: { day: string | null; quantity: string }[] }
/** Of every item: the other warehouses that hold it at the moment, and what suppliers still have to bring — by the name an order calls it. */
export async function elsewhere(orgId: string, items: readonly ItemGlance[], place: { legalEntityId: string; warehouseId: string; at: string }, purchasing: boolean): Promise<Record<string, Elsewhere>> {
  if (!items.length) return {}
  const ids = items.map((one) => one.id)
  const [held, ordered] = await Promise.all([
    prisma.$queryRaw`
      SELECT m."itemId", w."id", w."name", SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END)::text AS "quantity"
        FROM "wh_stock_moves" m JOIN "erp_warehouses" w ON w."organizationId" = m."organizationId" AND w."id" = m."warehouseId"
       WHERE m."organizationId" = ${orgId} AND m."legalEntityId" = ${place.legalEntityId} AND m."warehouseId" <> ${place.warehouseId} AND m."date" <= ${place.at}::timestamp AND m."itemId" IN (${Prisma.join(ids)})
       GROUP BY 1, 2, 3 HAVING SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END) > 0 ORDER BY 4 DESC` as Promise<{ itemId: string; id: string; name: string; quantity: string }[]>,
    (purchasing ? prisma.purchaseOrderItem.findMany({
      where: { organizationId: orgId, order: { status: { in: [...RECEIVABLE_STATUSES] } } }, select: { name: true, quantity: true, receivedQuantity: true, order: { select: { expectedDeliveryAt: true } } }, take: 2000,
    }) : []) as Promise<{ name: string; quantity: unknown; receivedQuantity: unknown; order: { expectedDeliveryAt: Date | null } }[]> | [],
  ])
  return Object.fromEntries(items.map((item) => {
    const name = foldForSearch(item.name)
    return [item.id, {
      warehouses: held.filter((one) => one.itemId === item.id).map((one) => ({ id: one.id, name: one.name, quantity: quantity(one.quantity) })),
      coming: ordered.filter((one) => foldForSearch(one.name) === name && Number(one.quantity) > Number(one.receivedQuantity))
        .map((one) => ({ day: one.order.expectedDeliveryAt?.toISOString().slice(0, 10) ?? null, quantity: quantity((Number(one.quantity) - Number(one.receivedQuantity)).toFixed(4)) })).sort((a, b) => ((a.day ?? "9") < (b.day ?? "9") ? -1 : 1)),
    }]
  }))
}

/** What this month's reports brought and what went into them, as the first screen says it. */
export interface MonthMade { month: string; releases: number; /** null — pieces of different units are not added up. */ quantity: string | null; unit: string; spent: string }
export async function madeInMonth(orgId: string, legalEntityId: string, today: string): Promise<MonthMade> {
  const month = `${today.slice(0, 7)}-01`
  const [made, [spent]] = await Promise.all([
    prisma.$queryRaw`
      SELECT COALESCE(p."unit", '') AS "unit", SUM(l."quantity")::text AS "quantity"
        FROM "erp_documents" d JOIN "erp_document_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id" AND l."part" = 'product'
        JOIN "products" p ON p."organizationId" = l."organizationId" AND p."id" = l."itemId"
       WHERE d."organizationId" = ${orgId} AND d."kind" = 'production' AND d."state" = 'posted' AND (${legalEntityId} = '' OR d."legalEntityId" = ${legalEntityId}) AND d."date" >= ${month}::date AND d."date" < ${month}::date + interval '1 month'
       GROUP BY 1` as Promise<{ unit: string; quantity: string }[]>,
    prisma.$queryRaw`
      SELECT COALESCE(SUM(f."amount"), 0)::text AS "spent",
             (SELECT COUNT(*)::int FROM "erp_documents" d WHERE d."organizationId" = ${orgId} AND d."kind" = 'production' AND d."state" = 'posted' AND (${legalEntityId} = '' OR d."legalEntityId" = ${legalEntityId}) AND d."date" >= ${month}::date AND d."date" < ${month}::date + interval '1 month') AS "releases"
        FROM "erp_facts" f
       WHERE f."organizationId" = ${orgId} AND f."kind" IN ('production.material', 'production.waste') AND (${legalEntityId} = '' OR f."legalEntityId" = ${legalEntityId}) AND f."date" >= ${month}::date AND f."date" < ${month}::date + interval '1 month'` as Promise<{ spent: string; releases: number }[]>,
  ])
  const one = made.length === 1 ? made[0] : null
  return { month, releases: spent?.releases ?? 0, quantity: one ? quantity(one.quantity) : made.length ? null : quantity(0), unit: one?.unit ?? "", spent: fromUnits(toUnits(spent?.spent ?? "0", SCALE.money), SCALE.money) }
}
