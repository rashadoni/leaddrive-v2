import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { isMonthEnd } from "@/lib/erp/opening-balances"
import { readWaitingPayments } from "@/lib/erp/opening-balances-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** Payments the CRM took by the evening of the day and no document of the books has (ERP card 042, rule CH-08): each may be a buyer's advance. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const on = req.nextUrl.searchParams.get("on") ?? ""
  if (!isMonthEnd(on)) return refuse("INVALID", 400)
  return ok({ payments: await readWaitingPayments(auth.orgId, on) })
}))
