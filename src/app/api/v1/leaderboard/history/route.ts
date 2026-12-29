/**
 * GET /api/v1/leaderboard/history?group=<g>&agentId=<id>
 *
 * Where one person ended each of the last six months, counted by today's rule from the records themselves. The hourly
 * snapshots cannot say it: those before 2026-12-29 hold percents of another rule. A month without a place is null, not zero.
 */
import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import type { ModuleId } from "@/lib/modules"
import { arenaTimezone, computeBoard } from "@/lib/leaderboard/board"
import { loadLeaderboardConfig } from "@/lib/leaderboard/config-loader"
import { canViewGroup } from "@/lib/leaderboard/visibility"
import { GROUP_TO_MODULE, isLeaderboardGroup } from "@/lib/leaderboard/types"
import { localDay, scoreWindow } from "@/lib/leaderboard/window"

const MONTHS = 6

export const GET = withRls(async (req, { orgId, session }) => {
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const { searchParams } = new URL(req.url)
  const group = searchParams.get("group"), agentId = searchParams.get("agentId")
  if (!isLeaderboardGroup(group)) return NextResponse.json({ error: "Invalid or missing group" }, { status: 400 })
  if (!agentId) return NextResponse.json({ error: "Missing agentId" }, { status: 400 })
  if (!canViewGroup(session.role, group)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  // Paid-feature gate — as in the arena feed (superadmin bypasses).
  if (session.role !== "superadmin") {
    const mod = GROUP_TO_MODULE[group] as ModuleId
    if (!(await orgHasModule(orgId, mod))) return moduleDisabledResponse(mod)
  }
  try {
    const now = new Date(), [config, timezone] = await Promise.all([loadLeaderboardConfig(orgId), arenaTimezone(orgId)])
    const points: Array<{ month: string; attainmentPct: number | null }> = []
    // One after another: a card must not take every connection of the site.
    for (let back = MONTHS - 1; back >= 0; back -= 1) {
      const window = scoreWindow("month", now, timezone, back)!, { agents } = await computeBoard(orgId, group, window, config)
      points.push({ month: localDay(window.start!, timezone).slice(0, 7), attainmentPct: agents.find((agent) => agent.id === agentId)?.attainmentPct ?? null })
    }
    return NextResponse.json({ group, agentId, points })
  } catch (e) {
    console.error("[leaderboard/history GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
