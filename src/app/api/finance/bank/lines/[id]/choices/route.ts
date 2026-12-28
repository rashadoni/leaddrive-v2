/**
 * GET — every invoice, bill, payment or order a line could be, for choosing another than the one offered; `?many=1` —
 * everything its money can be divided between, whatever the sums.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bankRefused } from "@/lib/finance/bank-statement/http"
import { choicesFor, documentsFor } from "@/lib/finance/bank-statement/store"

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<RouteContext>("finance", "read", async (req, { orgId }, { params }) => {
  const { id } = await params
  try {
    return NextResponse.json({ data: await (new URL(req.url).searchParams.get("many") === "1" ? documentsFor : choicesFor)(orgId, id) })
  } catch (error) {
    return bankRefused(error)
  }
})
