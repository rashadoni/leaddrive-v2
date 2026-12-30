/**
 * «Оборудование» in the database (ERP card 047h, rules B-641–B-650). A thing is taken into the books by a document of its own — off the warehouse at what it cost
 * there, or against 000 when it was there before the books —, each month's closing writes its wear (`bringWear`), and another document takes it off when it breaks,
 * is lost or is to be sold. The sums are never typed over: they come from the batches, from the terms of the thing and from the count of assets.ts.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import {
  ASSET_ACCOUNTS, firstWear, LEAVE_ACCOUNT, percentOf, PLACE_ACCOUNTS, standing, sumOf, sumsProblem, WEAR_ARTICLE, wearOfMonth, yearsAhead,
  type AssetChange, type AssetInput, type AssetKind, type AssetLeave, type AssetPlace, type LeaveReason, type TermsInput, type WearMethod, type WearOf, type WearYear,
} from "@/lib/erp/assets"
import { monthBy } from "@/lib/erp/vat-offset"
import { closedFor } from "@/lib/erp/change-ban-store"
import { readChart } from "@/lib/erp/chart-store"
import { layersAt, readCostFrom, type CostedLine } from "@/lib/erp/cost-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { writeDocument } from "@/lib/erp/documents-store"
import { ASSET_IN_KIND, ASSET_OUT_KIND, MONTH_OPERATION_KIND, type DocumentState } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { factOf, NO_MONEY, type FactLine, type MoneyLines } from "@/lib/erp/money-books"
import { closingMoment } from "@/lib/erp/month-close"
import { NEW_ITEM } from "@/lib/erp/nomenclature"
import { createItem } from "@/lib/erp/nomenclature-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { bringBookTo, type StockLine } from "@/lib/erp/posting-store"
import { foldForSearch } from "@/lib/products/picker-groups"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's client or its transaction, as the other ERP stores take it
type Db = any
const units = (sum: unknown) => toUnits(String(sum ?? "0"), SCALE.money)
const money = (sum: unknown) => fromUnits(typeof sum === "bigint" ? sum : units(sum), SCALE.money)
const pieces = (count: unknown) => fromUnits(toUnits(String(count ?? "0"), SCALE.quantity), SCALE.quantity)
const monthOf = (value: Date) => value.toISOString().slice(0, 7)
const first = (month: string) => new Date(`${month}-01T00:00:00.000Z`)

interface Head { id: string; number: string; date: Date; state: DocumentState; operation: string; warehouseId: string | null; postingNo: number; comment: string; authorId: string }
interface TermRow { fromMonth: Date; method: WearMethod; percent: unknown; place: AssetPlace; costAccount: string; itemGroupId: string }
interface AssetRow {
  id: string; legalEntityId: string; name: string; kind: AssetKind; responsible: string; itemId: string | null; quantity: unknown; cost: unknown; openedWear: unknown; costAccount: string; wearAccount: string; updatedAt: Date
}
/** A thing with its papers and its terms: everything its wear is counted from. */
interface Thing { row: AssetRow; taken: Head; left: Head | null; terms: TermRow[] }
const HEAD = { id: true, number: true, date: true, state: true, operation: true, warehouseId: true, postingNo: true, comment: true, authorId: true } as const

async function readThings(db: Db, orgId: string, where: { legalEntityId?: string; ids?: readonly string[] }): Promise<Thing[]> {
  const rows: AssetRow[] = await db.erpAsset.findMany({ where: { organizationId: orgId, ...(where.legalEntityId ? { legalEntityId: where.legalEntityId } : {}), ...(where.ids ? { id: { in: [...where.ids] } } : {}) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })
  if (!rows.length) return []
  const ids = rows.map((row) => row.id)
  const [taken, left, terms] = [
    (await db.erpDocument.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: HEAD })) as Head[],
    (await db.erpDocument.findMany({ where: { organizationId: orgId, kind: ASSET_OUT_KIND, basedOnId: { in: ids }, state: "posted" }, select: { ...HEAD, basedOnId: true } })) as (Head & { basedOnId: string })[],
    (await db.erpAssetTerm.findMany({ where: { organizationId: orgId, assetId: { in: ids } }, select: { assetId: true, fromMonth: true, method: true, percent: true, place: true, costAccount: true, itemGroupId: true }, orderBy: { fromMonth: "asc" } })) as (TermRow & { assetId: string })[],
  ]
  return rows.flatMap((row) => {
    const paper = taken.find((one) => one.id === row.id)
    return paper && paper.state === "posted" ? [{ row, taken: paper, left: left.find((one) => one.basedOnId === row.id) ?? null, terms: terms.filter((one) => one.assetId === row.id) }] : []
  })
}
const wearFrom = (thing: Thing): WearOf => ({
  cost: money(thing.row.cost), opened: money(thing.row.openedWear), /* The month its first terms were written from: a thing taken in before the rule changed keeps its own. */ starts: monthOf(thing.terms[0].fromMonth), left: thing.left ? monthOf(thing.left.date) : null,
  terms: thing.terms.map((one) => ({ from: monthOf(one.fromMonth), method: one.method, percent: String(one.percent) })),
})
const termOn = (thing: Thing, month: string): TermRow => thing.terms.reduce((found, one) => (monthOf(one.fromMonth) <= month ? one : found), thing.terms[0])

// What it says to the books

/** «Amortizasiya» among the articles of the costs; a person's own of that name is taken as it is. */
async function wearArticle(db: Db, orgId: string): Promise<string> {
  const own: { id: string } | null = await db.erpCostItem.findFirst({ where: { organizationId: orgId, name: WEAR_ARTICLE.name }, select: { id: true } })
  if (own) return own.id
  await db.erpCostItem.createMany({ data: [{ organizationId: orgId, id: WEAR_ARTICLE.id, name: WEAR_ARTICLE.name }], skipDuplicates: true })
  return WEAR_ARTICLE.id
}
const wearFact = (thing: Thing, month: string, date: string, costItemId: string): FactLine[] => {
  const amount = wearOfMonth(wearFrom(thing), month), term = termOn(thing, month)
  return units(amount) === 0n ? [] : [factOf({
    legalEntityId: thing.row.legalEntityId, kind: "asset.wear", date, itemId: "", account: term.costAccount, placeAccount: thing.row.wearAccount, costItemId, itemGroupId: term.place === "making" ? term.itemGroupId : "", otherDocumentId: thing.row.id, amount,
  })]
}

