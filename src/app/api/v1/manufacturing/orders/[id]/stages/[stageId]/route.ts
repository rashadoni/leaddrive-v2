import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { mayManageProduction, mayWorkOnStage } from "@/lib/manufacturing/access"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { notifyProduction, type ProductionEvent } from "@/lib/manufacturing/notify"
import {
  clockMinutes, CLOCK_TRUSTED_MINUTES, PROBLEMS, productionNumber, stageCanReopen, stageCanStart, statusFromStages,
} from "@/lib/manufacturing/order-state"
import { changeOrder, OrderRefusal, writeEvent } from "@/lib/manufacturing/orders"
import { namesOf, workshopPeople } from "@/lib/manufacturing/people"

type Ctx = { params: Promise<{ id: string; stageId: string }> }

const schema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start") }),
  /** `minutes` — the worker's own answer, asked for when the clock cannot know (a night in between). */
  z.strictObject({ action: z.literal("finish"), minutes: z.number().int().min(1).max(100_000).optional() }),
  z.strictObject({ action: z.literal("problem"), problem: z.enum(PROBLEMS), note: z.string().trim().max(500).nullish() }),
  z.strictObject({ action: z.literal("reopen") }),
  z.strictObject({ action: z.literal("assign"), assigneeId: z.string().min(1).max(64).nullable() }),
])

type Notice = { recipients: (string | null | undefined)[]; event: ProductionEvent }

/**
 * A stage: started, finished, stuck. The person it is given to does it from the
 * phone, the foreman from the card. Giving a stage to somebody and taking a
 * finished one back is the foreman's alone.
 */
export const PATCH = withRlsAuth("manufacturing", "read", (req, { orgId, userId, role }, { params }: Ctx) => answer(async () => {
  const { id, stageId } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const input = parsed.data
  const manage = mayManageProduction(role)
  if ((input.action === "assign" || input.action === "reopen") && !manage) return refuse("FORBIDDEN", 403)
  const people = input.action === "assign" || input.action === "problem" ? await workshopPeople(orgId) : []
  if (input.action === "assign" && input.assigneeId && !people.some((person) => person.id === input.assigneeId)) return refuse("PERSON_NOT_HERE", 400)
  const actorName = input.action === "problem" && userId ? (await namesOf(orgId, [userId])).get(userId) ?? "" : ""

  const notices = await changeOrder(orgId, id, async (tx, order): Promise<Notice[]> => {
    if (order.status === "delivered" || order.status === "cancelled") throw new OrderRefusal("CLOSED")
    const index = order.stages.findIndex((row) => row.id === stageId)
    const stage = order.stages[index]
    if (!stage) throw new OrderRefusal("NOT_FOUND", 404)
    if (!mayWorkOnStage(role, userId, stage)) throw new OrderRefusal("NOT_YOUR_STAGE", 403)
    const number = productionNumber(order.seq)
    const name = order.name
    const after = (status: string) => statusFromStages(order.stages.map((row) => (row.id === stageId ? { status } : row)))
    const clearProblem = order.problem && order.problemStageId === stageId
      ? { problem: null, problemNote: null, problemStageId: null, problemAt: null }
      : {}

    switch (input.action) {
      case "start": {
        if (stage.status === "running") throw new OrderRefusal("ALREADY_STARTED")
        if (!stageCanStart(order.stages, stageId)) throw new OrderRefusal("PREVIOUS_NOT_DONE")
        await tx.productionOrderStage.update({ where: { id: stageId }, data: { status: "running", startedAt: new Date() } })
        await tx.productionOrder.update({ where: { id }, data: { status: after("running") } })
        await writeEvent(tx, order, "stage_started", userId, { stage: stage.name })
        return []
      }
      case "finish": {
        if (stage.status !== "running" || !stage.startedAt) throw new OrderRefusal(stage.status === "done" ? "ALREADY_DONE" : "NOT_STARTED")
        const now = new Date()
        const clock = clockMinutes(stage.startedAt, now)
        if (input.minutes === undefined && clock > CLOCK_TRUSTED_MINUTES) throw new OrderRefusal("MINUTES_REQUIRED")
        const minutes = input.minutes ?? clock
        const status = after("done")
        await tx.productionOrderStage.update({ where: { id: stageId }, data: { status: "done", finishedAt: now, actualMinutes: minutes } })
        // The stuck stage is finished, so whatever held it is over.
        await tx.productionOrder.update({ where: { id }, data: { status, ...clearProblem, ...(status === "ready" ? { readyAt: now } : {}) } })
        await writeEvent(tx, order, "stage_done", userId, { stage: stage.name, minutes })
        if (status === "ready") {
          await writeEvent(tx, order, "ready", null)
          return [{ recipients: [order.masterId, order.deal?.assignedTo, order.masterId ? null : order.createdById], event: { kind: "order.ready", number, name } }]
        }
        const next = order.stages[index + 1]
        return next?.assigneeId ? [{ recipients: [next.assigneeId], event: { kind: "stage.next", number, name, stage: next.name } }] : []
      }
      case "problem": {
        if (stage.status === "done") throw new OrderRefusal("ALREADY_DONE")
        await tx.productionOrder.update({ where: { id }, data: { problem: input.problem, problemNote: input.note || null, problemStageId: stageId, problemAt: new Date() } })
        await writeEvent(tx, order, "problem", userId, { stage: stage.name, problem: input.problem, note: input.note || null })
        return [{
          recipients: order.masterId ? [order.masterId] : people.filter((person) => person.mayManage).map((person) => person.id),
          event: { kind: "order.problem", number, name, stage: stage.name, who: actorName, problem: input.problem, note: input.note || null },
        }]
      }
      case "reopen": {
        if (!stageCanReopen(order.stages, stageId)) throw new OrderRefusal("NEXT_STARTED")
        await tx.productionOrderStage.update({ where: { id: stageId }, data: { status: "running", finishedAt: null, actualMinutes: null } })
        await tx.productionOrder.update({ where: { id }, data: { status: after("running"), readyAt: null } })
        await writeEvent(tx, order, "stage_reopened", userId, { stage: stage.name })
        return []
      }
      case "assign": {
        if (stage.status === "done") throw new OrderRefusal("ALREADY_DONE")
        if (stage.assigneeId === input.assigneeId) return []
        await tx.productionOrderStage.update({ where: { id: stageId }, data: { assigneeId: input.assigneeId } })
        await writeEvent(tx, order, "assigned", userId, { stage: stage.name, to: people.find((person) => person.id === input.assigneeId)?.name ?? null })
        // Only whose turn it is now; the rest are told when the stage before theirs is finished.
        return input.assigneeId && (stage.status === "running" || stageCanStart(order.stages, stageId))
          ? [{ recipients: [input.assigneeId], event: { kind: "stage.next", number, name, stage: stage.name } }]
          : []
      }
    }
  })
  for (const notice of notices) await notifyProduction({ orgId, orderId: id, actorId: userId, ...notice })
  return ok({ id: stageId })
}))
