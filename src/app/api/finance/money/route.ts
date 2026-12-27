/** GET — what came and what went, movement by movement: the list of «Bank» and the figures above it (lib/finance/money). */
import { NextResponse } from "next/server"
import type { MoneySide } from "@/lib/finance/money/money"
import { loadMoneyList } from "@/lib/finance/money/store"
import { withRlsAuth } from "@/lib/with-rls"

const SIDES: readonly string[] = ["in", "out", "missing", "take"]

export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const asked = req.nextUrl.searchParams
  const side = asked.get("side")
  const limit = Number(asked.get("limit"))
  return NextResponse.json({
    data: await loadMoneyList(orgId, {
      period: asked.get("period"), currency: asked.get("currency"), account: asked.get("account"), category: asked.get("category"),
      side: side && SIDES.includes(side) ? (side as MoneySide) : null, search: (asked.get("search") ?? "").slice(0, 100), limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, 1000) : 30,
    }),
  })
})
