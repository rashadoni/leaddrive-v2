/**
 * Payment orders: writing one, correcting it, cancelling it and taking its execution back. Until 2026-12-27 an approved
 * order could only be executed and a rejected one stayed for ever, two orders could pay one bill, and its currency
 * could be changed after the bill was chosen.
 *
 * - **An order never asks more than its bill still owes**, less the other orders already on their way for it. The
 *   bill's row is locked while this is decided, as a payment locks it, so two orders written at once are two sums.
 * - An order for a bill is in the bill's currency.
 * - Correcting a rejected order, or one that waits for approval, makes it a draft again: what is approved is what the
 *   approver saw.
 */
import { NextResponse } from "next/server"
import { Prisma, type PaymentOrder } from "@prisma/client"
import { DEFAULT_CURRENCY } from "@/lib/constants"
import { logAudit, prisma } from "@/lib/prisma"
import { BillNotFoundError, BillPaymentRefused, payableBill } from "@/lib/finance/bill-payment"
import { lockOrganization } from "@/lib/finance/bill-store"
import { OrderNoLongerApprovedError, unexecutePaymentOrderInTx } from "@/lib/finance/payment-order-execution"
import { nextOrderNumber, orderPrefix } from "@/lib/finance/payment-order-number"

export type OrderRefusal =
  | "NOT_FOUND"
  /** Approved, executed or cancelled meanwhile: `details.status`. */
  | "STATUS_CHANGED"
  /** Nothing is left on the bill for one more order: `details.orderNumber` is the other one. */
  | "ANOTHER_ORDER"
  | "ACCOUNT_NOT_FOUND"

export class OrderError extends Error {
  constructor(readonly code: OrderRefusal, readonly details: Record<string, unknown> = {}) {
    super(code)
  }
}

/** A refusal as an answer; anything else goes on. */
export function orderRefused(error: unknown): NextResponse {
  if (error instanceof OrderError) return NextResponse.json({ error: error.code === "NOT_FOUND" ? "Not found" : error.code, code: error.code, details: error.details }, { status: error.code === "NOT_FOUND" ? 404 : 409 })
  if (error instanceof OrderNoLongerApprovedError) return NextResponse.json({ error: "STATUS_CHANGED", code: "STATUS_CHANGED" }, { status: 409 })
  if (error instanceof BillNotFoundError) return NextResponse.json({ error: "BILL_NOT_FOUND", code: "BILL_NOT_FOUND" }, { status: 409 })
  if (error instanceof BillPaymentRefused) return NextResponse.json({ error: error.code, code: error.code, details: error.details }, { status: 409 })
  throw error
}

const EDITABLE = ["draft", "pending_approval", "rejected"]
export const CANCELLABLE = ["draft", "pending_approval", "approved", "rejected"]
/** Orders that hold a part of their bill: a draft is one too, or the same bill gets a second order. */
const HOLDS_BILL = ["draft", "pending_approval", "approved"]

const exact = (amount: number) => new Prisma.Decimal(amount).toDecimalPlaces(4)

async function heldByOrders(tx: Prisma.TransactionClient, orgId: string, billId: string, statuses: string[], except: string | null) {
  const orders = await tx.paymentOrder.findMany({
    where: { organizationId: orgId, billId, status: { in: statuses }, ...(except ? { id: { not: except } } : {}) },
    select: { orderNumber: true, amount: true }, orderBy: { createdAt: "desc" },
  })
  return { sum: orders.reduce((sum, order) => sum.plus(exact(order.amount)), new Prisma.Decimal(0)), orderNumber: orders[0]?.orderNumber ?? null }
}

/**
 * «Pay» pressed on a bill whose order already waits for approval or for execution: the same money would leave twice.
 * What the orders do not hold can be paid by hand. A bank statement's line is not asked — its money has left.
 */
export async function refuseMoneyOfWaitingOrders(tx: Prisma.TransactionClient, orgId: string, billId: string, amount: Prisma.Decimal): Promise<void> {
  const { left } = await payableBill(tx, orgId, billId)
  const held = await heldByOrders(tx, orgId, billId, ["pending_approval", "approved"], null)
  if (held.orderNumber && amount.lte(left) && amount.gt(left.minus(held.sum))) throw new BillPaymentRefused("ORDER_WAITS", { orderNumber: held.orderNumber })
}

interface OrderTarget { billId: string | null; bankAccountId: string | null; amount: number; currency: string | null }

/** What the order pays and from where, checked under the bill's lock. The answer is the order's currency. */
async function checkTarget(tx: Prisma.TransactionClient, orgId: string, target: OrderTarget, except: string | null): Promise<string> {
  if (target.bankAccountId && !(await tx.bankAccount.findFirst({ where: { id: target.bankAccountId, organizationId: orgId }, select: { id: true } }))) throw new OrderError("ACCOUNT_NOT_FOUND")
  if (!target.billId) return target.currency || DEFAULT_CURRENCY
  const bill = await payableBill(tx, orgId, target.billId)
  if (target.currency && target.currency !== bill.currency) throw new BillPaymentRefused("CURRENCY_DIFFERS", { currency: bill.currency })
  const amount = exact(target.amount)
  if (amount.gt(bill.left)) throw new BillPaymentRefused("OVER_BALANCE", { left: bill.left.toNumber(), currency: bill.currency })
  const held = await heldByOrders(tx, orgId, target.billId, HOLDS_BILL, except)
  if (held.orderNumber && amount.gt(bill.left.minus(held.sum))) throw new OrderError("ANOTHER_ORDER", { orderNumber: held.orderNumber })
  return bill.currency
}

