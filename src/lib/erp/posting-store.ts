/**
 * Posting (ERP card 015, rules B-404, D-1.3, D-1.4, D-1.5): the book of quantities gets the document's lines; a
 * correction of a posted document in an open month is a technical pair — a storno of the lines in force and the new
 * lines; «Отменить проведение» writes the storno alone. Nothing in the books is changed or deleted: the total of a
 * warehouse is the sum of the book, and the reports read only what is in force.
 *
 * Runs inside the transaction that has locked the document (`FOR UPDATE`): READ COMMITTED, a lock timeout, the
 * warehouse totals locked in the order of their keys.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

/** One line of the book: a quantity of an item on a warehouse of an organization, on a day. */
export interface StockLine { legalEntityId: string; itemId: string; warehouseId: string; date: string; quantity: string }

const keyOf = (line: Pick<StockLine, "legalEntityId" | "itemId" | "warehouseId">) => `${line.legalEntityId}|${line.itemId}|${line.warehouseId}`
const lineKey = (line: StockLine) => `${keyOf(line)}|${line.date}`

/** What the document has in the book now: the lines in force, summed by place and day; storno pairs cancel out. */
export async function linesInForce(tx: Tx, orgId: string, documentId: string): Promise<StockLine[]> {
  const rows = (await tx.$queryRaw`
    SELECT "legalEntityId", "itemId", "warehouseId", to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", SUM("quantity")::text AS "quantity"
      FROM "wh_stock_moves" WHERE "organizationId" = ${orgId} AND "documentId" = ${documentId}
     GROUP BY "legalEntityId", "itemId", "warehouseId", "date"
    HAVING SUM("quantity") <> 0
     ORDER BY "legalEntityId", "itemId", "warehouseId", "date"`) as StockLine[]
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

const negate = (line: StockLine): StockLine => ({ ...line, quantity: fromUnits(-toUnits(line.quantity, SCALE.quantity), SCALE.quantity) })

/** The warehouse totals the lines touch, locked in the order of their keys: two postings of one item queue. */
async function lockTotals(tx: Tx, orgId: string, lines: readonly StockLine[]) {
  for (const key of [...new Set(lines.map(keyOf))].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wh_balance:${orgId}:${key}`}))`
  }
}

async function writePosting(tx: Tx, orgId: string, userId: string, documentId: string, head: { postingNo: number; kind: "regular" | "storno"; accounting: boolean; date: string }, lines: readonly StockLine[]) {
  const id = randomUUID()
  await tx.$executeRaw`
    INSERT INTO "erp_postings" ("organizationId", "id", "documentId", "postingNo", "kind", "accounting", "date", "authorId")
    VALUES (${orgId}, ${id}, ${documentId}, ${head.postingNo}, ${head.kind}, ${head.accounting}, ${head.date}::timestamp, ${userId})`
  if (!lines.length) return
  const rows = lines.map((line, index) => Prisma.sql`(${orgId}, ${id}, ${index + 1}, ${documentId}, ${line.legalEntityId}, ${line.itemId}, ${line.warehouseId}, ${line.date}::timestamp, ${line.quantity}::numeric)`)
  await tx.$executeRaw`
    INSERT INTO "wh_stock_moves" ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "warehouseId", "date", "quantity")
    VALUES ${Prisma.join(rows)}`
}

/**
 * Brings the book to `wanted`: nothing, when what is in force already is it; otherwise a storno of what is in force
 * and the wanted lines. The first posting of a document is its accounting posting; a pair that corrects it, and a
 * storno alone, are technical. Stock does not go below zero: the book's own check answers NEGATIVE_STOCK. Gives the
 * number of the document's last posting.
 */
export async function bringBookTo(tx: Tx, orgId: string, userId: string, document: { id: string; postingNo: number; date: string }, wanted: readonly StockLine[]): Promise<number> {
  const target = summed(wanted)
  const inForce = await linesInForce(tx, orgId, document.id)
  if (same(inForce, target)) return document.postingNo
  await lockTotals(tx, orgId, [...inForce, ...target])
  let postingNo = document.postingNo
  try {
    if (inForce.length) {
      postingNo += 1
      await writePosting(tx, orgId, userId, document.id, { postingNo, kind: "storno", accounting: false, date: document.date }, inForce.map(negate))
    }
    if (target.length) {
      postingNo += 1
      await writePosting(tx, orgId, userId, document.id, { postingNo, kind: "regular", accounting: inForce.length === 0, date: document.date }, target)
    }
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
    SELECT "itemId", SUM("quantity")::text AS "quantity" FROM "wh_stock_moves"
     WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${place.legalEntityId} AND "warehouseId" = ${place.warehouseId}
       AND "date" <= ${place.at}::timestamp AND "itemId" IN (${Prisma.join([...itemIds])})
     GROUP BY "itemId"`) as { itemId: string; quantity: string }[]
  return new Map(rows.map((row) => [row.itemId, fromUnits(toUnits(row.quantity, SCALE.quantity), SCALE.quantity)]))
}
