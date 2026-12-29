import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { refuse } from "@/lib/procurement/budget/http"
import { addDepartment, listDepartments, maySetBudgets } from "@/lib/procurement/budget/store"

/** The departments purchases are made for. A name that is there already gives the department it belongs to. */
export const GET = withRlsAuth("purchase-requests", "read", async (_req, { orgId }) => NextResponse.json({ success: true, data: { departments: await listDepartments(orgId) } }))
const schema = z.object({ name: z.string().trim().min(1).max(80) }).strict()
export const POST = withRlsAuth("purchase-requests", "read", async (req, { orgId, userId, role }) => {
  if (!maySetBudgets(role)) return refuse("FORBIDDEN", 403)
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return NextResponse.json({ success: true, data: await addDepartment(orgId, userId, parsed.data.name) }, { status: 201 })
})
