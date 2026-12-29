/**
 * The projects board: of a manager's projects finished in these days or whose planned end passed in them, how many were
 * delivered in time. A manager has few projects, so one is enough for a place.
 */
import { prisma } from "@/lib/prisma"
import { board, share, type BoardPerson, type Scored } from "./score"
import { DEFAULT_STATUS_THRESHOLDS, round1, type LeaderboardBoard, type StatusThresholds, type WaitingAgent } from "./types"
import { inTime, lateOpen, type ScoreWindow } from "./window"

export interface ProjectRow {
  managerId: string | null
  status: string
  endDate: Date | null
  actualEndDate: Date | null
  actualStartDate: Date | null
}

const DAY_MS = 86_400_000

export function buildProjectBoard(managers: BoardPerson[], projects: ProjectRow[], window: ScoreWindow, thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS): LeaderboardBoard {
  const scored: Scored[] = [], waiting: WaitingAgent[] = []
  const inWindow = (moment: Date | null) => moment !== null && moment < window.end && (!window.start || moment >= window.start)
  for (const manager of managers) {
    const mine = projects.filter((row) => row.managerId === manager.id && row.status !== "cancelled")
    if (mine.length === 0) continue
    const doneAt = (row: ProjectRow) => (row.status === "completed" ? row.actualEndDate : null)
    const completed = mine.filter((row) => inWindow(doneAt(row))), planned = completed.filter((row) => row.endDate !== null)
    const late = mine.filter((row) => (row.status !== "completed" || row.actualEndDate !== null) && row.endDate !== null && inWindow(row.endDate) && lateOpen(doneAt(row), row.endDate, window))
    const part = share("onTime", planned.filter((row) => inTime(doneAt(row), row.endDate!, window)).length, planned.length + late.length)
    if (part.pct === null) { waiting.push({ ...manager, reason: "no_work", count: 0 }); continue }
    const lasted = completed.flatMap((row) => (row.actualStartDate && row.actualEndDate && row.actualEndDate >= row.actualStartDate ? [(row.actualEndDate.getTime() - row.actualStartDate.getTime()) / DAY_MS] : []))
    scored.push({
      ...manager, volume: mine.length, volumeFormat: "count", attainmentPct: part.pct, parts: [part],
      metrics: [
        { key: "completed", value: completed.length, format: "count" },
        { key: "totalManaged", value: mine.length, format: "count" },
        { key: "onTimeDelivery", value: part.pct, format: "percent" },
        { key: "overdue", value: late.length, format: "count" },
        ...(lasted.length ? [{ key: "avgDurationDays", value: round1(lasted.reduce((a, b) => a + b, 0) / lasted.length), format: "days" as const }] : []),
      ],
    })
  }
  return board(scored, waiting, thresholds)
}

export async function computeProjectsLeaderboard(orgId: string, window: ScoreWindow, thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS): Promise<LeaderboardBoard> {
  const projects: Array<ProjectRow & { manager: (BoardPerson & { isActive: boolean }) | null }> = await prisma.project.findMany({
    where: { organizationId: orgId, managerId: { not: null } },
    select: { managerId: true, status: true, endDate: true, actualEndDate: true, actualStartDate: true, manager: { select: { id: true, name: true, avatar: true, isActive: true } } },
  })
  const managers = new Map(projects.flatMap((row) => (row.manager?.isActive ? [[row.manager.id, { id: row.manager.id, name: row.manager.name, avatar: row.manager.avatar }] as [string, BoardPerson]] : [])))
  return buildProjectBoard([...managers.values()], projects, window, thresholds)
}
