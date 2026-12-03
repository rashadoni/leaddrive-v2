import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { isAdminRole } from "@/lib/tasks/board-permission"
import { getAccessibleDivisionIds } from "@/lib/tasks/board-access"
import { isValidDivisionKey } from "@/lib/tasks/task-key"
import { BOARD_NAME_MAX } from "@/lib/tasks/board-copy"
import { archiveBoardTree } from "@/lib/tasks/board-archive"
import type { Role } from "@/lib/permissions"
import { withRlsAuth } from "@/lib/with-rls"

/**
 * «Создать копию» of a folder or a board (owner, 2026-12-03 — for every
 * tenant; src/lib/tasks/board-copy.ts names the copies). The same boards,
 * empty: each board's columns 1:1 (tasks find their lane by column key), and
 * on request who may see it and what they may do (every flag, denials too) and
 * its settings — colour, head, team, SLA. Tasks and notes are never copied.
 *
 * GET — what will be copied, and every key the organization already uses.
 * POST — makes the copy in one transaction; optionally puts the source in «Архив».
 */

const isBoardAdmin = (role: Role) => isAdminRole(role) || role === "manager"

type Tx = Prisma.TransactionClient

const BOARD_SELECT = {
  id: true, key: true, name: true, description: true, color: true, headUserId: true, isActive: true,
  isDepartment: true, parentDivisionId: true, sortOrder: true, slaTargetDays: true, boardTeamId: true,
} as const

async function loadTree(db: Pick<Tx, "division">, organizationId: string, id: string) {
  const root = await db.division.findFirst({
    where: { id, organizationId },
    select: { ...BOARD_SELECT, parent: { select: { id: true, name: true, isActive: true } } },
  })
  if (!root) return null
  // A folder brings its sections — the live ones; a folder in the archive, all of its own.
  const sections = root.isDepartment
    ? await db.division.findMany({
        where: { organizationId, parentDivisionId: root.id, ...(root.isActive ? { isActive: true } : {}) },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: BOARD_SELECT,
      })
    : []
  return { root, sections, boards: [root, ...sections] }
}

async function mayCopy(organizationId: string, userId: string, role: Role, id: string): Promise<boolean> {
  const accessible = await getAccessibleDivisionIds(prisma, organizationId, userId, role)
  return accessible === "all" || accessible.includes(id)
}

