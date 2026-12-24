import { withRlsAuth } from "@/lib/with-rls"
import { counterpartySchema } from "@/lib/erp/warehouses"
import { createCounterparty, readCounterparties, readCounterpartyFolders } from "@/lib/erp/counterparties-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { counterpartyRights } from "@/lib/erp/warehouse-rights"

/**
 * «Контрагенты» (ERP card 013): the CRM's companies, by folder or found by name and VÖEN. The books need them too;
 * «Бухгалтерия» reads them here until a card of its own brings its way to them.
 */
export const GET = withRlsAuth("warehouse", "read", (req, { orgId, role, erpProfile }) => answer(async () => {
  const may = counterpartyRights({ orgId, role, erpProfile })
  if (!may.mayRead) return refuse("COMPANY_READ_DENIED", 403)
  const params = req.nextUrl.searchParams
  const [list, folders] = await Promise.all([
    readCounterparties(orgId, role, { folderId: params.get("folderId") || null, search: params.get("search") ?? "" }),
    readCounterpartyFolders(orgId),
  ])
  return ok({ ...list, folders, ...may })
}))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId, role, erpProfile }) => answer(async () => {
  if (!counterpartyRights({ orgId, role, erpProfile }).mayWrite) return refuse("COMPANY_WRITE_DENIED", 403)
  const parsed = counterpartySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ counterparty: await createCounterparty(orgId, userId, role, parsed.data) }, 201)
}))
