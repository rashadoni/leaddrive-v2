/**
 * «Корректировка стоимости номенклатуры» of a month (ERP card 047k, rule D-14.6): customs, carriage and VAT nobody takes that came after a part of the goods had been sold lie on what is left of the batch. The
 * closing gives every part that left its own share — a sale, a write-off, what the workshop took — and leaves the rest where the goods are. By FIFO nothing else is adjusted.
 */
import { Prisma } from "@prisma/client"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { LANDED_KIND, MONTH_OPERATION_KIND, VAT_WRITEOFF_KIND } from "@/lib/erp/documents"
import { lateShares } from "@/lib/erp/landed"
import { factOf, NO_MONEY, type FactKind, type FactLine, type MoneyLines, type ValueLine } from "@/lib/erp/money-books"
import { closingMoment } from "@/lib/erp/month-close"
import { holdGoods } from "@/lib/erp/output-cost-store"
import { bringBookTo } from "@/lib/erp/posting-store"
import { monthBy } from "@/lib/erp/vat-offset"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's client or its transaction, as the other ERP stores take it
type Db = any
export interface SharesPlace { legalEntityId: string; month: string }
const first = (month: string) => `${month}-01`
const pieces = (text: string) => toUnits(text, SCALE.quantity)
const units = (text: string) => toUnits(text, SCALE.money)

interface Moved { layerId: string; itemId: string; documentId: string; kind: string; at: string; /** Of goods a buyer brought back: the moment they had left. */ left: string; direction: "in" | "out"; quantity: string; amount: string }
interface Gone { layerId: string; itemId: string; documentId: string; kind: FactKind; account: string; costItemId: string; itemGroupId: string; madeItemId: string; rulesDay: string; quantity: string }

