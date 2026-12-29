/**
 * Posting (ERP cards 015–017; rules B-404, B-414, B-312, D-1.3, D-1.4, D-1.5): the book of quantities gets the
 * document's lines, «Приход» or «Расход»; a correction of a posted document in an open month is a technical pair — a
 * storno of the lines in force and the new lines; «Отменить проведение» writes the storno alone. Nothing in the books
 * is changed or deleted: the total of a warehouse is the sum of the book, and the reports read only what is in force.
 *
 * Runs inside the transaction that has locked the document (`FOR UPDATE`): READ COMMITTED, a lock timeout, the
 * warehouse totals locked in the order of their keys.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { settleReservations } from "@/lib/erp/reserve-take"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { costOf, type CostedDocument, type CostedLine } from "@/lib/erp/cost-store"
import { hasMoney, moneyInForce, negateMoney, NO_MONEY, sameMoney, summedMoney, withCost, writeMoney, type MoneyLines } from "@/lib/erp/money-books"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

/** What a document's own posting is: an ordinary one, «Ввод остатков», «Операция», «Сторно документа». */
/** "return" — a document that follows an invoice (card 040): its lines may stand below zero. */
/** "cost_adjustment" — the difference a month writes at its end (card 047b): sums without a quantity, below zero too. */
export type PostingKind = "regular" | "opening" | "manual" | "closing" | "document_storno" | "return" | "cost_adjustment"
const ROWS_A_STATEMENT = 1000

/** «Приход» — onto the warehouse, «Расход» — off it. */
export type Direction = "in" | "out"
/** One line of the book: a quantity of an item that came to a warehouse of an organization, or left it, on a day. */
export interface StockLine {
  legalEntityId: string; itemId: string; warehouseId: string; date: string; direction: Direction; quantity: string
  /** The document's own line, for the words of a refusal. */
  lineNo?: number
}

const keyOf = (line: Pick<StockLine, "legalEntityId" | "itemId" | "warehouseId">) => `${line.legalEntityId}|${line.itemId}|${line.warehouseId}`
const lineKey = (line: StockLine) => `${keyOf(line)}|${line.date}|${line.direction}`
/** What the line does to the stock: an «Расход» takes away. */
const effect = (line: StockLine) => (line.direction === "out" ? -1n : 1n) * toUnits(line.quantity, SCALE.quantity)

/** What the document has in the book now: the lines in force, summed by place and day; storno pairs cancel out. */
export async function linesInForce(tx: Tx, orgId: string, documentId: string): Promise<StockLine[]> {
  const rows = (await tx.$queryRaw`
    SELECT "legalEntityId", "itemId", "warehouseId", to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", "direction", SUM("quantity")::text AS "quantity"
      FROM "wh_stock_moves" WHERE "organizationId" = ${orgId} AND "documentId" = ${documentId}
     GROUP BY "legalEntityId", "itemId", "warehouseId", "date", "direction"
    HAVING SUM("quantity") <> 0
     ORDER BY "legalEntityId", "itemId", "warehouseId", "date", "direction"`) as StockLine[]
  // Ordered as `summed` orders them: the database's collation is not the code's.
  return summed(rows)
}

