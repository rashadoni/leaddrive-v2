/**
 * What a posting costs (ERP card 025; rules B-112, B-404, B-414, B-423, B-485, B-501a, A-19a, A-25): a document that
 * brings goods makes a batch of its own, one that takes them asks the batches left at its own moment, the earlier first.
 * The cost is one for the organization: the warehouse is not asked. A document entered with an earlier day does not
 * change the ones after it — they are counted again when they are posted again (note 31).
 */
import { Prisma } from "@prisma/client"
import { carriesCost, takeFromLayers, type Layer } from "@/lib/erp/cost-layers"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import type { DocumentKind } from "@/lib/erp/documents"
import { NO_MONEY, type FactKind, type MoneyLines, type ValueLine } from "@/lib/erp/money-books"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
type Cost = Pick<MoneyLines, "facts" | "value">
const NO_COST: Cost = { facts: NO_MONEY.facts, value: NO_MONEY.value }
const quantityOf = (units: bigint) => fromUnits(units, SCALE.quantity)
const moneyOf = (units: bigint) => fromUnits(units, SCALE.money)

/** «Учёт себестоимости товаров ведётся с» (rule B-112): the first day; null — the documents carry quantities only. */
export async function readCostFrom(db: Tx, orgId: string): Promise<string | null> {
  const [row] = (await db.$queryRaw`SELECT to_char("costFrom", 'YYYY-MM-DD') AS "from" FROM "erp_posting_settings" WHERE "organizationId" = ${orgId}`) as { from: string | null }[]
  return row?.from ?? null
}
/** What is left of the batches of these goods at a moment, the earlier batch first, without the document that asks. */
export async function layersAt(tx: Tx, orgId: string, at: { legalEntityId: string; date: string; without: string }, itemIds: readonly string[]): Promise<Map<string, Layer[]>> {
  const layers = new Map<string, Layer[]>()
  if (!itemIds.length) return layers
  const items = Prisma.join([...itemIds])
  const back = (what: string) => Prisma.raw(`CASE e."direction" WHEN 'in' THEN -e."${what}" ELSE e."${what}" END`)
  // Counted back from the total: a document of today reads what is left, not the whole book.
  const rows = (await tx.$queryRaw`
    SELECT l."itemId", l."layerId", SUM(l."quantity")::text AS "quantity", SUM(l."amount")::text AS "amount"
      FROM (
        SELECT "itemId", "layerId", "quantity", "amount" FROM "wh_value_balances"
         WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${at.legalEntityId} AND "itemId" IN (${items}) AND ("quantity" <> 0 OR "amount" <> 0)
        UNION ALL
        SELECT e."itemId", e."layerId", ${back("quantity")}, ${back("amount")} FROM "wh_value_entries" e
         WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${at.legalEntityId} AND e."itemId" IN (${items}) AND e."date" > ${at.date}::timestamp
        UNION ALL
        SELECT e."itemId", e."layerId", ${back("quantity")}, ${back("amount")} FROM "wh_value_entries" e
         WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${at.legalEntityId} AND e."itemId" IN (${items}) AND e."date" <= ${at.date}::timestamp AND e."documentId" = ${at.without}
      ) l
      JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = l."layerId"
     GROUP BY l."itemId", l."layerId", d."date", d."number"
    HAVING SUM(l."quantity") > 0
     ORDER BY d."date", d."number", l."layerId"`) as { itemId: string; layerId: string; quantity: string; amount: string }[]
  for (const row of rows) {
    const one = { layerId: row.layerId, quantity: toUnits(row.quantity, SCALE.quantity), amount: toUnits(row.amount, SCALE.money) }
    const list = layers.get(row.itemId)
    if (list) list.push(one)
    else layers.set(row.itemId, [one])
  }
  return layers
}

