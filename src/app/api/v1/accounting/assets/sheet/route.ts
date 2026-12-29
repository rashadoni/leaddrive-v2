import { withRlsAuth } from "@/lib/with-rls"
import { readAssetSheet } from "@/lib/erp/assets-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Ведомость амортизации» of a period (ERP card 047h, rule B-650). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams, month = (name: string) => { const said = query.get(name) ?? ""; return MONTH.test(said) ? said : undefined }
  return ok(await readAssetSheet(auth.orgId, { legalEntityId: query.get("organization") || undefined, from: month("from"), to: month("to") }))
}))
