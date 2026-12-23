import { withRlsAuth } from "@/lib/with-rls"
import { findInvoices, invoicesOpen } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"

/** «Счет на оплату» of a «Реализация»: the CRM invoices to choose from (ERP card 016, rule B-412). */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  if (!(await invoicesOpen(auth))) return refuse("INVOICES_CLOSED", 403)
  const query = req.nextUrl.searchParams
  return ok({ invoices: await findInvoices(auth.orgId, (query.get("search") ?? "").slice(0, 100), query.get("counterparty")?.trim() || undefined) })
}))
