import { withRlsAuth } from "@/lib/with-rls"
import { answer, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { compareSheet } from "@/lib/erp/month-compare-sheet"
import { readMonthCompare } from "@/lib/erp/month-compare-store"
import { reportWords, sheetFile } from "@/lib/erp/report-http"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** The same comparison as an Excel file, in the reader's language. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const month = req.nextUrl.searchParams.get("month") ?? "", asked = req.nextUrl.searchParams.get("organization")
  if (!MONTH.test(month)) return refuse("INVALID", 400)
  const entity = (await listLegalEntities(auth.orgId)).find((one) => one.id === asked)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  const { t, locale } = await reportWords(req)
  return sheetFile(compareSheet(await readMonthCompare(auth.orgId, entity, month), t, locale), `comparison_${month}.xlsx`)
}))
