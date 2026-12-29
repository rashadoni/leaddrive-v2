import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { mayActOnStep, needsAnotherPerson } from "@/lib/procurement/approval"
import { listAuctions } from "@/lib/procurement/auction/store"
import { auctionShelf } from "@/lib/procurement/auction/rules"
import { listBudgets } from "@/lib/procurement/budget/store"
import { procurementNumber } from "@/lib/procurement/numbering"
import { COMMITTED_STATUSES } from "@/lib/procurement/order-status"
import { isLate } from "@/lib/procurement/orders"
import { SUPPLIER_CATEGORY } from "@/lib/procurement/suppliers"
import { shelfOf } from "@/lib/procurement/tender/shelf"
import { listTenders } from "@/lib/procurement/tender/store"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { biggest, lastMonths, savingOf, type PanelDays, type PanelMoney, type PanelView, type WaitKind, type Waiting } from "./rules"

const DAY = 86_400_000
const ON_WAY = ["sent", "in_production", "in_transit", "partially_received"]
type Money = Prisma.Decimal
export interface PanelReader { userId: string; role: string; write: boolean; sums: boolean; asks: boolean }

export async function readPanel(orgId: string, who: PanelReader, days: PanelDays, now = new Date()): Promise<PanelView> {
  const [organization, me, orders, requests, tenders, auctions, papers, suppliers, everOrder, everRequest, asked] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } }),
    prisma.user.findFirst({ where: { id: who.userId, organizationId: orgId }, select: { name: true } }),
    prisma.purchaseOrder.findMany({ where: { organizationId: orgId, status: { notIn: ["received", "cancelled"] } }, orderBy: { seq: "asc" }, take: 1000, select: { id: true, seq: true, status: true, revision: true, createdById: true, expectedDeliveryAt: true, supplierAnswer: true, supplierDay: true, dealChangedAt: true, supplier: { select: { name: true } }, approvals: { select: { revision: true, stepNo: true, status: true, approverRole: true, approverUserId: true, actedById: true } } } }) as Promise<{ id: string; seq: number; status: string; revision: number; createdById: string | null; expectedDeliveryAt: Date | null; supplierAnswer: string | null; supplierDay: Date | null; dealChangedAt: Date | null; supplier: { name: string }; approvals: { revision: number; stepNo: number; status: string; approverRole: string | null; approverUserId: string | null; actedById: string | null }[] }[]>,
    prisma.purchaseRequest.findMany({ where: { organizationId: orgId, status: { in: ["draft", "submitted", "in_progress"] } }, orderBy: { seq: "asc" }, take: 1000, select: { id: true, title: true, status: true, requestedById: true, dealChangedAt: true, _count: { select: { quotes: true, orders: true } } } }) as Promise<{ id: string; title: string; status: string; requestedById: string | null; dealChangedAt: Date | null; _count: { quotes: number; orders: number } }[]>,
    listTenders(orgId, { now }), listAuctions(orgId, {}, now),
    prisma.procurementSupplierPaper.findMany({ where: { organizationId: orgId, sentAt: { not: null }, acceptedAt: null, refusedReason: null }, distinct: ["supplierId"], select: { supplierId: true }, take: 200 }) as Promise<{ supplierId: string }[]>,
    prisma.company.count({ where: { organizationId: orgId, category: SUPPLIER_CATEGORY } }), prisma.purchaseOrder.count({ where: { organizationId: orgId } }), prisma.purchaseRequest.count({ where: { organizationId: orgId } }),
    prisma.supplierInquiry.findMany({ where: { organizationId: orgId, kind: "open", status: "open", dueAt: { gt: now } }, select: { requestId: true } }) as Promise<{ requestId: string }[]>,
  ])
  const zone = organizationTimezone(organization.settings) ?? "Asia/Baku", dayOf = (moment: Date) => moment.toLocaleDateString("en-CA", { timeZone: zone }), today = dayOf(now)

  const people = orders.some((order) => order.status === "pending_approval") ? await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, platformSupport: false }, select: { id: true, role: true } }) as { id: string; role: string }[] : []
  const mine = orders.filter((order) => {
    if (order.status !== "pending_approval") return false
    const chain = order.approvals.filter((step) => step.revision === order.revision).sort((a, b) => a.stepNo - b.stepNo), step = chain.find((one) => one.status === "pending")
    return Boolean(step && mayActOnStep(step, order, who) && !needsAnotherPerson(step, order, who, chain.filter((one) => one.status === "approved").map((one) => one.actedById), people))
  })
  const papered = who.write && papers.length ? await prisma.company.findMany({ where: { organizationId: orgId, id: { in: papers.map((one) => one.supplierId) } }, select: { id: true, name: true } }) as { id: string; name: string }[] : []
  const waits: Waiting[] = []
  const add = (kind: WaitKind, rows: readonly { id: string; name: string }[], one: string, list: string) => { if (rows.length) waits.push({ kind, count: rows.length, href: rows.length === 1 ? `${one}/${rows[0].id}` : list, names: rows.slice(0, 2).map((row) => row.name) }) }
  const ORDER = "/procurement/orders", REQUEST = "/procurement/requests"
  const orderRows = (list: typeof orders) => list.map((order) => ({ id: order.id, name: order.supplier.name })), requestRows = (list: typeof requests) => list.map((one) => ({ id: one.id, name: one.title }))
  add("approve", orderRows(mine), ORDER, `${ORDER}?tab=pending_approval`)
  if (who.write) {
    const late = orders.filter((order) => isLate(order, now)), sales = [...tenders.filter((one) => shelfOf(one, now.getTime()) === "me").map((one) => ({ id: `tenders/${one.id}`, name: one.title })), ...auctions.filter((one) => auctionShelf(one) === "me").map((one) => ({ id: `auctions/${one.id}`, name: one.title }))]
    const under = new Set([...tenders.filter((one) => shelfOf(one, now.getTime()) !== "over"), ...auctions.filter((one) => auctionShelf(one) !== "over" && one.stage !== "empty")].map((one) => one.request.id)), stillAsked = new Set(asked.map((one) => one.requestId))
    add("late", orderRows(late), ORDER, `${ORDER}?tab=late`)
    add("answer", orderRows(orders.filter((order) => ON_WAY.includes(order.status) && (order.supplierAnswer === "refused" || (order.supplierAnswer === "other_day" && order.supplierDay?.toISOString().slice(0, 10) !== order.expectedDeliveryAt?.toISOString().slice(0, 10))))), ORDER, ORDER)
    add("sale", sales, "/procurement", "/procurement/tenders")
    add("changed", requestRows(requests.filter((one) => one.dealChangedAt && one.status !== "draft")), REQUEST, REQUEST)
    add("take", requestRows(requests.filter((one) => one.status === "submitted" && !one.dealChangedAt && !under.has(one.id))), REQUEST, REQUEST)
    add("choose", requestRows(requests.filter((one) => one.status === "in_progress" && one._count.quotes > 0 && one._count.orders === 0 && !stillAsked.has(one.id) && !under.has(one.id) && !one.dealChangedAt)), REQUEST, REQUEST)
    add("rejected", orderRows(orders.filter((order) => order.status === "rejected")), ORDER, ORDER)
    add("send", orderRows(orders.filter((order) => order.status === "approved")), ORDER, ORDER)
    add("papers", papered, "/procurement/suppliers", "/procurement/suppliers")
  }
  add("draft", requestRows(requests.filter((one) => one.status === "draft" && one.requestedById === who.userId)), REQUEST, `${REQUEST}?tab=draft`)

  const onWay = orders.filter((order) => ON_WAY.includes(order.status))
  return {
    name: me?.name ?? null, today, mayWrite: who.write, mayAsk: who.asks, waits,
    coming: onWay.filter((order) => order.expectedDeliveryAt).sort((a, b) => a.expectedDeliveryAt!.getTime() - b.expectedDeliveryAt!.getTime()).slice(0, 6).map((order) => ({ id: order.id, number: procurementNumber("order", order.seq), supplier: order.supplier.name, day: order.expectedDeliveryAt!.toISOString().slice(0, 10), late: isLate(order, now) })),
    doing: { requests: requests.filter((one) => one.status !== "draft").length, asked: asked.length, sales: tenders.filter((one) => shelfOf(one, now.getTime()) === "runs").length + auctions.filter((one) => auctionShelf(one) === "runs").length, onWay: onWay.length },
    begun: { supplier: suppliers > 0, request: everRequest > 0, order: everOrder > 0 },
    money: who.sums ? await readMoney(orgId, days, today, dayOf, now) : null,
  }
}

