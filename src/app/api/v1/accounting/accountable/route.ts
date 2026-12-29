import { withRlsAuth } from "@/lib/with-rls"
import { readAccountableHome } from "@/lib/erp/accountable-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «У кого деньги?» (ERP card 047i, rules D-12.1, D-12.2): which employee holds how much of the company's money, and since when. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ ...(await readAccountableHome(auth.orgId, { legalEntityId: req.nextUrl.searchParams.get("organization") || undefined })), mayWrite: rightsOf(auth).money })
}))
