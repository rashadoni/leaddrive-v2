import { withRlsAuth } from "@/lib/with-rls"
import { isAdjustment } from "@/lib/erp/adjustments"
import { readAdjustmentOpen } from "@/lib/erp/adjustments-store"
import { DOCUMENT_DATE } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Заполнить» of a correction (ERP card 036, rule R-06a): what is open with the counterparty on both tabs, whatever contract it stands on. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const operation = query.get("operation") ?? "", legalEntityId = query.get("organization") ?? "", counterpartyId = query.get("counterparty") ?? "", at = query.get("at") ?? undefined
  if (!isAdjustment(operation) || !legalEntityId || !counterpartyId || (at && !DOCUMENT_DATE.test(at))) return refuse("INVALID", 400)
  return ok(await readAdjustmentOpen(auth.orgId, operation, { legalEntityId, counterpartyId, at, without: query.get("without") ?? undefined }))
}))
