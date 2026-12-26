import { withRlsAuth } from "@/lib/with-rls"
import { readUnpaidInvoices } from "@/lib/erp/debt-reports-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { invoicesOpen } from "@/lib/erp/sale-invoice-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Счета, не оплаченные покупателями» (ERP card 037, rule T-04): the invoices of the CRM, for whoever sees them there. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!(await invoicesOpen(auth))) return refuse("INVOICES_CLOSED", 403)
  return ok({ unpaid: await readUnpaidInvoices(auth.orgId, req.nextUrl.searchParams.get("counterparty") ?? ""), mayPay: rightsOf(auth).money })
}))
