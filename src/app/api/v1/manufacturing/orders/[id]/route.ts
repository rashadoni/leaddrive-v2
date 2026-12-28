import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { readerHasModule } from "@/lib/org-module-check"
import { mayManageProduction, maySellFromDeal, seesProductionCosts } from "@/lib/manufacturing/access"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { notifyProduction } from "@/lib/manufacturing/notify"
import { productionNumber } from "@/lib/manufacturing/order-state"
import { changeOrder, dayDate, dayOf, ORDER_INCLUDE, OrderRefusal, orderView, peopleOf, writeEvent, type OrderRow } from "@/lib/manufacturing/orders"
import { markedByWarehouse } from "@/lib/manufacturing/on-warehouse"
import { namesOf, workshopPeople } from "@/lib/manufacturing/people"
import { workshopContext } from "@/lib/manufacturing/settings"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth("manufacturing", "read", (_req, auth, { params }: Ctx) => answer(async () => {
  const { orgId, role, userId } = auth
  const { id } = await params
  const [found, events, { today }, purchasing] = await Promise.all([
    prisma.productionOrder.findFirst({ where: { id, organizationId: orgId }, include: ORDER_INCLUDE }) as Promise<OrderRow | null>,
    prisma.productionOrderEvent.findMany({ where: { orderId: id, organizationId: orgId }, orderBy: { createdAt: "desc" }, take: 200 }),
    workshopContext(orgId),
    readerHasModule(auth, "procurement"),
  ])
  if (!found) return refuse("NOT_FOUND", 404)
  const [order] = await markedByWarehouse(orgId, [found])
  const names = await namesOf(orgId, [...peopleOf([order]), ...events.map((event: { actorId: string | null }) => event.actorId)])
  const manage = mayManageProduction(role)
  return ok({
    order: orderView(order, names, { today, costs: seesProductionCosts(role) }),
    events: events.map((event: { id: string; type: string; actorId: string | null; data: unknown; createdAt: Date }) => ({
      id: event.id, type: event.type, at: event.createdAt, data: event.data, by: event.actorId ? names.get(event.actorId) ?? null : null,
    })),
    may: {
      manage,
      deliver: manage || (!!order.dealId && maySellFromDeal(role)),
      askPurchasing: manage && purchasing && checkPermission(role, "purchase-requests", "write"),
      openDeal: checkPermission(role, "deals", "read") && await readerHasModule(auth, "sales"),
      openRequest: purchasing && checkPermission(role, "purchase-requests", "read"),
    },
    me: userId,
  })
}))

const patchSchema = z.strictObject({
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value))).optional(),
  masterId: z.string().min(1).max(64).nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
})

export const PATCH = withRlsAuth("manufacturing", "write", (req, { orgId, userId }, { params }: Ctx) => answer(async () => {
  const { id } = await params
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const input = parsed.data
  if (input.masterId && !(await workshopPeople(orgId)).some((person) => person.id === input.masterId)) return refuse("PERSON_NOT_HERE", 400)
  const { today } = await workshopContext(orgId)
  const order = await changeOrder(orgId, id, async (tx, current) => {
    if (current.status === "delivered" || current.status === "cancelled") throw new OrderRefusal("CLOSED")
    const from = dayOf(current.dueDate)
    const moved = input.dueDate !== undefined && input.dueDate !== from
    if (moved && input.dueDate! < today) throw new OrderRefusal("DUE_IN_PAST", 400)
    const changed: Record<string, string | null> = {}
    if (moved) { changed.dueFrom = from; changed.dueTo = input.dueDate! }
    if (input.masterId !== undefined && input.masterId !== current.masterId) changed.masterId = input.masterId
    if (input.note !== undefined && (input.note || null) !== current.note) changed.note = input.note || null
    if (Object.keys(changed).length === 0) return current
    await tx.productionOrder.update({
      where: { id },
      data: {
        // A moved date is judged anew: the order may be told about as late once more.
        ...(moved ? { dueDate: dayDate(input.dueDate!), overdueNotifiedAt: null } : {}),
        ...("masterId" in changed ? { masterId: input.masterId } : {}),
        ...("note" in changed ? { note: changed.note } : {}),
      },
    })
    await writeEvent(tx, current, "edited", userId, changed)
    return current
  })
  const number = productionNumber(order.seq)
  logAudit(orgId, "update", "production_order", id, number, { oldValue: { dueDate: dayOf(order.dueDate), masterId: order.masterId, note: order.note }, newValue: input, userId })
  if (input.masterId && input.masterId !== order.masterId) {
    await notifyProduction({
      orgId, orderId: id, actorId: userId, recipients: [input.masterId],
      event: { kind: "order.assigned", number, name: order.name, due: input.dueDate ?? dayOf(order.dueDate) },
    })
  }
  return ok({ id })
}))
