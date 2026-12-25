import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/erp/http"
import { removeSettings } from "@/lib/erp/ledger-reports-store"
import { isAdmin } from "@/lib/erp/profiles"

type Ctx = { params: Promise<{ id: string }> }

/** Saved settings taken away: one's own; an administrator — anyone's. */
export const DELETE = withRlsAuth<Ctx>("accounting", "write", (_req, { orgId, userId, role }, { params }) => answer(async () => {
  await removeSettings(orgId, userId, (await params).id, isAdmin(role))
  return ok({ removed: true })
}))
