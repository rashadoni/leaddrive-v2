import { withRlsAuth } from "@/lib/with-rls"
import { isIncomingView } from "@/lib/erp/eqaime-receipt"
import { readIncomingList } from "@/lib/erp/eqaime-receipt-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { mayWriteKind, rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

/** «Qaimə ilə mal qəbulu» (ERP card 024a): the incoming e-qaimə «Финансы» has loaded — those that wait for their goods, those received, those that bring none. */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const query = req.nextUrl.searchParams
  const view = query.get("view") ?? "waiting"
  if (!isIncomingView(view)) return refuse("INVALID", 400)
  const may = rightsOf(auth)
  const list = await readIncomingList(auth.orgId, view, { seesSums: seesSums(may, "receipt"), older: query.get("all") === "1", ...legalEntityFilter(query) })
  return ok({ ...list, mayWrite: mayWriteKind(may, "receipt") })
}))
