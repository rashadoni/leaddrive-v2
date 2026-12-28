/**
 * «Отложить для клиента» (ERP card 047f; rules B-621–B-628): the goods a deal, a quote or an invoice of the CRM asks for, kept for its customer until a day; who
 * keeps what now; a longer day, a word taken back. How a shelf is shared is in `reserve.ts`, what a posting does to it — in `reserve-take.ts`.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { asWallClock, inTransaction } from "@/lib/erp/document-writes"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { daysLeft, freeOf, inGroup, RESERVE_DAYS, RESERVE_GROUPS, share, untilProblem, type ReserveGroup, type ReserveSource } from "@/lib/erp/reserve"
import { openWants, type OpenWant } from "@/lib/erp/reserve-take"
import { foldForSearch } from "@/lib/products/picker-groups"

const units = (value: unknown) => toUnits(String(value ?? "0"), SCALE.quantity)
const text = (value: bigint) => fromUnits(value, SCALE.quantity)
const dayText = (date: Date) => date.toISOString().slice(0, 10)
export const RESERVED_PAGE = 30
const SOURCE_COLUMN = { deal: "dealId", quote: "quoteId", invoice: "invoiceId" } as const

export interface ReserveSettings { days: number; paid: boolean }
export async function readReserveSettings(orgId: string): Promise<ReserveSettings> {
  const row = (await prisma.erpPostingSettings.findFirst({ where: { organizationId: orgId }, select: { reserveDays: true, reservePaidSince: true } })) as { reserveDays: number; reservePaidSince: Date | null } | null
  return { days: row?.reserveDays ?? RESERVE_DAYS, paid: Boolean(row?.reservePaidSince) }
}
/** «Счёт оплачен — отложить самому» counts from the moment it is switched on; pressed again it does not move. */
export async function writeReserveSettings(orgId: string, userId: string, asked: ReserveSettings): Promise<ReserveSettings> {
  const row = (await prisma.erpPostingSettings.findFirst({ where: { organizationId: orgId }, select: { reserveDays: true, reservePaidSince: true } })) as { reserveDays: number; reservePaidSince: Date | null } | null
  const data = { reserveDays: asked.days, reservePaidSince: asked.paid ? row?.reservePaidSince ?? new Date() : null, updatedById: userId }
  await prisma.erpPostingSettings.upsert({ where: { organizationId: orgId }, create: { organizationId: orgId, ...data }, update: data })
  await logAudit(orgId, "update", "erp_reservation_settings", orgId, "", { userId, oldValue: { days: row?.reserveDays ?? RESERVE_DAYS, paid: Boolean(row?.reservePaidSince) }, newValue: { ...asked } })
  return asked
}

// What is on the shelves

type Place = { legalEntityId: string; warehouseId: string }
const shelfKey = (one: Place & { itemId: string }) => `${one.legalEntityId}|${one.warehouseId}|${one.itemId}`
async function shelves(orgId: string, itemIds: readonly string[]): Promise<Map<string, string>> {
  if (!itemIds.length) return new Map()
  const rows = (await prisma.$queryRaw`
    SELECT "legalEntityId", "warehouseId", "itemId", "quantity"::text AS "quantity" FROM "wh_balances" WHERE "organizationId" = ${orgId} AND "itemId" IN (${Prisma.join([...new Set(itemIds)])})`) as (Place & { itemId: string; quantity: string })[]
  return new Map(rows.map((row) => [shelfKey(row), row.quantity]))
}
/** What stands behind each line of each promise: `<promise>|<item>` → thousandths. */
function shared(wants: readonly OpenWant[], stock: ReadonlyMap<string, string>): Map<string, bigint> {
  const places = new Map<string, OpenWant[]>()
  for (const want of wants) places.set(shelfKey(want), [...(places.get(shelfKey(want)) ?? []), want])
  const kept = new Map<string, bigint>()
  for (const [key, own] of places) for (const [id, part] of share(units(stock.get(key)), own.map((want) => ({ id: want.id, units: units(want.left) })))) kept.set(`${id}|${own[0].itemId}`, part)
  return kept
}

