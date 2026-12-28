/**
 * «Отчёт производства за смену» in the database (ERP card 047a; rules B-491–B-499b): written, posted, taken back and marked as every document of the
 * books. Its materials leave the warehouse by FIFO and what was made of them comes at the planned sum, in one posting. An order of the workshop
 * remembers what its reports handed over: the reports of one order are posted one after another, so two people do not hand the same shelves over twice.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { groupCodes, takesCosts } from "@/lib/erp/account-rules"
import { documentAccounts, readCostChoice } from "@/lib/erp/account-rules-store"
import { readChart } from "@/lib/erp/chart-store"
import { carriesCost } from "@/lib/erp/cost-layers"
import { layersAt, readCostFrom, unitCosts, type CostedLine } from "@/lib/erp/cost-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { PRODUCTION_KIND, type DocumentState } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { NO_MONEY } from "@/lib/erp/money-books"
import { organizationNow } from "@/lib/erp/organization-clock"
import { bringBookTo, linesInForce, stockOn, type StockLine } from "@/lib/erp/posting-store"
import {
  leftOfOrder, normOf, plannedFigures, postingStop, PRODUCTION_COST_ACCOUNT, productionCommands, quantityOf, type CompositionLine, type ProductionCommand, type ProductionInput, type ProductionPart,
} from "@/lib/erp/production"
import {
  elsewhere, handedOver, itemGlances, madeInMonth, madeProducts, readWorkshopOrders, sourceOfItem, sourceOfOrder, type Elsewhere, type ItemGlance, type MonthMade, type PlannedPrice, type ProductSource, type WorkshopOrder,
} from "@/lib/erp/production-source"
import { readWarehouses } from "@/lib/erp/warehouses-store"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

const quantity = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.quantity), SCALE.quantity)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const unique = <T,>(values: (T | null | undefined)[]) => [...new Set(values.filter((one): one is T => Boolean(one)))]

// Reading

export interface ProductionLine {
  part: ProductionPart; itemId: string; itemName: string; unit: string; quantity: string; /** Two places, or six when the sum came first. */ price: string; amount: string
  itemGroupId: string; madeItemId: string; costItemId: string; /** What the composition asks for; null — it does not name it. */ norm: string | null; specId: string | null; specVersion: number | null
}
export interface ProductionGlance {
  id: string; number: string; date: string; state: DocumentState; legalEntityId: string; legalEntityName: string; warehouseId: string; warehouseName: string; comment: string
  order: { id: string; number: string } | null; products: { itemId: string; name: string; unit: string; quantity: string }[]
  /** The materials less what came back, by FIFO; null — the document is not posted, or the cost is not kept on its day. */
  spent: string | null
}
export interface ProductionCard extends ProductionGlance {
  costAccount: string; lines: ProductionLine[]; commands: ProductionCommand[]; authorName: string; updatedAt: string
  /** «Материалы» by item: what they cost when it was posted. */
  costs: Record<string, string>
}
/** What the screen needs around the document: the goods it names, the warehouse without it, the composition, the lists. */
export interface ProductionFrame {
  now: string; legalEntities: { id: string; name: string }[]; warehouses: { id: string; name: string }[]
  items: Record<string, ItemGlance>
  /** On the warehouse at the document's date, as if the document were not there. */
  stock: Record<string, string>
  /** What a unit of a material costs there; not known — it is not in the map. */
  costs: Record<string, string>
  /** The batches a material leaves by, the earliest first: how many and for how much. What will be written off is counted from them as it will be posted. */
  batches: Record<string, { quantity: string; amount: string }[]>
  source: ProductSource | null; elsewhere: Record<string, Elsewhere>
  groups: { id: string; name: string }[]; costItems: { id: string; name: string }[]; usualCostItemId: string; costAccounts: { code: string; name: string }[]
  /** «Счёт учёта» by the kind of the goods. */
  stockAccounts: Record<string, string>
  /** The cost of goods is kept on this day (rule B-112). */
  counts: boolean
}

interface Head {
  id: string; number: string; date: Date; state: DocumentState; legalEntityId: string; warehouseId: string | null; costAccount: string | null; comment: string; productionOrderId: string | null; authorId: string; updatedAt: Date; postingNo: number
}
interface LineRow {
  documentId: string; lineNo: number; itemId: string; quantity: unknown; price: unknown; amount: unknown; part: ProductionPart; itemGroupId: string | null; madeItemId: string | null; costItemId: string | null; normQuantity: unknown; specId: string | null; specVersion: number | null
}
const rowsOf = (db: Tx, orgId: string, ids: readonly string[]): Promise<LineRow[]> => (ids.length ? db.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: [...ids] } }, orderBy: [{ documentId: "asc" }, { lineNo: "asc" }] }) : Promise.resolve([]))