/** The wear of a month, one line a thing; a thing that left in it has its last wear in its own paper (rule B-648). */
export async function bringWear(tx: Db, orgId: string, userId: string, documentId: string, place: { legalEntityId: string; month: string }, now: string): Promise<void> {
  const date = closingMoment(place.month), article = await wearArticle(tx, orgId)
  const things = (await readThings(tx, orgId, { legalEntityId: place.legalEntityId })).filter((one) => !one.left || monthOf(one.left.date) > place.month)
  await writeWear(tx, orgId, userId, documentId, date, now, { ...NO_MONEY, facts: things.flatMap((one) => wearFact(one, place.month, date, article)) })
}
export const takeBackWear = (tx: Db, orgId: string, userId: string, documentId: string, place: { month: string }, now: string) => writeWear(tx, orgId, userId, documentId, closingMoment(place.month), now, NO_MONEY)
async function writeWear(tx: Db, orgId: string, userId: string, id: string, date: string, now: string, wanted: MoneyLines) {
  const { postingNo }: { postingNo: number } = await tx.erpDocument.findFirstOrThrow({ where: { organizationId: orgId, id }, select: { postingNo: true } })
  const last = await bringBookTo(tx, orgId, userId, { id, postingNo, date }, [], now, wanted)
  if (last !== postingNo) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { postingNo: last } })
}

/** The paper that takes the thing into the books, brought to what the card says now; what it cost is what the batches gave (rule B-641). */
async function bringTaken(tx: Db, orgId: string, userId: string, thing: Pick<Thing, "row" | "taken">, now: string): Promise<void> {
  const { row, taken } = thing, date = wallClock(taken.date), { legalEntityId } = row
  let postingNo: number
  if (taken.operation === "warehouse") {
    const line = { itemId: row.itemId!, quantity: pieces(row.quantity) }
    const stock: StockLine[] = [{ legalEntityId, itemId: line.itemId, warehouseId: taken.warehouseId!, date, direction: "out", quantity: line.quantity, lineNo: 1 }]
    const costed: CostedLine[] = [{ ...line, amount: "0", account: row.costAccount, costItemId: "" }]
    postingNo = await bringBookTo(tx, orgId, userId, { id: row.id, postingNo: taken.postingNo, date }, stock, now, NO_MONEY, { document: { id: row.id, kind: ASSET_IN_KIND, legalEntityId, date }, lines: costed })
    const [{ cost }] = (await tx.$queryRaw`SELECT COALESCE(SUM("amount"), 0)::text AS "cost" FROM "erp_facts" WHERE "organizationId" = ${orgId} AND "documentId" = ${row.id} AND "kind" = 'asset.taken'`) as { cost: string }[]
    if (units(cost) <= 0n) throw new ErpRefusal("ASSET_WITHOUT_COST", 409, { field: "itemId" })
    if (money(cost) !== money(row.cost)) await tx.erpAsset.updateMany({ where: { organizationId: orgId, id: row.id }, data: { cost: money(cost), updatedAt: new Date() } })
    row.cost = money(cost)
  } else {
    const fact = (kind: "asset.opening" | "asset.openingWear", amount: string, more: Partial<FactLine>): FactLine[] => (units(amount) === 0n ? [] : [factOf({ legalEntityId, kind, date, itemId: "", otherDocumentId: row.id, amount, ...more })])
    postingNo = await bringBookTo(tx, orgId, userId, { id: row.id, postingNo: taken.postingNo, date, kind: "opening" }, [], now, {
      ...NO_MONEY, facts: [...fact("asset.opening", money(row.cost), { account: row.costAccount }), ...fact("asset.openingWear", money(row.openedWear), { placeAccount: row.wearAccount })],
    })
  }
  taken.postingNo = postingNo
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: row.id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
}

/**
 * The paper that takes it off (rule B-648): the wear of its last month, all that was worn against what it cost, and what was not — a loss when it broke or was
 * lost, or back to the warehouse at that sum when it is to be sold (rule B-649).
 */
async function bringLeft(tx: Db, orgId: string, userId: string, thing: Thing, now: string): Promise<void> {
  const left = thing.left
  if (!left) return
  const { row } = thing, date = wallClock(left.date), month = monthOf(left.date), { legalEntityId } = row
  const { worn, left: rest } = standing(wearFrom(thing), month)
  const fact = (kind: "asset.wearOff" | "asset.rest", amount: string, account: string): FactLine[] => (units(amount) === 0n ? [] : [factOf({ legalEntityId, kind, date, itemId: "", account, placeAccount: row.costAccount, otherDocumentId: row.id, amount })])
  const facts = [...wearFact(thing, month, date, await wearArticle(tx, orgId)), ...fact("asset.wearOff", worn, row.wearAccount), ...(left.operation === "sold" ? [] : fact("asset.rest", rest, LEAVE_ACCOUNT))]
  const sold = left.operation === "sold"
  const goods = { itemId: row.itemId!, quantity: pieces(row.quantity) }
  const postingNo = await bringBookTo(
    tx, orgId, userId, { id: left.id, postingNo: left.postingNo, date }, sold ? [{ ...goods, legalEntityId, warehouseId: left.warehouseId!, date, direction: "in", lineNo: 1 }] : [], now, { ...NO_MONEY, facts },
    sold ? { document: { id: left.id, kind: ASSET_OUT_KIND, legalEntityId, date }, lines: [{ ...goods, amount: rest, account: row.costAccount, costItemId: "" }] } : undefined,
  )
  left.postingNo = postingNo
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: left.id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
}

/** The things are held one by one: a card is changed, a month closed and a paper taken back in turn. */
async function holdThing(tx: Db, orgId: string, id: string): Promise<Thing> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  await tx.$queryRaw`SELECT "id" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND ("id" = ${id} OR "basedOnId" = ${id} AND "kind" = ${ASSET_OUT_KIND}) ORDER BY "id" FOR UPDATE`
  const [thing] = await readThings(tx, orgId, { ids: [id] })
  if (!thing) throw new ErpRefusal("ASSET_NOT_FOUND", 404)
  return thing
}

/** «Перепроведение» of a paper of a thing, in the order of the days with everything else that takes and brings goods. */
export async function postAssetAgain(orgId: string, userId: string, documentId: string): Promise<void> {
  const now = await organizationNow(orgId)
  const head: { kind: string; basedOnId: string | null } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id: documentId }, select: { kind: true, basedOnId: true } })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  await inTransaction(async (tx: Db) => {
    const thing = await holdThing(tx, orgId, head.kind === ASSET_OUT_KIND ? head.basedOnId! : documentId)
    if (head.kind === ASSET_IN_KIND) await bringTaken(tx, orgId, userId, thing, now)
    else await bringLeft(tx, orgId, userId, thing, now)
  })
}