export interface Shelf { stock: string; /** Kept for others than this customer. */ others: string; /** What this customer may take: the stock less what is kept for others. */ free: string }
/** The shelf of each item as this customer sees it; an item nobody was promised is not in the answer. */
export async function shelfFor(orgId: string, place: Place, itemIds: readonly string[], counterpartyId: string | null): Promise<Map<string, Shelf>> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const wants = await openWants(prisma, orgId, today, { itemIds, ...place })
  if (!wants.length) return new Map()
  const stock = await shelves(orgId, wants.map((want) => want.itemId)), kept = shared(wants, stock)
  const answer = new Map<string, Shelf>()
  for (const itemId of new Set(wants.map((want) => want.itemId))) {
    const there = stock.get(shelfKey({ ...place, itemId })) ?? "0"
    const others = wants.filter((want) => want.itemId === itemId && want.counterpartyId !== counterpartyId).map((want) => text(kept.get(`${want.id}|${itemId}`) ?? 0n))
    answer.set(itemId, { stock: text(units(there)), others: text(others.reduce((sum, one) => sum + units(one), 0n)), free: freeOf(there, others) })
  }
  return answer
}

/** What is promised of each item, wherever it lies: «Что скоро закончится?» does not count it as there (rule B-628). */
export async function promisedOf(orgId: string, today: string, legalEntityId?: string): Promise<Map<string, bigint>> {
  const sums = new Map<string, bigint>()
  for (const want of await openWants(prisma, orgId, today, { legalEntityId })) if (units(want.left) > 0n) sums.set(want.itemId, (sums.get(want.itemId) ?? 0n) + units(want.left))
  return sums
}

// What a deal, a quote or an invoice asks for

export interface Asked { kind: ReserveSource; id: string; label: string; counterpartyId: string | null; counterparty: string; paid: boolean; items: { itemId: string; quantity: string; price: string | null }[] }
interface SourceLine { productId: string | null; quantity: unknown; unitPrice?: unknown; discountPct?: unknown }

/** The goods of a source; services and lines written by hand are not kept on a shelf. A quote's «по желанию» is not promised yet. */
export async function readAsked(orgId: string, kind: ReserveSource, id: string): Promise<Asked | null> {
  const company = { select: { name: true } }
  let head: { label: string; companyId: string | null; company: { name: string } | null; currency: string | null; paid: boolean; lines: SourceLine[] } | null = null
  if (kind === "deal") {
    const row = await prisma.deal.findFirst({ where: { organizationId: orgId, id }, select: { name: true, companyId: true, company, currency: true, lineItems: { orderBy: { sortOrder: "asc" }, select: { productId: true, quantity: true, unitPrice: true, discountPct: true } } } })
    if (row) head = { label: row.name, companyId: row.companyId, company: row.company, currency: row.currency, paid: false, lines: row.lineItems }
  } else if (kind === "quote") {
    const row = await prisma.quote.findFirst({ where: { organizationId: orgId, id }, select: { quoteNumber: true, companyId: true, company, currency: true, discountPct: true, deal: { select: { companyId: true, company } }, lineItems: { where: { optional: false }, orderBy: { sortOrder: "asc" }, select: { productId: true, quantity: true, unitPrice: true, lineDiscountPct: true } } } })
    if (row) head = { label: row.quoteNumber, companyId: row.companyId ?? row.deal?.companyId ?? null, company: row.company ?? row.deal?.company ?? null, currency: row.currency, paid: false, lines: row.lineItems.map((line: SourceLine & { lineDiscountPct?: unknown }) => ({ ...line, discountPct: 100 - (100 - Number(line.lineDiscountPct ?? 0)) * (1 - Number(row.discountPct ?? 0) / 100) })) }
  } else {
    const row = await prisma.invoice.findFirst({ where: { organizationId: orgId, id }, select: { invoiceNumber: true, companyId: true, company, currency: true, status: true, items: { orderBy: { sortOrder: "asc" }, select: { productId: true, quantity: true } } } })
    if (row) head = { label: row.invoiceNumber, companyId: row.companyId, company: row.company, currency: row.currency, paid: row.status === "paid", lines: row.items }
  }
  if (!head) return null
  const goods = new Map(((await prisma.product.findMany({
    where: { organizationId: orgId, id: { in: head.lines.flatMap((line) => line.productId ?? []) }, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] }, select: { id: true },
  })) as { id: string }[]).map((one) => [one.id, true]))
  const sums = new Map<string, { quantity: bigint; price: string | null }>()
  for (const line of head.lines) {
    const quantity = Number(line.quantity)
    if (!line.productId || !goods.has(line.productId) || !(quantity > 0)) continue
    const price = head.currency === "AZN" && line.unitPrice != null ? (Number(line.unitPrice) * (1 - Number(line.discountPct ?? 0) / 100)).toFixed(SCALE.price) : null
    const own = sums.get(line.productId)
    sums.set(line.productId, { quantity: (own?.quantity ?? 0n) + units(quantity.toFixed(3)), price: own?.price ?? price })
  }
  return { kind, id, label: head.label, counterpartyId: head.companyId, counterparty: head.company?.name ?? "", paid: head.paid, items: [...sums].filter(([, one]) => one.quantity > 0n).map(([itemId, one]) => ({ itemId, quantity: text(one.quantity), price: one.price })) }
}

