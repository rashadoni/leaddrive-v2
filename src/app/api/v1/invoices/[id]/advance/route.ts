/** POST — the customer's advances pay this invoice: money that came before it and waited (lib/finance/bank-statement/split-store.ts). */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bankRefused } from "@/lib/finance/bank-statement/http"
import { applyAdvance } from "@/lib/finance/bank-statement/split-store"

type RouteContext = { params: Promise<{ id: string }> }

export const POST = withRlsAuth<RouteContext>("invoices", "write", async (_req, { orgId, userId }, { params }) => {
  const { id } = await params
  try {
    return NextResponse.json({ success: true, data: await applyAdvance(orgId, userId || null, { kind: "invoice", id }) })
  } catch (error) {
    return bankRefused(error)
  }
})