/** What the closing of the month says of the batches that got a paper in it: the share of each part that left, by what it was. */
export async function readLateShares(db: Db, orgId: string, place: SharesPlace): Promise<MoneyLines> {
  const { legalEntityId, month } = place, end = Prisma.sql`${first(monthBy(month, 1))}::date`, date = closingMoment(month)
  const papers = (await db.$queryRaw`
    SELECT DISTINCT e."layerId", e."itemId" FROM "wh_value_entries" e JOIN "erp_documents" d ON d."organizationId" = e."organizationId" AND d."id" = e."documentId" AND d."kind" IN (${LANDED_KIND}, ${VAT_WRITEOFF_KIND})
     WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${legalEntityId} AND e."date" >= ${first(month)}::date AND e."date" < ${end}
     GROUP BY e."layerId", e."itemId", e."documentId" HAVING SUM(e."amount") <> 0`) as { layerId: string; itemId: string }[]
  if (!papers.length) return NO_MONEY
  const layers = Prisma.join([...new Set(papers.map((one) => one.layerId))])
  // This month's own adjustment is what is being written: it is not among what it is counted from. The ones of the months before are.
  const own = (alias: string) => Prisma.sql`NOT EXISTS (SELECT 1 FROM "erp_documents" w WHERE w."organizationId" = ${orgId} AND w."id" = ${Prisma.raw(alias)}."documentId" AND w."kind" = ${MONTH_OPERATION_KIND} AND w."date" >= ${first(month)}::date)`
  const [moved, gone] = (await Promise.all([
    db.$queryRaw`
      SELECT e."layerId", e."itemId", e."documentId", d."kind", to_char(e."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "at", to_char(COALESCE(s."date", e."date"), 'YYYY-MM-DD"T"HH24:MI:SS') AS "left", e."direction", SUM(e."quantity")::text AS "quantity", SUM(e."amount")::text AS "amount"
        FROM "wh_value_entries" e JOIN "erp_documents" d ON d."organizationId" = e."organizationId" AND d."id" = e."documentId"
        LEFT JOIN "erp_documents" s ON d."kind" = 'customer_return' AND s."organizationId" = d."organizationId" AND s."id" = d."basedOnId"
       WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${legalEntityId} AND e."layerId" IN (${layers}) AND e."date" < ${end} AND ${own("e")}
       GROUP BY e."layerId", e."itemId", e."documentId", d."kind", e."date", s."date", e."direction" HAVING SUM(e."quantity") <> 0 OR SUM(e."amount") <> 0
       ORDER BY e."date", e."direction", e."documentId"`,
    db.$queryRaw`
      SELECT f."layerId", f."itemId", f."documentId", f."kind", f."account", f."costItemId", f."itemGroupId", f."madeItemId", COALESCE(NULLIF(f."rulesDay", ''), to_char(f."date", 'YYYY-MM-DD')) AS "rulesDay", SUM(f."quantity")::text AS "quantity"
        FROM "erp_facts" f
       WHERE f."organizationId" = ${orgId} AND f."legalEntityId" = ${legalEntityId} AND f."layerId" IN (${layers}) AND f."kind" IN ('sale.cost', 'writeoff.cost', 'requisition.cost', 'return.cost', 'production.material') AND f."date" < ${end} AND ${own("f")}
       GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9 HAVING SUM(f."quantity") <> 0 ORDER BY 1, 2, 3, 4, 5, 6, 7, 8, 9`,
  ])) as [Moved[], Gone[]]

  const facts = new Map<string, FactLine>(), value: ValueLine[] = []
  for (const batch of papers) {
    const of = <T extends { layerId: string; itemId: string }>(rows: readonly T[]) => rows.filter((row) => row.layerId === batch.layerId && row.itemId === batch.itemId)
    const rows = of(moved), parts = of(gone)
    const came = rows.filter((row) => row.documentId === batch.layerId && row.direction === "in").reduce((sum, row) => sum + pieces(row.quantity), 0n)
    let left = 0n, rest = 0n, arrived = false
    const said: { at: string; amount: string; left: string }[] = []
    for (const row of rows) {
      const sign = row.direction === "in" ? 1n : -1n
      if ((row.kind === LANDED_KIND || row.kind === VAT_WRITEOFF_KIND) && row.at.slice(0, 7) === month) said.push({ at: row.at, amount: row.amount, left: fromUnits(arrived ? left : came, SCALE.quantity) })
      // A price that changed when nothing was left stays where the program leaves it (rule B-475): only what the papers put is taken away.
      if (!(row.kind === "receipt_correction" && arrived && left === 0n)) rest += sign * units(row.amount)
      left += sign * pieces(row.quantity)
      arrived ||= left > 0n
    }
    const leftAt = new Map(rows.map((row) => [row.documentId, row.left]))
    const shares = lateShares(
      { quantity: fromUnits(came, SCALE.quantity), papers: said, left: fromUnits(left, SCALE.quantity), rest: fromUnits(rest, SCALE.money) },
      parts.map((part) => ({ quantity: part.quantity, before: said.map((paper) => (leftAt.get(part.documentId) ?? "") < paper.at) })),
    )
    let out = 0n
    parts.forEach((part, index) => {
      const share = units(shares[index])
      if (share === 0n) return
      out += share
      const { kind, account, costItemId, itemGroupId, madeItemId, rulesDay } = part
      const key = JSON.stringify([batch.layerId, batch.itemId, kind, account, costItemId, itemGroupId, madeItemId, rulesDay]), stood = facts.get(key)
      facts.set(key, factOf({ legalEntityId, date, kind, account, costItemId, itemGroupId, madeItemId, rulesDay, itemId: batch.itemId, layerId: batch.layerId, amount: fromUnits((stood ? units(stood.amount) : 0n) + share, SCALE.money) }))
    })
    if (out !== 0n) value.push({ legalEntityId, itemId: batch.itemId, layerId: batch.layerId, date, direction: "out", quantity: "0", amount: fromUnits(out, SCALE.money) })
  }
  return { ...NO_MONEY, facts: [...facts.values()].filter((fact) => units(fact.amount) !== 0n), value }
}

/** «Выполнить операцию»: what is said already is not written again. */
export async function bringLateShares(tx: Db, orgId: string, userId: string, documentId: string, place: SharesPlace, now: string): Promise<void> {
  await holdGoods(tx, orgId)
  await write(tx, orgId, userId, documentId, place.month, now, await readLateShares(tx, orgId, place))
}
/** «Отменить операцию»: the papers lie on what is left again. */
export const takeBackLateShares = (tx: Db, orgId: string, userId: string, documentId: string, place: Pick<SharesPlace, "month">, now: string): Promise<void> => write(tx, orgId, userId, documentId, place.month, now, NO_MONEY)
async function write(tx: Db, orgId: string, userId: string, id: string, month: string, now: string, wanted: MoneyLines): Promise<void> {
  const { postingNo }: { postingNo: number } = await tx.erpDocument.findFirstOrThrow({ where: { organizationId: orgId, id }, select: { postingNo: true } })
  const last = await bringBookTo(tx, orgId, userId, { id, postingNo, date: closingMoment(month), kind: "cost_adjustment" }, [], now, wanted)
  if (last !== postingNo) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { postingNo: last } })
}
