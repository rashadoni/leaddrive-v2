import { NextResponse } from "next/server"
import { loadEQaimeBoard } from "@/lib/finance/e-qaime-board-store"
import { withRlsAuth } from "@/lib/with-rls"

/**
 * GET — «E-qaimə»: the invoices by what there is to do with them, and the band above them.
 * Query: direction (inbox|outbox), period («2026-12» or «2026»), q (counterparty, VÖEN or number — through all of them),
 * own (the company's VÖEN), limit (rows of a group).
 */
export const GET = withRlsAuth("finance", "read", async (req, auth) => {
  const params = req.nextUrl.searchParams
  const own = params.get("own")
  const limit = Number(params.get("limit"))
  return NextResponse.json({
    data: await loadEQaimeBoard(auth, {
      direction: params.get("direction") === "outbox" ? "outbox" : "inbox", period: params.get("period"), q: params.get("q") ?? "", own: own && /^\d{10}$/.test(own) ? own : null,
      limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 20,
    }),
  })
})