async function glances(orgId: string, heads: readonly Head[], rows: readonly LineRow[], items: ReadonlyMap<string, ItemGlance>): Promise<ProductionGlance[]> {
  const ids = heads.map((one) => one.id)
  const [entities, warehouses, orders, spent] = await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.productionOrder.findMany({ where: { organizationId: orgId, id: { in: unique(heads.map((one) => one.productionOrderId)) } }, select: { id: true, seq: true } }) as Promise<{ id: string; seq: number }[]>,
    (ids.length ? prisma.erpFact.groupBy({ by: ["documentId"], where: { organizationId: orgId, documentId: { in: ids }, kind: { in: ["production.material", "production.waste"] } }, _sum: { amount: true }, _count: true }) : []) as Promise<{ documentId: string; _sum: { amount: unknown } }[]> | [],
  ])
  const nameOf = (list: readonly { id: string; name: string }[], id: string | null) => list.find((one) => one.id === id)?.name ?? ""
  return heads.map((head) => {
    const order = orders.find((one) => one.id === head.productionOrderId)
    const sum = spent.find((one) => one.documentId === head.id)
    return {
      id: head.id, number: head.number, date: wallClock(head.date), state: head.state, legalEntityId: head.legalEntityId, legalEntityName: nameOf(entities, head.legalEntityId), warehouseId: head.warehouseId ?? "", warehouseName: nameOf(warehouses, head.warehouseId), comment: head.comment,
      order: order ? { id: order.id, number: `İS-${String(order.seq).padStart(4, "0")}` } : null,
      products: rows.filter((row) => row.documentId === head.id && row.part === "product").map((row) => ({ itemId: row.itemId, name: items.get(row.itemId)?.name ?? "", unit: items.get(row.itemId)?.unit ?? "", quantity: quantity(row.quantity) })),
      spent: head.state === "posted" && sum ? money(sum._sum.amount) : null,
    }
  })
}

const LIST_LIMIT = 500
/** The reports, the latest first; `orderId` — those of one order of the workshop. */
export async function listProduction(orgId: string, asked: { legalEntityId?: string; orderId?: string; limit?: number } = {}): Promise<{ documents: ProductionGlance[]; more: boolean }> {
  const most = asked.limit ?? LIST_LIMIT
  const heads: Head[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind: PRODUCTION_KIND, ...(asked.legalEntityId ? { legalEntityId: asked.legalEntityId } : {}), ...(asked.orderId ? { productionOrderId: asked.orderId } : {}) }, orderBy: [{ date: "desc" }, { number: "desc" }], take: most + 1,
  })
  const shown = heads.slice(0, most)
  const rows = await rowsOf(prisma, orgId, shown.map((one) => one.id))
  return { documents: await glances(orgId, shown, rows, await itemGlances(prisma, orgId, unique(rows.filter((row) => row.part === "product").map((row) => row.itemId)))), more: heads.length > most }
}

export async function readProduction(orgId: string, id: string): Promise<ProductionCard> {
  const head: Head | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: PRODUCTION_KIND, id } })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const rows = await rowsOf(prisma, orgId, [id])
  const items = await itemGlances(prisma, orgId, unique(rows.map((row) => row.itemId)))
  const [[glance], author, costs] = await Promise.all([
    glances(orgId, [head], rows, items),
    (head.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: head.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
    prisma.$queryRaw`SELECT "itemId", SUM("amount")::text AS "amount" FROM "wh_value_entries" WHERE "organizationId" = ${orgId} AND "documentId" = ${id} AND "direction" = 'out' GROUP BY 1` as Promise<{ itemId: string; amount: string }[]>,
  ])
  return {
    ...glance, costAccount: head.costAccount ?? PRODUCTION_COST_ACCOUNT, commands: productionCommands(head.state), authorName: author?.name ?? "", updatedAt: head.updatedAt.toISOString(),
    costs: Object.fromEntries(costs.filter((row) => /[1-9]/.test(row.amount)).map((row) => [row.itemId, money(row.amount)])),
    lines: rows.map((row) => ({
      part: row.part, itemId: row.itemId, itemName: items.get(row.itemId)?.name ?? "", unit: items.get(row.itemId)?.unit ?? "", quantity: quantity(row.quantity), price: priceOf(row), amount: money(row.amount), itemGroupId: row.itemGroupId ?? "", madeItemId: row.madeItemId ?? "",
      costItemId: row.costItemId ?? "", norm: row.normQuantity === null || row.normQuantity === undefined ? null : quantity(row.normQuantity), specId: row.specId, specVersion: row.specVersion,
    })),
  }
}
/** Two places, unless the sum came first and gave a longer one. */
function priceOf(row: { price: unknown }): string {
  const kept = fromUnits(toUnits(String(row.price ?? "0"), SCALE.priceKept), SCALE.priceKept)
  return kept.endsWith("0000") ? kept.slice(0, -4) : kept
}

