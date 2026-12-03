import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { isAdminRole } from "@/lib/tasks/board-permission"
import { restoreBoardTree } from "@/lib/tasks/board-archive"
import { withRlsAuth } from "@/lib/with-rls"

/**
 * POST /api/v1/divisions/[id]/restore — «Вернуть из архива» (admin/manager, the
 * same people who archive). A folder comes back with the sections that went to
 * the archive with it; a section of a folder still in the archive is refused
 * (409 PARENT_ARCHIVED) — it comes back with its folder.
 */
export const POST = withRlsAuth("tasks", "write", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  if (!isAdminRole(auth.role) && auth.role !== "manager") {
    return NextResponse.json({ error: "Forbidden", message: "Only admins/managers can bring boards back from the archive" }, { status: 403 })
  }
  const { id } = await params
  try {
    const outcome = await prisma.$transaction((tx: Prisma.TransactionClient) =>
      restoreBoardTree(tx, { organizationId: auth.orgId, divisionId: id }),
    )
    if (outcome.status === "not_found") return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (outcome.status === "parent_archived") {
      return NextResponse.json(
        { error: `The folder «${outcome.parentName}» is in the archive — bring the folder back`, code: "PARENT_ARCHIVED", parentId: outcome.parentId },
        { status: 409 },
      )
    }
    if (outcome.status === "restored") {
      logAudit(auth.orgId, "restore", "division", id, outcome.name, { newValue: { restored: outcome.ids } })
    }
    return NextResponse.json({ success: true, data: { restored: outcome.status === "restored" ? outcome.ids : [] } })
  } catch (e) {
    console.error("[divisions restore]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
