import { withRlsAuth } from "@/lib/with-rls"
import { billsOpen, waitingBills } from "@/lib/erp/bills-store"
import { answer, ok, refuse } from "@/lib/erp/http"

/** The supplier's bills of the CRM that no «Поступление» of services has taken yet (ERP card 036, rule CH-09). */
export const GET = withRlsAuth("warehouse", "read", (_req, auth) => answer(async () => {
  if (!(await billsOpen(auth))) return refuse("BILLS_CLOSED", 403)
  return ok(await waitingBills(auth.orgId))
}))