/** Where goods are sold from: the place of the last sale, or the only organization and the main warehouse. */
async function usualPlace(orgId: string): Promise<{ place: Place | null; entities: { id: string; name: string }[]; warehouses: { id: string; name: string }[] }> {
  const [entities, warehouses, last] = await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, orderBy: { code: "asc" }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: "sale", state: "posted", warehouseId: { not: null } }, orderBy: { createdAt: "desc" }, select: { legalEntityId: true, warehouseId: true } }) as Promise<Place | null>,
  ])
  return { place: last ?? (entities[0] && warehouses[0] ? { legalEntityId: entities[0].id, warehouseId: warehouses[0].id } : null), entities, warehouses }
}

export interface KeepLine extends Shelf { itemId: string; name: string; unit: string; needed: string; /** What stands behind this very promise now. */ mine: string }
export interface KeepSheet {
  source: { kind: ReserveSource; id: string; label: string; paid: boolean }; counterpartyId: string | null; counterparty: string
  place: Place | null; entities: { id: string; name: string }[]; warehouses: { id: string; name: string }[]
  lines: KeepLine[]; reservation: { id: string; until: string; author: string } | null; today: string; days: number
}
/** «Есть ли на складе?» of a deal, a quote or an invoice, and what is kept for it already (rule B-622). */
export async function readKeepSheet(orgId: string, kind: ReserveSource, id: string, asked: Partial<Place> = {}): Promise<KeepSheet> {
  const source = await readAsked(orgId, kind, id)
  if (!source) throw new ErpRefusal("SOURCE_NOT_FOUND", 404)
  const [{ place: usual, entities, warehouses }, today, settings, own] = await Promise.all([
    usualPlace(orgId), organizationNow(orgId).then((now) => now.slice(0, 10)), readReserveSettings(orgId),
    prisma.erpReservation.findFirst({ where: { organizationId: orgId, [SOURCE_COLUMN[kind]]: id, releasedAt: null }, select: { id: true, untilOn: true, authorId: true, legalEntityId: true, warehouseId: true } }) as Promise<(Place & { id: string; untilOn: Date; authorId: string }) | null>,
  ])
  const open = own && daysLeft(today, dayText(own.untilOn)) >= 0 ? own : null
  const place = open ? { legalEntityId: open.legalEntityId, warehouseId: open.warehouseId } : asked.legalEntityId && asked.warehouseId ? { legalEntityId: asked.legalEntityId, warehouseId: asked.warehouseId } : usual
  const ids = source.items.map((one) => one.itemId)
  const [products, wants, stock, author] = await Promise.all([
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true, unit: true } }) as Promise<{ id: string; name: string; unit: string | null }[]>,
    place ? openWants(prisma, orgId, today, { itemIds: ids, ...place }) : [], shelves(orgId, ids),
    open ? (prisma.user.findFirst({ where: { organizationId: orgId, id: open.authorId }, select: { name: true } }) as Promise<{ name: string | null } | null>) : null,
  ])
  const kept = shared(wants, stock)
  return {
    source: { kind, id, label: source.label, paid: source.paid }, counterpartyId: source.counterpartyId, counterparty: source.counterparty, place, entities, warehouses, today, days: settings.days,
    reservation: open ? { id: open.id, until: dayText(open.untilOn), author: author?.name ?? "" } : null,
    lines: source.items.map((one) => {
      const product = products.find((row) => row.id === one.itemId), there = place ? stock.get(shelfKey({ ...place, itemId: one.itemId })) ?? "0" : "0"
      const others = wants.filter((want) => want.itemId === one.itemId && want.id !== open?.id).map((want) => text(kept.get(`${want.id}|${one.itemId}`) ?? 0n))
      return {
        itemId: one.itemId, name: product?.name ?? "", unit: product?.unit ?? "", needed: one.quantity, stock: text(units(there)), others: text(others.reduce((sum, part) => sum + units(part), 0n)),
        free: freeOf(there, others), mine: open ? text(kept.get(`${open.id}|${one.itemId}`) ?? 0n) : "0.000",
      }
    }),
  }
}

