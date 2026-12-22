import { withRlsAuth } from "@/lib/with-rls"
import { removeResponsible } from "@/lib/erp/warehouses-store"
import { answer, ok } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string; recordId: string }> }

export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  const { id, recordId } = await params
  return ok({ warehouse: await removeResponsible(orgId, userId, id, recordId) })
}))
