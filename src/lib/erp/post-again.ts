/**
 * Posting documents again in the order of their days (ERP cards 025, 044; note 31): a document entered with an earlier day does not change the ones after
 * it, and this is how they ask the batches anew — «Перепроведение документов» of the program. What does not change writes nothing.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { postDocument } from "@/lib/erp/documents-store"
import { isReturnKind, STOCK_DIRECTION, type StockKind } from "@/lib/erp/documents"
import { asClosing } from "@/lib/erp/document-writes"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { repeatReversalsOf } from "@/lib/erp/operations-store"
import { pressReturn } from "@/lib/erp/returns-store"

/** Whatever brings goods, takes them or changes what they cost. */
export const COSTED_KINDS: readonly StockKind[] = [...(Object.keys(STOCK_DIRECTION) as StockKind[]), "receipt_correction"]
const AT_ONCE = 25

/** Where the count has come to: the last document counted. */
export interface CountedTo { date: string; takes: boolean; id: string }
/** A document the books refuse today: its cost stays as it was. */
export interface Refused { id: string; kind: StockKind; number: string; date: string; code: string }

/** Of one second, what brings goods is before what takes them. */
const TAKES = Prisma.sql`(d."kind" NOT IN ('receipt', 'surplus', 'opening'))`

/** The next documents after `after` among those `where` names — a condition on "erp_documents" d. */
export async function postAgain(orgId: string, userId: string, where: Prisma.Sql, after: CountedTo | null): Promise<{ ids: string[]; done: number; left: number; next: CountedTo | null; failed: Refused[] }> {
  const rows = (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", ${TAKES} AS "takes" FROM "erp_documents" d
     WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND d."kind" IN (${Prisma.join([...COSTED_KINDS])}) AND ${where}
       ${after ? Prisma.sql`AND (d."date", ${TAKES}, d."id") > (${after.date}::timestamp, ${after.takes}::boolean, ${after.id})` : Prisma.empty}
     ORDER BY d."date", ${TAKES}, d."id"`) as { id: string; kind: StockKind; number: string; date: string; takes: boolean }[]
  const now = rows.slice(0, AT_ONCE)
  const failed: Refused[] = []
  for (const row of now) {
    try {
      await asClosing(async () => {
        if (isReturnKind(row.kind)) await pressReturn(orgId, userId, row.kind, row.id, "post")
        else await postDocument(orgId, userId, row.kind, row.id)
        // Its storno takes back what the document has now.
        await repeatReversalsOf(orgId, userId, row.id)
      })
    } catch (error) {
      // One document the books refuse today does not hold the others: it is named, and its cost stays as it was.
      if (!(error instanceof ErpRefusal)) throw error
      failed.push({ id: row.id, kind: row.kind, number: row.number, date: row.date, code: error.code })
    }
  }
  const last = now[now.length - 1]
  const left = rows.length - now.length
  return { ids: now.map((row) => row.id), done: now.length, left, next: left > 0 && last ? { date: last.date, takes: last.takes, id: last.id } : null, failed }
}