/** The lines summed by place and day, in the order of the keys; zero lines drop out. */
export function summed(lines: readonly StockLine[]): StockLine[] {
  const sums = new Map<string, { line: StockLine; units: bigint }>()
  for (const line of lines) {
    const key = lineKey(line)
    const before = sums.get(key)
    sums.set(key, { line, units: (before?.units ?? 0n) + toUnits(line.quantity, SCALE.quantity) })
  }
  return [...sums.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .filter(([, { units }]) => units !== 0n)
    .map(([, { line, units }]) => ({ ...line, quantity: fromUnits(units, SCALE.quantity) }))
}

const same = (a: readonly StockLine[], b: readonly StockLine[]) =>
  a.length === b.length && a.every((line, index) => lineKey(line) === lineKey(b[index]) && line.quantity === b[index].quantity)

/** The storno of a document's quantities, on a day of its own (rule D-4.4). */
export const reversedStock = (lines: readonly StockLine[], date: string): StockLine[] => lines.map((line) => ({ ...negate(line), date }))
const negate = (line: StockLine): StockLine => ({ ...line, quantity: fromUnits(-toUnits(line.quantity, SCALE.quantity), SCALE.quantity) })

/** A document with more places than this holds the tenant's whole book of quantities for its moment, not a lock a place. */
const MANY_PLACES = 200
/**
 * The warehouse totals the lines touch, locked in the order of their keys: two postings of one item queue. An opening
 * stock of thousands of rows would take thousands of locks out of the server's shared table: it waits for the postings
 * under way and holds the book alone.
 */
async function lockTotals(tx: Tx, orgId: string, lines: readonly StockLine[]) {
  const keys = [...new Set(lines.map(keyOf))].sort()
  if (keys.length > MANY_PLACES) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wh_book:${orgId}`}))`
    return
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${`wh_book:${orgId}`}))`
  for (const key of keys) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wh_balance:${orgId}:${key}`}))`
  }
  // The batches of an item are one for all the warehouses: its sales from two of them queue here.
  for (const item of [...new Set(lines.map((line) => `${line.legalEntityId}|${line.itemId}`))].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wh_value:${orgId}:${item}`}))`
  }
}

/**
 * The debts of a counterparty, held until the document is written: two payments do not take one invoice twice, and an
 * invoice is not taken back while it is being paid. Whoever reads the debts to divide a payment takes it first.
 */
export async function lockDebts(tx: Tx, orgId: string, lines: readonly { legalEntityId: string; side: string; counterpartyId: string }[]) {
  for (const key of [...new Set(lines.map((line) => `${line.legalEntityId}:${line.side}:${line.counterpartyId}`))].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_debts:${orgId}:${key}`}))`
  }
}

async function writePosting(tx: Tx, orgId: string, userId: string, documentId: string, head: { postingNo: number; kind: PostingKind | "storno"; accounting: boolean; date: string }, lines: readonly StockLine[], money: MoneyLines) {
  const id = randomUUID()
  await tx.$executeRaw`
    INSERT INTO "erp_postings" ("organizationId", "id", "documentId", "postingNo", "kind", "accounting", "date", "authorId")
    VALUES (${orgId}, ${id}, ${documentId}, ${head.postingNo}, ${head.kind}, ${head.accounting}, ${head.date}::timestamp, ${userId})`
  const rows = lines.map((line, index) => Prisma.sql`(${orgId}, ${id}, ${index + 1}, ${documentId}, ${line.legalEntityId}, ${line.itemId}, ${line.warehouseId}, ${line.date}::timestamp, ${line.direction}, ${line.quantity}::numeric)`)
  // A statement takes so many values and no more: a long opening stock goes in by parts.
  for (let from = 0; from < rows.length; from += ROWS_A_STATEMENT) {
    await tx.$executeRaw`
      INSERT INTO "wh_stock_moves" ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "warehouseId", "date", "direction", "quantity")
      VALUES ${Prisma.join(rows.slice(from, from + ROWS_A_STATEMENT))}`
  }
  await writeMoney(tx, orgId, id, documentId, money)
}

interface Shortage {
  place: Pick<StockLine, "legalEntityId" | "itemId" | "warehouseId">; at: string; missing: bigint
  /** What there is without the document, and the line that asks for more: said of a document that takes goods. */
  stock?: bigint; line?: number
}
type Place = Shortage["place"]
const placeOf = ({ legalEntityId, itemId, warehouseId }: StockLine): Place => ({ legalEntityId, itemId, warehouseId })
const placesOf = (places: readonly Place[]) => places.map((place) => Prisma.sql`(${place.legalEntityId}, ${place.itemId}, ${place.warehouseId})`)

/**
 * What a document takes, against the stock of its own moment (rules B-312, B-313): the days after it are not asked, so a
 * sale entered with an earlier day passes when the goods were there on that day. A quantity posted again as it stands — a
 * recount of the cost — takes nothing new and is not asked.
 */
async function takenBeyond(tx: Tx, orgId: string, before: readonly StockLine[], after: readonly StockLine[], wanted: readonly StockLine[]): Promise<Shortage | null> {
  const stood = new Map(before.map((line) => [lineKey(line), line.quantity]))
  const taking = after.filter((line) => line.direction === "out" && effect(line) < 0n && stood.get(lineKey(line)) !== line.quantity)
  if (!taking.length) return null
  // Counted back from the total, so a document of today reads almost nothing of the book.
  const rows = (await tx.$queryRaw`
    WITH "asked"("legalEntityId", "itemId", "warehouseId", "at") AS (VALUES ${Prisma.join(taking.map((line) => Prisma.sql`(${line.legalEntityId}, ${line.itemId}, ${line.warehouseId}, ${line.date}::timestamp)`))})
    SELECT a."legalEntityId", a."itemId", a."warehouseId", to_char(a."at", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", ${stockAt(orgId, Prisma.sql`a`)}::text AS "left"
      FROM "asked" a
      LEFT JOIN "wh_balances" b ON b."organizationId" = ${orgId} AND b."legalEntityId" = a."legalEntityId" AND b."itemId" = a."itemId" AND b."warehouseId" = a."warehouseId"`) as (Place & { date: string; left: string })[]
  const left = new Map(rows.map((row) => [`${row.legalEntityId}|${row.itemId}|${row.warehouseId}|${row.date}`, toUnits(row.left, SCALE.quantity)]))
  const short = new Map(taking.flatMap((line) => {
    const units = left.get(`${keyOf(line)}|${line.date}`) ?? 0n
    return units < 0n ? [[lineKey(line), { line, missing: -units, stock: units - effect(line) }] as const] : []
  }))
  if (!short.size) return null
  // The first line of the document that asks for more than the lines above it have left.
  const asked = new Map<string, bigint>()
  for (const line of wanted) {
    const one = short.get(lineKey(line))
    if (!one) continue
    const sum = (asked.get(lineKey(line)) ?? 0n) - effect(line)
    asked.set(lineKey(line), sum)
    if (sum > one.stock) return { place: placeOf(line), at: line.date, missing: one.missing, stock: one.stock, line: line.lineNo }
  }
  const [{ line, missing, stock }] = short.values()
  return { place: placeOf(line), at: line.date, missing, stock }
}
/** The stock of a place `a` at its moment `at`: the total less what came after. */
const stockAt = (orgId: string, a: Prisma.Sql) => Prisma.sql`(COALESCE(b."quantity", 0) - COALESCE((
             SELECT SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END) FROM "wh_stock_moves" m
              WHERE m."organizationId" = ${orgId} AND m."legalEntityId" = ${a}."legalEntityId" AND m."itemId" = ${a}."itemId" AND m."warehouseId" = ${a}."warehouseId"
                AND m."date" > ${a}."at"), 0))`

/**
 * What came and is taken back — a receipt cancelled, marked, moved to a later day or corrected downwards, the goods of a
 * transfer on the warehouse they went to — against the stock at every date it touches, at the end of every month after,
 * and now (rule B-313, until it is seen in the program). A point is refused only when this document took from it: a
 * receipt that is added below an old shortage is not.
 */
async function takenBack(tx: Tx, orgId: string, before: readonly StockLine[], after: readonly StockLine[], now: string): Promise<Shortage | null> {
  const changes = new Map<string, { place: Place; moves: { date: string; units: bigint }[] }>()
  const note = (line: StockLine, sign: bigint) => {
    if (line.direction !== "in") return
    const one = changes.get(keyOf(line)) ?? { place: placeOf(line), moves: [] }
    one.moves.push({ date: line.date, units: sign * effect(line) })
    changes.set(keyOf(line), one)
  }
  for (const line of before) note(line, -1n)
  for (const line of after) note(line, 1n)
  const taking = [...changes.values()].filter(({ moves }) => {
    let sum = 0n
    return [...moves].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .some((move, index, all) => { sum += move.units; return sum < 0n && all[index + 1]?.date !== move.date })
  })
  if (!taking.length) return null

  const dates = [...new Set(taking.flatMap((one) => one.moves.map((move) => move.date)))].sort()
  const rows = (await tx.$queryRaw`
    WITH "place"("legalEntityId", "itemId", "warehouseId") AS (VALUES ${Prisma.join(placesOf(taking.map(({ place }) => place)))}),
    "last" AS (
      SELECT GREATEST(${now}::timestamp, ${dates[dates.length - 1]}::timestamp, MAX(m."date")) AS "day"
        FROM "place" p LEFT JOIN "wh_stock_moves" m ON m."organizationId" = ${orgId} AND m."legalEntityId" = p."legalEntityId" AND m."itemId" = p."itemId" AND m."warehouseId" = p."warehouseId"
    ),
    "point"("at") AS (
      SELECT unnest(ARRAY[${Prisma.join(dates)}]::timestamp[])
      UNION SELECT "month" + interval '1 month' - interval '1 second'
              FROM "last", generate_series(date_trunc('month', ${dates[0]}::timestamp), date_trunc('month', "last"."day"), interval '1 month') AS "month"
      UNION SELECT ${now}::timestamp WHERE ${now}::timestamp >= ${dates[0]}::timestamp
    ),
    "asked" AS (SELECT p.*, t."at" FROM "place" p CROSS JOIN "point" t)
    SELECT a."legalEntityId", a."itemId", a."warehouseId", to_char(a."at", 'YYYY-MM-DD"T"HH24:MI:SS') AS "at", ${stockAt(orgId, Prisma.sql`a`)}::text AS "stock"
      FROM "asked" a
      LEFT JOIN "wh_balances" b ON b."organizationId" = ${orgId} AND b."legalEntityId" = a."legalEntityId" AND b."itemId" = a."itemId" AND b."warehouseId" = a."warehouseId"
     ORDER BY a."at"`) as (Place & { at: string; stock: string })[]
  const byPlace = new Map(taking.map((one) => [`${one.place.legalEntityId}|${one.place.itemId}|${one.place.warehouseId}`, one]))
  for (const row of rows) {
    const units = toUnits(row.stock, SCALE.quantity)
    if (units >= 0n) continue
    const change = byPlace.get(`${row.legalEntityId}|${row.itemId}|${row.warehouseId}`)
    const taken = (change?.moves ?? []).filter((move) => move.date <= row.at).reduce((sum, move) => sum + move.units, 0n)
    if (change && taken < 0n) return { place: change.place, at: row.at, missing: -units }
  }
  return null
}

/** What the stock does not allow; nothing, when «Разрешить списание запасов при отсутствии остатков» is on (rule A-29). */
async function shortageOf(tx: Tx, orgId: string, before: readonly StockLine[], after: readonly StockLine[], wanted: readonly StockLine[], now: string): Promise<Shortage | null> {
  const shortage = (await takenBeyond(tx, orgId, before, after, wanted)) ?? (await takenBack(tx, orgId, before, after, now))
  if (!shortage) return null
  const [settings] = (await tx.$queryRaw`SELECT "allowNegativeStock" AS "allowed" FROM "erp_posting_settings" WHERE "organizationId" = ${orgId}`) as { allowed: boolean }[]
  return settings?.allowed ? null : shortage
}

/** The refusal names the line, the item, the warehouse, the moment, how much there is and how much is missing (rule B-313). */
async function refuseShortage(tx: Tx, orgId: string, shortage: Shortage): Promise<never> {
  const [item, warehouse] = await Promise.all([
    tx.product.findFirst({ where: { organizationId: orgId, id: shortage.place.itemId }, select: { name: true } }) as Promise<{ name: string } | null>,
    tx.erpWarehouse.findFirst({ where: { organizationId: orgId, id: shortage.place.warehouseId }, select: { name: true } }) as Promise<{ name: string } | null>,
  ])
  throw new ErpRefusal("NEGATIVE_STOCK", 409, {
    itemId: shortage.place.itemId, item: item?.name ?? "", warehouse: warehouse?.name ?? "", at: shortage.at, missing: fromUnits(shortage.missing, SCALE.quantity),
    ...(shortage.stock === undefined ? {} : { stock: fromUnits(shortage.stock, SCALE.quantity) }), ...(shortage.line ? { line: shortage.line } : {}),
  })
}

/**
 * Brings the books — the quantities and the money (money-books.ts) — to what is wanted: nothing, when what is in force
 * already is it; otherwise a storno of what is in force and the wanted lines. The first posting of a document is its
 * accounting posting; a pair that corrects it, and a storno alone, are technical. A document does not take goods that are not there (NEGATIVE_STOCK); the book's own check,
 * asked when the pair is whole, stands behind it. `now` — the organization's clock; `costed` — the goods of
 * the document, when what they cost is to be written with it (rule A-19a). Gives the number of the document's last posting.
 */
export async function bringBookTo(tx: Tx, orgId: string, userId: string, document: { id: string; postingNo: number; date: string; kind?: PostingKind }, wanted: readonly StockLine[], now: string, wantedMoney: MoneyLines = NO_MONEY, costed?: { document: CostedDocument; lines: readonly CostedLine[] }): Promise<number> {
  const target = summed(wanted)
  const inForce = await linesInForce(tx, orgId, document.id)
  const moneyWas = await moneyInForce(tx, orgId, document.id)
  await lockTotals(tx, orgId, [...inForce, ...target])
  await lockDebts(tx, orgId, [...moneyWas.settlements, ...wantedMoney.settlements])
  // What the goods cost is asked under the locks: the batches do not change until the posting is written.
  const money = summedMoney(costed ? withCost(wantedMoney, await costOf(tx, orgId, costed.document, costed.lines)) : wantedMoney)
  if (same(inForce, target) && sameMoney(moneyWas, money)) return document.postingNo
  const stood = inForce.length > 0 || hasMoney(moneyWas)
  let postingNo = document.postingNo
  try {
    await tx.$executeRawUnsafe('SET CONSTRAINTS "wh_balances_not_below_zero" DEFERRED')
    if (stood) {
      postingNo += 1
      await writePosting(tx, orgId, userId, document.id, { postingNo, kind: "storno", accounting: false, date: document.date }, inForce.map(negate), negateMoney(moneyWas))
    }
    if (target.length || hasMoney(money)) {
      postingNo += 1
      await writePosting(tx, orgId, userId, document.id, { postingNo, kind: document.kind ?? "regular", accounting: !stood, date: document.date }, target, money)
    }
    const shortage = await shortageOf(tx, orgId, inForce, target, wanted, now)
    if (shortage) await refuseShortage(tx, orgId, shortage)
    // What is there may be promised to somebody else (card 047f): asked when the quantities are written, under the same locks.
    await settleReservations(tx, orgId, document.id, inForce, target, wanted, now)
    await tx.$executeRawUnsafe('SET CONSTRAINTS "wh_balances_not_below_zero" IMMEDIATE')
  } catch (error) {
    if (String((error as { message?: string })?.message ?? "").includes("ERP_NEGATIVE_STOCK")) throw new ErpRefusal("NEGATIVE_STOCK", 409)
    throw error
  }
  return postingNo
}

/** What is on a warehouse on a day (the window «Подбор», rule B-306): the book summed up to the end of that second. */
export async function stockOn(tx: Tx, orgId: string, place: { legalEntityId: string; warehouseId: string; at: string }, itemIds: readonly string[]): Promise<Map<string, string>> {
  if (!itemIds.length) return new Map()
  const rows = (await tx.$queryRaw`
    SELECT "itemId", SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END)::text AS "quantity" FROM "wh_stock_moves"
     WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${place.legalEntityId} AND "warehouseId" = ${place.warehouseId}
       AND "date" <= ${place.at}::timestamp AND "itemId" IN (${Prisma.join([...itemIds])})
     GROUP BY "itemId"`) as { itemId: string; quantity: string }[]
  return new Map(rows.map((row) => [row.itemId, fromUnits(toUnits(row.quantity, SCALE.quantity), SCALE.quantity)]))
}

/** Everything a warehouse holds of an organization's goods at a moment: the items whose sum is not nothing. */
export async function stockOfWarehouse(tx: Tx, orgId: string, place: { legalEntityId: string; warehouseId: string; at: string }): Promise<Map<string, string>> {
  const rows = (await tx.$queryRaw`
    SELECT "itemId", SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END)::text AS "quantity" FROM "wh_stock_moves"
     WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${place.legalEntityId} AND "warehouseId" = ${place.warehouseId} AND "date" <= ${place.at}::timestamp
     GROUP BY "itemId" HAVING SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END) <> 0`) as { itemId: string; quantity: string }[]
  return new Map(rows.map((row) => [row.itemId, fromUnits(toUnits(row.quantity, SCALE.quantity), SCALE.quantity)]))
}
