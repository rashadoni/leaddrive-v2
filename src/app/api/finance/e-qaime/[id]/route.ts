import { NextResponse } from "next/server"
import { loadEQaimeCard } from "@/lib/finance/e-qaime-board-store"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }

/** GET — one invoice: its lines, its payment, the earlier price, what the tax registry said of the company. */
export const GET = withRlsAuth<RouteContext>("finance", "read", async (_req, auth, { params }) => {
  const card = await loadEQaimeCard(auth, (await params).id)
  return card ? NextResponse.json({ data: card }) : NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
})
