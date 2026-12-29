/** POST { lineId } — the transfer the customer speaks of, found in the bank's statement, is written on their invoices. The treasury's right: it answers a line of the Bank. */
import { NextResponse } from "next/server"
import { z } from "zod"
import { BankError } from "@/lib/finance/bank-statement/store"
import { settleWithTransfer } from "@/lib/invoices/reconcile/acts"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }
const body = z.object({ lineId: z.string().min(1).max(64) }).strict()
const moved = () => NextResponse.json({ error: "The transfer has been answered meanwhile", code: "TRANSFER_MOVED" }, { status: 409 })

export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId, userId }, { params }) => {
  const asked = body.safeParse(await req.json().catch(() => null))
  if (!asked.success) return NextResponse.json({ error: "Name the transfer" }, { status: 400 })
  try {
    const outcome = await settleWithTransfer(orgId, userId || null, (await params).id, asked.data.lineId)
    if (outcome.ok) return NextResponse.json({ success: true, data: { now: outcome.now, settled: outcome.settled } })
    return outcome.code === "MOVED" ? moved() : NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  } catch (error) {
    if (error instanceof BankError) return moved()
    console.error("[invoices/reconcile/settle]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
