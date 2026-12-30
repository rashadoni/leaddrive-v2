/**
 * How a supplier order stands and what to do with it now. The words and the buttons of the card follow from here
 * (`order-hero.tsx`); a new state or a new button belongs in this file. The statuses themselves — `lib/procurement/order-status.ts`.
 */
import type { ContractStanding } from "@/lib/clm/contract-requests"
import type { SupplierBlock } from "@/lib/procurement/supplier-card/rules"
import type { Hint } from "@/components/procurement/budget/purpose"
import { CANCELLABLE_STATUSES, CLOSED_STATUSES, EDITABLE_STATUSES, MANUAL_TRANSITIONS, RECEIVABLE_STATUSES, type PurchaseOrderStatus } from "@/lib/procurement/order-status"

export interface OrderItem { id: string; name: string; unit: string | null; quantity: string; unitPrice: string | null; total: string | null; receivedQuantity: string; requestItemId: string | null; dealLineItemId: string | null }
export interface OrderStep { id: string; stepNo: number; revision: number; approverRole: string | null; approverUserId: string | null; status: string; actedById: string | null; actedAt: string | null; comment: string | null }
export interface OrderEvent { id: string; type: string; fromStatus: string | null; toStatus: string | null; actorId: string | null; data: Record<string, unknown> | null; createdAt: string }
export interface OrderDetail {
  id: string; number: string; status: string; currency: string; totalAmount: string | null; revision: number
  createdAt: string; submittedAt: string | null; approvedAt: string | null; sentAt: string | null; receivedAt: string | null
  /** What the supplier said at their own link (lib/procurement/order-link). */
  supplierAnswer?: "confirmed" | "other_day" | "refused" | null; supplierAnsweredAt?: string | null; supplierOpenedAt?: string | null; supplierDay?: string | null; supplierContact?: string | null; supplierNote?: string | null; shippedAt?: string | null; linked?: boolean
  department?: { id: string; name: string } | null; category?: string | null
  /** Of an order not decided yet: how its budget stands; `sum` — what this order would take, null once it is asked for already. */
  budget?: (Hint & { sum: number | null }) | null
  /** Sent for approval above its budget, and why. */
  overBudget?: { sum: number; reason: string | null } | null
  files?: { id: string; name: string; size: number }[]
  expectedDeliveryAt: string | null; late: boolean; dealChangedAt: string | null; note: string | null; cancelReason: string | null; createdById: string | null
  supplier: { id: string; name: string; email: string | null; phone: string | null }
  /** Why the company will not order from this supplier. */
  supplierBlock?: SupplierBlock | null
  /** Its contract in «Müqavilələr», or that of the tender it came from (lib/procurement/contracts.ts). */
  contract?: ContractStanding | null
  qualityMark?: number | null; qualityNote?: string | null
  /** This person approved an earlier step and somebody else can take this one. */
  anotherPerson?: boolean
  /** Names of the people of the chain and the history, by id. */
  people?: Record<string, string>
  deal: { id: string; name: string } | null
  request: { id: string; number: string; title: string } | null
  items: OrderItem[]; approvals: OrderStep[]; approvalHistory?: OrderStep[]; events: OrderEvent[]
}

export type OrderGroup = "draft" | "empty" | "changed" | "decide" | "waiting" | "rejected" | "approved" | "sent" | "in_production" | "in_transit" | "partial" | "late" | "other_day" | "refused" | "received" | "cancelled"
export type OrderAct = "submit" | "lines" | "seen" | "approve" | "reject" | "send" | "email" | "in_production" | "in_transit" | "receive" | "stock" | "agree_day" | "date" | "cancel"
export interface OrderMay { purchase: boolean; prices: boolean; decide: boolean; /** The goods go onto the warehouse by a document of their own. */ stock?: boolean }

const at = (order: Pick<OrderDetail, "status">) => order.status as PurchaseOrderStatus
export const isClosed = (order: Pick<OrderDetail, "status">) => CLOSED_STATUSES.includes(at(order))
export const isEditable = (order: Pick<OrderDetail, "status">) => EDITABLE_STATUSES.includes(at(order))
export const pendingStep = (order: Pick<OrderDetail, "approvals">) => order.approvals.find((step) => step.status === "pending") ?? null
/** Once the order is with the supplier, the server moves its date only with a reason. */
export const dateNeedsReason = (order: Pick<OrderDetail, "status">) => ["sent", "in_production", "in_transit", "partially_received"].includes(order.status)

/** How the order itself stands, whatever happened to the deal. */
function ownGroup(order: OrderDetail, may: OrderMay): OrderGroup {
  // The supplier waits for an answer: whoever talks to them sees it first.
  if (may.purchase && !isClosed(order) && !order.shippedAt && order.status !== "partially_received" && (order.supplierAnswer === "refused" || order.supplierAnswer === "other_day")) return order.supplierAnswer
  // An order that is approved but not sent waits for us, not for the supplier: it is not «late» yet.
  if (order.late && order.status !== "approved") return "late"
  switch (order.status) {
    case "draft": return order.totalAmount !== null && !(Number(order.totalAmount) > 0) ? "empty" : "draft"
    case "pending_approval": return may.decide ? "decide" : "waiting"
    case "partially_received": return "partial"
    default: return order.status as OrderGroup
  }
}
/** The deal changed — first of all for whoever talks to the supplier; the others see how the order stands, with a line about it. */
export const orderGroup = (order: OrderDetail, may: OrderMay): OrderGroup => (order.dealChangedAt && !isClosed(order) && may.purchase ? "changed" : ownGroup(order, may))

