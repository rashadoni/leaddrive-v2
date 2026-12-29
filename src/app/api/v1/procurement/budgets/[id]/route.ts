import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { answered, budgetChangeSchema, refuse } from "@/lib/procurement/budget/http"
import { changeBudget, maySetBudgets, readBudget } from "@/lib/procurement/budget/store"

type Ctx = { params: Promise<{ id: string }> }
/** One budget: its figures, the orders taken from it, every change of it. */
export const GET = withRlsAuth("procurement-costs", "read", async (_req, { orgId, role }, { params }: Ctx) => {
  const card = await readBudget(orgId, (await params).id)
  return card ? NextResponse.json({ success: true, data: { ...card, mayWrite: maySetBudgets(role) } }) : refuse("NOT_FOUND", 404)
})

/** Another sum with its reason, the rule at the threshold, the rest into the next period, closed or opened again. */
export const PATCH = withRlsAuth("procurement-costs", "read", async (req, { orgId, userId, role }, { params }: Ctx) => {
  if (!maySetBudgets(role)) return refuse("FORBIDDEN", 403)
  const parsed = budgetChangeSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { id } = await params
  return answered(async () => NextResponse.json({ success: true, data: { id: await changeBudget(orgId, userId, id, parsed.data) } }))
})
