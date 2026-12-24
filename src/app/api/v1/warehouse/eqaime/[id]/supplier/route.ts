import { withRlsAuth } from "@/lib/with-rls"
import { supplierCard } from "@/lib/erp/eqaime-receipt-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { counterpartyRights } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** «Kartını yarat»: the supplier of the invoice becomes a company with the invoice's own name and VÖEN (rule E-12). */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (_req, auth, { params }) => answer(async () => {
  const { id } = await params
  if (!counterpartyRights(auth).mayWrite) return refuse("COMPANY_WRITE_DENIED", 403)
  return ok({ supplier: await supplierCard(auth.orgId, auth.userId, auth.role, id) }, 201)
}))