/** Everything this person may do with the order now: a button the server would refuse is not drawn. */
export function allowedActs(order: OrderDetail, may: OrderMay): Set<OrderAct> {
  const status = at(order), acts = new Set<OrderAct>()
  if (status === "pending_approval" && may.decide) acts.add("approve").add("reject")
  if (may.stock && RECEIVABLE_STATUSES.includes(status)) acts.add("stock")
  if (!may.purchase) return acts
  if (order.supplierAnswer === "other_day" && order.supplierDay && !isClosed(order)) acts.add("agree_day")
  if (order.dealChangedAt && !isClosed(order)) acts.add("seen")
  if (isEditable(order)) { if (order.totalAmount === null || Number(order.totalAmount) > 0) acts.add("submit"); if (may.prices) acts.add("lines") }
  if (status === "approved") acts.add("send")
  if (may.prices && dateNeedsReason(order)) acts.add("email")
  if (MANUAL_TRANSITIONS.in_production.includes(status)) acts.add("in_production")
  if (MANUAL_TRANSITIONS.in_transit.includes(status)) acts.add("in_transit")
  if (RECEIVABLE_STATUSES.includes(status)) acts.add("receive")
  if (!isClosed(order)) acts.add("date")
  if (CANCELLABLE_STATUSES.includes(status)) acts.add("cancel")
  return acts
}

const FIRST: Record<OrderGroup, OrderAct[]> = {
  draft: ["submit"], empty: ["lines"], changed: ["seen"], decide: ["approve", "reject"], waiting: [], rejected: ["lines", "submit"], approved: ["send"],
  sent: ["stock", "receive", "in_production", "in_transit"], in_production: ["stock", "receive", "in_transit"], in_transit: ["stock", "receive"], partial: ["stock", "receive", "date"], late: ["stock", "receive", "date"],
  other_day: ["agree_day", "date"], refused: ["cancel", "date"],
  received: [], cancelled: [],
}
/** The buttons of the band, the one to press now first. */
export function bandActs(order: OrderDetail, may: OrderMay): OrderAct[] {
  const allowed = allowedActs(order, may), group = orderGroup(order, may)
  return [...FIRST[group], ...(group === "changed" ? FIRST[ownGroup(order, may)] : [])].filter((act) => allowed.has(act) && !(act === "receive" && allowed.has("stock")))
}

export const dueOf = (item: Pick<OrderItem, "quantity" | "receivedQuantity">) => Math.max(0, Math.round((Number(item.quantity) - Number(item.receivedQuantity)) * 10_000) / 10_000)
export const linesIn = (order: Pick<OrderDetail, "items">) => order.items.filter((item) => dueOf(item) === 0).length

/** Which step of the way the order is at, and which it did go through: goods may arrive before anyone pressed «sent». */
export const WAY = ["draft", "approval", "approved", "sent", "transit", "received"] as const
const PLACE: Record<string, number> = { draft: 0, pending_approval: 1, rejected: 1, approved: 2, sent: 3, in_production: 3, in_transit: 4, partially_received: 4, received: 5, cancelled: 5 }
export function wayOf(order: OrderDetail): { current: number; at: (string | null)[]; passed: boolean[] } {
  const current = PLACE[order.status] ?? 0
  const days = [order.createdAt, order.submittedAt, order.approvedAt, order.sentAt, null, order.receivedAt]
  const seen = new Set(order.events.map((event) => (event.toStatus ? PLACE[event.toStatus] : -1)))
  // Back in draft after a refusal, the dates of the first round are history, not steps of this one.
  return { current, at: days.map((day, index) => (index <= current ? day : null)), passed: days.map((day, index) => index < current && (Boolean(day) || seen.has(index))) }
}

/** What to say about a refusal of the server, instead of its English: a key of `procurement.orderCard.refused`. */
export function refusalKey(status: number, code?: string | null): "right" | "notYours" | "moved" | "empty" | "over" | "supplierClosed" | "supplierNew" | "other" {
  if (code === "NOT_YOUR_STEP") return "notYours"
  if (status === 403) return "right"
  if (code === "EMPTY_ORDER") return "empty"
  if (code === "OVER_RECEIPT") return "over"
  if (code === "SUPPLIER_CLOSED") return "supplierClosed"
  if (code === "SUPPLIER_NOT_APPROVED") return "supplierNew"
  return code && ["STALE", "BAD_TRANSITION", "NOT_EDITABLE", "ORDER_CLOSED", "NOT_APPROVED", "NO_PENDING_STEP", "NOT_RECEIVABLE", "NOT_SENT", "FOREIGN_LINE"].includes(code) ? "moved" : "other"
}