/** The accounts «Xərclər hesabı» is chosen from: the workshop's own, 202. */
async function costAccounts(orgId: string): Promise<{ code: string; name: string }[]> {
  const chart = await readChart(orgId), groups = groupCodes(chart)
  return chart.filter((one) => one.code.startsWith("202.") && takesCosts(one, groups)).map(({ code, name }) => ({ code, name }))
}

/** What the warehouse shows of these goods at a moment, as if the document `without` were not there. */
export type ProductionStock = Pick<ProductionFrame, "items" | "stock" | "costs" | "batches" | "elsewhere">
export interface StockPlace { legalEntityId: string; warehouseId: string; date: string; without: string; purchasing: boolean }
export async function productionStock(orgId: string, at: StockPlace, ids: readonly string[]): Promise<ProductionStock> {
  const place = { legalEntityId: at.legalEntityId, warehouseId: at.warehouseId, at: at.date }
  const [items, costFrom, own] = await Promise.all([itemGlances(prisma, orgId, ids), readCostFrom(prisma, orgId), at.without ? linesInForce(prisma, orgId, at.without) : ([] as StockLine[])])
  const [stock, costs, others, layers] = await Promise.all([
    at.warehouseId ? stockOn(prisma, orgId, place, ids) : new Map<string, string>(),
    unitCosts(prisma, orgId, { legalEntityId: at.legalEntityId, date: at.date }, ids),
    elsewhere(orgId, [...items.values()], place, at.purchasing),
    carriesCost(costFrom, PRODUCTION_KIND, at.date) ? layersAt(prisma, orgId, { legalEntityId: at.legalEntityId, date: at.date, without: at.without }, ids) : new Map(),
  ])
  // What the document itself moved is taken back out: the screen counts «64 → 44» from the warehouse without it.
  for (const line of own) {
    if (line.warehouseId !== at.warehouseId || line.legalEntityId !== at.legalEntityId || line.date > at.date) continue
    const units = toUnits(stock.get(line.itemId) ?? "0", SCALE.quantity) + (line.direction === "out" ? 1n : -1n) * toUnits(line.quantity, SCALE.quantity)
    stock.set(line.itemId, fromUnits(units, SCALE.quantity))
  }
  return {
    items: Object.fromEntries(items), stock: Object.fromEntries(stock), costs: Object.fromEntries(costs), elsewhere: others,
    batches: Object.fromEntries([...layers].map(([itemId, batches]) => [itemId, batches.map((one: { quantity: bigint; amount: bigint }) => ({ quantity: fromUnits(one.quantity, SCALE.quantity), amount: fromUnits(one.amount, SCALE.money) }))])),
  }
}

async function frameOf(orgId: string, now: string, at: StockPlace, source: ProductSource | null, itemIds: readonly string[]): Promise<ProductionFrame> {
  const ids = unique([...itemIds, source?.itemId, source?.offeredId, ...(source?.composition ?? []).flatMap((one) => [one.itemId, one.offeredId])])
  const [shown, entities, warehouses, groups, choice, accounts, costFrom, kinds] = await Promise.all([
    productionStock(orgId, at, ids),
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { code: "asc" } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpNomenclatureGroup.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<{ id: string; name: string }[]>,
    readCostChoice(orgId, "requisition"), costAccounts(orgId), readCostFrom(prisma, orgId), at.legalEntityId ? documentAccounts(orgId, at.legalEntityId, at.date.slice(0, 10)) : null,
  ])
  return {
    now, legalEntities: entities, warehouses, ...shown, source, groups, costItems: choice.items, usualCostItemId: choice.usual.itemId, costAccounts: accounts,
    stockAccounts: Object.fromEntries(Object.entries(kinds?.kinds ?? {}).flatMap(([kind, own]) => (own.stock ? [[kind, own.stock]] : []))), counts: carriesCost(costFrom, PRODUCTION_KIND, at.date),
  }
}