/** «Дата ввода остатков» was changed (card 042): the things that were there before the books go to the new day with the other balances. */
export async function moveOwnedThings(tx: Db, orgId: string, userId: string, legalEntityId: string, moment: string, now: string): Promise<void> {
  for (const thing of (await readThings(tx, orgId, { legalEntityId })).filter((one) => one.taken.operation === "owned" && wallClock(one.taken.date) !== moment)) {
    if (thing.left && wallClock(thing.left.date) <= moment) throw new ErpRefusal("ASSET_LEFT_EARLIER", 409, { name: thing.row.name })
    const year = Number(moment.slice(0, 4)), starts = firstWear(moment, "owned")
    const number = thing.taken.date.getUTCFullYear() === year ? thing.taken.number : await nextNumber(tx, orgId, legalEntityId, ASSET_IN_KIND, year)
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: thing.row.id }, data: { date: asWallClock(moment), number, numberYear: year } })
    // The first terms stand from the first month of wear, wherever it goes; later ones that would fall before it go.
    const [begins] = thing.terms.filter((one) => monthOf(one.fromMonth) <= starts).slice(-1).concat(thing.terms.slice(0, 1))
    await tx.erpAssetTerm.deleteMany({ where: { organizationId: orgId, assetId: thing.row.id, fromMonth: { lte: first(starts) } } })
    await tx.erpAssetTerm.deleteMany({ where: { organizationId: orgId, assetId: thing.row.id, fromMonth: begins.fromMonth } })
    await tx.erpAssetTerm.create({ data: { organizationId: orgId, assetId: thing.row.id, ...begins, percent: String(begins.percent), fromMonth: first(starts), authorId: userId } })
    const [moved] = await readThings(tx, orgId, { ids: [thing.row.id] })
    await bringTaken(tx, orgId, userId, moved, now)
    await bringLeft(tx, orgId, userId, moved, now)
  }
}

// What the screens show

export interface AssetLine {
  id: string; number: string; name: string; kind: AssetKind; place: AssetPlace; percent: string; method: WearMethod; quantity: string; responsible: string; takenOn: string
  /** By the books: what it cost, what of it has gone into the costs, what is left. */
  cost: string; worn: string; left: string
  /** What the coming month takes; "0.00" — worn out already. */
  next: string
  gone: { reason: LeaveReason; on: string } | null
}
export interface AssetsHome {
  legalEntities: { id: string; name: string }[]; legalEntityId: string
  assets: AssetLine[]; gone: AssetLine[]; totals: { cost: string; worn: string; left: string }
  /** The first month whose wear is not in the books yet, and how much it takes. */
  next: { month: string; amount: string }
  /** Equipment that came to the warehouse and does not work yet. */
  waiting: number; today: string
}

/** What the books say of each thing: the wear written so far. */
async function wornInBooks(db: Db, orgId: string, ids: readonly string[]): Promise<Map<string, bigint>> {
  if (!ids.length) return new Map()
  const rows = (await db.$queryRaw`
    SELECT "otherDocumentId" AS "id", SUM("amount")::text AS "worn" FROM "erp_facts" WHERE "organizationId" = ${orgId} AND "kind" IN ('asset.wear', 'asset.openingWear') AND "otherDocumentId" IN (${Prisma.join([...ids])}) GROUP BY 1`) as { id: string; worn: string }[]
  return new Map(rows.map((row) => [row.id, units(row.worn)]))
}
async function entityOf(orgId: string, asked?: string): Promise<{ entities: { id: string; name: string }[]; id: string }> {
  const entities: { id: string; name: string }[] = await prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: [{ createdAt: "asc" }, { name: "asc" }] })
  const own = asked ? entities.find((one) => one.id === asked) : entities[0]
  if (asked && !own) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  return { entities, id: own?.id ?? "" }
}
/** The month after the last one whose wear is written; never later than this one. */
async function nextWear(orgId: string, legalEntityId: string, now: string, things: readonly Thing[]): Promise<string> {
  const last: { month: Date } | null = await prisma.erpMonthOperation.findFirst({ where: { organizationId: orgId, legalEntityId, operation: "wear", state: "done" }, select: { month: true }, orderBy: { month: "desc" } })
  const current = now.slice(0, 7), starts = things.map((one) => wearFrom(one).starts).sort()[0] ?? current
  const after = last ? monthBy(monthOf(last.month), 1) : starts
  return after < current ? after : current
}
const lineOf = (thing: Thing, written: bigint, month: string): AssetLine => {
  const term = termOn(thing, month), cost = units(thing.row.cost)
  // What has left is said by its paper: a month closed before that and not yet again still has a wear of it.
  const worn = thing.left ? units(standing(wearFrom(thing), monthOf(thing.left.date)).worn) : written
  return {
    id: thing.row.id, number: thing.taken.number, name: thing.row.name, kind: thing.row.kind, place: term.place, percent: fromUnits(toUnits(String(term.percent), 2), 2), method: term.method, quantity: pieces(thing.row.quantity), responsible: thing.row.responsible,
    takenOn: wallClock(thing.taken.date).slice(0, 10), cost: money(cost), worn: money(worn), left: money(cost - worn), next: thing.left ? "0.00" : wearOfMonth(wearFrom(thing), month),
    gone: thing.left ? { reason: thing.left.operation as LeaveReason, on: wallClock(thing.left.date).slice(0, 10) } : null,
  }
}
export async function readAssetsHome(orgId: string, asked?: string): Promise<AssetsHome> {
  const [{ entities, id }, now] = await Promise.all([entityOf(orgId, asked), organizationNow(orgId)])
  const things = id ? await readThings(prisma, orgId, { legalEntityId: id }) : []
  const [worn, month, waiting] = await Promise.all([wornInBooks(prisma, orgId, things.map((one) => one.row.id)), nextWear(orgId, id, now, things), id ? countWaiting(orgId, id) : 0])
  const lines = things.map((one) => lineOf(one, worn.get(one.row.id) ?? 0n, month))
  const working = lines.filter((one) => !one.gone)
  const sum = (of: "cost" | "worn" | "left" | "next") => money(working.reduce((all, one) => all + units(one[of]), 0n))
  return { legalEntities: entities, legalEntityId: id, assets: working.sort((a, b) => Number(units(b.cost) - units(a.cost))), gone: lines.filter((one) => one.gone), totals: { cost: sum("cost"), worn: sum("worn"), left: sum("left") }, next: { month, amount: sum("next") }, waiting, today: now.slice(0, 10) }
}