export interface NewPaymentOrder {
  counterpartyName: string
  counterpartyId?: string | null
  billId?: string | null
  bankAccountId?: string | null
  amount: number
  currency?: string
  purpose: string
  paymentMethod?: string
  bankDetails?: string | null
}

export async function createPaymentOrder(orgId: string, userId: string | null, input: NewPaymentOrder): Promise<PaymentOrder> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // The number is the next one of the company: two orders written at once take two.
    await lockOrganization(tx, orgId)
    const currency = await checkTarget(tx, orgId, { billId: input.billId || null, bankAccountId: input.bankAccountId || null, amount: input.amount, currency: input.currency || null }, null)
    // In the organization's language: «ÖT-004», «ПП-004», «PO-004».
    const org = await tx.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    const numbers = await tx.paymentOrder.findMany({ where: { organizationId: orgId }, select: { orderNumber: true } })
    return tx.paymentOrder.create({
      data: {
        organizationId: orgId,
        orderNumber: nextOrderNumber(orderPrefix(org?.settings), numbers.map((order) => order.orderNumber)),
        counterpartyName: input.counterpartyName,
        counterpartyId: input.counterpartyId || null,
        billId: input.billId || null,
        bankAccountId: input.bankAccountId || null,
        amount: input.amount,
        currency,
        purpose: input.purpose,
        paymentMethod: input.paymentMethod || "bank_transfer",
        bankDetails: input.bankDetails || null,
        createdBy: userId,
      },
    })
  })
}

/** The order with its row locked, in one of the statuses it may be changed from. */
async function lockedOrder(tx: Prisma.TransactionClient, orgId: string, id: string, statuses: string[]): Promise<PaymentOrder> {
  await tx.$executeRaw`SELECT 1 FROM "payment_orders" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
  const order = await tx.paymentOrder.findFirst({ where: { id, organizationId: orgId } })
  if (!order) throw new OrderError("NOT_FOUND")
  if (!statuses.includes(order.status)) throw new OrderError("STATUS_CHANGED", { status: order.status })
  return order
}

export async function updatePaymentOrder(orgId: string, id: string, changes: Partial<NewPaymentOrder>): Promise<PaymentOrder> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const before = await lockedOrder(tx, orgId, id, EDITABLE)
    const billId = changes.billId === undefined ? before.billId : changes.billId || null
    const bankAccountId = changes.bankAccountId === undefined ? before.bankAccountId : changes.bankAccountId || null
    // An account removed since then does not hold the rest of the order: only a newly chosen one is looked up.
    const currency = await checkTarget(tx, orgId, {
      billId, bankAccountId: bankAccountId === before.bankAccountId ? null : bankAccountId,
      amount: changes.amount ?? before.amount, currency: changes.currency ?? before.currency,
    }, id)
    const { counterpartyName, counterpartyId, amount, purpose, paymentMethod, bankDetails } = changes
    return tx.paymentOrder.update({
      where: { id },
      data: {
        counterpartyName, counterpartyId, amount, purpose, paymentMethod, bankDetails, billId, bankAccountId, currency,
        ...(before.status === "draft" ? {} : { status: "draft", rejectedAt: null, rejectionReason: null }),
      },
    })
  })
}

/** draft → waits for approval; the bill is asked again: it may have been paid since the draft was written. */
export async function submitPaymentOrder(orgId: string, id: string): Promise<PaymentOrder> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const order = await lockedOrder(tx, orgId, id, ["draft"])
    await checkTarget(tx, orgId, { billId: order.billId, bankAccountId: null, amount: order.amount, currency: order.currency }, id)
    return tx.paymentOrder.update({ where: { id }, data: { status: "pending_approval" } })
  })
}

/** Not to be paid any more. An executed order is taken back first. */
export async function cancelPaymentOrder(orgId: string, userId: string | null, id: string): Promise<PaymentOrder> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const before = await lockedOrder(tx, orgId, id, CANCELLABLE)
    await logAudit(orgId, "update", "payment_order", id, before.orderNumber, { oldValue: { status: before.status }, newValue: { status: "cancelled" }, userId: userId ?? undefined }, tx)
    return tx.paymentOrder.update({ where: { id }, data: { status: "cancelled" } })
  })
}

/**
 * «Executed» pressed by mistake: the order is approved again, its payment is off the bill, its row is out of the
 * registry, and a statement's line that stood for it waits for a decision again.
 */
export async function undoPaymentOrder(orgId: string, userId: string | null, id: string): Promise<PaymentOrder> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // The line first, as undoing the line itself locks them.
    await tx.$executeRaw`SELECT 1 FROM "bank_statement_lines" WHERE "paymentOrderId" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
    const before = await lockedOrder(tx, orgId, id, ["executed"])
    // The payment an order makes carries the order's number.
    const payment = before.billId
      ? await tx.billPayment.findFirst({ where: { organizationId: orgId, billId: before.billId, reference: before.orderNumber }, select: { id: true } })
      : null
    await unexecutePaymentOrderInTx(tx, { orgId, orderId: id, billPaymentId: payment?.id ?? null })
    await tx.bankStatementLine.updateMany({
      where: { organizationId: orgId, paymentOrderId: id },
      data: { status: "new", outcome: null, category: null, invoicePaymentId: null, billPaymentId: null, paymentOrderId: null, registryEntryId: null, decidedBy: null, decidedAt: null },
    })
    await logAudit(orgId, "update", "payment_order", id, before.orderNumber, { oldValue: { status: "executed", executedAt: before.executedAt?.toISOString() ?? null }, newValue: { status: "approved" }, userId: userId ?? undefined }, tx)
    return (await tx.paymentOrder.findFirst({ where: { id, organizationId: orgId } }))!
  })
}
