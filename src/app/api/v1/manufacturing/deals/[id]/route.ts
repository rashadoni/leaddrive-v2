import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { mayManageProduction, maySellFromDeal } from "@/lib/manufacturing/access"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { currentStage, daysLate, productionNumber } from "@/lib/manufacturing/order-state"
import { dayOf } from "@/lib/manufacturing/orders"
import { workshopContext } from "@/lib/manufacturing/settings"

type Ctx = { params: Promise<{ id: string }> }

type Line = { id: string; name: string; quantity: unknown; productId: string | null; product: { unit: string | null } | null }
type Order = { id: string; seq: number; name: string; quantity: unknown; unit: string | null; status: string; dueDate: Date; problem: string | null; dealLineItemId: string | null; stages: { name: string; status: string }[] }

/** A deal in the workshop: its lines, what can be made of them, where each order stands. No costs at all. */
export const GET = withRlsAuth("manufacturing", "read", (_req, { orgId, role }, { params }: Ctx) => answer(async () => {
  if (!checkPermission(role, "deals", "read")) return refuse("FORBIDDEN", 403)
  const { id } = await params
  const [deal, orders, specs, { today }]: [{ lineItems: Line[] } | null, Order[], { id: string; name: string; productId: string | null }[], { today: string }] = await Promise.all([
    prisma.deal.findFirst({
      where: { id, organizationId: orgId },
      select: { lineItems: { orderBy: { sortOrder: "asc" }, select: { id: true, name: true, quantity: true, productId: true, product: { select: { unit: true } } } } },
    }),
    prisma.productionOrder.findMany({
      where: { organizationId: orgId, dealId: id }, orderBy: { seq: "asc" },
      select: { id: true, seq: true, name: true, quantity: true, unit: true, status: true, dueDate: true, problem: true, dealLineItemId: true, stages: { orderBy: { sortOrder: "asc" }, select: { name: true, status: true } } },
    }),
    prisma.productionSpec.findMany({ where: { organizationId: orgId, archivedAt: null }, orderBy: { name: "asc" }, take: 1000, select: { id: true, name: true, productId: true } }),
    workshopContext(orgId),
  ])
  if (!deal) return refuse("NOT_FOUND", 404)
  const fold = (name: string) => name.trim().toLocaleLowerCase("az")
  return ok({
    today,
    mayCreate: mayManageProduction(role) || maySellFromDeal(role),
    specs: specs.map(({ id: specId, name }) => ({ id: specId, name })),
    lines: deal.lineItems.map((line) => ({
      id: line.id, name: line.name, quantity: Number(line.quantity), unit: line.product?.unit ?? null,
      // The recipe of the same catalog product, else of the same name.
      specId: (line.productId ? specs.find((spec) => spec.productId === line.productId) : undefined)?.id ?? specs.find((spec) => fold(spec.name) === fold(line.name))?.id ?? null,
    })),
    orders: orders.map((order) => {
      const dueDate = dayOf(order.dueDate)
      return {
        id: order.id, number: productionNumber(order.seq), name: order.name, quantity: Number(order.quantity), unit: order.unit, status: order.status,
        dueDate, daysLate: daysLate({ status: order.status, dueDate }, today), dealLineItemId: order.dealLineItemId, stopped: order.problem !== null,
        stage: currentStage(order.stages)?.name ?? null, done: order.stages.filter((stage) => stage.status === "done").length, stages: order.stages.length,
      }
    }),
  })
}))
