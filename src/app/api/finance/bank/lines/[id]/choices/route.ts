/** GET — every invoice, bill, payment or order a line could be, for choosing another than the one offered. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bankRefused } from "@/lib/finance/bank-statement/http"
import { choicesFor } from "@/lib/finance/bank-statement/store"

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<RouteContext>("finance", "read", async (_req, { orgId }, { params }) => {
  const { id } = await params
  try {
    return NextResponse.json({ data: await choicesFor(orgId, id) })
  } catch (error) {
    return bankRefused(error)
  }
})
