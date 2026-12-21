import { prisma } from "@/lib/prisma"
import type { BoardTypeTeam } from "@/lib/tasks/team-task-types"

/**
 * The team whose task types a board offers — its own team, or its department's for a section
 * board (lib/tasks/team-task-types.ts). `null`: the board belongs to no team, every type is offered.
 * Runs inside the caller's tenant scope; another organization's board resolves to nothing.
 */
export async function boardTypeTeam(orgId: string, divisionId: string): Promise<BoardTypeTeam | null> {
  const board = await prisma.division.findFirst({
    where: { id: divisionId, organizationId: orgId },
    select: { boardTeamId: true, parent: { select: { boardTeamId: true } } },
  })
  const teamId = board?.boardTeamId ?? board?.parent?.boardTeamId ?? null
  if (!teamId) return null
  const team = await prisma.boardTeam.findFirst({
    where: { id: teamId, organizationId: orgId },
    select: { id: true, name: true, taskTypes: true },
  })
  return team ? { id: team.id, name: team.name, taskTypes: team.taskTypes } : null
}

/**
 * The task types already on the tasks of these boards and their sections — «Отметить типы,
 * которые уже стоят в задачах команды». Only boards of this organization count.
 */
export async function typesUsedOnBoards(orgId: string, boardIds: readonly string[]): Promise<string[]> {
  if (boardIds.length === 0) return []
  const boards = await prisma.division.findMany({
    where: { organizationId: orgId, OR: [{ id: { in: [...boardIds] } }, { parentDivisionId: { in: [...boardIds] } }] },
    select: { id: true },
  })
  if (boards.length === 0) return []
  const rows = await prisma.task.groupBy({
    by: ["type"],
    where: { organizationId: orgId, deletedAt: null, divisionId: { in: boards.map((b: { id: string }) => b.id) } },
  })
  return rows.map((row: { type: string }) => row.type).filter((type: string) => type.length > 0)
}
