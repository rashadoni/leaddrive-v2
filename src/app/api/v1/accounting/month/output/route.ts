import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { closerOf } from "@/lib/erp/month-close-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { addExpense, readOutputView, writeUnfinished } from "@/lib/erp/output-view-store"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Себестоимость месяца»: what each product of the workshop cost and what it is made of (ERP card 047b, rules B-513–B-516, D-5.18). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams, organization = query.get("organization")
  const [legalEntities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const month = query.get("month") ?? now.slice(0, 7)
  if (!MONTH.test(month)) return refuse("INVALID", 400, { field: "month" })
  const entity = organization === null ? legalEntities[0] : legalEntities.find((one) => one.id === organization)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  const { operations, settings } = rightsOf(auth)
  return ok({ now, legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), mayWrite: operations, mayClose: settings, view: await readOutputView(auth.orgId, entity, month, { userId: auth.userId, closes: settings }) })
}))

const place = { legalEntityId: z.string().min(1).max(64), month: z.string().regex(MONTH) }
const sum = z.string().regex(/^\d{1,13}(\.\d{1,2})?$/)
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("unfinished"), ...place, account: z.string().min(1).max(40), itemGroupId: z.string().min(1).max(64), amount: sum.nullable() }).strict(),
  z.object({ action: z.literal("expense"), ...place, name: z.string().trim().min(1).max(200), amount: sum, credit: z.string().min(1).max(40), itemGroupId: z.string().min(1).max(64).nullable(), key: z.string().min(8).max(100).optional() }).strict(),
])
/** What stays in work at the end of the month, or an expense of the workshop nobody counts here yet. */
export const POST = withRlsAuth("accounting", "write", (req, auth) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { orgId, userId } = auth, { settings } = rightsOf(auth)
  const entity = (await listLegalEntities(orgId)).find((one) => one.id === parsed.data.legalEntityId)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  const by = await closerOf(orgId, userId)
  const { action, ...asked } = parsed.data
  const made = action === "expense" && "credit" in asked ? await addExpense(orgId, by, settings, asked) : null
  if (action === "unfinished" && "account" in asked) await writeUnfinished(orgId, by, settings, asked)
  return ok({ made, view: await readOutputView(orgId, entity, parsed.data.month, { userId, closes: settings }) })
}))
