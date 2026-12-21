/**
 * POST — what a line of the statement is; DELETE — take that back (lib/finance/bank-statement/store.ts). Taking back can
 * delete a payment, so it is for those who may delete in «Finance»: a manager runs the treasury and deletes nothing.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { bankRefused } from "@/lib/finance/bank-statement/http"
import { decideLine, OTHER_CATEGORIES, undoLine } from "@/lib/finance/bank-statement/store"

type RouteContext = { params: Promise<{ id: string }> }

const decisionSchema = z.union([
  z.object({ kind: z.enum(["invoice", "invoicePayment", "bill", "billPayment", "order", "executedOrder"]), id: z.string().min(1).max(100) }).strict(),
  z.object({ kind: z.literal("other"), category: z.enum(OTHER_CATEGORIES) }).strict(),
  z.object({ kind: z.literal("ignore") }).strict(),
])

export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId, userId }, { params }) => {
  const { id } = await params
  const parsed = decisionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  try {
    await decideLine(orgId, userId || null, id, parsed.data)
    return NextResponse.json({ data: { success: true } })
  } catch (error) {
    return bankRefused(error)
  }
})

export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, { orgId, userId }, { params }) => {
  const { id } = await params
  try {
    await undoLine(orgId, userId || null, id)
    return NextResponse.json({ data: { success: true } })
  } catch (error) {
    return bankRefused(error)
  }
})
