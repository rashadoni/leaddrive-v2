import { NextResponse } from "next/server"
import { z } from "zod"
import { answerExpense, loadExpenses } from "@/lib/finance/bank-statement/expenses-store"
import { withRlsAuth } from "@/lib/with-rls"

/** GET — «Xərclərə nəzər»: the expenses worth a look in the last year's statements, and what leaves every month. */
export const GET = withRlsAuth("finance", "read", async (_req, { orgId }) => NextResponse.json({ data: await loadExpenses(orgId) }))

/** PUT — what the person decided about one; null takes it back. */
export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = z.object({ key: z.string().min(1).max(400), answer: z.enum(["act", "fine"]).nullable() }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  if (!(await answerExpense(orgId, userId || null, parsed.data.key, parsed.data.answer))) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true })
})
