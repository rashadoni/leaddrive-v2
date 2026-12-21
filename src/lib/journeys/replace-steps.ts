import { Prisma } from "@prisma/client"
import { randomUUID } from "node:crypto"

/**
 * Saving a journey's steps (PUT /api/v1/journeys/[id]) without losing the people in it.
 *
 * Until 2026-12-06 every save deleted all steps and wrote them anew with new ids. Every participant
 * then pointed at a step that no longer existed, and the next run failed them all («invalid_step»);
 * the step counts went back to zero; and the visual builder's links (which name step ids) pointed
 * at nothing, so a condition's «yes» and «no» quietly became «the next step».
 *
 * Now a step sent with the id it was saved under keeps it — and its counts and participants. A new
 * step (no id, or the builder's own temporary id) gets a new one, and links that named the temporary
 * id are written with the new one. A link to a step that is not in the journey any more is dropped.
 * Participants on a removed step move to the first step after it that stays; with none after it,
 * they are done.
 */

export type IncomingJourneyStep = {
  id?: string
  stepType: string
  stepOrder: number
  config?: unknown
  yesNextStepId?: string | null
  noNextStepId?: string | null
  splitPaths?: unknown
}

export async function replaceJourneySteps(
  tx: Prisma.TransactionClient,
  orgId: string,
  journeyId: string,
  incoming: readonly IncomingJourneyStep[],
): Promise<void> {
  const existing = await tx.journeyStep.findMany({
    where: { journeyId },
    select: { id: true, stepOrder: true },
    orderBy: { stepOrder: "asc" },
  })
  const existingIds = new Set(existing.map((step: { id: string }) => step.id))

  // The id each incoming step is saved under; what the client called it → that id.
  const finalIds: string[] = []
  const byClientId = new Map<string, string>()
  const kept = new Set<string>()
  for (const step of incoming) {
    const clientId = step.id?.trim() || ""
    let finalId: string
    if (clientId && existingIds.has(clientId) && !kept.has(clientId)) {
      finalId = clientId
      kept.add(clientId)
    } else {
      finalId = randomUUID()
    }
    finalIds.push(finalId)
    if (clientId && !byClientId.has(clientId)) byClientId.set(clientId, finalId)
  }
  const link = (ref: string | null | undefined) => (ref ? byClientId.get(ref) ?? null : null)

  // Participants on a step that goes: to the first step after it (in the old order) that stays.
  const removed = existing.filter((step: { id: string }) => !kept.has(step.id))
  let finished = 0
  for (const step of removed) {
    const after = existing.find((other: { id: string; stepOrder: number }) => other.stepOrder > step.stepOrder && kept.has(other.id))
    if (after) {
      await tx.journeyEnrollment.updateMany({
        where: { organizationId: orgId, journeyId, currentStepId: step.id, status: { in: ["active", "paused"] } },
        data: { currentStepId: after.id },
      })
    } else {
      const done = await tx.journeyEnrollment.updateMany({
        where: { organizationId: orgId, journeyId, currentStepId: step.id, status: { in: ["active", "paused"] } },
        data: {
          status: "completed",
          exitReason: "completed",
          completedAt: new Date(),
          currentStepId: null,
          nextActionAt: null,
          processingToken: null,
          processingLeaseUntil: null,
        },
      })
      finished += done.count
    }
  }
  if (finished > 0) {
    await tx.journey.updateMany({
      where: { id: journeyId, organizationId: orgId },
      data: { activeCount: { decrement: finished }, completedCount: { increment: finished } },
    })
  }
  if (removed.length > 0) {
    await tx.journeyStep.deleteMany({ where: { journeyId, id: { in: removed.map((step: { id: string }) => step.id) } } })
  }

  const rows = incoming.map((step, index) => {
    const splitPaths = Array.isArray(step.splitPaths)
      ? (step.splitPaths as Array<Record<string, unknown>>).map((path) => ({
          ...path,
          nextStepId: link(typeof path?.nextStepId === "string" ? path.nextStepId : null),
        }))
      : null
    return {
      id: finalIds[index],
      journeyId,
      stepType: step.stepType,
      stepOrder: step.stepOrder,
      config: (step.config ?? {}) as Prisma.InputJsonValue,
      yesNextStepId: link(step.yesNextStepId),
      noNextStepId: link(step.noNextStepId),
      splitPaths: (splitPaths ?? undefined) as Prisma.InputJsonValue | undefined,
    }
  })
  for (const row of rows) {
    if (!kept.has(row.id)) continue
    await tx.journeyStep.update({
      where: { id: row.id },
      data: {
        stepType: row.stepType,
        stepOrder: row.stepOrder,
        config: row.config,
        yesNextStepId: row.yesNextStepId,
        noNextStepId: row.noNextStepId,
        splitPaths: row.splitPaths ?? Prisma.DbNull,
      },
    })
  }
  const created = rows.filter((row) => !kept.has(row.id))
  if (created.length > 0) {
    await tx.journeyStep.createMany({ data: created })
  }
}
