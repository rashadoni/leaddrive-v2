import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { costOf, profitOf, readRecipe, round4, withWaste, workCost } from "@/lib/manufacturing/recipe"
import {
  currentStage, daysLate, effectiveMaterialState, nextStepOf, productionNumber, stageCanReopen, stageCanStart,
} from "@/lib/manufacturing/order-state"
import { namesOf } from "@/lib/manufacturing/people"

/**
 * Orders of the workshop in the database. Every change of an order goes through
 * `changeOrder`: the row is locked first, so two people pressing at once are
 * judged one after the other, on what the first one left.
 */
type Tx = Prisma.TransactionClient

export const ORDER_INCLUDE = {
  deal: { select: { id: true, name: true, assignedTo: true } },
  materials: {
    orderBy: { sortOrder: "asc" },
    include: {
      purchaseRequestItem: {
        select: {
          id: true, quantity: true,
          request: { select: { id: true, seq: true, status: true } },
          orderItems: { select: { receivedQuantity: true, order: { select: { status: true } } } },
        },
      },
    },
  },
  stages: { orderBy: { sortOrder: "asc" } },
} satisfies Prisma.ProductionOrderInclude

export type OrderRow = Prisma.ProductionOrderGetPayload<{ include: typeof ORDER_INCLUDE }>

