import { withRlsAuth } from "@/lib/with-rls"
import { fillFromInvoice, invoicesOpen, salesOfInvoice } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { mayWriteKind, rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/**
 * One CRM invoice as «Склад» reads it (ERP card 016): the sales made for it, or with `?fill=1` — what «Заполнить по
 * счёту покупателя» puts into a sale (rule B-316). Nothing is written.
 */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, auth, { params }) => answer(async () => {
  if (!(await invoicesOpen(auth))) return refuse("INVOICES_CLOSED", 403)
  const { id } = await params
  if (req.nextUrl.searchParams.get("fill") === "1") return ok({ fill: await fillFromInvoice(auth.orgId, id, req.nextUrl.searchParams.get("without") ?? "") })
  const sales = await salesOfInvoice(auth.orgId, id)
  return ok({ sales, shipped: sales.some((sale) => sale.state === "posted"), mayCreate: mayWriteKind(rightsOf(auth), "sale") })
}))
