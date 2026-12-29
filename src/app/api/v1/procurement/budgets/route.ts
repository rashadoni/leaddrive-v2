import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { answered, newBudgetSchema, refuse } from "@/lib/procurement/budget/http"
import { createBudgets, listBudgets, listCategories, listDepartments, maySetBudgets } from "@/lib/procurement/budget/store"

/** Budgets of purchasing with what is asked, promised and spent of each; `?all=1` — the closed ones too. */
export const GET = withRlsAuth("procurement-costs", "read", async (req, { orgId, role }) => {
  const [board, departments, categories] = await Promise.all([listBudgets(orgId, { all: req.nextUrl.searchParams.get("all") === "1" }), listDepartments(orgId), listCategories(orgId)])
  return NextResponse.json({ success: true, data: { ...board, departments, categories, mayWrite: maySetBudgets(role) } })
})

export const POST = withRlsAuth("procurement-costs", "read", async (req, { orgId, userId, role }) => {
  if (!maySetBudgets(role)) return refuse("FORBIDDEN", 403)
  const parsed = newBudgetSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return answered(async () => NextResponse.json({ success: true, data: { id: (await createBudgets(orgId, userId, [parsed.data]))[0] } }, { status: 201 }))
})
