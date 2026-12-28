import { withRlsAuth } from "@/lib/with-rls"
import { assetSheet } from "@/lib/erp/asset-sheet"
import { readAssetSheet } from "@/lib/erp/assets-store"
import { answer, refuse } from "@/lib/erp/http"
import { reportWords, sheetFile } from "@/lib/erp/report-http"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** The same sheet as an Excel file (ERP card 047h, rule B-650). */
export const GET = withRlsAuth("accounting", "export", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams, month = (name: string) => { const said = query.get(name) ?? ""; return MONTH.test(said) ? said : undefined }
  const report = await readAssetSheet(auth.orgId, { legalEntityId: query.get("organization") || undefined, from: month("from"), to: month("to") })
  const { t, locale } = await reportWords(req)
  return sheetFile(assetSheet(report, report.legalEntities.find((one) => one.id === report.legalEntityId)?.name ?? "", t, locale), `assets_${report.from}_${report.to}.xlsx`)
}))