export interface NewProduction { legalEntityId: string | null; warehouseId: string | null; date: string; costAccount: string; frame: ProductionFrame }
/** What «Принять на склад» and «Выпуск без заказа» open: the order or the product with its composition, the only organization, the main warehouse, the clock now. */
export async function newProduction(orgId: string, userId: string, asked: { orderId?: string; itemId?: string; legalEntityId?: string; warehouseId?: string; date?: string; purchasing: boolean }): Promise<NewProduction> {
  const [now, entities, places] = await Promise.all([
    organizationNow(orgId), prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true }, take: 2 }) as Promise<{ id: string }[]>, readWarehouses(orgId, userId),
  ])
  const legalEntityId = entities.some((one) => one.id === asked.legalEntityId) || entities.length > 1 ? asked.legalEntityId ?? null : entities[0]?.id ?? null
  const warehouseId = places.warehouses.some((one) => one.id === asked.warehouseId) ? asked.warehouseId! : places.mainId ?? places.warehouses[0]?.id ?? null
  const at = { legalEntityId: legalEntityId ?? "", date: asked.date ?? now, without: "" }
  const source = asked.orderId ? await sourceOfOrder(orgId, asked.orderId, at) : asked.itemId ? await sourceOfItem(orgId, asked.itemId, at) : null
  return { legalEntityId, warehouseId, date: at.date, costAccount: PRODUCTION_COST_ACCOUNT, frame: await frameOf(orgId, now, { ...at, warehouseId: warehouseId ?? "", purchasing: asked.purchasing }, source, []) }
}

/** The frame of a written document: the same, as it stood at its own date. */
export async function productionFrame(orgId: string, card: ProductionCard, purchasing: boolean): Promise<ProductionFrame> {
  const at = { legalEntityId: card.legalEntityId, date: card.date, without: card.id }
  const first = card.lines.find((line) => line.part === "product")
  const [now, source] = await Promise.all([organizationNow(orgId), card.order ? sourceOfOrder(orgId, card.order.id, at).catch(() => null) : first ? sourceOfItem(orgId, first.itemId, at) : null])
  return frameOf(orgId, now, { ...at, warehouseId: card.warehouseId, purchasing }, source, unique(card.lines.map((line) => line.itemId)))
}

export interface WorkshopHome {
  now: string; legalEntityId: string | null; warehouseId: string | null; warehouses: { id: string; name: string }[]; orders: WorkshopOrder[]; last: ProductionGlance[]; month: MonthMade; products: { id: string; name: string; unit: string; composed: boolean }[]
}
/** Whose warehouse is counted when nobody chose: two organizations — the first one's, and the document asks whose it is. */
async function placeOf(orgId: string, userId: string, asked: { legalEntityId?: string; warehouseId?: string }) {
  const [now, entities, places] = await Promise.all([
    organizationNow(orgId), prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true }, orderBy: { createdAt: "asc" }, take: 2 }) as Promise<{ id: string }[]>, readWarehouses(orgId, userId),
  ])
  const warehouseId = places.warehouses.some((one) => one.id === asked.warehouseId) ? asked.warehouseId! : places.mainId ?? places.warehouses[0]?.id ?? null
  return { now, warehouseId, legalEntityId: asked.legalEntityId ?? entities[0]?.id ?? null, warehouses: places.warehouses.map(({ id, name }) => ({ id, name })) }
}

/** One order of the workshop beside the warehouse: what is left to hand over, its materials there, and what a unit of each costs. */
export interface OrderStand { order: WorkshopOrder | null; warehouse: string; costs: Record<string, string> }
export async function readOrderStand(orgId: string, userId: string, orderId: string): Promise<OrderStand> {
  const { now, warehouseId, legalEntityId, warehouses } = await placeOf(orgId, userId, {})
  const [order] = await readWorkshopOrders(orgId, { legalEntityId: legalEntityId ?? "", warehouseId: warehouseId ?? "", at: now }, orderId)
  const costs = order && legalEntityId ? await unitCosts(prisma, orgId, { legalEntityId, date: now }, unique(order.needs.map((one) => one.itemId))) : new Map<string, string>()
  return { order: order ?? null, warehouse: warehouses.find((one) => one.id === warehouseId)?.name ?? "", costs: Object.fromEntries(costs) }
}

