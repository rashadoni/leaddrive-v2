/**
 * What a posting costs (ERP cards 025, 026; rules B-112, B-404, B-414, B-423, B-443, B-453, B-463, B-485, B-501a, A-19a, A-25): a document that
 * brings goods makes a batch of its own, one that takes them asks the batches left at its own moment, the earlier first.
 * The cost is one for the organization: the warehouse is not asked. A document entered with an earlier day does not
 * change the ones after it — they are counted again when they are posted again (note 31).
 */
import { Prisma } from "@prisma/client"
import { carriesCost, leftOf, share, takeFromLayers, type Layer } from "@/lib/erp/cost-layers"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { ASSET_IN_KIND, ASSET_OUT_KIND, EXPENSE_REPORT_KIND, LANDED_KIND, MONTH_OPERATION_KIND, PRODUCTION_KIND, VAT_WRITEOFF_KIND, type DocumentKind, type StockKind } from "@/lib/erp/documents"
import { factOf, NO_MONEY, type FactKind, type MoneyLines, type ValueLine } from "@/lib/erp/money-books"
import { RETURN_DIFFERENCE_ACCOUNT } from "@/lib/erp/returns"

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
    SELECT DISTINCT ON (l."itemId") l."itemId", l."quantity"::text AS "quantity", (l."total" - CASE WHEN d."vatInCost" THEN 0 ELSE round(l."vat", 2) END)::text AS "amount"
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

/**
 * What a unit of these goods costs at a moment (rule B-435a): the sum that stands on their account over how many there
 * are, to the kopeck. An item is left out when nothing is kept of it, or the cost is not kept on that day yet.
 */
export async function unitCosts(db: Tx, orgId: string, at: { legalEntityId: string; date: string }, itemIds: readonly string[]): Promise<Map<string, string>> {
  if (!itemIds.length || !carriesCost(await readCostFrom(db, orgId), "stocktaking", at.date)) return new Map()
  const layers = await layersAt(db, orgId, { ...at, without: "" }, itemIds)
  return new Map([...layers].flatMap(([itemId, batches]) => {
    const quantity = batches.reduce((sum, one) => sum + one.quantity, 0n), amount = batches.reduce((sum, one) => sum + one.amount, 0n)
    return quantity > 0n && amount > 0n ? [[itemId, fromUnits(share(amount, 1000n, quantity), SCALE.price)] as const] : []
  }))
}

/**
 * The goods of a document: how many of each, and — for one that brings them — the sum without VAT written in it.
 * `account`, `costItemId` — what the document names for the other side of its entry (rules B-443, B-453, B-463, A-86).
 */
export interface CostedLine { itemId: string; quantity: string; amount: string; account: string; costItemId: string; /** Of a production report (card 047a). */ made?: MadeLine }
/** Which table of the report the line stands in, the group its costs are gathered by, the product a material went into — "" is all of the group. */
export interface MadeLine { part: "product" | "material" | "waste"; itemGroupId: string; madeItemId: string }
/** What takes goods or brings them: the documents of the warehouse, and a thing taken into the books or brought back to be sold (card 047h), what an employee bought (card 047i). */
export type CostedKind = StockKind | typeof ASSET_IN_KIND | typeof ASSET_OUT_KIND | typeof EXPENSE_REPORT_KIND | typeof LANDED_KIND | typeof VAT_WRITEOFF_KIND
/** Makes a batch cheaper or dearer and moves no goods: a corrected price, customs and carriage, the VAT nobody takes. */
const REPRICES: readonly CostedKind[] = ["receipt_correction", LANDED_KIND, VAT_WRITEOFF_KIND]
export interface CostedDocument { id: string; kind: CostedKind; legalEntityId: string; date: string; /** The invoice a return follows, and its day (card 040). */ source?: { id: string; day: string }; /** The employee whose report it is (card 047i). */ personId?: string }
/** Which fact the cost is (rules B-414, B-423, B-453, B-463), and what brings goods of its own accord (B-443, A-86). */
const COST_FACT: Partial<Record<CostedKind, FactKind>> = { asset_in: "asset.taken", sale: "sale.cost", transfer: "transfer.goods", writeoff: "writeoff.cost", requisition: "requisition.cost", supplier_return: "return.cost" }
const BROUGHT_FACT: Partial<Record<CostedKind, FactKind>> = { asset_out: "asset.back", expense_report: "accountable.goods", surplus: "surplus.goods", opening: "opening.goods" }
const BRINGS: readonly CostedKind[] = ["receipt", "surplus", "opening", "asset_out", EXPENSE_REPORT_KIND]