// «Отложить», «Продлить», «Отпустить»

export interface KeepAsked { source?: { kind: ReserveSource; id: string }; counterpartyId?: string; place: Place; until: string; items: { itemId: string; quantity: string }[] }

async function checkUntil(orgId: string, until: string): Promise<string> {
  const [now, settings] = await Promise.all([organizationNow(orgId), readReserveSettings(orgId)])
  const problem = untilProblem(now.slice(0, 10), until, settings.days)
  if (problem) throw new ErpRefusal(problem, 400, { field: "until", days: settings.days })
  return now.slice(0, 10)
}

/**
 * Keeps goods for a customer. For a deal, a quote or an invoice there is one promise: given again, it takes the new numbers and the new day. A promise whose day
 * was over begins anew — behind everybody who was promised meanwhile.
 */
export async function keepGoods(orgId: string, userId: string, asked: KeepAsked): Promise<string> {
  const today = await checkUntil(orgId, asked.until)
  const source = asked.source ? await readAsked(orgId, asked.source.kind, asked.source.id) : null
  if (asked.source && !source) throw new ErpRefusal("SOURCE_NOT_FOUND", 404)
  const counterpartyId = source ? source.counterpartyId : asked.counterpartyId ?? null
  const items = asked.items.filter((one) => units(one.quantity) > 0n), ids = [...new Set(items.map((one) => one.itemId))]
  if (!items.length) throw new ErpRefusal("RESERVE_EMPTY", 400)
  if (ids.length !== items.length) throw new ErpRefusal("INVALID", 400)
  const [customer, entity, warehouse, goods] = await Promise.all([
    counterpartyId ? (prisma.company.findFirst({ where: { organizationId: orgId, id: counterpartyId }, select: { id: true } }) as Promise<{ id: string } | null>) : null,
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: asked.place.legalEntityId }, select: { id: true } }) as Promise<{ id: string } | null>,
    prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: asked.place.warehouseId }, select: { id: true } }) as Promise<{ id: string } | null>,
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: ids }, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] }, select: { id: true } }) as Promise<{ id: string }[]>,
  ])
  if (!customer) throw new ErpRefusal("RESERVE_NO_CUSTOMER", 409)
  if (!entity || !warehouse) throw new ErpRefusal("INVALID", 400)
  if (goods.length !== ids.length) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  try {
    const { id, was } = await inTransaction(async (tx) => {
      const [own] = asked.source ? ((await tx.$queryRaw`
        SELECT "id", to_char("untilOn", 'YYYY-MM-DD') AS "until" FROM "erp_reservations" WHERE "organizationId" = ${orgId} AND ${Prisma.raw(`"${SOURCE_COLUMN[asked.source.kind]}"`)} = ${asked.source.id} AND "releasedAt" IS NULL FOR UPDATE`) as { id: string; until: string }[]) : []
      const id = own?.id ?? randomUUID(), data = { ...asked.place, counterpartyId: customer.id, untilOn: asWallClock(`${asked.until}T00:00:00`), toldFor: null }
      if (own) await tx.erpReservation.updateMany({ where: { organizationId: orgId, id }, data: { ...data, ...(own.until < today ? { createdAt: new Date(), authorId: userId } : {}), updatedAt: new Date() } })
      else await tx.erpReservation.create({ data: { organizationId: orgId, id, ...data, authorId: userId, ...(asked.source ? { [SOURCE_COLUMN[asked.source.kind]]: asked.source.id } : {}) } })
      await tx.erpReservationLine.deleteMany({ where: { organizationId: orgId, reservationId: id } })
      await tx.erpReservationLine.createMany({ data: items.map((one, index) => ({ organizationId: orgId, reservationId: id, itemId: one.itemId, lineNo: index + 1, quantity: one.quantity })) })
      return { id, was: own?.until ?? null }
    })
    await logAudit(orgId, was ? "update" : "create", "erp_reservation", id, source?.label ?? "", { userId, newValue: { until: asked.until, items: items.length, ...(was ? { was } : {}) } })
    return id
  } catch (error) {
    // Two presses for one deal: the other one wrote it a moment ago.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ErpRefusal("RESERVE_AGAIN", 409)
    throw error
  }
}