export const GET = withRlsAuth("tasks", "write", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  if (!isBoardAdmin(auth.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const { id } = await params
  try {
    const tree = await loadTree(prisma, auth.orgId, id)
    if (!tree || !(await mayCopy(auth.orgId, auth.userId ?? "", auth.role, id))) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }
    const ids = tree.boards.map((board) => board.id)
    const [columns, grants, taskCounts, keys] = await Promise.all([
      prisma.boardColumn.findMany({ where: { organizationId: auth.orgId, divisionId: { in: ids } }, orderBy: { sortOrder: "asc" }, select: { divisionId: true, label: true } }),
      prisma.boardPermission.findMany({
        where: { organizationId: auth.orgId, divisionId: { in: ids }, user: { isActive: true } },
        select: { userId: true, canView: true },
      }),
      prisma.task.groupBy({ by: ["divisionId"], where: { organizationId: auth.orgId, divisionId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
      prisma.division.findMany({ where: { organizationId: auth.orgId }, select: { key: true } }),
    ])
    const tasksOf = new Map(taskCounts.map((row: { divisionId: string | null; _count: { _all: number } }) => [row.divisionId, row._count._all]))
    return NextResponse.json({
      success: true,
      data: {
        source: {
          id: tree.root.id, name: tree.root.name, key: tree.root.key, isDepartment: tree.root.isDepartment, isActive: tree.root.isActive,
          folder: tree.root.parent && tree.root.parent.isActive ? { id: tree.root.parent.id, name: tree.root.parent.name } : null,
        },
        boards: tree.boards.map((board) => ({
          id: board.id, name: board.name, key: board.key, isDepartment: board.isDepartment,
          columns: columns.filter((column: { divisionId: string }) => column.divisionId === board.id).map((column: { label: string }) => column.label),
          tasks: tasksOf.get(board.id) ?? 0,
        })),
        people: new Set(grants.map((grant: { userId: string }) => grant.userId)).size,
        denials: grants.filter((grant: { canView: boolean }) => !grant.canView).length,
        takenKeys: keys.map((row: { key: string }) => row.key),
      },
    })
  } catch (e) {
    console.error("[divisions copy GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const copySchema = z.object({
  boards: z.array(z.object({
    sourceId: z.string().min(1),
    name: z.string().trim().min(1).max(BOARD_NAME_MAX),
    key: z.string().trim().min(1),
  })).min(1).max(200),
  copyAccess: z.boolean(),
  copySettings: z.boolean(),
  archiveSource: z.boolean(),
})

const FULL_ACCESS = {
  canView: true, canEdit: true, canMoveToTodo: true, canMoveToInProgress: true, canMoveToTesting: true,
  canMoveToReview: true, canMoveBack: true, canMoveToDone: true, canCreateTask: true, canComment: true,
} as const

class CopyRefusal extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown>) { super(String(body.error)) }
}

export const POST = withRlsAuth("tasks", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  if (!isBoardAdmin(auth.role)) return NextResponse.json({ error: "Forbidden", message: "Only admins/managers can copy boards" }, { status: 403 })
  const { id } = await params
  const parsed = copySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const rows = parsed.data.boards.map((row) => ({ ...row, key: row.key.toUpperCase() }))
  const invalid = rows.find((row) => !isValidDivisionKey(row.key))
  if (invalid) return NextResponse.json({ error: `Invalid key «${invalid.key}» — 1-16 letters A-Z and digits`, code: "KEY_INVALID", key: invalid.key }, { status: 400 })
  const repeated = rows.find((row, i) => rows.findIndex((other) => other.key === row.key) !== i)
  if (repeated) return NextResponse.json({ error: `Key «${repeated.key}» is given twice`, code: "KEY_REPEATED", key: repeated.key }, { status: 400 })
  if (!(await mayCopy(auth.orgId, auth.userId ?? "", auth.role, id))) return NextResponse.json({ error: "Not found" }, { status: 404 })

  try {
    const result = await prisma.$transaction(async (tx: Tx) => {
      const tree = await loadTree(tx, auth.orgId, id)
      if (!tree) throw new CopyRefusal(404, { error: "Not found" })
      // The window names every board it saw; a section added or archived since → read again.
      const wanted = new Map(rows.map((row) => [row.sourceId, row]))
      if (wanted.size !== tree.boards.length || tree.boards.some((board) => !wanted.has(board.id))) {
        throw new CopyRefusal(409, { error: "The boards changed since the window opened — open it again", code: "TREE_CHANGED" })
      }
      const taken = await tx.division.findFirst({ where: { organizationId: auth.orgId, key: { in: rows.map((row) => row.key) } }, select: { key: true } })
      if (taken) throw new CopyRefusal(409, { error: `Key «${taken.key}» is already used by another board`, code: "KEY_TAKEN", key: taken.key })

      const ids = tree.boards.map((board) => board.id)
      const [columns, grants] = await Promise.all([
        tx.boardColumn.findMany({ where: { organizationId: auth.orgId, divisionId: { in: ids } }, orderBy: { sortOrder: "asc" } }),
        parsed.data.copyAccess
          ? tx.boardPermission.findMany({ where: { organizationId: auth.orgId, divisionId: { in: ids }, user: { isActive: true } } })
          : Promise.resolve([]),
      ])
      const { root } = tree
      // A board copied out of a live folder stays in it, after its last board; a
      // top-level copy stands right after its source.
      const inFolder = root.parent?.isActive ? root.parent.id : null
      const rootOrder = inFolder
        ? ((await tx.division.aggregate({ where: { organizationId: auth.orgId, parentDivisionId: inFolder }, _max: { sortOrder: true } }))._max.sortOrder ?? 0) + 1
        : root.sortOrder + 1
      const settings = parsed.data.copySettings

      const created = new Map<string, string>()
      const make = async (source: typeof root | (typeof tree.sections)[number], parentDivisionId: string | null, sortOrder: number) => {
        const row = wanted.get(source.id)!
        const board = await tx.division.create({
          data: {
            organizationId: auth.orgId,
            key: row.key,
            name: row.name,
            description: source.description,
            color: settings ? source.color : null,
            headUserId: settings ? source.headUserId : null,
            slaTargetDays: settings ? source.slaTargetDays : null,
            // The team belongs to a top-level board; a section follows its folder.
            boardTeamId: settings && !parentDivisionId ? source.boardTeamId : null,
            isDepartment: source.isDepartment,
            parentDivisionId,
            sortOrder,
          },
          select: { id: true },
        })
        created.set(source.id, board.id)
        const own = columns.filter((column: { divisionId: string }) => column.divisionId === source.id)
        if (own.length > 0) {
          await tx.boardColumn.createMany({
            data: own.map((column: { key: string; label: string; sortOrder: number; mapsToStatus: string; color: string | null }) => ({
              organizationId: auth.orgId, divisionId: board.id,
              key: column.key, label: column.label, sortOrder: column.sortOrder, mapsToStatus: column.mapsToStatus, color: column.color,
            })),
          })
        }
        const access = (grants as Array<Record<string, unknown> & { divisionId: string; userId: string }>).filter((grant) => grant.divisionId === source.id)
        if (access.length > 0) {
          await tx.boardPermission.createMany({
            data: access.map((grant) => ({
              organizationId: auth.orgId, divisionId: board.id, userId: grant.userId,
              canView: Boolean(grant.canView), canEdit: Boolean(grant.canEdit),
              canMoveToTodo: Boolean(grant.canMoveToTodo), canMoveToInProgress: Boolean(grant.canMoveToInProgress),
              canMoveToTesting: Boolean(grant.canMoveToTesting), canMoveToReview: Boolean(grant.canMoveToReview),
              canMoveBack: Boolean(grant.canMoveBack), canMoveToDone: Boolean(grant.canMoveToDone),
              canCreateTask: Boolean(grant.canCreateTask), canComment: Boolean(grant.canComment),
            })),
          })
        }
        return board.id
      }

      const newRootId = await make(root, inFolder, rootOrder)
      for (const section of tree.sections) await make(section, newRootId, section.sortOrder)

      // Whoever made the copy sees it: a manager who copied without access or
      // settings would otherwise land on «нет доступа» to their own copy. Their
      // row on the source comes along (they could see the source, so it is no
      // denial); without one — they saw it as its head or through its folder — a full row.
      const actorId = auth.userId ?? ""
      const sees = await getAccessibleDivisionIds(tx, auth.orgId, actorId, auth.role)
      if (actorId && sees !== "all" && !sees.includes(newRootId)) {
        const own = await tx.boardPermission.findFirst({ where: { organizationId: auth.orgId, divisionId: root.id, userId: actorId } })
        const flag = (name: keyof typeof FULL_ACCESS) => (own ? Boolean(own[name]) : true)
        await tx.boardPermission.upsert({
          where: { userId_divisionId: { userId: actorId, divisionId: newRootId } },
          create: { organizationId: auth.orgId, divisionId: newRootId, userId: actorId, ...Object.fromEntries(Object.keys(FULL_ACCESS).map((name) => [name, flag(name as keyof typeof FULL_ACCESS)])), canView: true },
          update: { canView: true },
        })
      }

      const archived = parsed.data.archiveSource && root.isActive
        ? await archiveBoardTree(tx, { organizationId: auth.orgId, divisionId: root.id, userId: auth.userId ?? null, at: new Date() })
        : null
      return { rootId: newRootId, created: [...created.values()], sourceName: root.name, archived: archived?.status === "archived" ? archived.ids : [] }
    })
    const rootRow = rows.find((row) => row.sourceId === id)!
    logAudit(auth.orgId, "create", "division", result.rootId, rootRow.name, {
      newValue: { copiedFrom: id, copiedFromName: result.sourceName, boards: result.created.length, copyAccess: parsed.data.copyAccess, copySettings: parsed.data.copySettings },
    })
    if (result.archived.length > 0) logAudit(auth.orgId, "archive", "division", id, result.sourceName, { newValue: { archived: result.archived } })
    return NextResponse.json({ success: true, data: { id: result.rootId, boards: result.created.length, archived: result.archived } }, { status: 201 })
  } catch (e) {
    if (e instanceof CopyRefusal) return NextResponse.json(e.body, { status: e.status })
    if ((e as { code?: string })?.code === "P2002") {
      // Two clicks at once: the second meets the first one's key.
      return NextResponse.json({ error: "A board with one of these keys was just created", code: "KEY_TAKEN" }, { status: 409 })
    }
    console.error("[divisions copy POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
