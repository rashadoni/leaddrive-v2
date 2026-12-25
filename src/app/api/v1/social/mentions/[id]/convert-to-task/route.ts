import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { z } from "zod"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { dispatchCollectedCommandEffects, type CrmCommandPostCommitEffect } from "@/lib/crm-commands/execution-context"
import { crmCommandErrorResponse } from "@/lib/crm-commands/rest-response"
import { createTaskCommand } from "@/lib/crm-commands/task/create-task"
import { prisma } from "@/lib/prisma"
import { effectiveMonitoringPlatform } from "@/lib/social/effective-platform"
import { firstDay } from "@/lib/social/findings/model"
import { CONVERTED_STATUS } from "@/lib/social/mention-status"
import { withSocialMonitoringMutationFence } from "@/lib/social/with-monitoring-mutation-fence"
import { loadOrganizationZone } from "@/lib/ticketing/customer-locale"

/** Whom to give it to; nobody named — whoever pressed. */
const schema = z.object({ assignedTo: z.string().trim().min(1).max(128).optional() }).strict()

const PLACE: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", web: "Web", twitter: "X", telegram: "Telegram", vkontakte: "VK" }

type RouteContext = { params: Promise<{ id: string }> }

/**
 * A task from a mention, by the CRM's own command: the person hears of it in their language, as of any task. The mention
 * is taken first, in the same transaction, so two presses make one task and tell of it once.
 */
export const POST = withSocialMonitoringMutationFence<RouteContext>("tasks", "write", async (req: NextRequest, auth, { params }) => {
  const orgId = auth.orgId
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "INVALID" }, { status: 400 })

  const mention = await prisma.socialMention.findFirst({ where: { id, organizationId: orgId } })
  if (!mention) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const taken = (taskId: string | null | undefined) => NextResponse.json({ error: "Already converted", data: taskId ? { taskId } : null }, { status: 409 })
  if (mention.taskId) return taken(mention.taskId)

  const place = effectiveMonitoringPlatform(mention)
  const line = mention.text.split(/\r?\n/)[0].trim()
  const author = mention.authorName ? `${mention.authorName}${mention.authorHandle ? ` (@${mention.authorHandle.replace(/^@/, "")})` : ""}` : null
  const tomorrow = firstDay(1, new Date(Date.now() + 86_400_000), await loadOrganizationZone(orgId))
  const input = {
    title: `${PLACE[place] ?? place}: ${line.length > 90 ? `${line.slice(0, 89)}…` : line}`,
    description: [author, mention.url, "", mention.text].filter((part) => part !== null).join("\n").slice(0, 5000),
    priority: mention.sentiment === "negative" ? "high" : "medium",
    status: "pending",
    assignedTo: parsed.data.assignedTo ?? auth.userId,
    dueDate: tomorrow,
  }
  const actor = createRestActorContext({ organizationId: orgId, userId: auth.userId, role: auth.role, locale: req.headers.get("x-locale") })
  const effects: CrmCommandPostCommitEffect[] = []
  try {
    const taskId: string | null = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const claim = await tx.socialMention.updateMany({
        where: { id: mention.id, organizationId: orgId, taskId: null },
        data: { status: CONVERTED_STATUS.taskId, handledAt: new Date(), handledBy: auth.userId },
      })
      if (!claim.count) return null
      const { entity } = await createTaskCommand(actor, input, { transaction: tx, postCommitEffects: effects })
      await tx.socialMention.update({ where: { id: mention.id }, data: { taskId: entity.id } })
      return entity.id
    })
    if (!taskId) {
      const winner = await prisma.socialMention.findFirst({ where: { id: mention.id, organizationId: orgId }, select: { taskId: true } })
      return taken(winner?.taskId)
    }
    await dispatchCollectedCommandEffects(effects)
    return NextResponse.json({ success: true, data: { taskId } })
  } catch (error) {
    return crmCommandErrorResponse(error)
  }
})