/** What stands there to be sold, not to work: a thing given for sale whose sale is not posted yet (rule B-649). */
const FOR_SALE = Prisma.sql`COALESCE((SELECT SUM(a."quantity") FROM "erp_documents" o JOIN "erp_assets" a ON a."organizationId" = o."organizationId" AND a."id" = o."basedOnId"
  WHERE o."organizationId" = b."organizationId" AND o."kind" = ${ASSET_OUT_KIND} AND o."operation" = 'sold' AND o."state" = 'posted' AND o."warehouseId" = b."warehouseId" AND a."itemId" = b."itemId"
    AND EXISTS (SELECT 1 FROM "erp_documents" s WHERE s."organizationId" = o."organizationId" AND s."kind" = 'sale' AND s."basedOnId" = o."id" AND s."state" = 'draft')), 0)`
async function countWaiting(orgId: string, legalEntityId: string): Promise<number> {
  const [{ count }] = (await prisma.$queryRaw`
    SELECT COUNT(*)::int AS "count" FROM "wh_balances" b JOIN "products" p ON p."organizationId" = b."organizationId" AND p."id" = b."itemId" AND p."erpKind" = 'equipment'
     WHERE b."organizationId" = ${orgId} AND b."legalEntityId" = ${legalEntityId} AND b."quantity" - ${FOR_SALE} >= 1`) as { count: number }[]
  return count
}

/** What stands on a warehouse and may begin to work: equipment first, any goods by their name. `batches` — what the count of the cost takes from, the earliest first. */
export interface AssetOffer { itemId: string; name: string; equipment: boolean; warehouseId: string; warehouseName: string; quantity: string; batches: { quantity: string; amount: string }[] }
export interface AssetChoice { legalEntities: { id: string; name: string }[]; legalEntityId: string; today: string; offers: AssetOffer[]; groups: { id: string; name: string }[]; openingOn: string | null; costFrom: string | null; accounts: { code: string; name: string }[] }
const SHOWN = 40
export async function readAssetChoice(orgId: string, asked: { legalEntityId?: string; search?: string; date?: string }): Promise<AssetChoice> {
  const [{ entities, id }, now, costFrom] = await Promise.all([entityOf(orgId, asked.legalEntityId), organizationNow(orgId), readCostFrom(prisma, orgId)])
  const words = foldForSearch((asked.search ?? "").trim())
  const [rows, groups, entity, chart] = [
    (await prisma.$queryRaw`
      SELECT b."itemId", p."name", COALESCE(p."sku", '') AS "sku", COALESCE(p."erpKind", 'goods') AS "kind", b."warehouseId", w."name" AS "warehouseName", b."quantity"::text AS "quantity"
        FROM "wh_balances" b JOIN "products" p ON p."organizationId" = b."organizationId" AND p."id" = b."itemId" JOIN "erp_warehouses" w ON w."organizationId" = b."organizationId" AND w."id" = b."warehouseId"
       WHERE b."organizationId" = ${orgId} AND b."legalEntityId" = ${id} AND b."quantity" >= 1 AND (${words !== ""} OR p."erpKind" = 'equipment' AND b."quantity" - ${FOR_SALE} >= 1)
       ORDER BY (p."erpKind" = 'equipment') DESC NULLS LAST, p."name", w."name" LIMIT 5000`) as { itemId: string; name: string; sku: string; kind: string; warehouseId: string; warehouseName: string; quantity: string }[],
    (await prisma.erpNomenclatureGroup.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } })) as { id: string; name: string }[],
    (await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id }, select: { openingOn: true } })) as { openingOn: Date | null } | null,
    await readChart(orgId),
  ]
  const shown = rows.filter((row) => !words || foldForSearch(`${row.name} ${row.sku}`).includes(words)).slice(0, SHOWN)
  const at = asked.date && asked.date < now.slice(0, 10) ? `${asked.date}T23:59:00` : now
  const batches = await layersAt(prisma, orgId, { legalEntityId: id, date: at, without: "" }, [...new Set(shown.map((row) => row.itemId))])
  return {
    legalEntities: entities, legalEntityId: id, today: now.slice(0, 10), groups, openingOn: entity?.openingOn?.toISOString().slice(0, 10) ?? null, costFrom,
    offers: shown.map((row) => ({ itemId: row.itemId, name: row.name, equipment: row.kind === "equipment", warehouseId: row.warehouseId, warehouseName: row.warehouseName, quantity: pieces(row.quantity), batches: (batches.get(row.itemId) ?? []).map((one) => ({ quantity: fromUnits(one.quantity, SCALE.quantity), amount: money(one.amount) })) })),
    accounts: chart.filter((one) => /^(202|711|712|721|731)\./.test(one.code) && !chart.some((other) => other.code.startsWith(`${one.code}.`))).map(({ code, name }) => ({ code, name })),
  }
}

