import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { withRlsAuth } from "@/lib/with-rls"
import { mayManageProduction, maySellFromDeal, seesProductionCosts } from "@/lib/manufacturing/access"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { notifyProduction } from "@/lib/manufacturing/notify"
import { OPEN_STATUSES, productionNumber } from "@/lib/manufacturing/order-state"
import { createOrder, dayOf, ORDER_INCLUDE, viewOrders, type OrderRow } from "@/lib/manufacturing/orders"
import { markedByWarehouse } from "@/lib/manufacturing/on-warehouse"
import { workshopPeople } from "@/lib/manufacturing/people"
import { MAX_ORDER_QUANTITY } from "@/lib/manufacturing/recipe"
import { workshopContext } from "@/lib/manufacturing/settings"

/** The workshop's orders: the board (open), what was handed over, what was cancelled. */
export const GET = withRlsAuth("manufacturing", "read", (req, { orgId, role }) => answer(async () => {
  const state = new URL(req.url).searchParams.get("state")
  const closed = state === "delivered" || state === "cancelled"
  const [orders, { today }] = await Promise.all([
    prisma.productionOrder.findMany({
      where: { organizationId: orgId, status: closed ? state : { in: [...OPEN_STATUSES] } },
      include: ORDER_INCLUDE,
      orderBy: closed ? { updatedAt: "desc" } : [{ dueDate: "asc" }, { seq: "asc" }],
      take: closed ? 100 : 500,
    }) as Promise<OrderRow[]>,
    workshopContext(orgId),
  ])
  return ok({ today, orders: await viewOrders(orgId, closed ? orders : await markedByWarehouse(orgId, orders), { today, costs: seesProductionCosts(role) }) })
}))

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const at = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(at.getTime()) && dayOf(at) === value
})

const createSchema = z.strictObject({
  specId: z.string().min(1).max(64),
  quantity: z.number().finite().min(0.01).max(MAX_ORDER_QUANTITY),
  dueDate: day,
  masterId: z.string().min(1).max(64).nullish(),
  note: z.string().trim().max(2000).nullish(),
  customerName: z.string().trim().max(200).nullish(),
  dealId: z.string().min(1).max(64).nullish(),
  dealLineItemId: z.string().min(1).max(64).nullish(),
})

/** Made by the foreman, or by the seller from a line of the deal. */
export const POST = withRlsAuth("manufacturing", "read", (req, { orgId, userId, role }) => answer(async () => {
  const parsed = createSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const input = parsed.data
  if (!mayManageProduction(role) && !(input.dealId && maySellFromDeal(role))) return refuse("FORBIDDEN", 403)

  const { hourlyRate, today } = await workshopContext(orgId)
  if (input.dueDate < today) return refuse("DUE_IN_PAST", 400)

  let sale: Parameters<typeof createOrder>[0]["sale"] = null
  let customerName = input.customerName || null
  if (input.dealId) {
    const deal = await prisma.deal.findFirst({
      where: { id: input.dealId, organizationId: orgId },
      select: {
        id: true, currency: true,
        company: { select: { name: true } },
        contactId: true,
        lineItems: { select: { id: true, unitPrice: true, discountPct: true } },
      },
    })
    if (!deal) return refuse("DEAL_NOT_FOUND", 404)
    const line = input.dealLineItemId ? deal.lineItems.find((item: { id: string }) => item.id === input.dealLineItemId) : null
    if (input.dealLineItemId && !line) return refuse("FOREIGN_LINE", 400)
    sale = {
      dealId: deal.id,
      dealLineItemId: line?.id ?? null,
      currency: deal.currency,
      unitPrice: line?.unitPrice == null ? null : Number(line.unitPrice) * (1 - Number(line.discountPct) / 100),
    }
    // The deal names its person by id only. Without a company or a person the order is known by the deal itself.
    const contact = !deal.company && deal.contactId
      ? await prisma.contact.findFirst({ where: { id: deal.contactId, organizationId: orgId }, select: { fullName: true } })
      : null
    customerName = deal.company?.name ?? contact?.fullName ?? customerName
  } else if (input.dealLineItemId) {
    return refuse("FOREIGN_LINE", 400)
  }

  const people = await workshopPeople(orgId)
  if (input.masterId && !people.some((person) => person.id === input.masterId)) return refuse("PERSON_NOT_HERE", 400)

  const order = await createOrder({
    orgId, actorId: userId, specId: input.specId, quantity: input.quantity, dueDate: input.dueDate,
    masterId: input.masterId ?? null, note: input.note || null, customerName, sale, hourlyRate,
    rateCurrency: await resolveOrgDefaultCurrency(orgId),
    people: new Set(people.map((person) => person.id)),
  })
  const number = productionNumber(order.seq)
  logAudit(orgId, "create", "production_order", order.id, number, { newValue: { name: order.name, quantity: input.quantity, dueDate: input.dueDate, dealId: input.dealId ?? null }, userId })
  await notifyProduction({
    orgId, orderId: order.id, actorId: userId,
    // An order nobody answers for is everybody's who runs the workshop.
    recipients: order.masterId ? [order.masterId] : people.filter((person) => person.mayManage).map((person) => person.id),
    event: { kind: "order.assigned", number, name: order.name, due: input.dueDate },
  })
  return ok({ id: order.id, number }, 201)
}))