/** «Из цеха на склад»: what is ready, what is short, what came this month. */
export async function readWorkshop(orgId: string, userId: string, asked: { legalEntityId?: string; warehouseId?: string }): Promise<WorkshopHome> {
  const { now, warehouseId, legalEntityId, warehouses } = await placeOf(orgId, userId, asked)
  const [orders, last, month, products] = await Promise.all([
    readWorkshopOrders(orgId, { legalEntityId: legalEntityId ?? "", warehouseId: warehouseId ?? "", at: now }), listProduction(orgId, { legalEntityId: asked.legalEntityId, limit: 6 }), madeInMonth(orgId, asked.legalEntityId ?? "", now.slice(0, 10)), madeProducts(orgId),
  ])
  return { now, legalEntityId, warehouseId, warehouses, orders, last: last.documents, month, products }
}

// Writing

interface Counted {
  part: ProductionPart; itemId: string; quantity: string; price: string; amount: string; itemGroupId: string | null; madeItemId: string | null; costItemId: string | null; norm: string | null; specId: string | null; specVersion: number | null
}
const lineRefusal = (part: ProductionPart, index: number, field: string, problem: string) => new ErpRefusal("LINE_PROBLEM", 400, { part, line: index + 1, field, problem })

/** Every line counted and every name in it found, or the first line that cannot be: its table, its place and what is wrong with it. */
async function countLines(orgId: string, input: ProductionInput, planned: (itemId: string, index: number) => Promise<{ price?: string; amount?: string }> | null): Promise<Counted[]> {
  const named = [...input.products, ...input.materials, ...input.waste]
  const items = await itemGlances(prisma, orgId, unique(named.map((one) => one.itemId)))
  const groupIds = unique(named.map((one) => one.itemGroupId)), costIds = unique([...input.materials, ...input.waste].map((one) => one.costItemId))
  const [groups, costs, choice] = await Promise.all([
    (groupIds.length ? prisma.erpNomenclatureGroup.findMany({ where: { organizationId: orgId, id: { in: groupIds } }, select: { id: true } }) : []) as Promise<{ id: string }[]> | { id: string }[],
    (costIds.length ? prisma.erpCostItem.findMany({ where: { organizationId: orgId, id: { in: costIds } }, select: { id: true } }) : []) as Promise<{ id: string }[]> | { id: string }[],
    readCostChoice(orgId, "requisition"),
  ])
  const made = new Map(input.products.map((one) => [one.itemId, one]))
  const check = (part: ProductionPart, index: number, line: { itemId: string; itemGroupId?: string | null; costItemId?: string | null; madeItemId?: string | null }) => {
    const item = items.get(line.itemId)
    if (!item) throw lineRefusal(part, index, "itemId", "unknown")
    if (item.kind === "services") throw lineRefusal(part, index, "itemId", "service")
    if (line.itemGroupId && !groups.some((one) => one.id === line.itemGroupId)) throw lineRefusal(part, index, "itemGroupId", "unknown")
    if (line.costItemId && !costs.some((one) => one.id === line.costItemId)) throw lineRefusal(part, index, "costItemId", "unknown")
    if (line.madeItemId && !made.has(line.madeItemId)) throw lineRefusal(part, index, "madeItemId", "unknown")
  }
  /** «Номенклатурная группа»: the one said, of the product a material went into, or of the first product (rules B-492, B-493). */
  const groupOf = (line: { itemGroupId?: string | null; madeItemId?: string | null }) => {
    if (line.itemGroupId !== undefined) return line.itemGroupId || null
    const product = line.madeItemId ? made.get(line.madeItemId) : input.products[0]
    return product ? (product.itemGroupId !== undefined ? product.itemGroupId || null : items.get(product.itemId)?.groupId ?? null) : null
  }
  const lines: Counted[] = []
  for (const [index, line] of input.products.entries()) {
    check("product", index, line)
    const own = await planned(line.itemId, index)
    const figures = plannedFigures(own ? { quantity: line.quantity, ...own } : line)
    if ("problem" in figures) throw lineRefusal("product", index, figures.problem === "quantity" ? "quantity" : "amount", figures.problem)
    lines.push({ part: "product", itemId: line.itemId, ...figures, itemGroupId: line.itemGroupId !== undefined ? line.itemGroupId || null : items.get(line.itemId)?.groupId ?? null, madeItemId: null, costItemId: null, norm: null, specId: line.specId ?? null, specVersion: line.specVersion ?? null })
  }
  for (const [index, line] of input.waste.entries()) {
    check("waste", index, line)
    const figures = plannedFigures(line)
    if ("problem" in figures) throw lineRefusal("waste", index, figures.problem === "quantity" ? "quantity" : "amount", figures.problem)
    lines.push({ part: "waste", itemId: line.itemId, ...figures, itemGroupId: groupOf(line), madeItemId: line.madeItemId || null, costItemId: line.costItemId === undefined ? choice.usual.itemId || null : line.costItemId || null, norm: null, specId: null, specVersion: null })
  }
  for (const [index, line] of input.materials.entries()) {
    check("material", index, line)
    const count = quantityOf(line.quantity), norm = line.norm === undefined || line.norm === null ? null : quantityOf(line.norm)
    if (count === null) throw lineRefusal("material", index, "quantity", "quantity")
    lines.push({ part: "material", itemId: line.itemId, quantity: count, price: "0", amount: "0.00", itemGroupId: groupOf(line), madeItemId: line.madeItemId || null, costItemId: line.costItemId === undefined ? choice.usual.itemId || null : line.costItemId || null, norm, specId: null, specVersion: null })
  }
  return lines
}
const lineData = (orgId: string, documentId: string, lines: readonly Counted[]) => lines.map((line, index) => ({
  organizationId: orgId, documentId, lineNo: index + 1, itemId: line.itemId, quantity: line.quantity, price: line.price, amount: line.amount, vatRate: "none", vat: "0", total: line.amount,
  part: line.part, itemGroupId: line.itemGroupId, madeItemId: line.madeItemId, costItemId: line.costItemId, normQuantity: line.norm, specId: line.specId, specVersion: line.specVersion,
}))

