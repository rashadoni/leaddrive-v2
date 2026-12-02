import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { isTeamAdmin } from "@/lib/tasks/board-teams"
import { typesUsedOnBoards } from "@/lib/tasks/board-team-task-types"
import { TEAM_BOARDS_MAX } from "@/lib/tasks/team-task-types"

/**
 * GET /api/v1/tasks/teams/[teamId]/used-types?boards=<id>,<id> — the task types already on the
 * tasks of these boards and their sections: «Отметить типы, которые уже стоят в задачах команды»
 * ticks them on the team's page. `boards` are the ones on the screen, saved or not yet.
 * The admin's, as the rest of the team's settings (lib/tasks/team-task-types.ts).
 */
type Ctx = { params: Promise<{ teamId: string }> }

export const GET = withRlsAuth("tasks", "read", async (req, auth, { params }: Ctx) => {
  if (!isTeamAdmin(auth.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const { teamId } = await params
  const team = await prisma.boardTeam.findFirst({ where: { id: teamId, organizationId: auth.orgId }, select: { id: true } })
  if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 })
  const boardIds = [...new Set((new URL(req.url).searchParams.get("boards") ?? "").split(",").map((id) => id.trim()).filter(Boolean))]
    .slice(0, TEAM_BOARDS_MAX)
  const types = await typesUsedOnBoards(auth.orgId, boardIds)
  return NextResponse.json({ success: true, data: { types } })
})