export async function prolong(orgId: string, userId: string, id: string, until: string): Promise<void> {
  const today = await checkUntil(orgId, until)
  const row = (await prisma.erpReservation.findFirst({ where: { organizationId: orgId, id, releasedAt: null }, select: { untilOn: true } })) as { untilOn: Date } | null
  if (!row) throw new ErpRefusal("RESERVE_GONE", 409)
  const over = dayText(row.untilOn) < today
  const { count } = await prisma.erpReservation.updateMany({ where: { organizationId: orgId, id, releasedAt: null }, data: { untilOn: asWallClock(`${until}T00:00:00`), toldFor: null, updatedAt: new Date(), ...(over ? { createdAt: new Date() } : {}) } })
  if (!count) throw new ErpRefusal("RESERVE_GONE", 409)
  await logAudit(orgId, "update", "erp_reservation", id, "", { userId, oldValue: { until: dayText(row.untilOn) }, newValue: { until } })
}

export interface Released { authorId: string; counterparty: string }
/** Whoever gave the word is told by the caller when somebody else takes it back (rule B-626). */
export async function release(orgId: string, userId: string, id: string): Promise<Released> {
  const row = (await prisma.erpReservation.findFirst({ where: { organizationId: orgId, id }, select: { authorId: true, counterpartyId: true } })) as { authorId: string; counterpartyId: string } | null
  const { count } = row ? await prisma.erpReservation.updateMany({ where: { organizationId: orgId, id, releasedAt: null }, data: { releasedAt: new Date(), releasedById: userId, updatedAt: new Date() } }) : { count: 0 }
  if (!row || !count) throw new ErpRefusal("RESERVE_GONE", 409)
  const company = (await prisma.company.findFirst({ where: { organizationId: orgId, id: row.counterpartyId }, select: { name: true } })) as { name: string } | null
  await logAudit(orgId, "update", "erp_reservation", id, company?.name ?? "", { userId, newValue: { released: true } })
  return { authorId: row.authorId, counterparty: company?.name ?? "" }
}