interface Locked { state: DocumentState; updatedAt: Date; postingNo: number }
async function lockProduction(tx: Tx, orgId: string, id: string): Promise<Locked> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [locked] = (await tx.$queryRaw`
    SELECT "state", "updatedAt", "postingNo" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${PRODUCTION_KIND} AND "id" = ${id} FOR UPDATE`) as Locked[]
  if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return locked
}

/**
 * What the workshop makes is «Məhsul» from its first report on: it stands on 204.01 (rule B-492). Goods that were bought or counted in before stay what
 * they are — another account would move what is written of them already.
 */
async function nameProducts(tx: Tx, orgId: string, ids: readonly string[]) {
  if (ids.length) await tx.$executeRaw`
    UPDATE "products" p SET "erpKind" = 'product', "updatedAt" = now()
     WHERE p."organizationId" = ${orgId} AND p."id" = ANY(${[...ids]}::text[]) AND (p."erpKind" IS NULL OR p."erpKind" = 'goods')
       AND NOT EXISTS (SELECT 1 FROM "erp_document_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId"
                        WHERE l."organizationId" = p."organizationId" AND l."itemId" = p."id" AND d."state" = 'posted')`
}

/** Posts the locked report as it is written now (rules B-495–B-497). `anyway` — the person knows it is more than was ordered, or it stood posted so already. */
async function postLocked(tx: Tx, orgId: string, userId: string, id: string, now: string, anyway: boolean): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as Head
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  if (!head.warehouseId) throw new ErpRefusal("REQUIRED", 400, { field: "warehouseId" })
  const rows = await rowsOf(tx, orgId, [id])
  const products = rows.filter((row) => row.part === "product")
  for (const part of ["product", "waste"] as const) for (const [index, row] of rows.filter((one) => one.part === part).entries()) if (!/[1-9]/.test(quantity(row.quantity))) throw lineRefusal(part, index, "quantity", "quantity")
  const stop = postingStop(products.map((row) => ({ amount: money(row.amount) })))
  if (stop) throw new ErpRefusal(stop.code, 409, stop.code === "PLAN_SUM_REQUIRED" ? { part: "product", line: stop.line, field: "amount" } : { field: "products" })
  if (head.productionOrderId) {
    // Two reports of one order are posted one after another: the second sees what the first handed over.
    const [order] = (await tx.$queryRaw`SELECT "quantity"::text AS "quantity" FROM "production_orders" WHERE "organizationId" = ${orgId} AND "id" = ${head.productionOrderId} FOR UPDATE`) as { quantity: string }[]
    if (order && !anyway) {
      const left = leftOfOrder(quantity(order.quantity), (await handedOver(tx, orgId, [head.productionOrderId], id)).get(head.productionOrderId)?.quantity ?? "0")
      if (toUnits(quantity(products[0].quantity), SCALE.quantity) > toUnits(left, SCALE.quantity)) throw new ErpRefusal("ORDER_OVER", 409, { part: "product", line: 1, field: "quantity", left, ordered: quantity(order.quantity) })
    }
  }
  await nameProducts(tx, orgId, products.map((row) => row.itemId))
  const date = wallClock(head.date)
  const numberOf = (row: LineRow) => rows.filter((one) => one.part === row.part && one.lineNo <= row.lineNo).length
  const wanted = rows.map((row): StockLine => ({ legalEntityId: head.legalEntityId, itemId: row.itemId, warehouseId: head.warehouseId!, date, direction: row.part === "material" ? "out" : "in", quantity: quantity(row.quantity), lineNo: numberOf(row) }))
  const costed = rows.filter((row) => /[1-9]/.test(quantity(row.quantity))).map((row): CostedLine => ({
    itemId: row.itemId, quantity: quantity(row.quantity), amount: money(row.amount), account: head.costAccount ?? PRODUCTION_COST_ACCOUNT, costItemId: row.costItemId ?? "", made: { part: row.part, itemGroupId: row.itemGroupId ?? "", madeItemId: row.madeItemId ?? "" },
  }))
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date }, wanted, now, NO_MONEY, { document: { id, kind: PRODUCTION_KIND, legalEntityId: head.legalEntityId, date }, lines: costed })
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  return postingNo
}
async function unpostLocked(tx: Tx, orgId: string, userId: string, id: string, locked: Locked, to: "draft" | "marked", now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { date: true } })) as { date: Date }
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: locked.postingNo, date: wallClock(head.date) }, [], now)
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, postingNo, updatedAt: new Date() } })
  return postingNo
}

