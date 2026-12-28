import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { countCost, readCostStart, writeCostFrom } from "@/lib/erp/cost-start-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

const MONTH = /^\d{4}-(0[1-9]|1[0-2])-01$/

/** «Учёт себестоимости товаров ведётся с» (ERP card 025, rule B-112): the month and what it would count; `from` — of another month. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const from = req.nextUrl.searchParams.get("from") ?? undefined
  if (from && !MONTH.test(from)) return refuse("INVALID", 400, { field: "from" })
  const may = rightsOf(auth)
  return ok({ ...(await readCostStart(auth.orgId, from)), mayWrite: may.settings && may.stock })
}))

const start = z.object({ from: z.string().regex(MONTH) }).strict()
export const PUT = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = start.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: "from" })
  await writeCostFrom(orgId, userId, parsed.data.from)
  return ok(await readCostStart(orgId))
}))

const next = z.object({ after: z.object({ date: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/), takes: z.union([z.boolean(), z.number().int().min(0).max(2)]), id: z.string().min(1).max(100) }).strict().nullable() }).strict()
/** Counts the next posted documents in the order of their days; the screen asks again until `next` is empty. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = next.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok(await countCost(orgId, userId, parsed.data.after))
}))