/** The last purchase of these goods, without VAT: a sum and the quantity it was paid for. */
async function lastPurchases(tx: Tx, orgId: string, legalEntityId: string, itemIds: readonly string[]): Promise<Map<string, { quantity: bigint; amount: bigint }>> {
  if (!itemIds.length) return new Map()
  const rows = (await tx.$queryRaw`
    SELECT DISTINCT ON (l."itemId") l."itemId", l."quantity"::text AS "quantity", (l."total" - round(l."vat", 2))::text AS "amount"
      FROM "erp_document_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId"
     WHERE l."organizationId" = ${orgId} AND l."itemId" IN (${Prisma.join([...itemIds])}) AND l."quantity" > 0 AND l."total" > 0
       AND d."kind" = 'receipt' AND d."state" = 'posted' AND (${legalEntityId} = '' OR d."legalEntityId" = ${legalEntityId})
     ORDER BY l."itemId", d."date" DESC, d."number" DESC, l."lineNo" DESC`) as { itemId: string; quantity: string; amount: string }[]
  return new Map(rows.map((row) => [row.itemId, { quantity: toUnits(row.quantity, SCALE.quantity), amount: toUnits(row.amount, SCALE.money) }]))
}

/** «Цена последней покупки», without VAT, by item: what is offered where a price is asked for and no paper says it. */
export async function lastPrices(db: Tx, orgId: string, legalEntityId: string, itemIds: readonly string[]): Promise<Map<string, string>> {
  const last = await lastPurchases(db, orgId, legalEntityId, itemIds)
  // Kopecks a thousandth of a unit → a price with two places.
  return new Map([...last].map(([itemId, { quantity, amount }]) => [itemId, fromUnits((2n * amount * 1000n + quantity) / (2n * quantity), SCALE.price)]))
}

/** The goods of a document: how many of each, and — for one that brings them — the sum without VAT written in it. */
export interface CostedLine { itemId: string; quantity: string; amount: string }
export interface CostedDocument { id: string; kind: DocumentKind; legalEntityId: string; date: string }
/** Which fact the cost is (rules B-414, B-423); the others give theirs with their entries (card 026). */
const COST_FACT: Partial<Record<DocumentKind, FactKind>> = { sale: "sale.cost", transfer: "transfer.goods" }
const BRINGS: readonly DocumentKind[] = ["receipt", "surplus", "opening"]

/** What the document writes to the book of value and to the facts. The caller holds the goods' locks (posting-store.ts). */
export async function costOf(tx: Tx, orgId: string, document: CostedDocument, lines: readonly CostedLine[]): Promise<Cost> {
  if (!carriesCost(await readCostFrom(tx, orgId), document.kind, document.date)) return NO_COST
  const { legalEntityId, date } = document
  const goods = new Map<string, { quantity: bigint; amount: bigint }>()
  for (const line of lines) {
    const one = goods.get(line.itemId) ?? { quantity: 0n, amount: 0n }
    goods.set(line.itemId, { quantity: one.quantity + toUnits(line.quantity, SCALE.quantity), amount: one.amount + toUnits(line.amount, SCALE.money) })
  }
  const line = (itemId: string, layerId: string, direction: ValueLine["direction"], quantity: bigint, amount: bigint): ValueLine =>
    ({ legalEntityId, itemId, layerId, date, direction, quantity: quantityOf(quantity), amount: moneyOf(amount) })

  if (BRINGS.includes(document.kind)) {
    // «По цене последнего прихода» (rule B-485): only an opening stock without a sum, and only until the organization works for real.
    const unpriced = document.kind === "opening" && await isTrial(tx, orgId, legalEntityId) ? [...goods].filter(([, one]) => one.amount === 0n).map(([itemId]) => itemId) : []
    const last = await lastPurchases(tx, orgId, legalEntityId, unpriced)
    return {
      facts: [],
      value: [...goods].map(([itemId, one]) => {
        const price = last.get(itemId)
        const amount = one.amount === 0n && price ? (2n * price.amount * one.quantity + price.quantity) / (2n * price.quantity) : one.amount
        return line(itemId, document.id, "in", one.quantity, amount)
      }),
    }
  }
  const layers = await layersAt(tx, orgId, { legalEntityId, date, without: document.id }, [...goods.keys()])
  const kind = COST_FACT[document.kind]
  const cost: Cost = { facts: [], value: [] }
  for (const [itemId, { quantity }] of goods) {
    for (const part of takeFromLayers(layers.get(itemId) ?? [], quantity)) {
      cost.value.push(line(itemId, part.layerId, "out", part.quantity, part.amount))
      // A transfer leaves the batch what it was: the goods only stand on another warehouse (note 31).
      if (document.kind === "transfer") cost.value.push(line(itemId, part.layerId, "in", part.quantity, part.amount))
      if (kind) cost.facts.push({ legalEntityId, kind, date, itemId, layerId: part.layerId, quantity: quantityOf(part.quantity), amount: moneyOf(part.amount) })
    }
  }
  return cost
}

