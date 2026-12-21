import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { isAdminRole } from "@/lib/tasks/board-permission"
import { validateDivisionHierarchy, isHierarchyConstraintViolation } from "@/lib/tasks/board-hierarchy"
import type { Role } from "@/lib/permissions"
import { withRlsAuth } from "@/lib/with-rls"
import { archiveBoardTree } from "@/lib/tasks/board-archive"

// Board admin = the roles allowed to create/edit/archive boards + manage access.
function isBoardAdmin(role: Role) {
  return isAdminRole(role) || role === "manager"
}

// `key` is intentionally NOT editable — it is the taskKey prefix (KHS-NN) and
// changing it would orphan every existing task's key. Edit the rest.
const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).nullable().optional(),
  color: z.string().max(32).nullable().optional(),
  headUserId: z.string().nullable().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
  isActive: z.boolean().optional(),
  // per-board SLA cycle-time target in calendar days (Board Reports #14). null clears
  // it → the SLA report falls back to the global default.
  slaTargetDays: z.number().int().min(1).max(365).nullable().optional(),
  // Nested boards: convert to/from a department, or (re)assign the parent department.
  isDepartment: z.boolean().optional(),
  parentDivisionId: z.string().nullable().optional(),
})

/** PATCH /api/v1/divisions/[id] — edit a board (admin/manager). */
export const PATCH = withRlsAuth("tasks", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  if (!isBoardAdmin(auth.role)) {
    return NextResponse.json({ error: "Forbidden", message: "Only admins/managers can edit boards" }, { status: 403 })
  }
  const { id } = await params
  const parsed = patchSchema.safeParse(await req.json())
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  // The archive has its own way in and out (folder with its sections, who and when):
  // DELETE puts a board in «Архив», POST …/restore brings it back (board-archive.ts).
  if (parsed.data.isActive !== undefined) {
    return NextResponse.json(
      { error: "Use DELETE /api/v1/divisions/[id] to archive and POST /api/v1/divisions/[id]/restore to bring a board back", code: "USE_ARCHIVE_ROUTES" },
      { status: 400 },
    )
  }

  // Org-scope: the board must belong to this org before we touch it.
  const existing = await prisma.division.findFirst({
    where: { id, organizationId: auth.orgId },
    select: { id: true, isDepartment: true, parentDivisionId: true },
  })
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })

  // Codex P0 parity: a head reassignment must stay in-org (no cross-tenant head).
  if (parsed.data.headUserId) {
    const u = await prisma.user.findFirst({ where: { id: parsed.data.headUserId, organizationId: auth.orgId }, select: { id: true } })
    if (!u) return NextResponse.json({ error: "Head user not found in this organization" }, { status: 400 })
  }

  // Nested-boards invariants — validate the state the row will END UP with, so a
  // patch touching only one of {isDepartment, parentDivisionId} is checked against
  // the other's stored value (cf. the related-entity "ends up with" pattern below).
  if (parsed.data.isDepartment !== undefined || parsed.data.parentDivisionId !== undefined) {
    const hierarchy = await validateDivisionHierarchy(prisma, {
      divisionId: id,
      organizationId: auth.orgId,
      isDepartment: parsed.data.isDepartment ?? existing.isDepartment,
      parentDivisionId:
        parsed.data.parentDivisionId !== undefined
          ? parsed.data.parentDivisionId
          : existing.parentDivisionId,
    })
    if (!hierarchy.ok) return NextResponse.json({ error: hierarchy.error }, { status: 400 })
  }

  try {
    // Columns are no longer edited here — the board editor uses the dedicated
    // PUT /api/v1/divisions/[id]/columns route. This PATCH covers name / color /
    // description / head / sortOrder / archive only.
    const division = await prisma.division.update({ where: { id }, data: { ...parsed.data } })
    logAudit(auth.orgId, "update", "division", division.id, division.name, { newValue: parsed.data })
    return NextResponse.json({ success: true, data: division })
  } catch (e) {
    if (isHierarchyConstraintViolation(e)) {
      return NextResponse.json({ error: "Board hierarchy rule violated (department/section)" }, { status: 400 })
    }
    console.error("[divisions PATCH]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

/**
 * DELETE /api/v1/divisions/[id] — put a board in «Архив» (admin/manager).
 * Soft (isActive=false), never a row delete: tasks and history stay, the board
 * still opens from /boards/archive and works as before; it only leaves the
 * main list, the side menu and the board pickers. A folder goes with its live
 * sections (they share one archivedAt, so «Вернуть из архива» brings back the
 * same set). Until 2026-12-03 a folder's sections were detached instead.
 */
export const DELETE = withRlsAuth("tasks", "write", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  if (!isBoardAdmin(auth.role)) {
    return NextResponse.json({ error: "Forbidden", message: "Only admins/managers can archive boards" }, { status: 403 })
  }
  const { id } = await params
  try {
    const outcome = await prisma.$transaction((tx: Prisma.TransactionClient) =>
      archiveBoardTree(tx, { organizationId: auth.orgId, divisionId: id, userId: auth.userId ?? null, at: new Date() }),
    )
    if (outcome.status === "not_found") return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (outcome.status === "archived") {
      logAudit(auth.orgId, "archive", "division", id, outcome.name, { newValue: { archived: outcome.ids } })
    }
    return NextResponse.json({ success: true, data: { archived: outcome.status === "archived" ? outcome.ids : [] } })
  } catch (e) {
    console.error("[divisions DELETE]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
