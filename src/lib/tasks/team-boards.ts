import type { Prisma } from "@prisma/client"
import type { BoardPermissionFlags } from "./board-permission"
import { resolveEffectiveBoardPermission } from "./board-hierarchy"

/**
 * A team opens its boards to its people (owner, 2026-12-10). Zeytun put Kamala into
 * «Digital Marketing TEAM» and «Traditional Marketing TEAM» and took it that she was in:
 * «клиент через команды добавил. и я также подумал что добавлено. нужно так сделать». Until
 * then a team only chose task types, and a board opened only to someone ticked on the board
 * itself — she logged in to an empty «Lövhələr».
 *
 * A team's boards are its top-level boards (`Division.boardTeamId`, set on the team's page); a
 * department opens its sections, as a department grant does. On them every person of the team
 * is a full member — what the board's «Üzvlər» tick gives (member-picker MEMBER_FLAGS). A row of
 * the board's own still decides for that person: a «no» (canView=false) on the section or on its
 * department shuts them out whatever their team, as it beats a headship. Leaving the team takes
 * the boards with it; nothing is written per board, so there is nothing to clean up.
 *
 * Every rule that lets a person at a board asks here: board-access.ts (which boards one sees),
 * effectiveBoardRow (what one may do on one), board-people.ts (who a board's tasks offer).
 */
export const TEAM_BOARD_GRANT: BoardPermissionFlags = {
  canView: true,
  canEdit: true,
  canCreateTask: true,
  canComment: true,
  canMoveToTodo: true,
  canMoveToInProgress: true,
  canMoveToTesting: true,
  canMoveToReview: true,
  canMoveBack: true,
  canMoveToDone: true,
}

export interface TeamBoardsClient {
  boardTeamMember: {
    findMany(args: {
      where: { organizationId: string; userId: string }
      select: { team: { select: { boards: { where: { organizationId: string }; select: { id: true } } } } }
    }): Promise<Array<{ team: { boards: Array<{ id: string }> } }>>
  }
}

/** The top-level boards of every team this person is in. */
export async function teamBoardIds(client: TeamBoardsClient, organizationId: string, userId: string): Promise<string[]> {
  if (!userId) return []
  const rows = await client.boardTeamMember.findMany({
    where: { organizationId, userId },
    select: { team: { select: { boards: { where: { organizationId }, select: { id: true } } } } },
  })
  return [...new Set(rows.flatMap((row) => row.team.boards.map((board) => board.id)))]
}

type RowDb = Pick<Prisma.TransactionClient, "boardPermission" | "boardTeamMember">

/**
 * What this person may do on one board: the board's own row, else its department's (a section
 * row overrides — resolveEffectiveBoardPermission), else a full membership when the board or its
 * department is one of their team's, else nothing (role and headship decide, as before).
 */
export async function effectiveBoardRow(
  db: RowDb,
  args: { organizationId: string; userId: string | null | undefined; divisionId: string; parentDivisionId: string | null | undefined },
): Promise<BoardPermissionFlags | null> {
  const { organizationId, userId, divisionId, parentDivisionId } = args
  if (!userId) return null
  const [sectionRow, departmentRow] = await Promise.all([
    db.boardPermission.findUnique({ where: { userId_divisionId: { userId, divisionId } } }),
    parentDivisionId
      ? db.boardPermission.findUnique({ where: { userId_divisionId: { userId, divisionId: parentDivisionId } } })
      : Promise.resolve(null),
  ])
  const own = resolveEffectiveBoardPermission(sectionRow as BoardPermissionFlags | null, departmentRow as BoardPermissionFlags | null)
  if (own) return own
  const boardIds = parentDivisionId ? [divisionId, parentDivisionId] : [divisionId]
  const viaTeam = await db.boardTeamMember.findFirst({
    where: { organizationId, userId, team: { boards: { some: { organizationId, id: { in: boardIds } } } } },
    select: { id: true },
  })
  return viaTeam ? TEAM_BOARD_GRANT : null
}
