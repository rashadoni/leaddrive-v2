import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { readStageSteps, readStepTicks } from "@/lib/deals/stage-steps"

/**
 * A step of the deal's current stage ticked or unticked by hand
 * (src/lib/deals/stage-steps.ts). Only a step of the stage the deal stands on,
 * and only one done by hand: a field step is done by its field.
 *
 * The tick is merged into the deal's ticks in the database, key by key — two
 * people ticking two steps at once both stay ticked. It does not touch
 * `updatedAt`: a tick is not an edit of the deal, and a form opened before it
 * must still save.
 */
const bodySchema = z.object({ stepId: z.string().min(1).max(64), done: z.boolean() })

export const POST = withRlsAuth("deals", "write", async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 })
  const { stepId, done } = parsed.data

  const deal = await prisma.deal.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, stage: true, pipelineId: true },
  })
  if (!deal) return NextResponse.json({ error: "Deal not found" }, { status: 404 })

  const stage = deal.pipelineId
    ? await prisma.pipelineStage.findFirst({
        where: { organizationId: orgId, pipelineId: deal.pipelineId, name: deal.stage },
        select: { steps: true },
      })
    : null
  const step = readStageSteps(stage?.steps).find((candidate) => candidate.id === stepId)
  if (!step) return NextResponse.json({ error: "Not a step of the deal's stage", code: "STEP_NOT_ON_STAGE" }, { status: 409 })
  if (step.field !== null) return NextResponse.json({ error: "This step is done by its field", code: "STEP_BY_FIELD" }, { status: 409 })

  const rows = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    if (done) {
      await tx.$executeRaw`
        UPDATE "deals"
           SET "stageStepTicks" = COALESCE("stageStepTicks", '{}'::jsonb) || jsonb_build_object(${stepId}::text, ${new Date().toISOString()}::text)
         WHERE "id" = ${id} AND "organizationId" = ${orgId}`
    } else {
      await tx.$executeRaw`
        UPDATE "deals"
           SET "stageStepTicks" = COALESCE("stageStepTicks", '{}'::jsonb) - ${stepId}::text
         WHERE "id" = ${id} AND "organizationId" = ${orgId}`
    }
    return tx.deal.findFirst({ where: { id, organizationId: orgId }, select: { stageStepTicks: true } })
  })
  return NextResponse.json({ success: true, data: { ticks: readStepTicks(rows?.stageStepTicks) } })
})