export interface AssetEvent { what: "taken" | "owned" | "terms" | "wear" | "left"; on: string; amount: string; percent?: string; method?: WearMethod; place?: AssetPlace; reason?: LeaveReason; months?: number; supplier?: string; document?: { id: string; kind: string; number: string } }
export interface AssetCard extends AssetLine {
  legalEntityId: string; legalEntityName: string; itemId: string | null; itemGroupId: string; itemGroupName: string; accounts: { cost: string; wear: string; expense: string }; opened: string; owned: boolean
  /** The months the books have, the ones to come by the same count. */
  years: WearYear[]; starts: string; events: AssetEvent[]; terms: { from: string; method: WearMethod; percent: string; place: AssetPlace; costAccount: string; itemGroupId: string }[]
  groups: { id: string; name: string }[]; warehouses: { id: string; name: string }[]; today: string; nextMonth: string; leftId: string | null; saleId: string | null; /** The buyer has it: the sale is posted. */ saleDone: boolean
  /** Nothing is written of it but the paper that took it in: it may be taken back whole. */
  mayTakeBack: boolean
}
export async function readAsset(orgId: string, asked: string): Promise<AssetCard> {
  const paper: { basedOnId: string | null } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id: asked, kind: ASSET_OUT_KIND }, select: { basedOnId: true } })
  const id = paper?.basedOnId ?? asked
  const [[thing], now] = await Promise.all([readThings(prisma, orgId, { ids: [id] }), organizationNow(orgId)])
  if (!thing) throw new ErpRefusal("ASSET_NOT_FOUND", 404)
  const { row, taken, left } = thing, { legalEntityId } = row
  const [worn, month, entity, groups, warehouses, wears, bought, sale] = await Promise.all([
    wornInBooks(prisma, orgId, [id]), nextWear(orgId, legalEntityId, now, [thing]),
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { name: true } }) as Promise<{ name: string } | null>,
    prisma.erpNomenclatureGroup.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<{ id: string; name: string }[]>,
    prisma.$queryRaw`
      SELECT to_char("date", 'YYYY') AS "year", SUM("amount")::text AS "amount", COUNT(DISTINCT to_char("date", 'YYYY-MM'))::int AS "months", to_char(MAX("date"), 'YYYY-MM-DD') AS "on" FROM "erp_facts"
       WHERE "organizationId" = ${orgId} AND "kind" = 'asset.wear' AND "otherDocumentId" = ${id} GROUP BY 1 HAVING SUM("amount") <> 0 ORDER BY 1` as Promise<{ year: string; amount: string; months: number; on: string }[]>,
    prisma.$queryRaw`
      SELECT d."id", d."kind", d."number", COALESCE(c."name", '') AS "supplier" FROM "erp_facts" f JOIN "erp_documents" d ON d."organizationId" = f."organizationId" AND d."id" = f."layerId" LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
       WHERE f."organizationId" = ${orgId} AND f."documentId" = ${id} AND f."kind" = 'asset.taken' GROUP BY 1, 2, 3, 4 HAVING SUM(f."amount") > 0 ORDER BY MIN(d."date") LIMIT 1` as Promise<{ id: string; kind: string; number: string; supplier: string }[]>,
    (left ? prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: "sale", basedOnId: left.id, state: { not: "marked" } }, select: { id: true, state: true } }) : null) as Promise<{ id: string; state: string } | null>,
  ])
  const wear = wearFrom(thing), line = lineOf(thing, worn.get(id) ?? 0n, left ? monthOf(left.date) : month), term = termOn(thing, left ? monthOf(left.date) : month)
  const [came] = bought
  const day = (value: Date) => wallClock(value).slice(0, 10)
  const events: AssetEvent[] = [
    { what: taken.operation === "owned" ? "owned" : "taken", on: day(taken.date), amount: line.cost, supplier: came?.supplier ?? "", document: came ? { id: came.id, kind: came.kind, number: came.number } : undefined },
    ...thing.terms.map((one): AssetEvent => ({ what: "terms", on: `${monthOf(one.fromMonth)}-01`, amount: "", percent: fromUnits(toUnits(String(one.percent), 2), 2), method: one.method, place: one.place })),
    ...wears.map((one): AssetEvent => ({ what: "wear", on: one.on, amount: money(one.amount), months: one.months })),
    ...(left ? [{ what: "left", on: day(left.date), amount: standing(wear, monthOf(left.date)).left, reason: left.operation as LeaveReason, document: { id: left.id, kind: ASSET_OUT_KIND, number: left.number } } satisfies AssetEvent] : []),
  ]
  return {
    ...line, legalEntityId, legalEntityName: entity?.name ?? "", itemId: row.itemId, itemGroupId: term.itemGroupId, itemGroupName: groups.find((one) => one.id === term.itemGroupId)?.name ?? "", accounts: { cost: row.costAccount, wear: row.wearAccount, expense: term.costAccount },
    opened: money(row.openedWear), owned: taken.operation === "owned", years: yearsAhead(wear, String(Math.max(Number(wear.starts.slice(0, 4)), left ? Number(monthOf(left.date).slice(0, 4)) - 5 : Number(now.slice(0, 4)) - 2))), starts: wear.starts, events: events.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0)),
    terms: thing.terms.map((one) => ({ from: monthOf(one.fromMonth), method: one.method, percent: fromUnits(toUnits(String(one.percent), 2), 2), place: one.place, costAccount: one.costAccount, itemGroupId: one.itemGroupId })),
    groups, warehouses, today: now.slice(0, 10), nextMonth: month, leftId: left?.id ?? null, saleId: sale?.id ?? null, saleDone: sale?.state === "posted", mayTakeBack: !left && !wears.length,
  }
}

/** «Износ за месяц»: what each thing takes, whose expense it is, and whether the month has written it. */
export interface WearMonthView {
  legalEntities: { id: string; name: string }[]; legalEntityId: string; month: string; months: { from: string; to: string }
  rows: { id: string; name: string; kind: AssetKind; place: AssetPlace; amount: string; itemGroupName: string }[]; places: { place: AssetPlace; amount: string; names: string[] }[]; total: string
  state: "written" | "changed" | "waits"; documentId: string | null
}
export async function readWearMonth(orgId: string, asked: { legalEntityId?: string; month?: string }): Promise<WearMonthView> {
  const [{ entities, id }, now, groups] = await Promise.all([entityOf(orgId, asked.legalEntityId), organizationNow(orgId), prisma.erpNomenclatureGroup.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>])
  const things = id ? await readThings(prisma, orgId, { legalEntityId: id }) : []
  const from = things.map((one) => wearFrom(one).starts).sort()[0] ?? now.slice(0, 7)
  const month = asked.month ?? (await nextWear(orgId, id, now, things))
  const worked = things.filter((one) => units(wearOfMonth(wearFrom(one), month)) > 0n)
  const rows = worked.map((one) => { const term = termOn(one, month); return { id: one.row.id, name: one.row.name, kind: one.row.kind, place: term.place, amount: wearOfMonth(wearFrom(one), month), itemGroupName: groups.find((group) => group.id === term.itemGroupId)?.name ?? "" } })
    .sort((a, b) => Number(units(b.amount) - units(a.amount)))
  const total = rows.reduce((sum, one) => sum + units(one.amount), 0n)
  const written = (await prisma.$queryRaw`
    SELECT f."documentId", SUM(f."amount")::text AS "amount" FROM "erp_facts" f JOIN "erp_documents" d ON d."organizationId" = f."organizationId" AND d."id" = f."documentId" AND d."legalEntityId" = ${id}
     WHERE f."organizationId" = ${orgId} AND f."kind" = 'asset.wear' AND f."date" >= ${first(month)} AND f."date" < ${first(monthBy(month, 1))} GROUP BY 1 HAVING SUM(f."amount") <> 0`) as { documentId: string; amount: string }[]
  const books = written.reduce((sum, one) => sum + units(one.amount), 0n)
  const operation: { documentId: string | null } | null = await prisma.erpMonthOperation.findFirst({ where: { organizationId: orgId, legalEntityId: id, month: first(month), operation: "wear", state: "done" }, select: { documentId: true } })
  return {
    legalEntities: entities, legalEntityId: id, month, months: { from, to: now.slice(0, 7) }, rows, total: money(total),
    places: (["making", "sales", "office"] as const).flatMap((place) => { const own = rows.filter((one) => one.place === place); return own.length ? [{ place, amount: money(own.reduce((sum, one) => sum + units(one.amount), 0n)), names: own.map((one) => one.name) }] : [] }),
    state: books === total && (operation || total === 0n) ? "written" : books === 0n ? "waits" : "changed", documentId: operation?.documentId ?? null,
  }
}

