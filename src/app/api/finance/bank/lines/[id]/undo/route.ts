/**
 * POST — the answer just given to a line, taken back by whoever gave it, for ten minutes: a slip of the finger is not a
 * matter for the administrator. Anybody else's answer and an older one are taken back by DELETE of the line itself.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bankRefused } from "@/lib/finance/bank-statement/http"
import { undoLine } from "@/lib/finance/bank-statement/store"

type RouteContext = { params: Promise<{ id: string }> }

export const POST = withRlsAuth<RouteContext>("finance", "write", async (_req, { orgId, userId }, { params }) => {
  const { id } = await params
  try {
    await undoLine(orgId, userId || null, id, { ownOnly: true })
    return NextResponse.json({ data: { success: true } })
  } catch (error) {
    return bankRefused(error)
  }
})
