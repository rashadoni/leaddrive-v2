/**
 * «Что скоро закончится?» from the books (ERP card 047c; rules B-601–B-610): what is there and how it left — from the warehouse's own movements, what is on its way —
 * from «Закупки», how long it travels and what it is bought for — from the item's purchase card. Nothing is kept but what a person said (`erp_item_supply`);
 * the rules are in `supply.ts`.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { inTransaction } from "@/lib/erp/document-writes"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { linePrices } from "@/lib/erp/nomenclature-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import {
  KEEP_DAYS, LEAD_DAYS, SUPPLY_GROUPS, supplyOf, supplyProblem, USED_DAYS, usualDays, type Supply, type SupplyGroup, type SupplyRules,
} from "@/lib/erp/supply"
import { RECEIVABLE_STATUSES } from "@/lib/procurement/order-status"
import { procurementNumber } from "@/lib/procurement/numbering"
import { promisedOf } from "@/lib/erp/reserve-store"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { foldForSearch } from "@/lib/products/picker-groups"

const quantity = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.quantity), SCALE.quantity)
const DAY = 86_400_000
const dayOf = (at: string) => Date.parse(`${at.slice(0, 10)}T00:00:00.000Z`)
/** Goods that came to purchasing so long ago and are still not on the warehouse are not waited for any more. */
const ARRIVED_DAYS = 14
/** The last orders of an item the days on the road are looked up by. */
const LAST_ORDERS = 5
/** The weeks a card of an item shows. */
export const WEEKS = 12
export const SUPPLY_PAGE = 40

/** What takes goods away for good: a sale, an own use, a material of the workshop; what a buyer brought back comes off it. A transfer and a write-off are not a demand. */
const LEFT = Prisma.sql`(
  (COALESCE(o."kind", d."kind") IN ('sale', 'requisition', 'production') AND m."direction" = 'out') OR (COALESCE(o."kind", d."kind") = 'customer_return' AND m."direction" = 'in'))`
const SIGNED = Prisma.sql`CASE m."direction" WHEN 'out' THEN m."quantity" ELSE -m."quantity" END`
const MOVES = Prisma.sql`"wh_stock_moves" m JOIN "erp_documents" d ON d."organizationId" = m."organizationId" AND d."id" = m."documentId"
  LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = d."organizationId" AND o."id" = d."basedOnId"`
const of = (legalEntityId: string | undefined, table: "m" | "b") => (legalEntityId ? Prisma.sql`AND ${Prisma.raw(`${table}."legalEntityId"`)} = ${legalEntityId}` : Prisma.empty)

export interface Coming { quantity: string; /** The request or the order it is in. */ number: string; id: string; kind: "request" | "order"; day: string | null; /** Purchasing took it in, and no receipt of the warehouse says so. */ arrived: boolean }
export interface SupplyItem extends Supply {
  id: string; name: string; unit: string; held: string; /** What «leaves in a day» is counted by: so much in so many days. */ used: string; usedDays: number; leadDays: number; /** Where the days come from: a person, the last orders, or nobody. */ leadFrom: "card" | "orders" | "none"
  keepDays: number; pack: string; own: boolean; supplier: string; supplierId: string; /** "" — not known, or not for this person. */ price: string; coming: Coming[]
  /** Of what is there so much is promised to customers (card 047f): it is not counted as there. */ promised: string
}
export interface SupplyShelf { items: SupplyItem[]; more: boolean; counts: Record<SupplyGroup, number>; today: string }

interface Rules { itemId: string; keepDays: number | null; packSize: unknown; least: unknown; most: unknown; toldAt: Date | null }
interface Card { productId: string; leadTimeDays: number | null; defaultSupplierId: string | null; defaultSupplier: { name: string } | null }
interface OrderLine {
  name: string; quantity: unknown; receivedQuantity: unknown; requestItem: { productId: string | null } | null
  order: { id: string; seq: number; status: string; sentAt: Date | null; createdAt: Date; receivedAt: Date | null; expectedDeliveryAt: Date | null; supplier: { id: string; name: string } }
}

