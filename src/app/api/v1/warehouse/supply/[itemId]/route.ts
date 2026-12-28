import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { readSupplyCard, saveSupplyRules } from "@/lib/erp/supply-store"
import { rights, rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ itemId: string }> }
const days = z.number().int().nullable(), quantity = z.string().max(20)
const rules = z.object({ keepDays: days, leadDays: days, pack: quantity.nullable(), own: z.object({ least: quantity, most: quantity }).strict().nullable() }).strict()

/** How an item leaves and how much of it to keep (ERP card 047c, rule B-608). */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, auth, { params }) => answer(async () => {
  const { seesCost } = rights(auth)
  return ok({ card: await readSupplyCard(auth.orgId, (await params).itemId, legalEntityFilter(req.nextUrl.searchParams), seesCost), sums: seesCost, mayWrite: rightsOf(auth).stock })
}))

/** «Сохранить»: empty fields give the count back to the program. */
export const PUT = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).stock) return refuse("FORBIDDEN", 403)
  const parsed = rules.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { itemId } = await params
  await saveSupplyRules(auth.orgId, auth.userId, itemId, parsed.data)
  const { seesCost } = rights(auth)
  return ok({ card: await readSupplyCard(auth.orgId, itemId, legalEntityFilter(req.nextUrl.searchParams), seesCost), sums: seesCost, mayWrite: true })
}))
