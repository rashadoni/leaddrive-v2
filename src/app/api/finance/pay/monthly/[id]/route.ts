import { NextResponse } from "next/server"
import { z } from "zod"
import { payRefused, tellOfMonthly } from "@/lib/finance/pay/actions"
import { parseMoneyAmount } from "@/lib/finance/bill-payment"
import { changeMonthly, issueMonthlyBills, removeMonthly } from "@/lib/finance/pay/monthly"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }
const schema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  amount: z.union([z.string().min(1).max(64), z.number()]).optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  isActive: z.boolean().optional(),
}).strict()
const missing = () => NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })

/** PUT — its sum, its day, or on and off. What comes within a week is made at once. */
export const PUT = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId }, { params }) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  try {
    const amount = parsed.data.amount === undefined ? undefined : parseMoneyAmount(parsed.data.amount).toString()
    const rule = await changeMonthly(orgId, id, { ...parsed.data, amount })
    if (!rule) return missing()
    await tellOfMonthly(orgId, await issueMonthlyBills(orgId))
    return NextResponse.json({ data: rule })
  } catch (error) { return payRefused(error) }
})

/** DELETE — it comes no more; the bills already made stay. */
export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, { orgId }, { params }) =>
  ((await removeMonthly(orgId, (await params).id)) ? NextResponse.json({ success: true }) : missing()))