async function readMoney(orgId: string, days: PanelDays, today: string, dayOf: (moment: Date) => string, now: Date): Promise<PanelMoney> {
  const currency = await resolveOrgDefaultCurrency(orgId), months = lastMonths(today, days === 365 ? 12 : 6)
  const since = new Date(Math.min(now.getTime() - 2 * days * DAY, Date.parse(`${months[0]}-01T00:00:00Z`) - DAY)), from = new Date(now.getTime() - days * DAY), before = new Date(now.getTime() - 2 * days * DAY)
  const orders: { id: string; supplierId: string; requestId: string | null; category: string | null; currency: string; totalAmount: Money; createdAt: Date; supplier: { name: string } }[] = await prisma.purchaseOrder.findMany({ where: { organizationId: orgId, status: { in: [...COMMITTED_STATUSES] }, createdAt: { gte: since } }, orderBy: { seq: "asc" }, take: 20_000, select: { id: true, supplierId: true, requestId: true, category: true, currency: true, totalAmount: true, createdAt: true, supplier: { select: { name: true } } } })
  const own = orders.filter((order) => order.currency === currency), now_ = own.filter((order) => order.createdAt >= from), sum = (list: typeof orders) => Math.round(list.reduce((all, order) => all + Number(order.totalAmount), 0) * 100) / 100
  const bySupplier = new Map<string, { id: string; name: string; total: number }>(), byKind = new Map<string, { name: string; total: number }>(), other = new Map<string, { currency: string; total: number }>()
  for (const order of now_) {
    const total = Number(order.totalAmount), supplier = bySupplier.get(order.supplierId) ?? { id: order.supplierId, name: order.supplier.name, total: 0 }, name = order.category?.trim() ?? "", key = name.toLocaleLowerCase("az"), kind = byKind.get(key) ?? { name, total: 0 }
    supplier.total += total; bySupplier.set(order.supplierId, supplier); kind.total += total; byKind.set(key, kind)
  }
  for (const order of orders) if (order.currency !== currency && order.createdAt >= from) { const row = other.get(order.currency) ?? { currency: order.currency, total: 0 }; row.total += Number(order.totalAmount); other.set(order.currency, row) }

  const requested = now_.filter((order) => order.requestId), requestIds = [...new Set(requested.map((order) => order.requestId!))]
  const [lines, offers, budgets] = await Promise.all([
    requested.length ? prisma.purchaseOrderItem.findMany({ where: { organizationId: orgId, orderId: { in: requested.map((order) => order.id) } }, select: { orderId: true, requestItemId: true, quantity: true, unitPrice: true } }) as Promise<{ orderId: string; requestItemId: string | null; quantity: Money; unitPrice: Money }[]> : [],
    requestIds.length ? prisma.supplierQuote.findMany({ where: { organizationId: orgId, requestId: { in: requestIds } }, select: { requestId: true, currency: true, items: { select: { requestItemId: true, quantity: true, unitPrice: true } } } }) as Promise<{ requestId: string; currency: string; items: { requestItemId: string; quantity: Money; unitPrice: Money }[] }[]> : [],
    listBudgets(orgId, { now }),
  ])
  let saved = 0, compared = 0
  for (const order of requested) {
    const one = savingOf({ currency: order.currency, lines: lines.filter((line) => line.orderId === order.id).map((line) => ({ requestItemId: line.requestItemId, quantity: Number(line.quantity), unitPrice: Number(line.unitPrice) })) }, offers.filter((offer) => offer.requestId === order.requestId).map((offer) => ({ currency: offer.currency, items: offer.items.map((item) => ({ requestItemId: item.requestItemId, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice) })) })))
    if (one !== null) { saved += one; compared += 1 }
  }
  return {
    days, currency, spent: sum(now_), before: sum(own.filter((order) => order.createdAt >= before && order.createdAt < from)), orders: now_.length, other: [...other.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    months: months.map((month) => ({ month, total: sum(own.filter((order) => dayOf(order.createdAt).startsWith(month))) })),
    suppliers: biggest(bySupplier.values(), 5), categories: biggest(byKind.values(), 5), saved: compared ? { sum: Math.round(saved * 100) / 100, orders: compared } : null,
    budgets: budgets.budgets.filter((one) => one.status === "open" && one.start <= today && one.end >= today).sort((a, b) => b.usedPct - a.usedPct).slice(0, 4).map((one) => ({ id: one.id, name: one.department.name, category: one.category, usedPct: one.usedPct, free: one.free, state: one.state })),
  }
}