// «Кому отложено?»

export interface ReservedLine { itemId: string; name: string; unit: string; quantity: string; kept: string }
export interface Reserved {
  id: string; counterpartyId: string; counterparty: string; author: string; authorId: string; until: string; paid: boolean
  source: { kind: ReserveSource; id: string; label: string } | null; warehouse: string; lines: ReservedLine[]
}
export interface ReservedShelf { rows: Reserved[]; more: boolean; counts: Record<ReserveGroup, number>; customers: number; /** What is kept in all, when it is counted in one unit. */ total: { quantity: string; unit: string } | null; today: string }

export async function readReserved(orgId: string, asked: { group?: ReserveGroup; search?: string; legalEntityId?: string; itemId?: string; skip?: number } = {}): Promise<ReservedShelf> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const wants = (await openWants(prisma, orgId, today, { legalEntityId: asked.legalEntityId })).filter((want) => units(want.left) > 0n)
  const ids = [...new Set(wants.map((want) => want.id))]
  type Head = { id: string; counterpartyId: string; authorId: string; untilOn: Date; dealId: string | null; quoteId: string | null; invoiceId: string | null; warehouseId: string }
  const heads: Head[] = ids.length ? await prisma.erpReservation.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, counterpartyId: true, authorId: true, untilOn: true, dealId: true, quoteId: true, invoiceId: true, warehouseId: true } }) : []
  const named = <T,>(rows: Promise<T[]>) => rows
  const some = (column: "dealId" | "quoteId" | "invoiceId") => heads.flatMap((one) => one[column] ?? [])
  const [stock, goods, companies, people, warehouses, deals, quotes, invoices] = await Promise.all([
    shelves(orgId, wants.map((want) => want.itemId)),
    named<{ id: string; name: string; unit: string | null }>(prisma.product.findMany({ where: { organizationId: orgId, id: { in: wants.map((want) => want.itemId) } }, select: { id: true, name: true, unit: true } })),
    named<{ id: string; name: string }>(prisma.company.findMany({ where: { organizationId: orgId, id: { in: heads.map((one) => one.counterpartyId) } }, select: { id: true, name: true } })),
    named<{ id: string; name: string | null }>(prisma.user.findMany({ where: { organizationId: orgId, id: { in: heads.map((one) => one.authorId) } }, select: { id: true, name: true } })),
    named<{ id: string; name: string }>(prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } })),
    named<{ id: string; name: string }>(prisma.deal.findMany({ where: { organizationId: orgId, id: { in: some("dealId") } }, select: { id: true, name: true } })),
    named<{ id: string; quoteNumber: string }>(prisma.quote.findMany({ where: { organizationId: orgId, id: { in: some("quoteId") } }, select: { id: true, quoteNumber: true } })),
    named<{ id: string; invoiceNumber: string; status: string }>(prisma.invoice.findMany({ where: { organizationId: orgId, id: { in: some("invoiceId") } }, select: { id: true, invoiceNumber: true, status: true } })),
  ])
  const kept = shared(wants, stock), product = new Map(goods.map((one) => [one.id, one]))
  const all: Reserved[] = heads.map((head) => {
    const deal = deals.find((one) => one.id === head.dealId), quote = quotes.find((one) => one.id === head.quoteId), invoice = invoices.find((one) => one.id === head.invoiceId)
    return {
      id: head.id, counterpartyId: head.counterpartyId, counterparty: companies.find((one) => one.id === head.counterpartyId)?.name ?? "", authorId: head.authorId, author: people.find((one) => one.id === head.authorId)?.name ?? "", until: dayText(head.untilOn), paid: invoice?.status === "paid",
      source: deal ? { kind: "deal", id: deal.id, label: deal.name } : quote ? { kind: "quote", id: quote.id, label: quote.quoteNumber } : invoice ? { kind: "invoice", id: invoice.id, label: invoice.invoiceNumber } : null,
      warehouse: warehouses.length > 1 ? warehouses.find((one) => one.id === head.warehouseId)?.name ?? "" : "",
      lines: wants.filter((want) => want.id === head.id).map((want) => ({ itemId: want.itemId, name: product.get(want.itemId)?.name ?? "", unit: product.get(want.itemId)?.unit ?? "", quantity: text(units(want.left)), kept: text(kept.get(`${want.id}|${want.itemId}`) ?? 0n) })),
    }
  })
  const word = foldForSearch((asked.search ?? "").trim()), skip = asked.skip ?? 0
  const mine = all.filter((one) => !asked.itemId || one.lines.some((line) => line.itemId === asked.itemId))
  // What ends first stands first: that is where a word is needed.
  const shown = mine.filter((one) => inGroup(one, asked.group ?? "all", today) && (!word || [one.counterparty, one.source?.label ?? "", ...one.lines.map((line) => line.name)].some((name) => foldForSearch(name).includes(word))))
    .sort((a, b) => (a.until < b.until ? -1 : a.until > b.until ? 1 : a.counterparty.localeCompare(b.counterparty, "az")))
  const lines = mine.flatMap((one) => one.lines), one = new Set(lines.map((line) => line.unit))
  return {
    rows: shown.slice(skip, skip + RESERVED_PAGE), more: shown.length > skip + RESERVED_PAGE, customers: new Set(mine.map((row) => row.counterpartyId)).size, today,
    counts: Object.fromEntries(RESERVE_GROUPS.map((group) => [group, mine.filter((row) => inGroup(row, group, today)).length])) as Record<ReserveGroup, number>,
    total: one.size === 1 ? { quantity: text(lines.reduce((sum, line) => sum + units(line.kept), 0n)), unit: lines[0].unit } : null,
  }
}

