import { withRlsAuth } from "@/lib/with-rls"
import { isReturnKind, RETURN_KINDS } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { listReturns } from "@/lib/erp/returns-store"
import { mayWriteReturn, rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

/** «Возвраты и изменение цены» (ERP card 040, rule V-01): the returns of buyers, the returns to suppliers and the corrections, the latest first. */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const params = req.nextUrl.searchParams
  const kind = params.get("kind")
  if (kind && !isReturnKind(kind)) return refuse("INVALID", 400)
  const { documents, more } = await listReturns(auth.orgId, { ...legalEntityFilter(params), ...(kind && isReturnKind(kind) ? { kind } : {}), ...(params.get("last") ? { limit: 6 } : {}) })
  const may = rightsOf(auth)
  return ok({
    documents: documents.map((one) => (seesSums(may, one.kind) ? one : { ...one, total: null, left: "0.00" })), more,
    mayWrite: Object.fromEntries(RETURN_KINDS.map((one) => [one, mayWriteReturn(may, one)])),
  })
}))