/** What the document writes to the book of value and to the facts. The caller holds the goods' locks (posting-store.ts). */
export async function costOf(tx: Tx, orgId: string, document: CostedDocument, lines: readonly CostedLine[]): Promise<Cost> {
  const { legalEntityId, date } = document
  const goods = new Map<string, { quantity: bigint; amount: bigint }>()
  for (const line of lines) {
    const one = goods.get(line.itemId) ?? { quantity: 0n, amount: 0n }
    goods.set(line.itemId, { quantity: one.quantity + toUnits(line.quantity, SCALE.quantity), amount: one.amount + toUnits(line.amount, SCALE.money) })
  }
  const broughtFact = BROUGHT_FACT[document.kind]
  // What is found and what stood at the start have the sum written in them, whether the cost is kept yet or not.
  const named = lines[0] ? { account: lines[0].account, costItemId: lines[0].costItemId } : {}
  const brought = (itemId: string, quantity: bigint, amount: bigint) =>
    (broughtFact ? [factOf({ legalEntityId, kind: broughtFact, date, itemId, ...named, layerId: document.id, otherDocumentId: document.personId ?? "", quantity: quantityOf(quantity), amount: moneyOf(amount) })] : [])
  if (!carriesCost(await readCostFrom(tx, orgId), document.kind, document.date)) {
    // Until the cost is kept, goods go back to a supplier at the price they were bought for: «Претензии» are to close all the same.
    if (document.kind === "supplier_return") return { ...NO_COST, facts: [...goods].map(([itemId, one]) => factOf({ legalEntityId, kind: "return.cost", date, itemId, ...named, quantity: quantityOf(one.quantity), amount: moneyOf(one.amount) })) }
    if (document.kind === "customer_return" || REPRICES.includes(document.kind) || document.kind === PRODUCTION_KIND) return NO_COST
    return { ...NO_COST, facts: [...goods].flatMap(([itemId, one]) => (one.amount > 0n ? brought(itemId, one.quantity, one.amount) : [])) }
  }
  const line = (itemId: string, layerId: string, direction: ValueLine["direction"], quantity: bigint, amount: bigint): ValueLine =>
    ({ legalEntityId, itemId, layerId, date, direction, quantity: quantityOf(quantity), amount: moneyOf(amount) })

  if (document.kind === "customer_return") return broughtBack(tx, orgId, document, goods)
  if (document.kind === PRODUCTION_KIND) return madeOf(tx, orgId, document, lines)
  if (REPRICES.includes(document.kind)) {
    // The same batch is cheaper or dearer from this day on; what was sold of it is not counted again (rule B-475) — of customs, carriage and VAT it is, at the end of the month (rule D-14.6).
    const batch = document.source?.id ?? ""
    const kept: { itemId: string } | null = await tx.whValueEntry.findFirst({ where: { organizationId: orgId, documentId: batch, layerId: batch }, select: { itemId: true } })
    return kept ? { ...NO_COST, value: [...goods].flatMap(([itemId, one]) => (one.amount === 0n ? [] : [line(itemId, batch, "in", 0n, one.amount)])) } : NO_COST
  }
  if (BRINGS.includes(document.kind)) {
    // «По цене последнего прихода» (rule B-485): only an opening stock without a sum, and only until the organization works for real.
    const unpriced = document.kind === "opening" && await isTrial(tx, orgId, legalEntityId) ? [...goods].filter(([, one]) => one.amount === 0n).map(([itemId]) => itemId) : []
    const last = await lastPurchases(tx, orgId, legalEntityId, unpriced)
    const came = [...goods].map(([itemId, one]) => {
      const price = last.get(itemId)
      return { itemId, quantity: one.quantity, amount: one.amount === 0n && price ? (2n * price.amount * one.quantity + price.quantity) / (2n * price.quantity) : one.amount }
    })
    return { facts: came.flatMap((one) => brought(one.itemId, one.quantity, one.amount)), value: came.map((one) => line(one.itemId, document.id, "in", one.quantity, one.amount)) }
  }
  const layers = await layersAt(tx, orgId, { legalEntityId, date, without: document.id }, [...goods.keys()])
  const kind = COST_FACT[document.kind]
  const cost: Cost = { facts: [], value: [] }
  for (const { itemId, account, costItemId, quantity } of byAccount(lines)) {
    const taken = takeFromLayers(layers.get(itemId) ?? [], quantity)
    // The next line of the same goods with another account takes what this one left.
    layers.set(itemId, leftOf(layers.get(itemId) ?? [], taken))
    for (const part of taken) {
      cost.value.push(line(itemId, part.layerId, "out", part.quantity, part.amount))
      // A transfer leaves the batch what it was: the goods only stand on another warehouse (note 31).
      if (document.kind === "transfer") cost.value.push(line(itemId, part.layerId, "in", part.quantity, part.amount))
      if (kind) cost.facts.push(factOf({ legalEntityId, kind, date, itemId, account, costItemId, layerId: part.layerId, quantity: quantityOf(part.quantity), amount: moneyOf(part.amount) }))
    }
  }
  if (document.kind === "supplier_return") {
    // «Документ поступления» says the sum, the batches say the cost: what is between them is other income, or its fall (rules B-474, V-04).
    const difference = [...goods.values()].reduce((sum, one) => sum + one.amount, 0n) - cost.facts.reduce((sum, one) => sum + toUnits(one.amount, SCALE.money), 0n)
    if (difference !== 0n) cost.facts.push(factOf({ legalEntityId, kind: "return.difference", date, itemId: "", account: RETURN_DIFFERENCE_ACCOUNT, amount: moneyOf(difference) }))
  }
  return cost
}