/** Every item that leaves the warehouse, has limits of its own or is on its way, counted as today's. */
export async function readSupply(orgId: string, asked: { legalEntityId?: string; only?: readonly string[] }, seesCost: boolean): Promise<{ items: SupplyItem[]; today: string }> {
  const now = await organizationNow(orgId), today = now.slice(0, 10)
  const only = (column: string) => (asked.only ? Prisma.sql`AND ${Prisma.raw(column)} IN (${Prisma.join([...asked.only])})` : Prisma.empty)
  if (asked.only && !asked.only.length) return { items: [], today }
  const [stock, left, rules, lines, asks] = await Promise.all([
    prisma.$queryRaw`
      SELECT b."itemId", SUM(b."quantity")::text AS "quantity" FROM "wh_balances" b WHERE b."organizationId" = ${orgId} ${of(asked.legalEntityId, "b")} ${only('b."itemId"')} GROUP BY 1` as Promise<{ itemId: string; quantity: string }[]>,
    prisma.$queryRaw`
      SELECT m."itemId", COALESCE(SUM(${SIGNED}) FILTER (WHERE ${LEFT} AND m."date" > ${now}::timestamp - make_interval(days => ${USED_DAYS}::int)), 0)::text AS "used",
             GREATEST(1, CEIL(EXTRACT(EPOCH FROM ${now}::timestamp - MIN(m."date")) / 86400))::int AS "days"
        FROM ${MOVES} WHERE m."organizationId" = ${orgId} AND m."date" <= ${now}::timestamp ${of(asked.legalEntityId, "m")} ${only('m."itemId"')} GROUP BY 1` as Promise<{ itemId: string; used: string; days: number }[]>,
    prisma.erpItemSupply.findMany({ where: { organizationId: orgId, ...(asked.only ? { itemId: { in: [...asked.only] } } : {}) }, select: { itemId: true, keepDays: true, packSize: true, least: true, most: true, toldAt: true } }) as Promise<Rules[]>,
    prisma.purchaseOrderItem.findMany({
      where: { organizationId: orgId, order: { status: { in: [...RECEIVABLE_STATUSES, "received"] }, createdAt: { gte: new Date(Date.now() - 365 * DAY) } } }, orderBy: { order: { createdAt: "desc" } }, take: 4000,
      select: { name: true, quantity: true, receivedQuantity: true, requestItem: { select: { productId: true } }, order: { select: { id: true, seq: true, status: true, sentAt: true, createdAt: true, receivedAt: true, expectedDeliveryAt: true, supplier: { select: { id: true, name: true } } } } },
    }) as Promise<OrderLine[]>,
    prisma.purchaseRequestItem.findMany({
      where: { organizationId: orgId, request: { status: { in: ["submitted", "in_progress"] } }, orderItems: { none: { order: { status: { not: "cancelled" } } } } }, take: 4000,
      select: { name: true, productId: true, quantity: true, request: { select: { id: true, seq: true, neededBy: true } } },
    }) as Promise<{ name: string; productId: string | null; quantity: unknown; request: { id: string; seq: number; neededBy: Date | null } }[]>,
  ])
  const promised = await promisedOf(orgId, today, asked.legalEntityId)
  const said = new Map(rules.map((one) => [one.itemId, one])), went = new Map(left.map((one) => [one.itemId, one])), held = new Map(stock.map((one) => [one.itemId, one.quantity]))
  const ids = [...new Set([...stock, ...left, ...rules].map((one) => one.itemId))]
  if (!ids.length) return { items: [], today }
  const [goods, cards, words, received] = await Promise.all([
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: ids }, isActive: true, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] }, select: { id: true, name: true, unit: true } }) as Promise<{ id: string; name: string; unit: string | null }[]>,
    prisma.productCost.findMany({ where: { organizationId: orgId, productId: { in: ids } }, select: { productId: true, leadTimeDays: true, defaultSupplierId: true, defaultSupplier: { select: { name: true } } } }) as Promise<Card[]>,
    prisma.erpSupplierItem.findMany({ where: { organizationId: orgId, itemId: { in: ids }, factor: { gt: 1 } }, orderBy: { updatedAt: "desc" }, select: { itemId: true, factor: true } }) as Promise<{ itemId: string; factor: unknown }[]>,
    prisma.$queryRaw`
      SELECT DISTINCT ON (m."itemId") m."itemId", d."counterpartyId", COALESCE(c."name", '') AS "name", to_char(d."date", 'YYYY-MM-DD') AS "day"
        FROM "wh_stock_moves" m JOIN "erp_documents" d ON d."organizationId" = m."organizationId" AND d."id" = m."documentId" AND d."kind" = 'receipt' AND d."state" = 'posted'
        LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
       WHERE m."organizationId" = ${orgId} ${of(asked.legalEntityId, "m")} ${only('m."itemId"')} ORDER BY m."itemId", d."date" DESC, d."number" DESC` as Promise<{ itemId: string; counterpartyId: string | null; name: string; day: string }[]>,
  ])
  // The last price is what was paid the last time, without VAT; an item nobody received yet is priced by its purchase card.
  const all = goods.map((one) => one.id)
  const [paid, kept] = await Promise.all([linePrices(orgId, "surplus", all, seesCost, asked.legalEntityId), linePrices(orgId, "receipt", all, seesCost)])
  const card = new Map(cards.map((one) => [one.productId, one])), pack = new Map<string, string>(), last = new Map(received.map((one) => [one.itemId, one]))
  for (const one of words) if (!pack.has(one.itemId)) pack.set(one.itemId, quantity(one.factor))
  // Two goods of one name are not guessed between: only an item written on the line is.
  const named = new Map<string, string | null>()
  for (const one of goods) { const name = foldForSearch(one.name); named.set(name, named.has(name) ? null : one.id) }
  const itemOf = (productId: string | null | undefined, name: string) => productId ?? named.get(foldForSearch(name)) ?? null
  const coming = new Map<string, Coming[]>(), roads = new Map<string, number[]>()
  const put = (itemId: string | null, one: Coming) => { if (itemId && toUnits(one.quantity, SCALE.quantity) > 0n) coming.set(itemId, [...(coming.get(itemId) ?? []), one]) }
  for (const line of lines) {
    const itemId = itemOf(line.requestItem?.productId, line.name), { order } = line
    if (!itemId) continue
    const about = { number: procurementNumber("order", order.seq), id: order.id, kind: "order" as const }
    if (order.status !== "received") put(itemId, { ...about, quantity: quantity(Number(line.quantity) - Number(line.receivedQuantity)), day: order.expectedDeliveryAt?.toISOString().slice(0, 10) ?? null, arrived: false })
    if (order.receivedAt) {
      const sent = order.sentAt ?? order.createdAt, road = Math.round((order.receivedAt.getTime() - sent.getTime()) / DAY)
      const known = roads.get(itemId) ?? []
      if (road >= 0 && known.length < LAST_ORDERS) roads.set(itemId, [...known, road])
      const cameTo = order.receivedAt.toISOString().slice(0, 10)
      if (dayOf(today) - dayOf(cameTo) <= ARRIVED_DAYS * DAY && (last.get(itemId)?.day ?? "") < sent.toISOString().slice(0, 10)) put(itemId, { ...about, quantity: quantity(line.receivedQuantity), day: cameTo, arrived: true })
    }
  }
  for (const line of asks) put(itemOf(line.productId, line.name), { quantity: quantity(line.quantity), number: procurementNumber("request", line.request.seq), id: line.request.id, kind: "request", day: line.request.neededBy?.toISOString().slice(0, 10) ?? null, arrived: false })
  return {
    today,
    items: goods.flatMap((one): SupplyItem[] => {
      const rule = said.get(one.id), mine = card.get(one.id), road = usualDays(roads.get(one.id) ?? []), on = coming.get(one.id) ?? []
      const leadDays = mine?.leadTimeDays ?? road ?? LEAD_DAYS, keepDays = rule?.keepDays ?? KEEP_DAYS, packSize = rule?.packSize != null ? quantity(rule.packSize) : pack.get(one.id) ?? "0.000"
      const own = rule?.least != null && rule.most != null ? { least: quantity(rule.least), most: quantity(rule.most) } : null
      const stands = quantity(held.get(one.id) ?? "0"), used = quantity(went.get(one.id)?.used ?? "0"), usedDays = went.get(one.id)?.days ?? USED_DAYS
      const aside = promised.get(one.id) ?? 0n
      const counted = supplyOf({
        held: fromUnits(toUnits(stands, SCALE.quantity) - aside, SCALE.quantity), used, days: usedDays,
        coming: on.reduce((sum, part) => fromUnits(toUnits(sum, SCALE.quantity) + toUnits(part.quantity, SCALE.quantity), SCALE.quantity), "0.000"), leadDays, keepDays, own, pack: packSize,
      })
      return counted ? [{
        ...counted, id: one.id, name: one.name, unit: one.unit ?? "", held: stands, promised: fromUnits(aside, SCALE.quantity), used, usedDays, leadDays, leadFrom: mine?.leadTimeDays != null ? "card" : road !== null ? "orders" : "none", keepDays, pack: packSize, own: own !== null,
        supplier: mine?.defaultSupplier?.name ?? last.get(one.id)?.name ?? "", supplierId: mine?.defaultSupplierId ?? last.get(one.id)?.counterpartyId ?? "", price: paid.get(one.id) ?? kept.get(one.id) ?? "", coming: on,
      }] : []
    }),
  }
}

