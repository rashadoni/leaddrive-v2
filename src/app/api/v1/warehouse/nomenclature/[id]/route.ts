import { withRlsAuth } from "@/lib/with-rls"
import { itemPatchSchema } from "@/lib/erp/nomenclature"
import { readItem, updateItem } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** The card of an item: the CRM product with the book's fields and «Цены по умолчанию». */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const may = rights({ orgId, role, erpProfile })
  return ok({ item: await readItem(orgId, (await params).id, may.seesCost, may.seesPrice), ...may })
}))

export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId, role, erpProfile }, { params }) => answer(async () => {
  const parsed = itemPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { id } = await params
  const may = rights({ orgId, role, erpProfile })
  // Someone who sees no prices changes none.
  await updateItem(orgId, userId, id, may.seesPrice ? parsed.data : { ...parsed.data, price: undefined }, may.seesCost)
  return ok({ item: await readItem(orgId, id, may.seesCost, may.seesPrice) })
}))
