/**
 * «Цены: опт и розница» (ERP card 047g; rules B-631–B-638): the prices of a day by kind, new ones from a day, the kinds themselves, who buys at which, and what grew dearer
 * in the purchase while its price stood still. How a price is counted is in `prices.ts`.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { inTransaction } from "@/lib/erp/document-writes"
import { fromUnits, readNumber, SCALE, toUnits, type PriceMode, type VatRate } from "@/lib/erp/document-math"
import type { DocumentKind } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { linePrices } from "@/lib/erp/nomenclature-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { byRule, changedBy, fromProblem, inPriceGroup, keepShare, kindProblem, PRICE_GROUPS, PRICE_LIMITS, PRICE_STEPS, RETAIL, rose, stays, type PriceGroup, type PriceKind, type PriceRule, type PriceStep } from "@/lib/erp/prices"
import { ratesOn } from "@/lib/erp/vat-rates-on"
import { foldForSearch } from "@/lib/products/picker-groups"

type Tx = any // eslint-disable-line @typescript-eslint/no-explicit-any
const money = (value: unknown): string | null => (value === null || value === undefined ? null : fromUnits(toUnits(String(value), SCALE.price), SCALE.price))
const dayText = (date: Date) => date.toISOString().slice(0, 10)
const dayOf = (day: string) => new Date(`${day}T00:00:00.000Z`)
const stepOf = (value: unknown): PriceStep => PRICE_STEPS.find((one) => one === money(value)) ?? "0.01"
const percentOf = (value: unknown) => String(Number(String(value ?? 0)))
/** The money the books are kept in: a price of the catalog in another one is not a price of the warehouse. */
const MONEY = "AZN"

/** The mode the prices are written in: the company's «Расчёт НДС» of a new document. */
export async function pricesMode(orgId: string): Promise<PriceMode> {
  const row = (await prisma.erpAccountingParameters.findFirst({ where: { organizationId: orgId }, select: { vatCalculation: true } })) as { vatCalculation: string } | null
  return row?.vatCalculation === "in_sum" ? "in_sum" : "on_top"
}

// The kinds

interface KindRow { id: string; name: string; basis: string; percent: unknown; step: unknown }
const readKind = (row: KindRow): PriceKind => ({ id: row.id, name: row.name, basis: row.basis as PriceKind["basis"], percent: percentOf(row.percent), step: stepOf(row.step) })
/** The retail price first — it is always there —, then the company's own kinds in the order they were made. */
export async function readKinds(orgId: string, db: Tx = prisma): Promise<PriceKind[]> {
  const rows = (await db.erpPriceKind.findMany({ where: { organizationId: orgId, closedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, name: true, basis: true, percent: true, step: true } })) as KindRow[]
  const retail = rows.find((row) => row.id === RETAIL)
  return [retail ? readKind(retail) : { id: RETAIL, name: "", basis: "hand", percent: "0", step: "0.01" }, ...rows.filter((row) => row.id !== RETAIL).map(readKind)]
}
/** The retail kind gets its row with the first change: from then on it is locked while prices are written. */
async function lockKind(tx: Tx, orgId: string, userId: string, id: string): Promise<PriceKind> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  if (id === RETAIL) await tx.$executeRaw`INSERT INTO "erp_price_kinds" ("organizationId", "id", "basis", "createdById") VALUES (${orgId}, ${RETAIL}, 'hand', ${userId}) ON CONFLICT DO NOTHING`
  const [row] = (await tx.$queryRaw`SELECT "id", "name", "basis", "percent"::text AS "percent", "step"::text AS "step" FROM "erp_price_kinds" WHERE "organizationId" = ${orgId} AND "id" = ${id} AND "closedAt" IS NULL FOR UPDATE`) as KindRow[]
  if (!row) throw new ErpRefusal("PRICE_KIND_NOT_FOUND", 404)
  return readKind(row)
}

