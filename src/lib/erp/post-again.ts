/**
 * Posting documents again in the order of their days (ERP cards 025, 044; note 31): a document entered with an earlier day does not change the ones after
 * it, and this is how they ask the batches anew — «Перепроведение документов» of the program. What does not change writes nothing.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { pressReport } from "@/lib/erp/accountable-store"
import { postAssetAgain } from "@/lib/erp/assets-store"
import { postDocument } from "@/lib/erp/documents-store"
import { ASSET_IN_KIND, ASSET_OUT_KIND, EXPENSE_REPORT_KIND, isReturnKind, LANDED_KIND, PRODUCTION_KIND, STOCK_DIRECTION, VAT_WRITEOFF_KIND, type BookKind, type DocumentKind, type StockKind } from "@/lib/erp/documents"
import { asClosing } from "@/lib/erp/document-writes"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { repeatReversalsOf } from "@/lib/erp/operations-store"
import { pressLanded } from "@/lib/erp/landed-store"
import { pressProduction } from "@/lib/erp/production-store"
import { pressReturn } from "@/lib/erp/returns-store"
import { pressWriteoff } from "@/lib/erp/vat-writeoff-store"

/** Whatever brings goods, takes them or changes what they cost. */
export const COSTED_KINDS: readonly BookKind[] = [...(Object.keys(STOCK_DIRECTION) as StockKind[]), "receipt_correction", PRODUCTION_KIND, ASSET_IN_KIND, ASSET_OUT_KIND, EXPENSE_REPORT_KIND, LANDED_KIND, VAT_WRITEOFF_KIND]
const AT_ONCE = 25

/** Where the count has come to: the last document counted. `takes` — its place within a second; a count begun before the workshop was here says true or false. */
export interface CountedTo { date: string; takes: number | boolean; id: string }
/** A document the books refuse today: its cost stays as it was. */
export interface Refused { id: string; kind: BookKind; number: string; date: string; code: string }

/** Of one second, what brings goods is before what takes them, and the workshop — which does both — between them (card 047a). */
const TAKES = Prisma.sql`(CASE WHEN d."kind" IN ('receipt', 'surplus', 'opening', 'asset_out', 'expense_report') THEN 0 WHEN d."kind" IN ('production', 'landed_cost', 'vat_writeoff') THEN 1 ELSE 2 END)`

/** The next documents after `after` among those `where` names — a condition on "erp_documents" d. */
export async function postAgain(orgId: string, userId: string, where: Prisma.Sql, after: CountedTo | null): Promise<{ ids: string[]; done: number; left: number; next: CountedTo | null; failed: Refused[] }> {
  const rows = (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", ${TAKES} AS "takes" FROM "erp_documents" d
     WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND d."kind" IN (${Prisma.join([...COSTED_KINDS])}) AND ${where}
       ${after ? Prisma.sql`AND (d."date", ${TAKES}, d."id") > (${after.date}::timestamp, ${after.takes === true ? 2 : Number(after.takes)}::int, ${after.id})` : Prisma.empty}
     ORDER BY d."date", ${TAKES}, d."id"`) as { id: string; kind: BookKind; number: string; date: string; takes: number }[]
  const now = rows.slice(0, AT_ONCE)
  const failed: Refused[] = []
  for (const row of now) {
    try {
      await asClosing(async () => {
        if (row.kind === PRODUCTION_KIND) await pressProduction(orgId, userId, row.id, "post")
        else if (isReturnKind(row.kind)) await pressReturn(orgId, userId, row.kind, row.id, "post")
        else if (row.kind === ASSET_IN_KIND || row.kind === ASSET_OUT_KIND) await postAssetAgain(orgId, userId, row.id)
        else if (row.kind === LANDED_KIND) await pressLanded(orgId, userId, row.id, "post")
        else if (row.kind === VAT_WRITEOFF_KIND) await pressWriteoff(orgId, userId, row.id, "post")
        else if (row.kind === EXPENSE_REPORT_KIND) await pressReport(orgId, userId, row.id, "post")
        else await postDocument(orgId, userId, row.kind as DocumentKind, row.id)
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
