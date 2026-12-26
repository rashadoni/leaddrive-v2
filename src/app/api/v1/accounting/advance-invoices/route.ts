import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { makeAdvanceInvoices, placeOfAdvanceInvoice, readAdvanceInvoices } from "@/lib/erp/advance-invoices-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { rightsOf } from "@/lib/erp/warehouse-rights"

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value)))
const place = { from: day, to: day, organization: z.string().min(1).max(64) }
const makeSchema = z.object({ ...place, payments: z.array(z.string().min(1).max(64)).min(1).max(500).optional() }).strict()

/** «Счета-фактуры на аванс» of a period (ERP card 035, rule C-06b): «Заполнить» is the reading itself. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.salePrices) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const [legalEntities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const named = query.get("document") ? await placeOfAdvanceInvoice(auth.orgId, query.get("document")!.slice(0, 64)) : null
  const month = named?.month ?? now.slice(0, 7)
  const asked = {
    legalEntityId: legalEntities.find((one) => one.id === (named?.legalEntityId ?? query.get("organization")))?.id ?? legalEntities[0]?.id ?? "",
    from: day.safeParse(query.get("from")).data ?? `${month}-01`, to: day.safeParse(query.get("to")).data ?? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10),
  }
  return ok({ ...asked, ...(asked.legalEntityId ? await readAdvanceInvoices(auth.orgId, asked) : { rows: [], total: "0.00", vat: "0.00" }), legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), mayWrite: may.money })
}))

/** «Выполнить»: a document for each advance without one. */
export const POST = withRlsAuth("accounting", "write", (req, auth) => answer(async () => {
  const body = makeSchema.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  const { from, to, organization, payments } = body.data
  return ok(await makeAdvanceInvoices(auth.orgId, auth.userId, { legalEntityId: organization, from, to }, payments ?? null))
}))
