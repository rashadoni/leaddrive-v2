import { withRlsAuth } from "@/lib/with-rls"
import { itemCreateSchema } from "@/lib/erp/nomenclature"
import { createItem, readItems } from "@/lib/erp/nomenclature-store"
import { pricesFor } from "@/lib/erp/prices-store"
import { isWarehouseKind } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights, seesPrice } from "@/lib/erp/warehouse-rights"

/**
 * «Номенклатура» (ERP card 012): one level of the list — its folders and items — or a search through all of them. Asked
 * for a line of a document (`document` — its kind), every item brings the price such a line takes (rule B-205).
 */
export const GET = withRlsAuth("warehouse", "read", (req, { orgId, role, erpProfile }) => answer(async () => {
  const query = req.nextUrl.searchParams
  const kind = query.get("document") ?? ""
  const may = rights({ orgId, role, erpProfile })
  const list = await readItems(orgId, { folderId: query.get("folder") || null, search: query.get("search") ?? "", ...(query.get("kind") === "services" ? { kind: "services" as const } : {}) })
  if (!isWarehouseKind(kind)) return ok({ ...list, ...may })
  const prices = await pricesFor(orgId, kind, list.items.map((item) => item.id), seesPrice({ orgId, role, erpProfile }, kind), { counterpartyId: query.get("counterparty"), legalEntityId: query.get("organization") ?? "" })
  return ok({ ...list, items: list.items.map((item) => ({ ...item, price: prices.get(item.id) ?? "" })), ...may })
}))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId, role, erpProfile }) => answer(async () => {
  const parsed = itemCreateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ id: await createItem(orgId, userId, parsed.data, rights({ orgId, role, erpProfile }).seesCost) }, 201)
}))
