import { withRlsAuth } from "@/lib/with-rls"
import { removeAccount } from "@/lib/erp/chart-store"
import { answer, ok } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

export const DELETE = withRlsAuth<Ctx>("accounting", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  const { id } = await params
  await removeAccount(orgId, userId, id)
  return ok({ id })
}))
