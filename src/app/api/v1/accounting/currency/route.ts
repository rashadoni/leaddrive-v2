import { withRlsAuth } from "@/lib/with-rls"
import { readCurrencyBoard } from "@/lib/erp/currency-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Валюта» (ERP card 047j, rule D-13.9): what there is in foreign currency, what is owed in it, and what the rate does to both. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ ...(await readCurrencyBoard(auth.orgId, { legalEntityId: req.nextUrl.searchParams.get("organization") || undefined })), mayWrite: rightsOf(auth).money })
}))
