import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"

/**
 * GET /api/v1/task-types/usage — for each type in the company's list: how many tasks have it, on
 * which boards (top-level, a section counts for its board), and which teams ticked it.
 *
 * «Növləri siyahıdan sil» on a team's «Tapşırıq növləri» tab reads it (Zeytun, 2026-12-03: Nazrin
 * wanted Feature, Bug, Epic, Task and Story off that list and found no way). A type no task has can
 * leave the list — DELETE /api/v1/task-types/[id], which also refuses one on tasks; a type on tasks
 * stays, and the team unticks it instead. «Task» there was on 296 tasks of two other teams' boards:
 * a new task gets it by default (`Task.type` defaults to "task").
 *
 * The same right as removing a type: settings write.
 */
interface DivisionRow { id: string; name: string; parentDivisionId: string | null }
interface CountRow { type: string; divisionId: string | null; _count: { _all: number } }
interface TeamRow { name: string; taskTypes: string[] }

interface TypeUsage {
  name: string
  tasks: number
  boards: string[]
  teams: string[]
}

export const GET = withRlsAuth("settings", "write", async (_req, auth) => {
  const [types, counts, divisions, teams]: [{ name: string }[], CountRow[], DivisionRow[], TeamRow[]] = await Promise.all([
    prisma.taskType.findMany({ where: { organizationId: auth.orgId }, select: { name: true }, orderBy: { sortOrder: "asc" } }),
    prisma.task.groupBy({ by: ["type", "divisionId"], where: { organizationId: auth.orgId, deletedAt: null }, _count: { _all: true } }),
    prisma.division.findMany({ where: { organizationId: auth.orgId }, select: { id: true, name: true, parentDivisionId: true } }),
    prisma.boardTeam.findMany({ where: { organizationId: auth.orgId }, select: { name: true, taskTypes: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
  ])

  const byId = new Map<string, DivisionRow>(divisions.map((division) => [division.id, division]))
  const topBoard = (id: string | null): string | null => {
    let board = id ? byId.get(id) : undefined
    for (let hops = 0; board?.parentDivisionId && hops < 20; hops += 1) board = byId.get(board.parentDivisionId) ?? board
    return board?.name ?? null
  }

  const usage = new Map<string, { tasks: number; boards: Map<string, number> }>()
  for (const row of counts) {
    const entry = usage.get(row.type) ?? { tasks: 0, boards: new Map<string, number>() }
    entry.tasks += row._count._all
    const board = topBoard(row.divisionId)
    if (board) entry.boards.set(board, (entry.boards.get(board) ?? 0) + row._count._all)
    usage.set(row.type, entry)
  }

  const data: TypeUsage[] = types.map(({ name }) => {
    const entry = usage.get(name)
    return {
      name,
      tasks: entry?.tasks ?? 0,
      // The boards with the most of its tasks first.
      boards: [...(entry?.boards ?? new Map<string, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([board]) => board),
      teams: teams.filter((team) => team.taskTypes.includes(name)).map((team) => team.name),
    }
  })
  return NextResponse.json({ success: true, data })
})