/**
 * Goods a buyer brings back return to the batches the sale took them from, the last of them first, at what they left with (rule B-473): the
 * cost of the sale with a minus. What earlier returns of the same sale have brought back is there already.
 */
async function broughtBack(tx: Tx, orgId: string, document: CostedDocument, goods: ReadonlyMap<string, { quantity: bigint }>): Promise<Cost> {
  const { legalEntityId, date, source } = document
  if (!goods.size || !source) return NO_COST
  const rows = (await tx.$queryRaw`
    SELECT e."itemId", e."layerId", SUM(e."quantity")::text AS "quantity", SUM(e."amount")::text AS "amount"
      FROM "wh_value_entries" e LEFT JOIN "erp_documents" l ON l."organizationId" = e."organizationId" AND l."id" = e."layerId"
     WHERE e."organizationId" = ${orgId} AND e."direction" = 'out' AND e."itemId" IN (${Prisma.join([...goods.keys()])})
       AND (e."documentId" = ${source.id} OR e."documentId" IN (SELECT "id" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = 'customer_return' AND "basedOnId" = ${source.id} AND "id" <> ${document.id}))
     GROUP BY e."itemId", e."layerId", l."date", l."number" HAVING SUM(e."quantity") > 0
     ORDER BY l."date" DESC NULLS FIRST, l."number" DESC`) as { itemId: string; layerId: string; quantity: string; amount: string }[]
  const cost: Cost = { facts: [], value: [] }
  const real = await madeCosts(tx, orgId, rows, date)
  for (const [itemId, { quantity }] of goods) {
    const layers = rows.filter((row) => row.itemId === itemId).map((row) => {
      const batch = real.get(`${row.layerId}|${itemId}`), left = toUnits(row.quantity, SCALE.quantity)
      return { layerId: row.layerId, quantity: left, amount: batch ? share(batch.amount, left, batch.quantity) : toUnits(row.amount, SCALE.money) }
    })
    for (const part of takeFromLayers(layers, quantity)) {
      cost.value.push({ legalEntityId, itemId, layerId: part.layerId, date, direction: "out", quantity: quantityOf(-part.quantity), amount: moneyOf(-part.amount) })
      cost.facts.push(factOf({ legalEntityId, kind: "sale.cost", date, itemId, layerId: part.layerId, rulesDay: source.day, quantity: quantityOf(-part.quantity), amount: moneyOf(-part.amount) }))
    }
  }
  return cost
}

/**
 * What the batches of the workshop cost by a day, whole (card 047b, rule B-518): sold at the planned price, such goods come back at what their month has made of
 * them since. A batch of an invoice is not here: a correction of its price does not change what was sold of it (rule B-475).
 */