/** What the person said about the order, kept with it: the goods behind a material and behind the product itself (rule B-499). */
async function keepNames(tx: Tx, orgId: string, orderId: string, itemId: string | undefined, named: ProductionInput["named"]) {
  for (const one of named ?? []) await tx.productionOrderMaterial.updateMany({ where: { organizationId: orgId, orderId, id: one.materialId, productId: null }, data: { productId: one.itemId } })
  if (!itemId) return
  const order: { specId: string | null } | null = await tx.productionOrder.findFirst({ where: { organizationId: orgId, id: orderId }, select: { specId: true } })
  if (order?.specId) await tx.productionSpec.updateMany({ where: { organizationId: orgId, id: order.specId, productId: null }, data: { productId: itemId } })
}

/** `seesCost` false — the person writes without prices: the planned price stays as it stood, or is the one the program offers (rule B-498). */
export async function writeProduction(orgId: string, userId: string, input: ProductionInput & { updatedAt?: string }, id?: string, seesCost = true): Promise<ProductionCard> {
  const pressed = await pressedBefore(orgId, input.key)
  if (pressed) return readProduction(orgId, pressed.documentId)
  const stood = id ? await readProduction(orgId, id) : null
  const [entity, warehouse, accounts] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: input.legalEntityId }, select: { id: true } }) as Promise<{ id: string } | null>,
    (input.warehouseId ? prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: input.warehouseId }, select: { id: true } }) : null) as Promise<{ id: string } | null> | null,
    input.costAccount && input.costAccount !== PRODUCTION_COST_ACCOUNT ? costAccounts(orgId) : null,
  ])
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  if (stood && stood.legalEntityId !== input.legalEntityId) throw new ErpRefusal("INVALID", 400, { field: "legalEntityId" })
  if (input.warehouseId && !warehouse) throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404, { field: "warehouseId" })
  if (accounts && !accounts.some((one) => one.code === input.costAccount)) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { field: "costAccount", account: input.costAccount })
  const now = await organizationNow(orgId)
  const date = input.date ?? stood?.date ?? now
  const orderId = stood ? stood.order?.id ?? null : input.orderId ?? null
  if (orderId && !stood && !(await prisma.productionOrder.findFirst({ where: { organizationId: orgId, id: orderId, status: { not: "cancelled" } }, select: { id: true } }))) throw new ErpRefusal("PRODUCTION_ORDER_NOT_FOUND", 404, { field: "orderId" })
  const lines = await countLines(orgId, input, (itemId, index) => (seesCost ? null : plannedFor(orgId, { itemId, index, orderId, legalEntityId: input.legalEntityId, date, stood })))
  const fields = { date: asWallClock(date), warehouseId: input.warehouseId, costAccount: input.costAccount ?? stood?.costAccount ?? PRODUCTION_COST_ACCOUNT, comment: input.comment }
  const year = Number(date.slice(0, 4))
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId: string
      let state: DocumentState = "draft"
      if (!id) {
        const row: { id: string } = await tx.erpDocument.create({
          data: { organizationId: orgId, kind: PRODUCTION_KIND, legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, PRODUCTION_KIND, year), numberYear: year, authorId: userId, productionOrderId: orderId, priceMode: "on_top", ...fields }, select: { id: true },
        })
        documentId = row.id
      } else {
        const locked = await lockProduction(tx, orgId, id)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
        state = locked.state
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...fields, updatedAt: new Date() } })
        await tx.erpDocumentLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        documentId = id
      }
      if (lines.length) await tx.erpDocumentLine.createMany({ data: lineData(orgId, documentId, lines) })
      if (orderId) await keepNames(tx, orgId, orderId, lines.find((line) => line.part === "product")?.itemId, input.named)
      if (input.post || state === "posted") await keepReceipt(tx, orgId, input.key, documentId, "post", await postLocked(tx, orgId, userId, documentId, now, input.over === true))
      return documentId
    })
  } catch (error) {
    if (isPrisma(error, "P2002") && input.key) {
      const first = await pressedBefore(orgId, input.key)
      if (first) return readProduction(orgId, first.documentId)
    }
    throw error
  }
  const card = await readProduction(orgId, written)
  await logAudit(orgId, id ? "update" : "create", "erp_document_production", written, card.number, {
    ...(stood ? { oldValue: { date: stood.date, state: stood.state, products: stood.products.map((one) => `${one.itemId}:${one.quantity}`) } } : {}), newValue: { date: card.date, state: card.state, orderId, products: card.products.map((one) => `${one.itemId}:${one.quantity}`), lines: card.lines.length }, userId,
  })
  return card
}
/** The planned price nobody sees being written: of the line as it stood, or what the program offers. */
async function plannedFor(orgId: string, asked: { itemId: string; index: number; orderId: string | null; legalEntityId: string; date: string; stood: ProductionCard | null }): Promise<{ price?: string; amount?: string }> {
  const before = asked.stood?.lines.filter((line) => line.part === "product").find((line) => line.itemId === asked.itemId)
  if (before && /[1-9]/.test(before.amount)) return { price: fromUnits(toUnits(before.price, SCALE.price), SCALE.price) }
  const at = { legalEntityId: asked.legalEntityId, date: asked.date, without: asked.stood?.id ?? "" }
  const planned: PlannedPrice = asked.orderId && asked.index === 0 ? (await sourceOfOrder(orgId, asked.orderId, at)).planned : (await sourceOfItem(orgId, asked.itemId, at)).planned
  return planned.price ? { price: planned.price } : {}
}

