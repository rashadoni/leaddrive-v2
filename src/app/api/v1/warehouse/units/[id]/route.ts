import { withRlsAuth } from "@/lib/with-rls"
import { removeUnit } from "@/lib/erp/nomenclature-store"
import { answer, ok } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

/** An own unit no item uses; the ones that came with the program stay. */
export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  await removeUnit(orgId, userId, (await params).id)
  return ok({ removed: true })
}))
