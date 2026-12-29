/**
 * The tasks board: of the work with a deadline that was finished in these days or whose deadline passed in them, how much was
 * done in time. The CRM's tasks and the projects' tasks are one person's work. A finished task is its `completedAt`; a
 * cancelled one is nobody's fault and is not counted.
 */
import { prisma } from "@/lib/prisma"
import { openTaskWhere } from "@/lib/crm-metrics"
import { board, rankFrom, share, type BoardPerson, type Scored } from "./score"
import { DEFAULT_STATUS_THRESHOLDS, type LeaderboardBoard, type StatusThresholds, type WaitingAgent } from "./types"
import { inTime, lateOpen, within, type ScoreWindow } from "./window"

export interface TaskRow { assignedTo: string | null; completedAt: Date | null; dueDate: Date | null }

export function buildTaskBoard(users: BoardPerson[], rows: TaskRow[], window: ScoreWindow, thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS): LeaderboardBoard {
  const scored: Scored[] = [], waiting: WaitingAgent[] = []
  for (const user of users) {
    const mine = rows.filter((row) => row.assignedTo === user.id)
    const completed = mine.filter((row) => row.completedAt !== null && row.completedAt < window.end)
    const late = mine.filter((row) => row.dueDate !== null && lateOpen(row.completedAt, row.dueDate, window))
    const due = completed.filter((row) => row.dueDate !== null), onTime = due.filter((row) => inTime(row.completedAt, row.dueDate!, window)).length
    const part = share("onTime", onTime, due.length + late.length)
    if (part.pct === null || part.total < rankFrom(window.period)) {
      if (completed.length + late.length > 0) waiting.push({ ...user, reason: part.total > 0 ? "few" : "no_work", count: part.total })
      continue
    }
    scored.push({
      ...user, volume: completed.length, volumeFormat: "count", attainmentPct: part.pct, parts: [part],
      metrics: [
        { key: "completed", value: completed.length, format: "count" },
        { key: "onTimeCompletion", value: part.pct, format: "percent" },
        { key: "overdue", value: late.length, format: "count" },
      ],
    })
  }
  return board(scored, waiting, thresholds)
}

/** Finished in the window, or with a deadline in it and not finished when it closed. */
export const taskWorkWhere = (window: ScoreWindow) => ({
  OR: [
    { completedAt: within(window), NOT: { status: "cancelled" } },
    { completedAt: null, dueDate: within(window), ...openTaskWhere() },
    { completedAt: { gte: window.end }, dueDate: within(window), NOT: { status: "cancelled" } },
  ],
})

export async function computeTasksLeaderboard(orgId: string, window: ScoreWindow, thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS): Promise<LeaderboardBoard> {
  const select = { assignedTo: true, completedAt: true, dueDate: true }, mine = { organizationId: orgId, assignedTo: { not: null }, ...taskWorkWhere(window) }
  const [tasks, projectTasks] = await Promise.all([prisma.task.findMany({ where: { ...mine, deletedAt: null }, select }), prisma.projectTask.findMany({ where: mine, select })])
  const rows: TaskRow[] = [...tasks, ...projectTasks], ids = [...new Set(rows.flatMap((row) => (row.assignedTo ? [row.assignedTo] : [])))]
  if (ids.length === 0) return { agents: [], waiting: [] }
  const users: BoardPerson[] = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: ids }, isActive: true }, select: { id: true, name: true, avatar: true } })
  return buildTaskBoard(users, rows, window, thresholds)
}