async function madeCosts(tx: Tx, orgId: string, rows: readonly { itemId: string; layerId: string }[], date: string): Promise<Map<string, { quantity: bigint; amount: bigint }>> {
  const layers = [...new Set(rows.map((row) => row.layerId).filter(Boolean))]
  if (!layers.length) return new Map()
  const batches = (await tx.$queryRaw`
    SELECT e."layerId", e."itemId", SUM(e."quantity")::text AS "quantity", SUM(e."amount")::text AS "amount" FROM "wh_value_entries" e
      JOIN "erp_documents" b ON b."organizationId" = e."organizationId" AND b."id" = e."layerId" AND b."kind" = ${PRODUCTION_KIND}
      JOIN "erp_documents" w ON w."organizationId" = e."organizationId" AND w."id" = e."documentId" AND (w."id" = b."id" OR w."kind" = ${MONTH_OPERATION_KIND})
     WHERE e."organizationId" = ${orgId} AND e."direction" = 'in' AND e."layerId" IN (${Prisma.join(layers)}) AND e."date" <= ${date}::timestamp
     GROUP BY 1, 2 HAVING SUM(e."quantity") > 0`) as { layerId: string; itemId: string; quantity: string; amount: string }[]
  return new Map(batches.map((row) => [`${row.layerId}|${row.itemId}`, { quantity: toUnits(row.quantity, SCALE.quantity), amount: toUnits(row.amount, SCALE.money) }]))
}

/**
 * A production report (card 047a, rule B-496): what was made comes at its planned sum and what was cut off at the sum written, both as batches of the
 * report itself; the materials leave by FIFO. Each is said with the group its costs are gathered by, a material — with the product it went into.
 */
async function madeOf(tx: Tx, orgId: string, document: CostedDocument, lines: readonly CostedLine[]): Promise<Cost> {
  const { id, legalEntityId, date } = document
  const cost: Cost = { facts: [], value: [] }
  const parts = new Map<string, CostedLine & { made: MadeLine; units: bigint; sum: bigint }>()
  for (const line of lines) {
    if (!line.made) continue
    const key = [line.made.part, line.itemId, line.account, line.costItemId, line.made.itemGroupId, line.made.madeItemId].join("|")
    const one = parts.get(key)
    parts.set(key, { ...line, made: line.made, units: (one?.units ?? 0n) + toUnits(line.quantity, SCALE.quantity), sum: (one?.sum ?? 0n) + toUnits(line.amount, SCALE.money) })
  }
  const all = [...parts.values()]
  const layers = await layersAt(tx, orgId, { legalEntityId, date, without: id }, [...new Set(all.filter((one) => one.made.part === "material").map((one) => one.itemId))])
  for (const { itemId, account, costItemId, made: { part, itemGroupId, madeItemId }, units, sum } of all) {
    const about = { legalEntityId, date, itemId, account, itemGroupId, ...(part === "product" ? {} : { costItemId, madeItemId }) }
    if (part !== "material") {
      const sign = part === "waste" ? -1n : 1n
      cost.value.push({ legalEntityId, itemId, layerId: id, date, direction: "in", quantity: quantityOf(units), amount: moneyOf(sum) })
      cost.facts.push(factOf({ ...about, kind: part === "waste" ? "production.waste" : "production.output", layerId: id, quantity: quantityOf(sign * units), amount: moneyOf(sign * sum) }))
      continue
    }
    const taken = takeFromLayers(layers.get(itemId) ?? [], units)
    layers.set(itemId, leftOf(layers.get(itemId) ?? [], taken))
    for (const one of taken) {
      cost.value.push({ legalEntityId, itemId, layerId: one.layerId, date, direction: "out", quantity: quantityOf(one.quantity), amount: moneyOf(one.amount) })
      cost.facts.push(factOf({ ...about, kind: "production.material", layerId: one.layerId, quantity: quantityOf(one.quantity), amount: moneyOf(one.amount) }))
    }
  }
  return cost
}

/** The goods by the account they go to, in the order of the lines; one account — one part of each. */
function byAccount(lines: readonly CostedLine[]): { itemId: string; account: string; costItemId: string; quantity: bigint }[] {
  const parts = new Map<string, { itemId: string; account: string; costItemId: string; quantity: bigint }>()
  for (const { itemId, account, costItemId, quantity } of lines) {
    const key = `${itemId}|${account}|${costItemId}`
    parts.set(key, { itemId, account, costItemId, quantity: (parts.get(key)?.quantity ?? 0n) + toUnits(quantity, SCALE.quantity) })
  }
  return [...parts.values()]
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
