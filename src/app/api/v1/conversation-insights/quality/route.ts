/**
 * GET /api/v1/conversation-insights/quality?days=7&filter=attention
 *
 * The «Söhbət analitikası» board: the tiles, the calls that need attention with the signal and its quote,
 * and how often the supervisor agreed with each kind of signal. A manager sees the team, anyone else their
 * own calls (src/lib/call-quality/store.ts). `filter` is a part of the queue or a tile's own calls
 * (`BOARD_FILTERS`); anything else reads as the queue itself.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { BOARD_DEFAULT_DAYS, readBoard } from "@/lib/call-quality/store"
import { isBoardFilter } from "@/lib/call-quality/types"

export const GET = withRlsAuth("voip", "read", async (req, auth) => {
  const params = new URL(req.url).searchParams
  const days = Number.parseInt(params.get("days") ?? "", 10)
  const asked = params.get("filter")
  try {
    const board = await readBoard({
      organizationId: auth.orgId,
      role: auth.role,
      userId: auth.userId,
      days: Number.isFinite(days) ? days : BOARD_DEFAULT_DAYS,
      filter: isBoardFilter(asked) ? asked : "attention",
    })
    return NextResponse.json({ success: true, data: board })
  } catch (error) {
    console.error("[conversation-insights] board not read", error instanceof Error ? error.name : "unknown")
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
