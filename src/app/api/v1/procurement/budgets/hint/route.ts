import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { canSeeProcurementCosts } from "@/lib/procurement/access"
import { budgetHint, listCategories, listDepartments } from "@/lib/procurement/budget/store"

/** For whoever asks for a purchase: the departments, the kinds of purchases and — once a department is chosen — how its budget stands. Sums only for those who see prices. */
export const GET = withRlsAuth("purchase-requests", "read", async (req, { orgId, role }) => {
  const query = req.nextUrl.searchParams, departmentId = query.get("department")
  const [departments, categories, hint] = await Promise.all([listDepartments(orgId), listCategories(orgId), departmentId ? budgetHint(orgId, { departmentId, category: query.get("category") }) : null])
  const sums = canSeeProcurementCosts(role)
  return NextResponse.json({ success: true, data: { departments, categories, hint: hint && { state: hint.state, usedPct: hint.usedPct, category: hint.category, ...(sums ? { free: hint.free, amount: hint.amount, currency: hint.currency } : {}) } } })
})
