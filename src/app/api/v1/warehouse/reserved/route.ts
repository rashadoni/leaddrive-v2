import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { isReserveGroup, RESERVE_LINES, RESERVE_SOURCES } from "@/lib/erp/reserve"
import { mayKeep, sourceOpen, sourcesNamed } from "@/lib/erp/reserve-source"
import { keepGoods, readReserved, readReserveSettings } from "@/lib/erp/reserve-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

const id = z.string().min(1).max(64)
const asked = z.object({
  source: z.object({ kind: z.enum(RESERVE_SOURCES), id }).strict().optional(), counterpartyId: id.optional(), legalEntityId: id, warehouseId: id, until: z.string().max(10),
  items: z.array(z.object({ itemId: id, quantity: z.string().regex(/^\d{1,12}(\.\d{1,3})?$/) }).strict()).min(1).max(RESERVE_LINES),
}).strict()

/** «Кому отложено?» (ERP card 047f, rules B-621, B-627): what is kept for whom now; `item` — of one item. */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const query = req.nextUrl.searchParams, group = query.get("group") || "all", skip = Number(query.get("skip") || 0)
  if (!isReserveGroup(group) || !Number.isInteger(skip) || skip < 0) return refuse("INVALID", 400)
  const [shelf, named, settings] = await Promise.all([
    readReserved(auth.orgId, { ...legalEntityFilter(query), group, skip, search: (query.get("search") ?? "").slice(0, 100), itemId: query.get("item") || undefined }), sourcesNamed(auth), readReserveSettings(auth.orgId),
  ])
  return ok({ ...shelf, rows: shelf.rows.map((row) => (row.source && !named[row.source.kind] ? { ...row, source: null } : row)), settings, mayWrite: mayKeep(auth), maySet: rightsOf(auth).settings, invoices: named.invoice })
}))

/** «Отложить» (rules B-622, B-623): for a deal, a quote, an invoice — or for a customer by hand. */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  if (!mayKeep(auth)) return refuse("FORBIDDEN", 403)
  const body = asked.safeParse(await req.json().catch(() => null))
  if (!body.success || Boolean(body.data.source) === Boolean(body.data.counterpartyId)) return refuse("INVALID", 400)
  const { source, counterpartyId, legalEntityId, warehouseId, until, items } = body.data
  if (source && !(await sourceOpen(auth, source.kind, source.id))) return refuse("SOURCE_NOT_FOUND", 404)
  return ok({ id: await keepGoods(auth.orgId, auth.userId, { source, counterpartyId, place: { legalEntityId, warehouseId }, until, items }) }, 201)
}))
