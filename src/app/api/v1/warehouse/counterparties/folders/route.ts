import { withRlsAuth } from "@/lib/with-rls"
import { nameSchema } from "@/lib/erp/nomenclature"
import { readCounterpartyFolders, saveCounterpartyFolder } from "@/lib/erp/counterparties-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { counterpartyRights } from "@/lib/erp/warehouse-rights"

/** The folders of «Контрагенты» («Qrupa daxildir») and what the person may do with the list. */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId, role, erpProfile }) => answer(async () => {
  const may = counterpartyRights({ orgId, role, erpProfile })
  if (!may.mayRead) return refuse("COMPANY_READ_DENIED", 403)
  return ok({ folders: await readCounterpartyFolders(orgId), ...may })
}))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId, role, erpProfile }) => answer(async () => {
  if (!counterpartyRights({ orgId, role, erpProfile }).mayWrite) return refuse("COMPANY_WRITE_DENIED", 403)
  const parsed = nameSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ folder: await saveCounterpartyFolder(orgId, userId, parsed.data) }, 201)
}))
