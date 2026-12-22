import { withRlsAuth } from "@/lib/with-rls"
import { itemPatchSchema } from "@/lib/erp/nomenclature"
import { readItem, updateItem } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** The card of an item: the CRM product with the book's fields and «Цены по умолчанию». */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, { orgId, role }, { params }) => answer(async () => {
  const may = rights(orgId, role)
  return ok({ item: await readItem(orgId, (await params).id, may.seesCost), ...may })
}))

export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId, role }, { params }) => answer(async () => {
  const parsed = itemPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { id } = await params
  const may = rights(orgId, role)
  await updateItem(orgId, userId, id, parsed.data, may.seesCost)
  return ok({ item: await readItem(orgId, id, may.seesCost) })
}))
