/** One door to every board of the KPI Arena: the page, its history, the hourly snapshots and Da Vinci count the same. */
import { prisma } from "@/lib/prisma"
import { reportingZone } from "@/lib/crm-metrics"
import type { LeaderboardConfigResolved } from "./config-loader"
import { computeMtmLeaderboard } from "./mtm"
import { computeProjectsLeaderboard } from "./projects"
import { computeSalesLeaderboard } from "./sales"
import { computeTasksLeaderboard } from "./tasks"
import { computeTicketsLeaderboard } from "./tickets"
import type { LeaderboardBoard, LeaderboardGroup } from "./types"
import type { ScoreWindow } from "./window"

export function computeBoard(orgId: string, group: LeaderboardGroup, window: ScoreWindow, config: LeaderboardConfigResolved): Promise<LeaderboardBoard> {
  switch (group) {
    case "sales": return computeSalesLeaderboard(orgId, window, config.statusThresholds)
    case "mtm": return computeMtmLeaderboard(orgId, window, config.mtmWeights, config.statusThresholds)
    case "tickets": return computeTicketsLeaderboard(orgId, window, config.statusThresholds)
    case "projects": return computeProjectsLeaderboard(orgId, window, config.statusThresholds)
    case "tasks": return computeTasksLeaderboard(orgId, window, config.statusThresholds)
  }
}

/** The organization's calendar: a board is the same for everybody who looks at it. */
export async function arenaTimezone(orgId: string): Promise<string> {
  const row: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  return reportingZone(null, (row?.settings as { timezone?: string } | null)?.timezone)
}
