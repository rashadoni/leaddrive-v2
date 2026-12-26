import { withRlsAuth } from "@/lib/with-rls"
import { dropAdvanceInvoice } from "@/lib/erp/advance-invoices-store"
import { answer, ok } from "@/lib/erp/http"

type RouteContext = { params: Promise<{ id: string }> }

/** The document taken back: nothing is deleted, its entries go by a storno (rule D-1.4). */
export const DELETE = withRlsAuth<RouteContext>("accounting", "write", (_req, auth, { params }) => answer(async () => {
  await dropAdvanceInvoice(auth.orgId, auth.userId, (await params).id)
  return ok({ dropped: true })
}))
