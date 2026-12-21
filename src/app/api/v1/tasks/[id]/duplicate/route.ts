import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import type { Role } from "@/lib/permissions"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import { duplicateTaskCommand } from "@/lib/crm-commands/task/duplicate-task"

/**
 * POST /api/v1/tasks/[id]/duplicate — «Dublikat yarat» on the task card: a new
 * task set up as this one, on the same board (rules: duplicate-task.ts).
 */
export const POST = withRls(async (req, { orgId, session }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const actor = createRestActorContext({
      organizationId: orgId,
      userId: session?.userId,
      role: session?.role as Role | undefined,
      requestId: req.headers.get("x-request-id"),
      locale: req.headers.get("x-locale"),
    })
    const result = await duplicateTaskCommand(actor, id)
    return NextResponse.json({ success: true, data: { id: result.entity.id, taskKey: result.entity.taskKey } }, { status: 201 })
  } catch (error) {
    if (error instanceof CrmCommandError) {
      return NextResponse.json(
        { error: error.status === 403 ? "Forbidden" : error.message, message: error.message, code: error.code },
        { status: error.status },
      )
    }
    console.error("[Tasks duplicate]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