/** «ƏV amortizasiyasının cədvəli»: what each thing stood at when the period began, what the period did to it, and where it stands at the end (rule B-650). */
export interface AssetSheetRow { id: string; number: string; name: string; before: { cost: string; worn: string; left: string }; came: string; worn: string; went: string; wornOff: string; after: { cost: string; worn: string; left: string } }
export interface AssetSheet { from: string; to: string; rows: AssetSheetRow[]; total: Omit<AssetSheetRow, "id" | "number" | "name"> }
export async function readAssetSheet(orgId: string, asked: { legalEntityId?: string; from?: string; to?: string }): Promise<AssetSheet & { legalEntities: { id: string; name: string }[]; legalEntityId: string }> {
  const [{ entities, id }, now] = await Promise.all([entityOf(orgId, asked.legalEntityId), organizationNow(orgId)])
  const from = asked.from ?? `${now.slice(0, 4)}-01`, to = asked.to && asked.to >= from ? asked.to : asked.to ? from : now.slice(0, 7)
  const facts = (await prisma.$queryRaw`
    SELECT CASE f."kind" WHEN 'asset.taken' THEN f."documentId" WHEN 'asset.back' THEN d."basedOnId" ELSE f."otherDocumentId" END AS "id", f."date" < ${first(from)} AS "before",
           SUM(CASE WHEN f."kind" IN ('asset.taken', 'asset.opening') THEN f."amount" ELSE 0 END)::text AS "came", SUM(CASE WHEN f."kind" IN ('asset.wear', 'asset.openingWear') THEN f."amount" ELSE 0 END)::text AS "worn",
           SUM(CASE WHEN f."kind" IN ('asset.wearOff', 'asset.rest', 'asset.back') THEN f."amount" ELSE 0 END)::text AS "went", SUM(CASE WHEN f."kind" = 'asset.wearOff' THEN f."amount" ELSE 0 END)::text AS "wornOff"
      FROM "erp_facts" f JOIN "erp_documents" d ON d."organizationId" = f."organizationId" AND d."id" = f."documentId"
     WHERE f."organizationId" = ${orgId} AND f."legalEntityId" = ${id} AND f."kind" LIKE 'asset.%' AND f."date" < ${first(monthBy(to, 1))} GROUP BY 1, 2`) as { id: string; before: boolean; came: string; worn: string; went: string; wornOff: string }[]
  const names: { id: string; name: string }[] = await prisma.erpAsset.findMany({ where: { organizationId: orgId, legalEntityId: id }, select: { id: true, name: true } })
  const numbers: { id: string; number: string }[] = names.length ? await prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: names.map((one) => one.id) } }, select: { id: true, number: true } }) : []
  type Sums = { cost: bigint; worn: bigint; came: bigint; add: bigint; went: bigint; off: bigint }
  const said = (sums: Sums) => ({
    before: { cost: money(sums.cost), worn: money(sums.worn), left: money(sums.cost - sums.worn) }, came: money(sums.came), worn: money(sums.add), went: money(sums.went), wornOff: money(sums.off),
    after: { cost: money(sums.cost + sums.came - sums.went), worn: money(sums.worn + sums.add - sums.off), left: money(sums.cost + sums.came - sums.went - (sums.worn + sums.add - sums.off)) },
  })
  const all: Sums = { cost: 0n, worn: 0n, came: 0n, add: 0n, went: 0n, off: 0n }
  const rows = names.flatMap((one) => {
    const early = facts.find((fact) => fact.id === one.id && fact.before), now = facts.find((fact) => fact.id === one.id && !fact.before)
    const sums: Sums = { cost: units(early?.came) - units(early?.went), worn: units(early?.worn) - units(early?.wornOff), came: units(now?.came), add: units(now?.worn), went: units(now?.went), off: units(now?.wornOff) }
    if (Object.values(sums).every((sum) => sum === 0n)) return []
    for (const key of Object.keys(all) as (keyof Sums)[]) all[key] += sums[key]
    return [{ id: one.id, number: numbers.find((row) => row.id === one.id)?.number ?? "", name: one.name, ...said(sums) }]
  }).sort((a, b) => a.number.localeCompare(b.number))
  return { legalEntities: entities, legalEntityId: id, from, to, rows, total: said(all) }
}

// What a person does

async function checkTerms(orgId: string, input: TermsInput): Promise<Omit<TermRow, "fromMonth" | "percent"> & { percent: string }> {
  const percent = percentOf(input.percent)
  if (!percent) throw new ErpRefusal("INVALID", 400, { field: "percent" })
  const costAccount = input.costAccount || PLACE_ACCOUNTS[input.place]
  if (input.costAccount && input.costAccount !== PLACE_ACCOUNTS[input.place] && !(await readChart(orgId)).some((one) => one.code === costAccount)) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { field: "costAccount", account: costAccount })
  const itemGroupId = input.place === "making" ? input.itemGroupId : ""
  if (itemGroupId && !(await prisma.erpNomenclatureGroup.findFirst({ where: { organizationId: orgId, id: itemGroupId }, select: { id: true } }))) throw new ErpRefusal("INVALID", 400, { field: "itemGroupId" })
  return { method: input.method, percent, place: input.place, costAccount, itemGroupId }
}

