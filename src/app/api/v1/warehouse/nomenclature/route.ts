import { withRlsAuth } from "@/lib/with-rls"
import { itemCreateSchema } from "@/lib/erp/nomenclature"
import { createItem, readItems } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

/** «Номенклатура» (ERP card 012): one level of the list — its folders and items — or a search through all of them. */
export const GET = withRlsAuth("warehouse", "read", (req, { orgId, role }) => answer(async () => {
  const query = req.nextUrl.searchParams
  return ok({ ...(await readItems(orgId, { folderId: query.get("folder") || null, search: query.get("search") ?? "" })), ...rights(orgId, role) })
}))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId, role }) => answer(async () => {
  const parsed = itemCreateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ id: await createItem(orgId, userId, parsed.data, rights(orgId, role).seesCost) }, 201)
}))
