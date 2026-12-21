/**
 * GET /api/v1/conversation-insights/people?days=30
 *
 * «Operatorlar»: every operator next to the team — the checklist's mark, the share of difficult calls, what
 * goes well, what to work on, which calls to hear. A manager sees the whole team; anyone else their own line
 * and the team's (src/lib/call-quality/checklist-store.ts). The AI operator is a line like any other.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { readPeople } from "@/lib/call-quality/checklist-store"
import { BOARD_DEFAULT_DAYS } from "@/lib/call-quality/store"

export const GET = withRlsAuth("voip", "read", async (req, auth) => {
  const days = Number.parseInt(new URL(req.url).searchParams.get("days") ?? "", 10)
  try {
    const page = await readPeople({ organizationId: auth.orgId, role: auth.role, userId: auth.userId, days: Number.isFinite(days) ? days : BOARD_DEFAULT_DAYS })
    return NextResponse.json({ success: true, data: page })
  } catch (error) {
    console.error("[conversation-insights] people not read", error instanceof Error ? error.name : "unknown")
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
