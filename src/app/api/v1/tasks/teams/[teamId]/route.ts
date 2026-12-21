import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { DEFAULT_TASK_TYPES } from "@/lib/constants"
import { isTeamAdmin } from "@/lib/tasks/board-teams"
import { TEAM_BOARDS_MAX, TEAM_TASK_TYPES_MAX } from "@/lib/tasks/team-task-types"

/**
 * One team: the admin renames it, sets its task types and its boards, or removes it. Removing a
 * team removes only the grouping — its people, their tasks and the boards stay as they are.
 *
 * `taskTypes` — the catalogue names the team ticked; `boardIds` — the top-level boards whose tasks
 * offer them (a section follows its department). A board belongs to one team: linking it here
 * takes it from the team it had. Rules: lib/tasks/team-task-types.ts.
 */
type Ctx = { params: Promise<{ teamId: string }> }
const patchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  taskTypes: z.array(z.string().min(1).max(200)).max(TEAM_TASK_TYPES_MAX).optional(),
  boardIds: z.array(z.string().min(1).max(64)).max(TEAM_BOARDS_MAX).optional(),
}).refine((body) => body.name !== undefined || body.taskTypes !== undefined || body.boardIds !== undefined, { message: "Nothing to change" })

export const PATCH = withRlsAuth("tasks", "write", async (req, auth, { params }: Ctx) => {
  if (!isTeamAdmin(auth.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const { teamId } = await params
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const { name } = parsed.data
  const taskTypes = parsed.data.taskTypes ? [...new Set(parsed.data.taskTypes)] : undefined
  const boardIds = parsed.data.boardIds ? [...new Set(parsed.data.boardIds)] : undefined

  const team = await prisma.boardTeam.findFirst({ where: { id: teamId, organizationId: auth.orgId }, select: { id: true, name: true } })
  if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 })

  if (taskTypes && taskTypes.length > 0) {
    // Names of the company's catalogue (a retired type too); the legacy five only while it has none.
    const rows = await prisma.taskType.findMany({ where: { organizationId: auth.orgId }, select: { name: true } })
    const known = new Set<string>(rows.length > 0 ? rows.map((r: { name: string }) => r.name) : DEFAULT_TASK_TYPES.map((t) => t.name))
    const unknown = taskTypes.filter((type) => !known.has(type))
    if (unknown.length > 0) {
      return NextResponse.json({ error: "Not a task type of this company", code: "UNKNOWN_TASK_TYPE", types: unknown }, { status: 400 })
    }
  }
  if (boardIds && boardIds.length > 0) {
    const boards = await prisma.division.findMany({
      where: { id: { in: boardIds }, organizationId: auth.orgId },
      select: { id: true, parentDivisionId: true },
    })
    const found = new Map<string, string | null>(boards.map((b: { id: string; parentDivisionId: string | null }) => [b.id, b.parentDivisionId]))
    const missing = boardIds.filter((id) => !found.has(id))
    if (missing.length > 0) return NextResponse.json({ error: "Board not found", code: "BOARD_NOT_FOUND", boardIds: missing }, { status: 404 })
    // A section takes its department's team: a section linked on its own would split one
    // department's months between teams.
    const sections = boardIds.filter((id) => found.get(id) !== null)
    if (sections.length > 0) return NextResponse.json({ error: "Link the department, not a section", code: "NOT_A_TOP_BOARD", boardIds: sections }, { status: 400 })
  }

  try {
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      if (name !== undefined || taskTypes !== undefined) {
        await tx.boardTeam.updateMany({
          where: { id: teamId, organizationId: auth.orgId },
          data: { ...(name !== undefined ? { name } : {}), ...(taskTypes !== undefined ? { taskTypes } : {}) },
        })
      }
      if (boardIds !== undefined) {
        await tx.division.updateMany({
          where: { organizationId: auth.orgId, boardTeamId: teamId, ...(boardIds.length > 0 ? { id: { notIn: boardIds } } : {}) },
          data: { boardTeamId: null },
        })
        if (boardIds.length > 0) {
          await tx.division.updateMany({ where: { organizationId: auth.orgId, id: { in: boardIds } }, data: { boardTeamId: teamId } })
        }
      }
    })
    logAudit(auth.orgId, "update", "board_team", teamId, name ?? team.name, {
      newValue: { ...(name !== undefined ? { name } : {}), ...(taskTypes ? { taskTypes } : {}), ...(boardIds ? { boardIds } : {}) },
      userId: auth.userId,
    })
    return NextResponse.json({ success: true, data: { id: teamId, name: name ?? team.name, ...(taskTypes ? { taskTypes } : {}), ...(boardIds ? { boardIds } : {}) } })
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json({ error: "A team of that name already exists", code: "TEAM_NAME_TAKEN" }, { status: 409 })
    }
    console.error("[tasks teams PATCH]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRlsAuth("tasks", "write", async (_req, auth, { params }: Ctx) => {
  if (!isTeamAdmin(auth.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const { teamId } = await params
  const team = await prisma.boardTeam.findFirst({ where: { id: teamId, organizationId: auth.orgId }, select: { id: true, name: true } })
  if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 })
  await prisma.boardTeam.deleteMany({ where: { id: teamId, organizationId: auth.orgId } })
  logAudit(auth.orgId, "delete", "board_team", teamId, team.name)
  return NextResponse.json({ success: true })
})
