import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/erp/http"
import { removeSigner } from "@/lib/erp/legal-entity-store"

type Ctx = { params: Promise<{ id: string; signerId: string }> }

export const DELETE = withRlsAuth<Ctx>("accounting", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  const { id, signerId } = await params
  return ok({ signers: await removeSigner(orgId, userId, id, signerId) })
}))