export async function pressProduction(orgId: string, userId: string, id: string, action: "post" | "unpost" | "mark" | "unmark", key?: string): Promise<ProductionCard> {
  const pressed = await pressedBefore(orgId, key)
  if (pressed) return readProduction(orgId, pressed.documentId)
  const now = await organizationNow(orgId)
  let from = ""
  try {
    await inTransaction(async (tx: Tx) => {
      const locked = await lockProduction(tx, orgId, id)
      from = locked.state
      const state = (to: DocumentState) => tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, updatedAt: new Date() } })
      let postingNo = locked.postingNo
      if (action === "post") postingNo = await postLocked(tx, orgId, userId, id, now, locked.state === "posted")
      else if (action === "unpost" && locked.state === "posted") postingNo = await unpostLocked(tx, orgId, userId, id, locked, "draft", now)
      else if (action === "mark" && locked.state === "posted") postingNo = await unpostLocked(tx, orgId, userId, id, locked, "marked", now)
      else if (action === "mark" && locked.state === "draft") await state("marked")
      else if (action === "unmark" && locked.state === "marked") await state("draft")
      await keepReceipt(tx, orgId, key, id, action === "unmark" ? "mark" : action, postingNo)
    })
  } catch (error) {
    if (!(isPrisma(error, "P2002") && key)) throw error
  }
  const card = await readProduction(orgId, id)
  if (from && from !== card.state) await logAudit(orgId, "update", "erp_document_production", id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}

/** «Заполнить» of the table view: every product of the document by its composition as it stands today, times its quantity (rule B-493). */
export async function fillByComposition(orgId: string, products: readonly { itemId: string; quantity: string }[], at: { legalEntityId: string; date: string; without: string; orderId?: string }): Promise<{ lines: { line: CompositionLine; norm: string; madeItemId: string }[]; items: Record<string, ItemGlance> }> {
  const filled: { line: CompositionLine; norm: string; madeItemId: string }[] = []
  for (const [index, product] of products.entries()) {
    const source = at.orderId && index === 0 ? await sourceOfOrder(orgId, at.orderId, at) : await sourceOfItem(orgId, product.itemId, at)
    for (const line of source.composition) filled.push({ line, norm: normOf(line, product.quantity), madeItemId: product.itemId })
  }
  return { lines: filled, items: Object.fromEntries(await itemGlances(prisma, orgId, unique(filled.flatMap(({ line }) => [line.itemId, line.offeredId])))) }
}