// What a document cost, as its card says it

export interface CostPart { documentId: string; kind: DocumentKind; number: string; date: string; counterpartyName: string; quantity: string; amount: string }
export interface CostedGoods { itemId: string; itemName: string; unit: string; quantity: string; amount: string; parts: CostPart[]; /** How much left with no batch to take from. */ unknown: string }
export interface DocumentCost { total: string; goods: CostedGoods[] }

/** The goods a posted document took and the batches they came from; null — it took none, or its cost is not kept. */
export async function readDocumentCost(db: Tx, orgId: string, documentId: string): Promise<DocumentCost | null> {
  const rows = (await db.$queryRaw`
    SELECT e."itemId", COALESCE(p."name", '') AS "itemName", COALESCE(p."unit", '') AS "unit", e."layerId", COALESCE(d."kind", '') AS "kind", COALESCE(d."number", '') AS "number",
           COALESCE(to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS'), '') AS "date", COALESCE(c."name", '') AS "counterpartyName", SUM(e."quantity")::text AS "quantity", SUM(e."amount")::text AS "amount"
      FROM "wh_value_entries" e
      LEFT JOIN "products" p ON p."organizationId" = e."organizationId" AND p."id" = e."itemId"
      LEFT JOIN "erp_documents" d ON d."organizationId" = e."organizationId" AND d."id" = e."layerId"
      LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
     WHERE e."organizationId" = ${orgId} AND e."documentId" = ${documentId} AND e."direction" = 'out'
     GROUP BY e."itemId", p."name", p."unit", e."layerId", d."kind", d."number", d."date", c."name"
    HAVING SUM(e."quantity") <> 0
     ORDER BY p."name", d."date" NULLS LAST, d."number"`) as (Omit<CostPart, "documentId"> & { itemId: string; itemName: string; unit: string; layerId: string })[]
  if (!rows.length) return null
  const goods = new Map<string, { row: (typeof rows)[number]; quantity: bigint; amount: bigint; unknown: bigint; parts: CostPart[] }>()
  let total = 0n
  for (const row of rows) {
    const one = goods.get(row.itemId) ?? { row, quantity: 0n, amount: 0n, unknown: 0n, parts: [] }
    const quantity = toUnits(row.quantity, SCALE.quantity), amount = toUnits(row.amount, SCALE.money)
    one.quantity += quantity
    one.amount += amount
    total += amount
    if (row.layerId) one.parts.push({ documentId: row.layerId, kind: row.kind, number: row.number, date: row.date, counterpartyName: row.counterpartyName, quantity: quantityOf(quantity), amount: moneyOf(amount) })
    else one.unknown += quantity
    goods.set(row.itemId, one)
  }
  return {
    total: moneyOf(total),
    goods: [...goods.values()].map(({ row, quantity, amount, unknown, parts }) => ({ itemId: row.itemId, itemName: row.itemName, unit: row.unit, quantity: quantityOf(quantity), amount: moneyOf(amount), parts, unknown: quantityOf(unknown) })),
  }
}

async function isTrial(tx: Tx, orgId: string, legalEntityId: string): Promise<boolean> {
  const row = (await tx.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { state: true } })) as { state: string } | null
  return row?.state !== "live"
}
