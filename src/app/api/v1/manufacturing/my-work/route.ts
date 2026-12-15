import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/manufacturing/http"
import { daysLate, productionNumber, stageCanStart } from "@/lib/manufacturing/order-state"
import { dayOf, drawingView } from "@/lib/manufacturing/orders"
import { workshopContext } from "@/lib/manufacturing/settings"

type Row = {
  id: string; name: string; plannedMinutes: number; status: string; startedAt: Date | null
  order: {
    id: string; seq: number; name: string; quantity: unknown; unit: string | null; status: string; dueDate: Date; note: string | null
    drawingFile: string | null; problem: string | null; problemStageId: string | null
    stages: { id: string; name: string; status: string }[]
  }
}

/**
 * The stages given to the person who asks: what to do, of what size, by what day.
 * No prices and no customer — the worker's phone has no use for them.
 */
export const GET = withRlsAuth("manufacturing", "read", (_req, { orgId, userId }) => answer(async () => {
  const [rows, { today }] = await Promise.all([
    prisma.productionOrderStage.findMany({
      where: { organizationId: orgId, assigneeId: userId, status: { not: "done" }, order: { status: { in: ["planned", "in_work"] } } },
      select: {
        id: true, name: true, plannedMinutes: true, status: true, startedAt: true,
        order: {
          select: {
            id: true, seq: true, name: true, quantity: true, unit: true, status: true, dueDate: true, note: true, drawingFile: true,
            problem: true, problemStageId: true, stages: { orderBy: { sortOrder: "asc" }, select: { id: true, name: true, status: true } },
          },
        },
      },
      take: 200,
    }) as Promise<Row[]>,
    workshopContext(orgId),
  ])
  const jobs = rows.map(({ order, ...stage }) => {
    const index = order.stages.findIndex((row) => row.id === stage.id)
    const dueDate = dayOf(order.dueDate)
    return {
      stageId: stage.id, stage: stage.name, plannedMinutes: stage.plannedMinutes, running: stage.status === "running", startedAt: stage.startedAt,
      canStart: stageCanStart(order.stages, stage.id),
      waitsFor: stage.status === "waiting" && index > 0 && order.stages[index - 1].status !== "done" ? order.stages[index - 1].name : null,
      problem: order.problemStageId === stage.id ? order.problem : null,
      orderId: order.id, number: productionNumber(order.seq), name: order.name, quantity: Number(order.quantity), unit: order.unit,
      dueDate, daysLate: daysLate({ status: order.status, dueDate }, today), note: order.note, drawing: drawingView(order.drawingFile),
    }
  })
  jobs.sort((a, b) => Number(b.running) - Number(a.running) || Number(b.canStart) - Number(a.canStart) || a.dueDate.localeCompare(b.dueDate))
  return ok({ today, jobs })
}))