export interface KindAsked extends PriceRule { name: string }
const taken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || /erp_price_kinds_name_key/.test(error.message))
const checkKind = (asked: KindAsked) => { const problem = kindProblem(asked); if (problem) throw new ErpRefusal(problem, 400) }
/** «Новый вид цены» (rule B-631). */
export async function createKind(orgId: string, userId: string, asked: KindAsked): Promise<string> {
  checkKind(asked)
  const id = randomUUID(), data = { name: asked.name.trim(), basis: asked.basis, percent: asked.basis === "hand" ? "0" : asked.percent, step: asked.step }
  try {
    await inTransaction(async (tx: Tx) => {
      await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${orgId} FOR NO KEY UPDATE`
      const open: number = await tx.erpPriceKind.count({ where: { organizationId: orgId, closedAt: null, id: { not: RETAIL } } })
      if (open >= PRICE_LIMITS.kinds) throw new ErpRefusal("PRICE_KINDS_FULL", 409, { most: PRICE_LIMITS.kinds })
      await tx.erpPriceKind.create({ data: { organizationId: orgId, id, ...data, position: open + 1, createdById: userId } })
    })
  } catch (error) {
    if (taken(error)) throw new ErpRefusal("NAME_TAKEN", 409)
    throw error
  }
  await logAudit(orgId, "create", "erp_price_kind", id, data.name, { userId, newValue: data })
  return id
}
/** Of the retail price only the rounding is a rule; its name and its way are the program's. */
export async function updateKind(orgId: string, userId: string, id: string, asked: KindAsked): Promise<void> {
  if (id !== RETAIL) checkKind(asked)
  let before: PriceKind | null = null
  try {
    before = await inTransaction(async (tx: Tx) => {
      const was = await lockKind(tx, orgId, userId, id)
      await tx.erpPriceKind.updateMany({ where: { organizationId: orgId, id }, data: id === RETAIL ? { step: asked.step } : { name: asked.name.trim(), basis: asked.basis, percent: asked.basis === "hand" ? "0" : asked.percent, step: asked.step } })
      return was
    }) as PriceKind
  } catch (error) {
    if (taken(error)) throw new ErpRefusal("NAME_TAKEN", 409)
    throw error
  }
  await logAudit(orgId, "update", "erp_price_kind", id, before.name, { userId, oldValue: { ...before }, newValue: { ...asked } })
}
/** A kind that is over: its customers buy at the retail price again; the sales written by it stay as they are. */
export async function closeKind(orgId: string, userId: string, id: string): Promise<void> {
  if (id === RETAIL) throw new ErpRefusal("PRICE_KIND_NOT_FOUND", 404)
  const kind = (await inTransaction(async (tx: Tx) => {
    const was = await lockKind(tx, orgId, userId, id)
    await tx.erpCustomerPrice.deleteMany({ where: { organizationId: orgId, kindId: id } })
    await tx.erpPriceKind.updateMany({ where: { organizationId: orgId, id }, data: { closedAt: new Date() } })
    return was
  })) as PriceKind
  await logAudit(orgId, "delete", "erp_price_kind", id, kind.name, { userId, oldValue: { ...kind } })
}

// The prices of a day

export interface DayPrice { price: string | null; /** The item's own price of this kind, not the rule's. */ own: boolean }
interface Bases { retail: Map<string, string>; paid: Map<string, Bought>; rates: Map<string, VatRate>; mode: PriceMode; /** The catalog works the price out itself: by quantity, on request, in another money. */ offers: Set<string> }

/** The item's own prices of these kinds on a day: the latest change that has begun; a change taken back does not count. */
async function ownPrices(db: Tx, orgId: string, kindIds: readonly string[], itemIds: readonly string[], day: string): Promise<Map<string, string | null>> {
  if (!kindIds.length || !itemIds.length) return new Map()
  const rows = (await db.$queryRaw`
    SELECT DISTINCT ON (c."kindId", p."itemId") c."kindId", p."itemId", p."price"::text AS "price"
      FROM "erp_prices" p JOIN "erp_price_changes" c ON c."organizationId" = p."organizationId" AND c."id" = p."changeId"
     WHERE p."organizationId" = ${orgId} AND p."itemId" IN (${Prisma.join([...itemIds])}) AND c."kindId" IN (${Prisma.join([...kindIds])}) AND c."canceledAt" IS NULL AND c."fromOn" <= ${day}::date
     ORDER BY c."kindId", p."itemId", c."fromOn" DESC, c."createdAt" DESC`) as { kindId: string; itemId: string; price: string | null }[]
  return new Map(rows.map((row) => [`${row.kindId}|${row.itemId}`, row.price]))
}
/** Retail prices that have begun by this day and are not in the products yet: the day after tomorrow's sale is written at its own price. */
async function awaited(db: Tx, orgId: string, itemIds: readonly string[], day: string): Promise<Map<string, string>> {
  const rows = (await db.$queryRaw`
    SELECT DISTINCT ON (p."itemId") p."itemId", p."price"::text AS "price"
      FROM "erp_prices" p JOIN "erp_price_changes" c ON c."organizationId" = p."organizationId" AND c."id" = p."changeId"
     WHERE p."organizationId" = ${orgId} AND c."kindId" = ${RETAIL} AND c."appliedAt" IS NULL AND c."canceledAt" IS NULL AND c."fromOn" <= ${day}::date AND p."price" IS NOT NULL AND p."itemId" IN (${Prisma.join([...itemIds])})
     ORDER BY p."itemId", c."fromOn" DESC, c."createdAt" DESC`) as { itemId: string; price: string }[]
  return new Map(rows.map((row) => [row.itemId, row.price]))
}

interface Bought { last: string; /** The price before the last one, when it was another. */ before: string | null }
/** What a unit was bought for, without VAT: the last receipt, and the last one at another price. With no receipt — the price procurement keeps. */
async function bought(db: Tx, orgId: string, itemIds: readonly string[]): Promise<Map<string, Bought>> {
  if (!itemIds.length) return new Map()
  const ids = Prisma.join([...itemIds])
  const [rows, costs] = (await Promise.all([
    db.$queryRaw`
      WITH paid AS (
        SELECT l."itemId", round((l."total" - CASE WHEN d."vatInCost" THEN 0 ELSE round(l."vat", 2) END) / l."quantity", 2) AS "price", row_number() OVER (PARTITION BY l."itemId" ORDER BY d."date" DESC, d."number" DESC, l."lineNo" DESC) AS "turn"
          FROM "erp_document_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId"
         WHERE l."organizationId" = ${orgId} AND l."itemId" IN (${ids}) AND l."quantity" > 0 AND l."total" > 0 AND d."kind" = 'receipt' AND d."state" = 'posted'
      )
      SELECT now."itemId", now."price"::text AS "last", (SELECT b."price"::text FROM paid b WHERE b."itemId" = now."itemId" AND b."price" <> now."price" ORDER BY b."turn" LIMIT 1) AS "before"
        FROM paid now WHERE now."turn" = 1`,
    db.productCost.findMany({ where: { organizationId: orgId, productId: { in: [...itemIds] }, purchasePrice: { gt: 0 }, currency: MONEY }, select: { productId: true, purchasePrice: true } }),
  ])) as [{ itemId: string; last: string; before: string | null }[], { productId: string; purchasePrice: unknown }[]]
  return new Map([...costs.map((one) => [one.productId, { last: money(one.purchasePrice)!, before: null }] as const), ...rows.map((row) => [row.itemId, { last: row.last, before: row.before }] as const)])
}

async function basesOf(db: Tx, orgId: string, itemIds: readonly string[], day: string, needs: { purchase: boolean }): Promise<Bases> {
  const [products, later, paid, rates, mode] = await Promise.all([
    db.product.findMany({ where: { organizationId: orgId, id: { in: [...itemIds] } }, select: { id: true, price: true, currency: true, priceMode: true } }) as Promise<{ id: string; price: number; currency: string; priceMode: string }[]>,
    awaited(db, orgId, itemIds, day), needs.purchase ? bought(db, orgId, itemIds) : new Map<string, Bought>(), needs.purchase ? ratesOn(orgId, [...itemIds], day) : new Map<string, VatRate>(), pricesMode(orgId),
  ])
  const offers = new Set(products.filter((one) => one.priceMode !== "fixed" || one.currency !== MONEY).map((one) => one.id))
  return {
    offers, mode, rates, paid,
    retail: new Map(products.filter((one) => !offers.has(one.id)).flatMap((one) => { const now = later.get(one.id) ?? money(one.price); return now && toUnits(now, SCALE.price) > 0n ? [[one.id, now] as const] : [] })),
  }
}
const ofKind = (kind: PriceKind, itemId: string, own: ReadonlyMap<string, string | null>, bases: Bases): DayPrice => {
  if (kind.id === RETAIL) return { price: bases.retail.get(itemId) ?? null, own: true }
  const mine = own.get(`${kind.id}|${itemId}`)
  return mine ? { price: money(mine), own: true } : { price: byRule(kind, { retail: bases.retail.get(itemId) ?? null, purchase: bases.paid.get(itemId)?.last ?? null, rate: bases.rates.get(itemId) ?? null, mode: bases.mode }), own: false }
}

/** At which kind this customer buys (rule B-634); nobody named, or a kind that is over, — the retail price. */
export async function kindOfCustomer(orgId: string, counterpartyId: string | null | undefined): Promise<string> {
  if (!counterpartyId) return RETAIL
  const row = (await prisma.erpCustomerPrice.findFirst({ where: { organizationId: orgId, counterpartyId }, select: { kindId: true } })) as { kindId: string } | null
  return row?.kindId ?? RETAIL
}
/**
 * The price a line of a sale takes (rules B-205, B-634): of the customer's kind on the day of the document; where that kind has none for an item — the retail one.
 * An item whose price the catalog works out itself is left out, and the person writes it.
 */
export async function salePrices(orgId: string, itemIds: readonly string[], asked: { counterpartyId?: string | null; kindId?: string; day?: string }): Promise<Map<string, string>> {
  if (!itemIds.length) return new Map()
  const day = asked.day ?? (await organizationNow(orgId)).slice(0, 10)
  const wanted = asked.kindId ?? (await kindOfCustomer(orgId, asked.counterpartyId))
  const kind = wanted === RETAIL ? null : (await readKinds(orgId)).find((one) => one.id === wanted) ?? null
  const bases = await basesOf(prisma, orgId, itemIds, day, { purchase: kind?.basis === "purchase" })
  if (!kind) return bases.retail
  const own = await ownPrices(prisma, orgId, [kind.id], itemIds, day)
  return new Map(itemIds.flatMap((id) => { const price = ofKind(kind, id, own, bases).price ?? bases.retail.get(id); return price ? [[id, price] as const] : [] }))
}

/** The price a new line of a document takes (rule B-205): of a sale — the customer's, of the others — what the item's card keeps. */
export const pricesFor = (orgId: string, kind: DocumentKind, itemIds: string[], sees: boolean, who: { counterpartyId?: string | null; kindId?: string; day?: string; legalEntityId?: string }): Promise<Map<string, string>> =>
  kind === "sale" ? (sees ? salePrices(orgId, itemIds, who) : Promise.resolve(new Map())) : linePrices(orgId, kind, itemIds, sees, who.legalEntityId ?? "")

// «Цены»: the list

export interface PriceRow {
  id: string; name: string; unit: string; price: string | null; own: boolean; /** The catalog works it out: it is not changed here. */ byOffer: boolean; rate: VatRate | null
  /** Without VAT; null — never bought, or this person does not see it. */ purchase: string | null; before: string | null; stays: string | null
  /** A price written ahead. */ next: { price: string | null; from: string } | null
}
export interface PriceList {
  rows: PriceRow[]; more: boolean; counts: Record<PriceGroup, number>; kinds: (PriceKind & { customers: number })[]; kindId: string; mode: PriceMode; today: string
  /** Changes that have not begun: they can be taken back. */ ahead: { id: string; kindId: string; from: string; count: number }[]
}
export const PRICES_PAGE = 60
const LISTED = 10_000

interface Item { id: string; name: string; unit: string | null; sku: string | null; folderId: string | null }
/** What has a price of sale: goods, products and services of the books, and what the catalog sells already; materials without one are not asked about. */
const soldItems = (db: Tx, orgId: string): Promise<Item[]> => db.product.findMany({
  where: { organizationId: orgId, isActive: true, OR: [{ erpKind: { in: ["goods", "product", "services"] } }, { price: { gt: 0 } }] }, orderBy: [{ name: "asc" }, { id: "asc" }], take: LISTED,
  select: { id: true, name: true, unit: true, sku: true, folderId: true },
})
/** What was new in the purchase when the price was last looked at; without a look — the purchase before the last. */
async function newsOf(db: Tx, orgId: string, paid: ReadonlyMap<string, Bought>): Promise<Map<string, string>> {
  if (!paid.size) return new Map()
  const looks = new Map(((await db.erpPriceLook.findMany({ where: { organizationId: orgId, itemId: { in: [...paid.keys()] } }, select: { itemId: true, purchase: true } })) as { itemId: string; purchase: unknown }[]).map((one) => [one.itemId, money(one.purchase)]))
  return new Map([...paid].flatMap(([id, one]) => { const before = looks.get(id) ?? one.before; return before && rose(before, one.last) ? [[id, before] as const] : [] }))
}
async function rowsOf(db: Tx, orgId: string, kind: PriceKind, items: readonly Item[], today: string, seesCost: boolean): Promise<{ rows: PriceRow[]; mode: PriceMode }> {
  const ids = items.map((one) => one.id)
  if (!ids.length) return { rows: [], mode: await pricesMode(orgId) }
  const [bases, own, ahead] = await Promise.all([
    basesOf(db, orgId, ids, today, { purchase: true }), ownPrices(db, orgId, [kind.id], ids, today),
    db.$queryRaw`
      SELECT DISTINCT ON (p."itemId") p."itemId", p."price"::text AS "price", to_char(c."fromOn", 'YYYY-MM-DD') AS "from"
        FROM "erp_prices" p JOIN "erp_price_changes" c ON c."organizationId" = p."organizationId" AND c."id" = p."changeId"
       WHERE p."organizationId" = ${orgId} AND c."kindId" = ${kind.id} AND c."canceledAt" IS NULL AND c."fromOn" > ${today}::date ORDER BY p."itemId", c."fromOn", c."createdAt" DESC` as Promise<{ itemId: string; price: string | null; from: string }[]>,
  ])
  const paid = seesCost ? bases.paid : new Map<string, Bought>()
  const news = kind.id === RETAIL ? await newsOf(db, orgId, paid) : new Map<string, string>(), next = new Map(ahead.map((one) => [one.itemId, { price: one.price, from: one.from }]))
  return { mode: bases.mode, rows: items.map((item) => {
    const { price, own: mine } = ofKind(kind, item.id, own, bases), purchase = paid.get(item.id)?.last ?? null, rate = bases.rates.get(item.id) ?? null
    return { id: item.id, name: item.name, unit: item.unit ?? "", price, own: mine, byOffer: bases.offers.has(item.id), rate, purchase, before: price ? news.get(item.id) ?? null : null, stays: stays(price, purchase, rate, bases.mode), next: next.get(item.id) ?? null }
  }) }
}

/** «Цены» (rules B-631, B-635, B-636): the prices of one kind today, with what stays of each and what grew dearer. */
export async function readPriceList(orgId: string, asked: { kindId?: string; group?: PriceGroup; search?: string; skip?: number }, seesCost: boolean): Promise<PriceList> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const kinds = await readKinds(orgId), kind = kinds.find((one) => one.id === (asked.kindId || RETAIL))
  if (!kind) throw new ErpRefusal("PRICE_KIND_NOT_FOUND", 404)
  const [items, customers, ahead] = await Promise.all([
    soldItems(prisma, orgId),
    prisma.erpCustomerPrice.groupBy({ by: ["kindId"], where: { organizationId: orgId }, _count: { _all: true } }) as unknown as Promise<{ kindId: string; _count: { _all: number } }[]>,
    prisma.$queryRaw`
      SELECT c."id", c."kindId", to_char(c."fromOn", 'YYYY-MM-DD') AS "from", (SELECT count(*)::int FROM "erp_prices" p WHERE p."organizationId" = c."organizationId" AND p."changeId" = c."id") AS "count"
        FROM "erp_price_changes" c WHERE c."organizationId" = ${orgId} AND c."canceledAt" IS NULL AND c."fromOn" > ${today}::date ORDER BY c."fromOn", c."createdAt" LIMIT 20` as Promise<PriceList["ahead"]>,
  ])
  const { rows, mode } = await rowsOf(prisma, orgId, kind, items, today, seesCost)
  const words = foldForSearch(asked.search ?? ""), codes = new Map(items.map((one) => [one.id, foldForSearch(one.sku ?? "")]))
  const found = rows.filter((row) => !words || foldForSearch(row.name).includes(words) || codes.get(row.id)!.includes(words))
  const group = asked.group ?? "all", shown = found.filter((row) => inPriceGroup(row, group)), skip = asked.skip ?? 0
  const buys = new Map(customers.map((one) => [one.kindId, one._count._all]))
  return {
    rows: shown.slice(skip, skip + PRICES_PAGE), more: shown.length > skip + PRICES_PAGE, counts: Object.fromEntries(PRICE_GROUPS.map((one) => [one, rows.filter((row) => inPriceGroup(row, one)).length])) as Record<PriceGroup, number>,
    kinds: kinds.map((one) => ({ ...one, customers: buys.get(one.id) ?? 0 })), kindId: kind.id, mode, today, ahead,
  }
}

/** The whole list of a kind for a printed sheet: what has a price today. */
export async function printedPrices(orgId: string, kindId?: string): Promise<{ kind: string; day: string; mode: PriceMode; rows: { name: string; unit: string; price: string }[] }> {
  const day = (await organizationNow(orgId)).slice(0, 10), kind = (await readKinds(orgId)).find((one) => one.id === (kindId || RETAIL))
  if (!kind) throw new ErpRefusal("PRICE_KIND_NOT_FOUND", 404)
  const { rows, mode } = await rowsOf(prisma, orgId, kind, await soldItems(prisma, orgId), day, false)
  return { kind: kind.name, day, mode, rows: rows.flatMap(({ name, unit, price }) => (price ? [{ name, unit, price }] : [])) }
}

// New prices

export interface NewPrice { itemId: string; price: string | null }
/** Which goods a change is of: all of them, a folder of «Номенклатура», what came by a receipt, or those named. */
export type ChangeOf = { what: "all" } | { what: "folder"; folderId: string } | { what: "receipt"; documentId: string } | { what: "items"; itemIds: string[] }
async function itemsOfChange(db: Tx, orgId: string, of: ChangeOf): Promise<Item[]> {
  const all = await soldItems(db, orgId)
  if (of.what === "all") return all
  if (of.what === "items") { const named = new Set(of.itemIds); return all.filter((one) => named.has(one.id)) }
  if (of.what === "receipt") {
    const lines = (await db.$queryRaw`SELECT DISTINCT l."itemId" FROM "erp_document_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId" WHERE l."organizationId" = ${orgId} AND l."documentId" = ${of.documentId} AND d."kind" = 'receipt'`) as { itemId: string }[]
    const came = new Set(lines.map((one) => one.itemId))
    return all.filter((one) => came.has(one.id))
  }
  // The folder with all the folders inside it.
  const folders: { id: string; parentId: string | null }[] = await db.erpItemFolder.findMany({ where: { organizationId: orgId }, select: { id: true, parentId: true } })
  const inside = new Set([of.folderId])
  for (let grew = true; grew;) { grew = false; for (const one of folders) if (one.parentId && inside.has(one.parentId) && !inside.has(one.id)) { inside.add(one.id); grew = true } }
  return all.filter((one) => one.folderId && inside.has(one.folderId))
}

export interface ChangeRow { id: string; name: string; unit: string; was: string; price: string; purchase: string | null; stays: string | null }
/** «Вот что выйдет» (rule B-633): every price before and after, counted here — and the same rows are what the press writes. */
export async function previewChange(orgId: string, asked: { kindId: string; of: ChangeOf; percent: string; step: PriceStep }, seesCost: boolean): Promise<ChangeRow[]> {
  const today = (await organizationNow(orgId)).slice(0, 10), kind = (await readKinds(orgId)).find((one) => one.id === asked.kindId)
  if (!kind) throw new ErpRefusal("PRICE_KIND_NOT_FOUND", 404)
  const { rows, mode } = await rowsOf(prisma, orgId, kind, await itemsOfChange(prisma, orgId, asked.of), today, seesCost)
  const rates = await ratesOn(orgId, rows.map((row) => row.id), today)
  return rows.flatMap((row) => {
    if (row.byOffer || !row.price) return []
    const price = changedBy(row.price, asked.percent, asked.step)
    return price === row.price ? [] : [{ id: row.id, name: row.name, unit: row.unit, was: row.price, price, purchase: row.purchase, stays: stays(price, row.purchase, rates.get(row.id) ?? null, mode) }]
  }).slice(0, PRICE_LIMITS.items)
}

export interface Written { id: string; count: number; from: string; /** They count already. */ now: boolean; itemIds: string[] }
/** «Поставить новые цены» (rule B-632): from today they count at once — a retail one is the product's own —, from a later day on its own day. */
export async function setPrices(orgId: string, userId: string, asked: { kindId: string; from: string; prices: readonly NewPrice[] }): Promise<Written> {
  const today = (await organizationNow(orgId)).slice(0, 10), problem = fromProblem(today, asked.from)
  if (problem) throw new ErpRefusal(problem, 400)
  const ids = [...new Set(asked.prices.map((one) => one.itemId))]
  if (ids.length !== asked.prices.length) throw new ErpRefusal("INVALID", 400)
  const id = randomUUID(), now = asked.from === today
  const written = (await inTransaction(async (tx: Tx) => {
    const kind = await lockKind(tx, orgId, userId, asked.kindId)
    if (kind.id === RETAIL && asked.prices.some((one) => one.price === null)) throw new ErpRefusal("INVALID", 400)
    const [bases, own] = [await basesOf(tx, orgId, ids, asked.from, { purchase: true }), await ownPrices(tx, orgId, [kind.id], ids, asked.from)]
    const known: { id: string; name: string }[] = await tx.product.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true } })
    if (known.length !== ids.length) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
    const offered = kind.id === RETAIL ? known.find((one) => bases.offers.has(one.id)) : undefined
    if (offered) throw new ErpRefusal("PRICE_BY_OFFER", 409, { name: offered.name })
    const rows = asked.prices.map((one) => ({ ...one, price: money(one.price), stood: ofKind(kind, one.itemId, own, bases) })).filter((one) => (one.price === null ? one.stood.own : one.price !== one.stood.price || !one.stood.own))
    if (!rows.length) throw new ErpRefusal("PRICES_SAME", 409)
    await tx.erpPriceChange.create({ data: { organizationId: orgId, id, kindId: kind.id, fromOn: dayOf(asked.from), authorId: userId, appliedAt: kind.id === RETAIL && now ? new Date() : null } })
    await tx.erpPrice.createMany({ data: rows.map((one) => ({ organizationId: orgId, changeId: id, itemId: one.itemId, price: one.price, was: one.stood.price })) })
    if (kind.id === RETAIL) {
      if (now) await writeRetail(tx, orgId, id)
      await look(tx, orgId, userId, rows.map((one) => one.itemId))
    }
    return { kind, itemIds: rows.map((one) => one.itemId) }
  })) as { kind: PriceKind; itemIds: string[] }
  await logAudit(orgId, "create", "erp_price_change", id, written.kind.name, { userId, newValue: { kindId: written.kind.id, from: asked.from, count: written.itemIds.length } })
  return { id, count: written.itemIds.length, from: asked.from, now, itemIds: written.itemIds }
}
/** The prices of a change become the products' own; a product the catalog has begun to price itself keeps its own way. */
const writeRetail = (tx: Tx, orgId: string, changeId: string) => tx.$executeRaw`
  UPDATE "products" q SET "price" = p."price"::double precision, "updatedAt" = CURRENT_TIMESTAMP
    FROM "erp_prices" p WHERE p."organizationId" = ${orgId} AND p."changeId" = ${changeId} AND p."price" IS NOT NULL AND q."organizationId" = p."organizationId" AND q."id" = p."itemId" AND q."priceMode" = 'fixed' AND q."currency" = ${MONEY}`
/** The purchase these prices were looked at with: from now on only a dearer one is news. */
async function look(tx: Tx, orgId: string, userId: string, itemIds: readonly string[]): Promise<number> {
  const paid = [...(await bought(tx, orgId, itemIds))]
  if (paid.length) await tx.$executeRaw`
    INSERT INTO "erp_price_looks" ("organizationId", "itemId", "purchase", "lookedById") VALUES ${Prisma.join(paid.map(([itemId, { last }]) => Prisma.sql`(${orgId}, ${itemId}, ${last}::numeric, ${userId})`))}
    ON CONFLICT ("organizationId", "itemId") DO UPDATE SET "purchase" = EXCLUDED."purchase", "lookedAt" = CURRENT_TIMESTAMP, "lookedById" = EXCLUDED."lookedById"`
  return paid.length
}
/** «Оставить» (rule B-635): the goods are dearer, and their price stays on purpose. */
export async function keepPrices(orgId: string, userId: string, itemIds: readonly string[]): Promise<number> {
  return (await inTransaction((tx: Tx) => look(tx, orgId, userId, itemIds))) as number
}
/** A change that has not begun is taken back; one that counts already is corrected by a new one. */
export async function cancelChange(orgId: string, userId: string, id: string): Promise<void> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const { count } = await prisma.erpPriceChange.updateMany({ where: { organizationId: orgId, id, canceledAt: null, appliedAt: null, fromOn: { gt: dayOf(today) } }, data: { canceledAt: new Date(), canceledById: userId } })
  if (!count) throw new ErpRefusal("PRICE_CHANGE_BEGUN", 409)
  await logAudit(orgId, "update", "erp_price_change", id, "", { userId, newValue: { canceled: true } })
}
/** Retail prices whose day has come become the products' own, the earlier change first. The number of changes. */
export async function applyDuePrices(orgId: string, today: string): Promise<number> {
  return (await inTransaction(async (tx: Tx) => {
    const due: { id: string }[] = await tx.erpPriceChange.findMany({ where: { organizationId: orgId, kindId: RETAIL, appliedAt: null, canceledAt: null, fromOn: { lte: dayOf(today) } }, orderBy: [{ fromOn: "asc" }, { createdAt: "asc" }], select: { id: true } })
    let done = 0
    for (const { id } of due) {
      // Two ticks at once: the second finds it applied.
      const { count } = await tx.erpPriceChange.updateMany({ where: { organizationId: orgId, id, appliedAt: null, canceledAt: null }, data: { appliedAt: new Date() } })
      if (count) { await writeRetail(tx, orgId, id); done += 1 }
    }
    return done
  })) as number
}

// «Подорожало»

export interface DearerRow { id: string; name: string; unit: string; price: string; before: string; purchase: string; stoodStays: string | null; stays: string | null; offer: string; rate: VatRate | null }
/** What was bought dearer while its price stood still (rule B-635), the biggest loss of a unit first, with the price that leaves the same share. */
export async function readDearer(orgId: string): Promise<{ rows: DearerRow[]; mode: PriceMode; step: PriceStep; today: string }> {
  const today = (await organizationNow(orgId)).slice(0, 10), [kind] = await readKinds(orgId)
  const { rows, mode } = await rowsOf(prisma, orgId, kind, await soldItems(prisma, orgId), today, true)
  const dear = rows.filter((row) => row.before && row.price && row.purchase && !row.byOffer), rates = await ratesOn(orgId, dear.map((row) => row.id), today)
  const grew = (row: PriceRow) => toUnits(row.purchase!, SCALE.price) * 1000n / toUnits(row.before!, SCALE.price)
  return { mode, step: kind.step, today, rows: dear.sort((a, b) => (grew(a) < grew(b) ? 1 : grew(a) > grew(b) ? -1 : 0)).slice(0, PRICES_PAGE).map((row) => {
    const rate = rates.get(row.id) ?? null
    return { id: row.id, name: row.name, unit: row.unit, price: row.price!, before: row.before!, purchase: row.purchase!, stoodStays: stays(row.price, row.before, rate, mode), stays: row.stays, offer: keepShare(row.price!, row.before!, row.purchase!, kind.step), rate }
  }) }
}

// One item

export interface PriceStory {
  id: string; name: string; unit: string; byOffer: boolean; mode: PriceMode; today: string; rate: VatRate | null; purchase: string | null; stays: string | null
  kinds: (PriceKind & DayPrice & { stays: string | null })[]
  /** The retail price through time and what the goods were bought for, the earliest first. */ sold: { from: string; price: string }[]; paid: { from: string; price: string }[]
}
/** «Как менялась цена?» (rule B-638): the last year of an item, and what each kind of price is today. */
export async function readPriceStory(orgId: string, itemId: string, seesCost: boolean): Promise<PriceStory> {
  const today = (await organizationNow(orgId)).slice(0, 10), since = dayText(new Date(dayOf(today).getTime() - 365 * 86_400_000))
  const item = (await prisma.product.findFirst({ where: { organizationId: orgId, id: itemId }, select: { id: true, name: true, unit: true, sku: true, folderId: true } })) as Item | null
  if (!item) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  const kinds = await readKinds(orgId)
  const [bases, own, changes, receipts] = await Promise.all([
    basesOf(prisma, orgId, [itemId], today, { purchase: true }), ownPrices(prisma, orgId, kinds.map((one) => one.id), [itemId], today),
    prisma.$queryRaw`
      SELECT to_char(c."fromOn", 'YYYY-MM-DD') AS "from", p."price"::text AS "price", p."was"::text AS "was" FROM "erp_prices" p JOIN "erp_price_changes" c ON c."organizationId" = p."organizationId" AND c."id" = p."changeId"
       WHERE p."organizationId" = ${orgId} AND p."itemId" = ${itemId} AND c."kindId" = ${RETAIL} AND c."canceledAt" IS NULL AND c."fromOn" <= ${today}::date ORDER BY c."fromOn", c."createdAt"` as Promise<{ from: string; price: string; was: string | null }[]>,
    seesCost ? prisma.$queryRaw`
      SELECT to_char(d."date", 'YYYY-MM-DD') AS "from", round((l."total" - CASE WHEN d."vatInCost" THEN 0 ELSE round(l."vat", 2) END) / l."quantity", 2)::text AS "price" FROM "erp_document_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId"
       WHERE l."organizationId" = ${orgId} AND l."itemId" = ${itemId} AND l."quantity" > 0 AND l."total" > 0 AND d."kind" = 'receipt' AND d."state" = 'posted' ORDER BY d."date", d."number", l."lineNo"` as Promise<{ from: string; price: string }[]> : [],
  ])
  const purchase = seesCost ? bases.paid.get(itemId)?.last ?? null : null, rate = bases.rates.get(itemId) ?? null
  const now = bases.retail.get(itemId) ?? null, known = changes.map(({ from, price }) => ({ from, price }))
  // A price that was there before the first change, and one written on the product's own card since the last.
  const sold = [...(changes[0]?.was ? [{ from: since, price: changes[0].was }] : []), ...known, ...(now && known.at(-1)?.price !== now ? [{ from: known.length ? today : since, price: now }] : [])]
  return {
    id: item.id, name: item.name, unit: item.unit ?? "", byOffer: bases.offers.has(itemId), mode: bases.mode, today, rate, purchase, stays: stays(now, purchase, rate, bases.mode),
    kinds: kinds.map((kind) => { const one = ofKind(kind, itemId, own, bases); return { ...kind, ...one, stays: stays(one.price, purchase, rate, bases.mode) } }), sold: steps(sold, since), paid: steps(receipts, since),
  }
}
/** Only the days a price became another; what stood before the year begins it. */
function steps(all: readonly { from: string; price: string }[], since: string): { from: string; price: string }[] {
  const out: { from: string; price: string }[] = []
  for (const one of all) {
    const from = one.from < since ? since : one.from
    if (out.at(-1)?.from === from) out.pop()
    if (out.at(-1)?.price !== one.price) out.push({ from, price: one.price })
  }
  return out
}

// Who buys at which kind

export interface KindCustomer { id: string; name: string; lastSale: string | null }
export async function customersOfKind(orgId: string, kindId: string): Promise<KindCustomer[]> {
  return (await prisma.$queryRaw`
    SELECT c."id", c."name", (SELECT to_char(max(d."date"), 'YYYY-MM-DD') FROM "erp_documents" d WHERE d."organizationId" = ${orgId} AND d."kind" = 'sale' AND d."state" = 'posted' AND d."counterpartyId" = c."id") AS "lastSale"
      FROM "erp_customer_prices" p JOIN "companies" c ON c."organizationId" = p."organizationId" AND c."id" = p."counterpartyId"
     WHERE p."organizationId" = ${orgId} AND p."kindId" = ${kindId} ORDER BY lower(c."name"), c."id"`) as KindCustomer[]
}
/** A customer buys at one kind: named anew, the former one goes. The retail price is no row. */
export async function setCustomerKind(orgId: string, userId: string, counterpartyId: string, kindId: string): Promise<void> {
  const company = (await prisma.company.findFirst({ where: { organizationId: orgId, id: counterpartyId }, select: { name: true } })) as { name: string } | null
  if (!company) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404)
  const before = await kindOfCustomer(orgId, counterpartyId)
  await inTransaction(async (tx: Tx) => {
    if (kindId === RETAIL) return tx.erpCustomerPrice.deleteMany({ where: { organizationId: orgId, counterpartyId } })
    await lockKind(tx, orgId, userId, kindId)
    const data = { kindId, sinceAt: new Date(), authorId: userId }
    return tx.erpCustomerPrice.upsert({ where: { organizationId_counterpartyId: { organizationId: orgId, counterpartyId } }, create: { organizationId: orgId, counterpartyId, ...data }, update: data })
  })
  if (before !== kindId) await logAudit(orgId, "update", "erp_customer_price", counterpartyId, company.name, { userId, oldValue: { kindId: before }, newValue: { kindId } })
}

// «Не продавать дешевле закупки»

export async function guardsLoss(orgId: string): Promise<boolean> {
  return Boolean(((await prisma.erpPostingSettings.findFirst({ where: { organizationId: orgId }, select: { guardLoss: true } })) as { guardLoss: boolean } | null)?.guardLoss)
}
export async function setLossGuard(orgId: string, userId: string, on: boolean): Promise<boolean> {
  const before = await guardsLoss(orgId), data = { guardLoss: on, updatedById: userId }
  await prisma.erpPostingSettings.upsert({ where: { organizationId: orgId }, create: { organizationId: orgId, ...data }, update: data })
  if (before !== on) await logAudit(orgId, "update", "erp_price_settings", orgId, "", { userId, oldValue: { guardLoss: before }, newValue: { guardLoss: on } })
  return on
}
/** The lines of a sale below what the goods were bought for (rule B-637), by their number. */
export async function linesAtLoss(orgId: string, lines: readonly { itemId: string; price?: string | number; vatRate?: VatRate }[], mode: PriceMode): Promise<number[]> {
  const paid = await bought(prisma, orgId, [...new Set(lines.map((one) => one.itemId).filter(Boolean))])
  return lines.flatMap((one, index) => { const left = stays(money(readNumber(String(one.price ?? ""))), paid.get(one.itemId)?.last ?? null, one.vatRate ?? null, mode); return left !== null && toUnits(left, SCALE.price) < 0n ? [index + 1] : [] })
}
/** What the goods of a sale were bought for, for whoever sees it: a price below is told at its line. */
export const purchasesOf = async (orgId: string, itemIds: readonly string[]): Promise<Record<string, string>> => Object.fromEntries([...(await bought(prisma, orgId, itemIds))].map(([id, one]) => [id, one.last]))