/** «Поставить на учёт» (rules B-641–B-647). Several of one kind stand in the books together or each with a card of its own. Gives the ids of the cards. */
export async function takeAsset(orgId: string, userId: string, input: AssetInput): Promise<string[]> {
  const pressed = await pressedBefore(orgId, input.key)
  if (pressed) return [pressed.documentId]
  await ensureAccountRules(orgId)
  const [terms, now, entity, costFrom] = await Promise.all([
    checkTerms(orgId, input), organizationNow(orgId), prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: input.legalEntityId }, select: { openingOn: true } }) as Promise<{ openingOn: Date | null } | null>, readCostFrom(prisma, orgId),
  ])
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  const today = now.slice(0, 10), openingOn = entity.openingOn?.toISOString().slice(0, 10)
  let cost = "0", worn = "0", moment: string
  if (input.source === "owned") {
    const [said, wear] = [sumOf(input.cost), sumOf(input.worn)]
    const problem = sumsProblem(said, wear)
    if (problem) throw new ErpRefusal("ASSET_SUMS", 400, problem)
    ;[cost, worn] = [said!, wear!]
    // The balances of an organization stand on one day: a thing that was there before stands with them (card 042).
    const day = openingOn ?? input.date
    if (!day) throw new ErpRefusal("REQUIRED", 400, { field: "date" })
    moment = `${day}T23:59:59`
  } else {
    if (!costFrom || input.date < costFrom) throw new ErpRefusal("ASSET_COST_NOT_KEPT", 409, { field: "date", from: costFrom })
    if (!(await prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: input.warehouseId }, select: { id: true } }))) throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404, { field: "warehouseId" })
    if (!(await prisma.product.findFirst({ where: { organizationId: orgId, id: input.itemId, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] }, select: { id: true } }))) throw new ErpRefusal("INVALID", 400, { field: "itemId" })
    moment = input.date === today ? now : `${input.date}T23:59:00`
  }
  if (moment.slice(0, 10) > today) throw new ErpRefusal("INVALID", 400, { field: "date" })
  const cards = input.source === "warehouse" && input.apart ? input.quantity : 1, each = cards > 1 ? 1 : input.quantity
  const accounts = ASSET_ACCOUNTS[input.kind], year = Number(moment.slice(0, 4))
  let ids: string[]
  try {
    ids = await inTransaction(async (tx: Db) => {
      const made: string[] = []
      for (let index = 0; index < cards; index += 1) {
        const head: Head = await tx.erpDocument.create({
          data: { organizationId: orgId, kind: ASSET_IN_KIND, operation: input.source, legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, ASSET_IN_KIND, year), numberYear: year, date: asWallClock(moment), state: "draft", priceMode: "in_sum", authorId: userId, warehouseId: input.source === "warehouse" ? input.warehouseId : null },
          select: HEAD,
        })
        const row: AssetRow = await tx.erpAsset.create({
          data: { organizationId: orgId, id: head.id, legalEntityId: input.legalEntityId, name: cards > 1 ? `${input.name} ${index + 1}` : input.name, kind: input.kind, responsible: input.responsible, itemId: input.source === "warehouse" ? input.itemId : null, quantity: String(each), cost, openedWear: worn, costAccount: accounts.cost, wearAccount: accounts.wear },
        })
        await tx.erpAssetTerm.create({ data: { organizationId: orgId, assetId: head.id, fromMonth: first(firstWear(moment, input.source)), ...terms, authorId: userId } })
        await bringTaken(tx, orgId, userId, { row, taken: head }, now)
        if (index === 0) await keepReceipt(tx, orgId, input.key, head.id, "post", head.postingNo)
        made.push(head.id)
      }
      return made
    })
  } catch (error) {
    const before = isPrisma(error, "P2002") ? await pressedBefore(orgId, input.key) : null
    if (before) return [before.documentId]
    throw error
  }
  const card = await readAsset(orgId, ids[0])
  await logAudit(orgId, "create", "erp_asset", ids[0], input.name, { newValue: { number: card.number, cards: ids.length, source: input.source, cost: card.cost, percent: terms.percent, method: terms.method, place: terms.place }, userId })
  return ids
}

/** Changes the card: its name, how it wears from a month on, what it came with, or takes the whole paper back (rules B-646, B-647). */
export async function changeAsset(orgId: string, userId: string, id: string, change: AssetChange, closes: boolean): Promise<AssetCard | null> {
  const before = await readAsset(orgId, id)
  const now = await organizationNow(orgId)
  const terms = change.action === "terms" ? await checkTerms(orgId, change) : null
  if (change.action === "terms") {
    if (change.from < before.starts) throw new ErpRefusal("ASSET_TERMS_EARLY", 409, { field: "from", from: before.starts })
    const closed = await closedFor(orgId, { legalEntityId: before.legalEntityId, kind: MONTH_OPERATION_KIND, date: closingMoment(change.from) }, { userId, closes })
    if (closed) throw new ErpRefusal("PERIOD_CLOSED", 409, { until: closed })
  }
  await inTransaction(async (tx: Db) => {
    const thing = await holdThing(tx, orgId, before.id)
    const again = async () => { const [fresh] = await readThings(tx, orgId, { ids: [before.id] }); await bringTaken(tx, orgId, userId, fresh, now); await bringLeft(tx, orgId, userId, fresh, now) }
    if (change.action === "about") {
      const accounts = ASSET_ACCOUNTS[change.kind]
      await tx.erpAsset.updateMany({ where: { organizationId: orgId, id: before.id }, data: { name: change.name, kind: change.kind, responsible: change.responsible, updatedAt: new Date(), ...(change.kind === thing.row.kind ? {} : { costAccount: accounts.cost, wearAccount: accounts.wear }) } })
      if (accounts.cost !== thing.row.costAccount || accounts.wear !== thing.row.wearAccount) {
        // The wear of the months behind stands on the account of the old kind: they would have to be closed again.
        if (!before.mayTakeBack) throw new ErpRefusal("ASSET_KIND_STANDS", 409, { field: "kind" })
        await again()
      }
    } else if (change.action === "terms") {
      await tx.erpAssetTerm.deleteMany({ where: { organizationId: orgId, assetId: before.id, fromMonth: first(change.from) } })
      await tx.erpAssetTerm.create({ data: { organizationId: orgId, assetId: before.id, fromMonth: first(change.from), ...terms!, authorId: userId } })
      await again()
    } else if (change.action === "sums") {
      if (thing.taken.operation !== "owned") throw new ErpRefusal("INVALID", 400, { field: "cost" })
      const [cost, worn] = [sumOf(change.cost), sumOf(change.worn)]
      const problem = sumsProblem(cost, worn)
      if (problem) throw new ErpRefusal("ASSET_SUMS", 400, problem)
      await tx.erpAsset.updateMany({ where: { organizationId: orgId, id: before.id }, data: { cost: cost!, openedWear: worn!, updatedAt: new Date() } })
      await again()
    } else {
      if (thing.left) throw new ErpRefusal("ASSET_LEFT", 409)
      const [{ written }] = (await tx.$queryRaw`SELECT EXISTS (SELECT 1 FROM "erp_facts" WHERE "organizationId" = ${orgId} AND "kind" = 'asset.wear' AND "otherDocumentId" = ${before.id} HAVING SUM("amount") <> 0) AS "written"`) as { written: boolean }[]
      if (written) throw new ErpRefusal("ASSET_WORN_ALREADY", 409)
      const postingNo = await bringBookTo(tx, orgId, userId, { id: before.id, postingNo: thing.taken.postingNo, date: wallClock(thing.taken.date) }, [], now)
      await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: before.id }, data: { state: "marked", postingNo, updatedAt: new Date() } })
    }
  })
  const said = (card: AssetCard) => ({ name: card.name, kind: card.kind, responsible: card.responsible, cost: card.cost, opened: card.opened, terms: card.terms.map((one) => `${one.from}:${one.method}:${one.percent}:${one.place}:${one.costAccount}`) })
  if (change.action === "take_back") {
    await logAudit(orgId, "delete", "erp_asset", before.id, before.name, { oldValue: { ...said(before), number: before.number }, userId })
    return null
  }
  const card = await readAsset(orgId, before.id)
  await logAudit(orgId, "update", "erp_asset", before.id, card.name, { oldValue: said(before), newValue: said(card), userId })
  return card
}

