import { withRlsAuth } from "@/lib/with-rls"
import { nameSchema } from "@/lib/erp/nomenclature"
import { removeCounterpartyFolder, saveCounterpartyFolder } from "@/lib/erp/counterparties-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { counterpartyRights } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId, role, erpProfile }, { params }) => answer(async () => {
  if (!counterpartyRights({ orgId, role, erpProfile }).mayWrite) return refuse("COMPANY_WRITE_DENIED", 403)
  const parsed = nameSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ folder: await saveCounterpartyFolder(orgId, userId, parsed.data, (await params).id) })
}))

/** An empty folder only: the companies in it stay where they are. */
export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId, role, erpProfile }, { params }) => answer(async () => {
  if (!counterpartyRights({ orgId, role, erpProfile }).mayWrite) return refuse("COMPANY_WRITE_DENIED", 403)
  await removeCounterpartyFolder(orgId, userId, (await params).id)
  return ok({ removed: true })
}))
