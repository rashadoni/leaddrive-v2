import { withRlsAuth } from "@/lib/with-rls"
import { invoicesOpen, shippedInvoices } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"

/** «Отгрузка» of the invoices' list (ERP card 016, rule CH-03): the invoices a posted «Реализация» names. */
export const GET = withRlsAuth("warehouse", "read", (_req, auth) => answer(async () => {
  if (!(await invoicesOpen(auth))) return refuse("INVOICES_CLOSED", 403)
  return ok({ shipped: await shippedInvoices(auth.orgId) })
}))