const num = (value: Prisma.Decimal | null) => (value === null ? null : Number(value))
export const dayOf = (date: Date) => date.toISOString().slice(0, 10)
export const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`)

export function materialView(material: OrderRow["materials"][number]) {
  const request = material.purchaseRequestItem?.request ?? null
  const received = (material.purchaseRequestItem?.orderItems ?? [])
    .filter((item) => item.order.status !== "cancelled" && item.order.status !== "rejected")
    .reduce((sum, item) => sum + Number(item.receivedQuantity), 0)
  const quantity = Number(material.quantity)
  const wastePct = Number(material.wastePct)
  return {
    id: material.id,
    name: material.name,
    unit: material.unit,
    quantity,
    wastePct,
    needed: withWaste(quantity, wastePct),
    unitCost: num(material.unitCost),
    state: effectiveMaterialState({ state: material.state, requestStatus: request?.status ?? null }),
    request: request && request.status !== "cancelled"
      ? { id: request.id, number: `PR-${String(request.seq).padStart(4, "0")}`, arrived: received > 0 && received >= Number(material.purchaseRequestItem!.quantity) }
      : null,
  }
}

/** The order as the screens draw it. Without `costs` no money leaves the server. */
export function orderView(order: OrderRow, names: Map<string, string>, input: { today: string; costs: boolean }) {
  const materials = order.materials.map(materialView)
  const stages = order.stages.map((stage) => ({
    id: stage.id,
    name: stage.name,
    plannedMinutes: stage.plannedMinutes,
    actualMinutes: stage.actualMinutes,
    status: stage.status,
    startedAt: stage.startedAt,
    finishedAt: stage.finishedAt,
    assigneeId: stage.assigneeId,
    assigneeName: stage.assigneeId ? names.get(stage.assigneeId) ?? null : null,
    canStart: stageCanStart(order.stages, stage.id),
    canReopen: (order.status === "in_work" || order.status === "ready") && stageCanReopen(order.stages, stage.id),
  }))
  const dueDate = dayOf(order.dueDate)
  const quantity = Number(order.quantity)
  const plannedMinutes = stages.reduce((sum, stage) => sum + stage.plannedMinutes, 0)
  const actualMinutes = stages.reduce((sum, stage) => sum + (stage.actualMinutes ?? 0), 0)
  const hourlyRate = num(order.hourlyRate)
  const unitPrice = num(order.unitPrice)
  const cost = costOf({ materials, minutes: plannedMinutes, hourlyRate })
  const revenue = unitPrice === null ? null : Math.round(unitPrice * quantity * 100) / 100
  return {
    id: order.id,
    number: productionNumber(order.seq),
    name: order.name,
    quantity,
    unit: order.unit,
    status: order.status,
    dueDate,
    daysLate: daysLate({ status: order.status, dueDate }, input.today),
    customerName: order.customerName,
    deal: order.deal ? { id: order.deal.id, name: order.deal.name } : null,
    masterId: order.masterId,
    masterName: order.masterId ? names.get(order.masterId) ?? null : null,
    specId: order.specId,
    specVersion: order.specVersion,
    note: order.note,
    drawing: drawingView(order.drawingFile),
    problem: order.problem ? { kind: order.problem, note: order.problemNote, stageId: order.problemStageId, at: order.problemAt } : null,
    cancelReason: order.cancelReason,
    readyAt: order.readyAt,
    deliveredAt: order.deliveredAt,
    stages,
    materials: materials.map((material) => (input.costs ? material : { ...material, unitCost: null })),
    currentStageId: currentStage(order.stages)?.id ?? null,
    next: nextStepOf({ ...order, materials }),
    plannedMinutes,
    actualMinutes,
    cost: input.costs
      ? { currency: order.currency, hourlyRate, plan: cost, actualWork: hourlyRate === null ? null : workCost(actualMinutes, hourlyRate), revenue, profit: profitOf(revenue, cost) }
      : null,
  }
}

export type OrderView = ReturnType<typeof orderView>

export function drawingView(file: string | null) {
  return file ? { url: `/api/v1/manufacturing/drawings/${file}`, image: !file.endsWith(".pdf") } : null
}

export function peopleOf(orders: readonly OrderRow[]): (string | null)[] {
  return orders.flatMap((order) => [order.masterId, ...order.stages.map((stage) => stage.assigneeId)])
}

export async function viewOrders(orgId: string, orders: OrderRow[], input: { today: string; costs: boolean }): Promise<OrderView[]> {
  const names = await namesOf(orgId, peopleOf(orders))
  return orders.map((order) => orderView(order, names, input))
}

/** Refused inside `changeOrder`; nothing of the change is kept. */
export class OrderRefusal extends Error {
  constructor(readonly code: string, readonly status: 400 | 403 | 404 | 409 = 409) {
    super(code)
    this.name = "OrderRefusal"
  }
}

export async function changeOrder<T>(orgId: string, orderId: string, change: (tx: Tx, order: OrderRow) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx: Tx) => {
    await tx.$executeRaw`SELECT 1 FROM "production_orders" WHERE "id" = ${orderId} AND "organizationId" = ${orgId} FOR UPDATE`
    const order = await tx.productionOrder.findFirst({ where: { id: orderId, organizationId: orgId }, include: ORDER_INCLUDE })
    if (!order) throw new OrderRefusal("NOT_FOUND", 404)
    return change(tx, order as OrderRow)
  }) as Promise<T>
}

export async function writeEvent(tx: Tx, order: { id: string; organizationId: string }, type: string, actorId: string | null, data?: Prisma.InputJsonValue) {
  await tx.productionOrderEvent.create({ data: { organizationId: order.organizationId, orderId: order.id, type, actorId, ...(data === undefined ? {} : { data }) } })
}

export interface NewOrder {
  orgId: string
  actorId: string | null
  specId: string
  quantity: number
  dueDate: string
  masterId: string | null
  note: string | null
  customerName: string | null
  /** The line of a deal it is made for. */
  sale: { dealId: string; dealLineItemId: string | null; currency: string; unitPrice: number | null } | null
  hourlyRate: number | null
  /** The currency the rate is written in: to a recipe priced in another one it says nothing. */
  rateCurrency: string
  /** People a stage can be given to today; a recipe written last year may name somebody who left. */
  people: ReadonlySet<string>
}

/** Copies the recipe's current version into the order: what happens to the recipe later does not touch it. */
export async function createOrder(input: NewOrder) {
  return prisma.$transaction(async (tx: Tx) => {
    const spec = await tx.productionSpec.findFirst({ where: { id: input.specId, organizationId: input.orgId, archivedAt: null } })
    if (!spec) throw new OrderRefusal("SPEC_NOT_FOUND", 404)
    const version = await tx.productionSpecVersion.findUnique({ where: { specId_version: { specId: spec.id, version: spec.version } } })
    const recipe = readRecipe(version)
    if (recipe.stages.length === 0) throw new OrderRefusal("SPEC_EMPTY")
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`production-order:${input.orgId}`})::bigint)`
    const last = (await tx.productionOrder.aggregate({ where: { organizationId: input.orgId }, _max: { seq: true } }))._max.seq
    // A price in another currency is left out, not converted: there are no exchange rates.
    const unitPrice = input.sale && input.sale.currency === spec.currency ? input.sale.unitPrice : null
    const order = await tx.productionOrder.create({
      data: {
        organizationId: input.orgId,
        seq: (last ?? 0) + 1,
        name: spec.name,
        quantity: new Prisma.Decimal(input.quantity),
        unit: spec.unit,
        specId: spec.id,
        specVersion: spec.version,
        dealId: input.sale?.dealId ?? null,
        dealLineItemId: input.sale?.dealLineItemId ?? null,
        customerName: input.customerName,
        dueDate: dayDate(input.dueDate),
        masterId: input.masterId,
        currency: spec.currency,
        unitPrice: unitPrice === null ? null : new Prisma.Decimal(unitPrice),
        hourlyRate: input.hourlyRate === null || input.rateCurrency !== spec.currency ? null : new Prisma.Decimal(input.hourlyRate),
        note: input.note,
        drawingFile: spec.drawingFile,
        createdById: input.actorId,
        materials: {
          create: recipe.materials.map((material, index) => ({
            organizationId: input.orgId,
            name: material.name,
            productId: material.productId,
            quantity: new Prisma.Decimal(Math.max(0.0001, round4(material.quantity * input.quantity))),
            unit: material.unit,
            wastePct: new Prisma.Decimal(material.wastePct),
            unitCost: material.unitCost === null ? null : new Prisma.Decimal(material.unitCost),
            sortOrder: index,
          })),
        },
        stages: {
          create: recipe.stages.map((stage, index) => ({
            organizationId: input.orgId,
            name: stage.name,
            plannedMinutes: Math.round(stage.minutes * input.quantity),
            assigneeId: stage.assigneeId && input.people.has(stage.assigneeId) ? stage.assigneeId : null,
            sortOrder: index,
          })),
        },
      },
      include: ORDER_INCLUDE,
    })
    await writeEvent(tx, order, "created", input.actorId, { version: spec.version })
    return order as OrderRow
  })
}
