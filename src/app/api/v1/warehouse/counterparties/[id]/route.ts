import { withRlsAuth } from "@/lib/with-rls"
import { counterpartyPatchSchema } from "@/lib/erp/warehouses"
import { readCounterparty, readCounterpartyFolders, updateCounterparty } from "@/lib/erp/counterparties-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { counterpartyRights } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** The card of a counterparty: the company of the CRM with the book's fields. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const may = counterpartyRights({ orgId, role, erpProfile })
  if (!may.mayRead) return refuse("COMPANY_READ_DENIED", 403)
  const [counterparty, folders] = await Promise.all([readCounterparty(orgId, role, (await params).id), readCounterpartyFolders(orgId)])
  return ok({ counterparty, folders, ...may })
}))

export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId, role, erpProfile }, { params }) => answer(async () => {
  if (!counterpartyRights({ orgId, role, erpProfile }).mayWrite) return refuse("COMPANY_WRITE_DENIED", 403)
  const parsed = counterpartyPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ counterparty: await updateCounterparty(orgId, userId, role, (await params).id, parsed.data) })
}))
