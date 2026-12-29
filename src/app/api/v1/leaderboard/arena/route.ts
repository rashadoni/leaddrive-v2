/**
 * GET /api/v1/leaderboard/arena?group=<g>&period=<p>
 *
 * The KPI Arena data feed. Returns one group's agents in the normalised
 * NormalizedAgent shape so the page can render any of the 5 groups
 * (sales / mtm / tickets / projects / tasks) identically.
 *
 * Auth: session required. RBAC — a non-manager may only pull their own
 * department's group (403 otherwise). Paid-feature gate via the group's module.
 */
import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import type { ModuleId } from "@/lib/modules"
import { canViewGroup } from "@/lib/leaderboard/visibility"
import { GROUP_TO_MODULE, isLeaderboardGroup, isLeaderboardPeriod, type LeaderboardPeriod, type LeaderboardResult } from "@/lib/leaderboard/types"
import { arenaTimezone, computeBoard } from "@/lib/leaderboard/board"
import { loadLeaderboardConfig } from "@/lib/leaderboard/config-loader"
import { rankFrom } from "@/lib/leaderboard/score"
import { daysLeft, previousWindow, scoreWindow } from "@/lib/leaderboard/window"

export const GET = withRls(async (req, { orgId, session }) => {
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const groupParam = searchParams.get("group")
  if (!isLeaderboardGroup(groupParam)) {
    return NextResponse.json({ error: "Invalid or missing group" }, { status: 400 })
  }
  const group = groupParam

  // RBAC: non-managers can only see their own department's group.
  if (!canViewGroup(session.role, group)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }

  // Paid-feature gate (superadmin bypasses, mirroring requireAuth).
  if (session.role !== "superadmin") {
    const mod = GROUP_TO_MODULE[group] as ModuleId
    if (!(await orgHasModule(orgId, mod))) return moduleDisabledResponse(mod)
  }

  const periodParam = searchParams.get("period")
  const period: LeaderboardPeriod = isLeaderboardPeriod(periodParam)
    ? periodParam
    : "month"

  try {
    const now = new Date()
    const [config, timezone] = await Promise.all([loadLeaderboardConfig(orgId), arenaTimezone(orgId)])
    const window = scoreWindow(period, now, timezone)!, before = previousWindow(window, now)
    const board = await computeBoard(orgId, group, window, config)
    // Where everybody stood when the period before ended: the dashed line on the track. A list of leaders does not need it.
    const earlier = before && searchParams.get("brief") !== "1" ? await computeBoard(orgId, group, before, config) : null
    const stood = new Map(earlier?.agents.map((agent) => [agent.id, agent.attainmentPct]))
    const result: LeaderboardResult = {
      group, period, agents: board.agents.map((agent) => ({ ...agent, previousPct: stood.get(agent.id) ?? null })), waiting: board.waiting,
      daysLeft: daysLeft(window), rankFrom: rankFrom(period),
    }
    return NextResponse.json(result)
  } catch (e) {
    console.error("[leaderboard/arena GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