/**
 * «Списать или продать» (rules B-648, B-649). To be sold, the thing goes back to the warehouse at what is left of it, and an ordinary sale of it is made ready: its
 * price, the buyer and the VAT are written there, as of any goods.
 */
export async function leaveAsset(orgId: string, userId: string, id: string, input: AssetLeave): Promise<AssetCard> {
  const pressed = await pressedBefore(orgId, input.key)
  const before = await readAsset(orgId, id)
  if (pressed) return before
  if (before.gone) throw new ErpRefusal("ASSET_LEFT", 409)
  const [now, costFrom] = await Promise.all([organizationNow(orgId), readCostFrom(prisma, orgId)])
  const today = now.slice(0, 10)
  if (input.date > today || input.date < before.takenOn) throw new ErpRefusal("INVALID", 400, { field: "date" })
  const sold = input.reason === "sold"
  if (sold && (!costFrom || input.date < costFrom)) throw new ErpRefusal("ASSET_COST_NOT_KEPT", 409, { field: "date", from: costFrom })
  if (sold && !before.warehouses.some((one) => one.id === input.warehouseId)) throw new ErpRefusal("REQUIRED", 400, { field: "warehouseId" })
  // A thing that was there before the books has no goods behind it: to be sold it becomes goods first.
  const itemId = sold && !before.itemId ? await createItem(orgId, userId, { ...NEW_ITEM, erpKind: "equipment", name: before.name, fullName: "", sku: "", folderId: "", vatCode: "", nomenclatureGroupId: "", comment: "", price: 0, purchasePrice: null }, true) : before.itemId
  const year = Number(input.date.slice(0, 4))
  let paper = ""
  try {
    paper = await inTransaction(async (tx: Db) => {
      const thing = await holdThing(tx, orgId, before.id)
      if (thing.left) throw new ErpRefusal("ASSET_LEFT", 409)
      if (itemId !== thing.row.itemId) { await tx.erpAsset.updateMany({ where: { organizationId: orgId, id: before.id }, data: { itemId } }); thing.row.itemId = itemId }
      const taken = wallClock(thing.taken.date), at = input.date === today ? now : `${input.date}T09:00:00`
      const head: Head = await tx.erpDocument.create({
        data: { organizationId: orgId, kind: ASSET_OUT_KIND, operation: input.reason, basedOnId: before.id, legalEntityId: before.legalEntityId, number: await nextNumber(tx, orgId, before.legalEntityId, ASSET_OUT_KIND, year), numberYear: year, date: asWallClock(at > taken ? at : taken), state: "draft", priceMode: "in_sum", comment: input.comment, authorId: userId, warehouseId: sold ? input.warehouseId : null },
        select: HEAD,
      })
      await bringLeft(tx, orgId, userId, { ...thing, left: head }, now)
      await keepReceipt(tx, orgId, input.key, head.id, "post", head.postingNo)
      return head.id
    })
  } catch (error) {
    if (isPrisma(error, "P2002") && (await pressedBefore(orgId, input.key))) return readAsset(orgId, before.id)
    throw error
  }
  if (sold) {
    const date = input.date === today ? {} : { date: `${input.date}T18:00:00` }
    await writeDocument(orgId, userId, "sale", { legalEntityId: before.legalEntityId, ...date, comment: "", warehouseId: input.warehouseId, lines: [{ itemId: itemId!, quantity: before.quantity, price: "0", vatRate: "18" }] }, undefined, paper)
  }
  const card = await readAsset(orgId, before.id)
  await logAudit(orgId, "update", "erp_asset", before.id, card.name, { oldValue: { left: null }, newValue: { left: input.reason, on: input.date, worn: card.worn }, userId })
  return card
}
/** The thing did not leave after all: its paper is taken back, and it wears on (rule B-648). A sale made of it stands in the way. */
export async function returnAsset(orgId: string, userId: string, id: string): Promise<AssetCard> {
  const before = await readAsset(orgId, id)
  if (!before.leftId) return before
  const now = await organizationNow(orgId)
  await inTransaction(async (tx: Db) => {
    const { left } = await holdThing(tx, orgId, before.id)
    if (!left) return
    const sales: { id: string; state: string; number: string }[] = await tx.erpDocument.findMany({ where: { organizationId: orgId, kind: "sale", basedOnId: left.id, state: { not: "marked" } }, select: { id: true, state: true, number: true } })
    const posted = sales.find((one) => one.state === "posted")
    if (posted) throw new ErpRefusal("ASSET_SOLD", 409, { number: posted.number })
    if (sales.length) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: { in: sales.map((one) => one.id) } }, data: { state: "marked", updatedAt: new Date() } })
    const postingNo = await bringBookTo(tx, orgId, userId, { id: left.id, postingNo: left.postingNo, date: wallClock(left.date) }, [], now)
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: left.id }, data: { state: "marked", postingNo, updatedAt: new Date() } })
  })
  await logAudit(orgId, "update", "erp_asset", before.id, before.name, { oldValue: { left: before.gone?.reason, on: before.gone?.on }, newValue: { left: null }, userId })
  return readAsset(orgId, before.id)
}
