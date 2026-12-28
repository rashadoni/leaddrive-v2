/** POST — what was paid to the supplier ahead pays this bill (lib/finance/bank-statement/split-store.ts). No money leaves now. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bankRefused } from "@/lib/finance/bank-statement/http"
import { applyAdvance } from "@/lib/finance/bank-statement/split-store"

type RouteContext = { params: Promise<{ id: string }> }

export const POST = withRlsAuth<RouteContext>("finance", "write", async (_req, { orgId, userId }, { params }) => {
  const { id } = await params
  try {
    return NextResponse.json({ data: await applyAdvance(orgId, userId || null, { kind: "bill", id }) })
  } catch (error) {
    return bankRefused(error)
  }
})
