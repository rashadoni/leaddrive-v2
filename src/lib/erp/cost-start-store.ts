/**
 * «Учёт себестоимости товаров ведётся с» (ERP card 025, rule B-112): the month the cost is kept from, what stands in its
 * way — goods whose opening stock has no sum —, and the count of the documents already posted. They are counted by posting
 * each again, in the order of their days: the batches of the earlier ones are there when the later ones ask.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { postDocument } from "@/lib/erp/documents-store"
import { isReturnKind, STOCK_DIRECTION, type StockKind } from "@/lib/erp/documents"
import { pressReturn } from "@/lib/erp/returns-store"
import { repeatReversalsOf } from "@/lib/erp/operations-store"
import { readCostFrom } from "@/lib/erp/cost-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"

const KINDS: StockKind[] = [...(Object.keys(STOCK_DIRECTION) as StockKind[]), "receipt_correction"]
const AT_ONCE = 25
const NAMED = 5

/** Where the count has come to: the last document counted. */
export interface CountedTo { date: string; takes: boolean; id: string }
export interface CostStart {
  from: string | null
  /** The month to offer first: the earliest a document stands in, so nothing on the shelves is left without a cost. */
  offered: string
  today: string
  /** Of the asked month: how many posted documents get a cost, by kind. */
  documents: { kind: StockKind; count: number }[]
  /** Goods that stood on the shelves before the month and whose cost nothing says. */
  unknown: { count: number; names: string[] }
  /** Lines of the opening stock without a sum: until it is written, the price of the last purchase is taken (rule B-485). */
  unpriced: { count: number; names: string[]; documentId: string | null }
}

const monthOf = (day: string) => `${day.slice(0, 7)}-01`
const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

export async function readCostStart(orgId: string, asked?: string): Promise<CostStart> {
  const [from, now, first] = await Promise.all([
    readCostFrom(prisma, orgId), organizationNow(orgId),
    // An opening stock is written on the last day before the start: the start is the day after it.
    prisma.$queryRaw`
      SELECT to_char(MIN(CASE WHEN "kind" = 'opening' THEN "date" + interval '1 day' ELSE "date" END), 'YYYY-MM-DD') AS "day"
        FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "state" = 'posted' AND "kind" IN (${Prisma.join(KINDS)})` as Promise<{ day: string | null }[]>,
  ])
  const today = now.slice(0, 10)
  const offered = monthOf(first[0]?.day ?? today)
  const month = asked ?? from ?? offered
  const eve = dayBefore(month)
  const [documents, unknown, unpriced] = await Promise.all([
    prisma.$queryRaw`
      SELECT "kind", COUNT(*)::int AS "count" FROM "erp_documents"
       WHERE "organizationId" = ${orgId} AND "state" = 'posted' AND "kind" IN (${Prisma.join(KINDS)})
         AND ("date" >= ${month}::date OR ("kind" = 'opening' AND "date" >= ${eve}::date))
       GROUP BY "kind" ORDER BY "count" DESC, "kind"` as Promise<{ kind: StockKind; count: number }[]>,
    prisma.$queryRaw`
      SELECT p."name" FROM "wh_stock_moves" m
        JOIN "erp_documents" d ON d."organizationId" = m."organizationId" AND d."id" = m."documentId"
        JOIN "products" p ON p."organizationId" = m."organizationId" AND p."id" = m."itemId"
       WHERE m."organizationId" = ${orgId} AND m."date" < ${month}::date AND NOT (d."kind" = 'opening' AND m."date" >= ${eve}::date)
       GROUP BY m."itemId", p."name" HAVING SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END) > 0 ORDER BY p."name"` as Promise<{ name: string }[]>,
    prisma.$queryRaw`
      SELECT p."name", d."id" FROM "erp_document_lines" l
        JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId"
        JOIN "products" p ON p."organizationId" = l."organizationId" AND p."id" = l."itemId"
       WHERE l."organizationId" = ${orgId} AND d."kind" = 'opening' AND d."state" = 'posted' AND d."date" >= ${eve}::date AND l."total" = 0
       ORDER BY d."date", l."lineNo"` as Promise<{ name: string; id: string }[]>,
  ])
  const names = (rows: { name: string }[]) => ({ count: new Set(rows.map((row) => row.name)).size, names: [...new Set(rows.map((row) => row.name))].slice(0, NAMED) })
  return { from, offered, today, documents, unknown: names(unknown), unpriced: { ...names(unpriced), documentId: unpriced[0]?.id ?? null } }
}

/** The first day of a month, not later than the next one: a start far ahead is a mistake of the year. */
export async function writeCostFrom(orgId: string, userId: string, from: string): Promise<void> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const [year, month] = today.split("-").map(Number)
  const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
  if (monthOf(from) !== from || from > next) throw new ErpRefusal("INVALID", 400, { field: "from" })
  await prisma.erpPostingSettings.upsert({
    where: { organizationId: orgId }, create: { organizationId: orgId, costFrom: new Date(`${from}T00:00:00Z`), updatedById: userId },
    update: { costFrom: new Date(`${from}T00:00:00Z`), updatedById: userId },
  })
}

/** Counts the next documents after `after`; `left` — how many wait still, `next` — null when all are counted. */
export async function countCost(orgId: string, userId: string, after: CountedTo | null): Promise<{ done: number; left: number; next: CountedTo | null; failed: { id: string; kind: StockKind; number: string }[] }> {
  const from = await readCostFrom(prisma, orgId)
  if (!from) throw new ErpRefusal("COST_NOT_STARTED", 409)
  // Of one second, what brings goods is before what takes them.
  const takes = Prisma.sql`(d."kind" NOT IN ('receipt', 'surplus', 'opening'))`
  // What carries a cost by the setting, and what carries one written under an earlier month that is no longer kept.
  const rows = (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", ${takes} AS "takes" FROM "erp_documents" d
     WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND d."kind" IN (${Prisma.join(KINDS)})
       AND (d."date" >= ${dayBefore(from)}::date OR EXISTS (SELECT 1 FROM "wh_value_entries" e WHERE e."organizationId" = d."organizationId" AND e."documentId" = d."id"))
       ${after ? Prisma.sql`AND (d."date", ${takes}, d."id") > (${after.date}::timestamp, ${after.takes}::boolean, ${after.id})` : Prisma.empty}
     ORDER BY d."date", ${takes}, d."id"`) as { id: string; kind: StockKind; number: string; date: string; takes: boolean }[]
  const now = rows.slice(0, AT_ONCE)
  const failed: { id: string; kind: StockKind; number: string }[] = []
  for (const row of now) {
    try {
      if (isReturnKind(row.kind)) await pressReturn(orgId, userId, row.kind, row.id, "post")
      else await postDocument(orgId, userId, row.kind, row.id)
      // Its storno takes back what the document has now.
      await repeatReversalsOf(orgId, userId, row.id)
    } catch (error) {
      // One document the books refuse today does not hold the others: it is named, and its cost stays as it was.
      if (!(error instanceof ErpRefusal)) throw error
      failed.push({ id: row.id, kind: row.kind, number: row.number })
    }
  }
  const last = now[now.length - 1]
  const left = rows.length - now.length
  return { done: now.length, left, next: left > 0 && last ? { date: last.date, takes: last.takes, id: last.id } : null, failed }
}
