import { withRlsAuth } from "@/lib/with-rls"
import { removeVatRate } from "@/lib/erp/nomenclature-store"
import { answer, ok } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string; rateId: string }> }

export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  const { id, rateId } = await params
  return ok({ vatHistory: await removeVatRate(orgId, userId, id, rateId) })
}))