/** The most urgent first: the longest empty shelf, then the nearest day to order. */
const urgent = (a: SupplyItem, b: SupplyItem) => b.empty - a.empty || a.left - b.left || (a.lasts ?? 1e9) - (b.lasts ?? 1e9) || a.name.localeCompare(b.name, "az")

export async function readSupplyShelf(orgId: string, asked: { legalEntityId?: string; group: SupplyGroup | null; search?: string; skip?: number }, seesCost: boolean): Promise<SupplyShelf> {
  const { items, today } = await readSupply(orgId, { legalEntityId: asked.legalEntityId }, seesCost)
  const words = foldForSearch((asked.search ?? "").trim()), skip = asked.skip ?? 0
  const shown = items.filter((one) => (!asked.group || one.group === asked.group) && (!words || foldForSearch(one.name).includes(words))).sort(urgent)
  return {
    items: shown.slice(skip, skip + SUPPLY_PAGE), more: shown.length > skip + SUPPLY_PAGE, today,
    counts: Object.fromEntries(SUPPLY_GROUPS.map((group) => [group, items.filter((one) => one.group === group).length])) as Record<SupplyGroup, number>,
  }
}

/** An item by itself: twelve weeks of what left, the last times its goods travelled, and what a person said about it. */
export interface SupplyCard { item: SupplyItem | null; name: string; unit: string; weeks: { from: string; quantity: string }[]; roads: { day: string; days: number }[]; rules: SupplyRules; today: string }
export async function readSupplyCard(orgId: string, itemId: string, asked: { legalEntityId?: string }, seesCost: boolean): Promise<SupplyCard> {
  const product = (await prisma.product.findFirst({ where: { organizationId: orgId, id: itemId }, select: { name: true, unit: true } })) as { name: string; unit: string | null } | null
  if (!product) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  const [{ items, today }, rule, cost, orders] = await Promise.all([
    readSupply(orgId, { ...asked, only: [itemId] }, seesCost),
    prisma.erpItemSupply.findFirst({ where: { organizationId: orgId, itemId }, select: { keepDays: true, packSize: true, least: true, most: true } }) as Promise<Omit<Rules, "itemId" | "toldAt"> | null>,
    prisma.productCost.findFirst({ where: { organizationId: orgId, productId: itemId }, select: { leadTimeDays: true } }) as Promise<{ leadTimeDays: number | null } | null>,
    prisma.purchaseOrder.findMany({
      where: { organizationId: orgId, receivedAt: { not: null }, items: { some: { OR: [{ requestItem: { productId: itemId } }, { requestItem: null, name: product.name }, { requestItem: { productId: null }, name: product.name }] } } },
      orderBy: { receivedAt: "desc" }, take: LAST_ORDERS, select: { sentAt: true, createdAt: true, receivedAt: true },
    }) as Promise<{ sentAt: Date | null; createdAt: Date; receivedAt: Date }[]>,
  ])
  // Whole weeks back from today, so that the last bar is not a half of one.
  const rows = (await prisma.$queryRaw`
    SELECT FLOOR((${today}::date - m."date"::date) / 7.0)::int AS "week", SUM(${SIGNED})::text AS "quantity"
      FROM ${MOVES} WHERE m."organizationId" = ${orgId} AND m."itemId" = ${itemId} ${of(asked.legalEntityId, "m")} AND ${LEFT} AND m."date"::date <= ${today}::date AND m."date"::date > ${today}::date - ${WEEKS * 7}::int GROUP BY 1`) as { week: number; quantity: string }[]
  return {
    item: items[0] ?? null, name: product.name, unit: product.unit ?? "", today,
    weeks: Array.from({ length: WEEKS }, (_, index) => WEEKS - 1 - index).map((week) => ({
      from: new Date(dayOf(today) - (week * 7 + 6) * DAY).toISOString().slice(0, 10), quantity: quantity(rows.find((one) => one.week === week)?.quantity ?? "0"),
    })),
    roads: orders.map((one) => ({ day: one.receivedAt.toISOString().slice(0, 10), days: Math.max(0, Math.round((one.receivedAt.getTime() - (one.sentAt ?? one.createdAt).getTime()) / DAY)) })).reverse(),
    rules: {
      keepDays: rule?.keepDays ?? null, leadDays: cost?.leadTimeDays ?? null, pack: rule?.packSize != null ? quantity(rule.packSize) : null,
      own: rule?.least != null && rule.most != null ? { least: quantity(rule.least), most: quantity(rule.most) } : null,
    },
  }
}