/** The sale of a promise: its customer, its place and what is not taken yet, at the prices the deal or the quote named (rule B-625). */
export async function readSaleOf(orgId: string, id: string): Promise<{ counterpartyId: string; counterparty: string; place: Place; invoiceId: string | null; lines: { itemId: string; name: string; unit: string; quantity: string; price: string | null }[] } | null> {
  const head = (await prisma.erpReservation.findFirst({ where: { organizationId: orgId, id, releasedAt: null }, select: { counterpartyId: true, legalEntityId: true, warehouseId: true, dealId: true, quoteId: true, invoiceId: true } })) as (Place & { counterpartyId: string; dealId: string | null; quoteId: string | null; invoiceId: string | null }) | null
  if (!head) return null
  const today = (await organizationNow(orgId)).slice(0, 10)
  const wants = (await openWants(prisma, orgId, today, { also: [id] })).filter((want) => want.id === id && units(want.left) > 0n)
  const source = head.dealId ? await readAsked(orgId, "deal", head.dealId) : head.quoteId ? await readAsked(orgId, "quote", head.quoteId) : null
  const [goods, company] = await Promise.all([
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: wants.map((want) => want.itemId) } }, select: { id: true, name: true, unit: true } }) as Promise<{ id: string; name: string; unit: string | null }[]>,
    prisma.company.findFirst({ where: { organizationId: orgId, id: head.counterpartyId }, select: { name: true } }) as Promise<{ name: string } | null>,
  ])
  return {
    counterpartyId: head.counterpartyId, counterparty: company?.name ?? "", place: { legalEntityId: head.legalEntityId, warehouseId: head.warehouseId }, invoiceId: head.invoiceId,
    lines: wants.map((want) => {
      const product = goods.find((one) => one.id === want.itemId)
      return { itemId: want.itemId, name: product?.name ?? "", unit: product?.unit ?? "", quantity: text(units(want.left)), price: source?.items.find((one) => one.itemId === want.itemId)?.price ?? null }
    }),
  }
}
