import { withRlsAuth } from "@/lib/with-rls"
import { readInvoiceWork } from "@/lib/erp/crm-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { invoicesOpen } from "@/lib/erp/sale-invoice-store"
import { mayWriteKind, rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"

type Ctx = { params: Promise<{ id: string }> }

/** A CRM invoice as the books see it (ERP card 036): the money that came for it, the goods that left, what is left of both, and the documents. */
export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!(await invoicesOpen(auth))) return refuse("INVOICES_CLOSED", 403)
  const may = rightsOf(auth)
  return ok({ work: await readInvoiceWork(auth.orgId, (await params).id), mayPay: may.money, maySell: mayWriteKind(may, "sale") && (await readerHasModule(auth, "warehouse")) })
}))