export async function saveSupplyRules(orgId: string, userId: string, itemId: string, rules: SupplyRules): Promise<void> {
  const wrong = supplyProblem(rules)
  if (wrong) throw new ErpRefusal("SUPPLY_RULES", 400, { field: wrong.field, problem: wrong.problem })
  const product = (await prisma.product.findFirst({ where: { organizationId: orgId, id: itemId }, select: { name: true } })) as { name: string } | null
  if (!product) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  const currency = await resolveOrgDefaultCurrency(orgId)
  const data = { keepDays: rules.keepDays, packSize: rules.pack, least: rules.own?.least ?? null, most: rules.own?.most ?? null, authorId: userId }
  await inTransaction(async (tx) => {
    await tx.erpItemSupply.upsert({ where: { organizationId_itemId: { organizationId: orgId, itemId } }, create: { organizationId: orgId, itemId, ...data }, update: data })
    // The days on the road are purchasing's word too: one field, whoever says it.
    const cost = await tx.productCost.findFirst({ where: { organizationId: orgId, productId: itemId }, select: { productId: true } })
    if (cost) await tx.productCost.update({ where: { productId: itemId }, data: { leadTimeDays: rules.leadDays, updatedBy: userId } })
    else if (rules.leadDays !== null) await tx.productCost.create({ data: { productId: itemId, organizationId: orgId, currency, leadTimeDays: rules.leadDays, updatedBy: userId } })
  })
  await logAudit(orgId, "update", "erp_item_supply", itemId, product.name, { newValue: { ...rules }, userId })
}
