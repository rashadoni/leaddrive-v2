import { withRlsAuth } from "@/lib/with-rls"
import { isPartnerView } from "@/lib/erp/directory-cards"
import { readPartnerCards } from "@/lib/erp/directory-cards-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { counterpartyRights } from "@/lib/erp/warehouse-rights"

/** «Şirkətlər» as cards: who sells to us, who buys from us, what the last time was. The CRM's companies: seeing them asks their right as well. */
export const GET = withRlsAuth("warehouse", "read", (req, { orgId, role, erpProfile }) => answer(async () => {
  const may = counterpartyRights({ orgId, role, erpProfile })
  if (!may.mayRead) return refuse("COMPANY_READ_DENIED", 403)
  const query = req.nextUrl.searchParams
  const view = query.get("view") || "dealt"
  const skip = Number(query.get("skip") || 0)
  if (!isPartnerView(view) || !Number.isInteger(skip) || skip < 0) return refuse("INVALID", 400)
  return ok({ ...(await readPartnerCards(orgId, role, { view, skip, search: (query.get("search") ?? "").slice(0, 100) })), mayWrite: may.mayWrite })
}))
