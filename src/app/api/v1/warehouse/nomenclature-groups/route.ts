import { withRlsAuth } from "@/lib/with-rls"
import { nameSchema } from "@/lib/erp/nomenclature"
import { readGroups, saveGroup } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

/** «Номенклатурные группы» (ERP card 012): what revenue is split by. */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId, role, erpProfile }) => answer(async () => ok({ groups: await readGroups(orgId), mayWrite: rights({ orgId, role, erpProfile }).mayWrite })))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = nameSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success || parsed.data.parentId) return refuse("INVALID", 400)
  return ok({ group: await saveGroup(orgId, userId, parsed.data.name) }, 201)
}))
