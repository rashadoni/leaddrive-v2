/**
 * What is done on «Biz ödəyirik» (owner 2026-12-27, docs/mockups/we-pay — «Давай, строй»): a payment is written, agreed to
 * or refused, paid, taken back. The money itself goes through bill-store.ts and payment-orders.ts, as from anywhere else.
 *
 * - **The consent is the bill's own.** Until this screen it lived on a payment order written beside the bill; such an
 *   order still on its way is answered here as the bill is, and is closed when the bill has its own answer or its money:
 *   the same sum never leaves by two papers. A payment order with no bill (a salary, a colleague's expense) is answered
 *   and carried out itself.
 * - **Nobody agrees to a payment they raised**, except an administrator (payment-order-approval.ts): where one person
 *   runs the finances nothing would ever be paid otherwise. An administrator who pays has agreed.
 * - Every answer reads the row under its lock: two people pressing at once give one answer, and the later one is told.
 */
import { NextResponse } from "next/server"
import { Prisma, type Bill } from "@prisma/client"
import { z } from "zod"
import { logAudit, prisma } from "@/lib/prisma"
import { BillPaymentRefused, InvalidMoneyAmountError, parseMoneyAmount } from "@/lib/finance/bill-payment"
import { billRefused } from "@/lib/finance/bill-http"
import { BillError, createBill, recordBillPaymentInTx, takeBillPaymentOff, updateBill, type BillFields, type NewBill } from "@/lib/finance/bill-store"
import { giveBackSoon, ofBillPayment, ofOrder as ofCarriedOrder, takeForPayment } from "@/lib/finance/envelopes/actions"
import { alongEQaime, billOfEQaime, EQaimeBillError } from "@/lib/finance/e-qaime-bill"
import { ORDER_BILL_STATUS, OrderBillError, refuseUnsettled, tieBillToOrder } from "@/lib/finance/order-bills"
import { consentState, readKey, readPayApproval, type ConsentState, type PayApproval } from "@/lib/finance/pay/board"
import { startMonthly } from "@/lib/finance/pay/monthly"
import { isOwnOrderToApprove } from "@/lib/finance/payment-order-approval"
import { executePaymentOrderInTx, OrderNoLongerApprovedError } from "@/lib/finance/payment-order-execution"
import { cancelPaymentOrder, OrderError, orderRefused, submitPaymentOrder, undoPaymentOrder, updatePaymentOrder } from "@/lib/finance/payment-orders"
import { notifyBillPaymentRecorded, notifyPayConsentAnswered, notifyPayConsentAsked, notifyPaymentOrderExecuted, type PayConsentNotice } from "@/lib/finance/telegram-notify"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { isAdmin, type Role } from "@/lib/permissions"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { organizationLocale } from "@/lib/ticketing/customer-locale"

export interface PayActor { orgId: string; userId: string | null; role: string }

export type PayRefusal =
  | "NOT_FOUND"
  /** Paid, cancelled or answered by somebody meanwhile. */
  | "MOVED"
  /** Raised by this very person. */
  | "OWN"
  | "REASON_NEEDED"
  /** An order is paid whole. */
  | "WHOLE_ONLY"
  /** The approvers heard of it within the hour. */
  | "TOO_SOON"
  /** An API key does not agree for a person. */
  | "PERSON_ONLY"
  /** Written longer than ten minutes ago, by somebody else, or already paid. */
  | "UNDO_LATE"

const STATUS: Record<PayRefusal, number> = { NOT_FOUND: 404, MOVED: 409, OWN: 403, REASON_NEEDED: 400, WHOLE_ONLY: 409, TOO_SOON: 409, PERSON_ONLY: 403, UNDO_LATE: 409 }
export class PayError extends Error {
  constructor(readonly code: PayRefusal, readonly details: Record<string, unknown> = {}) { super(code) }
}

/** A refusal as an answer, whichever part of the finances it came from; anything else goes on. */
export function payRefused(error: unknown): NextResponse {
  if (error instanceof PayError) return NextResponse.json({ error: error.code, code: error.code, details: error.details }, { status: STATUS[error.code] })
  if (error instanceof InvalidMoneyAmountError) return NextResponse.json({ error: error.message, code: "AMOUNT_INVALID" }, { status: 400 })
  if (error instanceof EQaimeBillError) return NextResponse.json({ error: error.code, code: error.code, details: error.details }, { status: error.code === "NOT_FOUND" ? 404 : 409 })
  if (error instanceof OrderBillError) return NextResponse.json({ error: error.code, code: error.code }, { status: ORDER_BILL_STATUS[error.code] })
  if (error instanceof OrderError || error instanceof OrderNoLongerApprovedError) return orderRefused(error)
  return billRefused(error)
}
/** The code of a refusal, for a press over several payments; anything else goes on. */
const codeOf = (error: unknown): string => {
  if (error instanceof PayError || error instanceof BillPaymentRefused || error instanceof OrderError || error instanceof BillError || error instanceof EQaimeBillError) return error.code
  if (error instanceof OrderNoLongerApprovedError) return "MOVED"
  throw error
}

const REMIND_AGAIN_MS = 60 * 60 * 1000
const admin = (actor: PayActor) => isAdmin(actor.role as Role)

function target(key: string): { kind: "bill" | "order"; id: string } {
  const read = readKey(key)
  if (!read || read.kind === "eqaime") throw new PayError("NOT_FOUND")
  return { kind: read.kind, id: read.id }
}

const ofBill = (bill: { id: string; billNumber: string; vendorName: string; title: string; totalAmount: unknown; currency: string }): PayConsentNotice =>
  ({ kind: "bill", id: bill.id, number: bill.billNumber, party: bill.vendorName, about: bill.title, amount: decimalToNumber(bill.totalAmount), currency: bill.currency })
const ofOrder = (order: { id: string; orderNumber: string; counterpartyName: string; purpose: string; amount: number; currency: string }): PayConsentNotice =>
  ({ kind: "order", id: order.id, number: order.orderNumber, party: order.counterpartyName, about: order.purpose, amount: order.amount, currency: order.currency })

interface Rule { own: string; from: PayApproval }
async function ruleOf(orgId: string): Promise<Rule> {
  const [org, own] = await Promise.all([prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }), resolveOrgDefaultCurrency(orgId)])
  return { own, from: readPayApproval(org?.settings) }
}
async function nameOf(actor: PayActor): Promise<string | null> {
  const person = actor.userId ? await prisma.user.findFirst({ where: { id: actor.userId, organizationId: actor.orgId }, select: { name: true, email: true } }) : null
  return person ? person.name || person.email : null
}

// ─── The bill and what stands beside it ──────────────────────────────────────

/** The bill under its lock, with how its consent stands; the orders of the old kind that hold it. */
async function heldBill(tx: Prisma.TransactionClient, orgId: string, id: string, rule: Rule, beside = false) {
  await tx.$executeRaw`SELECT 1 FROM "bills" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
  const bill = await tx.bill.findFirst({ where: { id, organizationId: orgId } })
  if (!bill) throw new PayError("NOT_FOUND")
  const orders = await tx.paymentOrder.findMany({ where: { organizationId: orgId, billId: id, status: { in: ["draft", "pending_approval", "approved"] } }, orderBy: { createdAt: "asc" }, select: { id: true, orderNumber: true, status: true, approvedAt: true, approvedBy: true } })
  const agreed = orders.find((order) => order.status === "approved")
  const consent: ConsentState = consentState({
    total: decimalToNumber(bill.totalAmount), currency: bill.currency.toUpperCase(), approvedAt: bill.approvedAt ?? agreed?.approvedAt ?? (agreed ? bill.createdAt : null), refusedAt: bill.refusedAt,
    orderPending: !beside && orders.some((order) => order.status === "pending_approval"),
  }, rule.from, rule.own)
  return { bill, orders, agreed: agreed ?? null, consent }
}
type Held = Awaited<ReturnType<typeof heldBill>>

/** The bill answers for itself from here on: its orders are closed, and what one of them was agreed to stays on the bill. */
async function closeOrders(tx: Prisma.TransactionClient, actor: PayActor, held: Held): Promise<void> {
  for (const order of held.orders) {
    await tx.paymentOrder.update({ where: { id: order.id }, data: { status: "cancelled" } })
    await logAudit(actor.orgId, "update", "payment_order", order.id, order.orderNumber, { oldValue: { status: order.status }, newValue: { status: "cancelled", billNumber: held.bill.billNumber }, userId: actor.userId ?? undefined }, tx)
  }
}

const isPayable = (bill: Bill) => !["draft", "cancelled", "paid"].includes(bill.status) && decimalToNumber(bill.balanceDue) > 0
const said = (state: string) => ({ consent: state })

// ─── The consent ─────────────────────────────────────────────────────────────

export type ConsentAnswer = "yes" | "no" | "back"

/** «Razıyam», «İmtina et», «İmtinanı geri götür». */
export async function answerConsent(actor: PayActor, key: string, answer: ConsentAnswer, reason: string | null): Promise<void> {
  if (!actor.userId) throw new PayError("PERSON_ONLY")
  const words = reason?.trim().slice(0, 1000) || null
  if (answer === "no" && !words) throw new PayError("REASON_NEEDED")
  const { kind, id } = target(key)
  const now = new Date()
  let notice: PayConsentNotice, author: string | null, changed = true
  if (kind === "bill") {
    const rule = await ruleOf(actor.orgId)
    const held = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const one = await heldBill(tx, actor.orgId, id, rule)
      if (!isPayable(one.bill)) throw new PayError("MOVED")
      if (isOwnOrderToApprove(one.bill, { userId: actor.userId!, role: actor.role })) throw new PayError("OWN")
      if (answer === "back" && one.consent !== "refused") throw new PayError("MOVED")
      // Agreed to by a colleague a moment ago: the press is right, there is only nothing left to do.
      if (answer === "yes" && one.consent === "given") { changed = false; return one }
      await tx.bill.update({
        where: { id },
        data: answer === "yes" ? { approvedAt: now, approvedBy: actor.userId, refusedAt: null, refusedBy: null, refusalReason: null }
          : answer === "no" ? { refusedAt: now, refusedBy: actor.userId, refusalReason: words, approvedAt: null, approvedBy: null }
          : { refusedAt: null, refusedBy: null, refusalReason: null, approvalAskedAt: now },
      })
      await closeOrders(tx, actor, one)
      await logAudit(actor.orgId, "update", "bill", id, one.bill.billNumber, { oldValue: said(one.consent), newValue: { ...said(answer === "yes" ? "given" : answer === "no" ? "refused" : "asked"), ...(words ? { reason: words } : {}) }, userId: actor.userId! }, tx)
      return one
    })
    ;[notice, author] = [ofBill(held.bill), held.bill.createdBy]
  } else {
    const order = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$executeRaw`SELECT 1 FROM "payment_orders" WHERE "id" = ${id} AND "organizationId" = ${actor.orgId} FOR UPDATE`
      const one = await tx.paymentOrder.findFirst({ where: { id, organizationId: actor.orgId } })
      if (!one) throw new PayError("NOT_FOUND")
      if (isOwnOrderToApprove(one, { userId: actor.userId!, role: actor.role })) throw new PayError("OWN")
      if (answer === "yes" && one.status === "approved") { changed = false; return one }
      if (one.status !== (answer === "back" ? "rejected" : "pending_approval") && !(answer === "yes" && one.status === "rejected") && !(answer === "no" && one.status === "approved")) throw new PayError("MOVED")
      await tx.paymentOrder.update({
        where: { id },
        data: answer === "yes" ? { status: "approved", approvedAt: now, approvedBy: actor.userId, rejectedAt: null, rejectionReason: null }
          : answer === "no" ? { status: "rejected", rejectedAt: now, rejectionReason: words, approvedAt: null, approvedBy: null }
          : { status: "pending_approval", rejectedAt: null, rejectionReason: null },
      })
      await logAudit(actor.orgId, "update", "payment_order", id, one.orderNumber, { oldValue: { status: one.status }, newValue: { status: answer === "yes" ? "approved" : answer === "no" ? "rejected" : "pending_approval", ...(words ? { reason: words } : {}) }, userId: actor.userId! }, tx)
      return one
    })
    ;[notice, author] = [ofOrder(order), order.createdBy]
  }
  if (changed && answer !== "back") await notifyPayConsentAnswered(notice, { given: answer === "yes", by: await nameOf(actor), reason: words, to: author, from: actor.userId }, actor.orgId)
}

/** «Direktora xatırlat». */
export async function remindOfConsent(actor: PayActor, key: string, now = new Date()): Promise<void> {
  const { kind, id } = target(key)
  const recent = (at: Date | null) => !!at && now.getTime() - at.getTime() < REMIND_AGAIN_MS
  if (kind === "bill") {
    const rule = await ruleOf(actor.orgId)
    const bill = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const held = await heldBill(tx, actor.orgId, id, rule)
      if (held.consent !== "asked" || !isPayable(held.bill)) throw new PayError("MOVED")
      if (recent(held.bill.approvalAskedAt)) throw new PayError("TOO_SOON")
      return tx.bill.update({ where: { id }, data: { approvalAskedAt: now } })
    })
    return notifyPayConsentAsked(ofBill(bill), actor.orgId)
  }
  const order = await prisma.paymentOrder.findFirst({ where: { id, organizationId: actor.orgId } })
  if (!order) throw new PayError("NOT_FOUND")
  if (order.status !== "pending_approval") throw new PayError("MOVED")
  if (recent(order.updatedAt)) throw new PayError("TOO_SOON")
  await prisma.paymentOrder.updateMany({ where: { id, organizationId: actor.orgId, status: "pending_approval" }, data: { updatedAt: now } })
  await notifyPayConsentAsked(ofOrder(order), actor.orgId)
}

/** The rule itself: from which sum a payment needs a consent. Its neighbours in the settings are not touched. */
export async function savePayApproval(orgId: string, userId: string | null, from: PayApproval): Promise<void> {
  const before = readPayApproval((await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }))?.settings)
  await prisma.$executeRaw`UPDATE "organizations" SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{payApproval}', ${JSON.stringify({ from })}::jsonb) WHERE "id" = ${orgId}`
  await logAudit(orgId, "update", "organization", orgId, "payApproval", { oldValue: { from: before }, newValue: { from }, userId: userId ?? undefined })
}

// ─── The money ───────────────────────────────────────────────────────────────

/** `place` — one of our accounts, «cash», or null: nobody said. An order is paid whole: its `amount` may be left out. */
export interface PayMoney { amount: string | number | null; place: string | null; date: string; reference?: string | null; /** The envelope of «Ayrılmış pul» it was kept in. */ envelope?: string | null }
/** What the envelope gave for it, and what is left there. */
export type TakenFrom = Awaited<ReturnType<typeof takeForPayment>>

/**
 * A bill's payment by hand asks for the consent first; an administrator who pays has given it. `beside`: the orders that
 * hold the bill answer for themselves (the API of before this screen: payment-orders.ts refuses the money they hold).
 */
export async function consentToPay(tx: Prisma.TransactionClient, actor: PayActor, billId: string, rule: Rule, beside = false): Promise<void> {
  const held = await heldBill(tx, actor.orgId, billId, rule, beside)
  await refuseUnsettled(tx, actor.orgId, billId)
  if (held.consent === "asked" || held.consent === "refused") {
    if (!admin(actor) || !actor.userId) throw new BillPaymentRefused("NEEDS_APPROVAL")
    await tx.bill.update({ where: { id: billId }, data: { approvedAt: new Date(), approvedBy: actor.userId, refusedAt: null, refusedBy: null, refusalReason: null } })
    await logAudit(actor.orgId, "update", "bill", billId, held.bill.billNumber, { oldValue: said(held.consent), newValue: said("given"), userId: actor.userId }, tx)
  } else if (held.agreed && !held.bill.approvedAt) {
    await tx.bill.update({ where: { id: billId }, data: { approvedAt: held.agreed.approvedAt ?? new Date(), approvedBy: held.agreed.approvedBy } })
  }
  if (!beside) await closeOrders(tx, actor, held)
}
export const payRule = ruleOf

const dayOf = (text: string): Date => {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00.000Z` : text)
  if (Number.isNaN(date.getTime())) throw new BillError("DATE_INVALID")
  return date
}

/** «Ödədim, yaz». The answer names the payment, so that it can be taken back at once. */
export async function recordPay(actor: PayActor, key: string, money: PayMoney): Promise<{ paymentId: string; taken: TakenFrom }> {
  const { kind, id } = target(key)
  const date = dayOf(money.date)
  const [cash, bankAccountId] = money.place === "cash" ? [true, null] : [false, money.place]
  const rule = await ruleOf(actor.orgId)
  if (kind === "bill") {
    const applied = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await consentToPay(tx, actor, id, rule)
      const amount = money.amount === null ? new Prisma.Decimal(String((await tx.bill.findFirst({ where: { id, organizationId: actor.orgId }, select: { balanceDue: true } }))!.balanceDue)) : parseMoneyAmount(money.amount)
      return recordBillPaymentInTx(tx, actor.orgId, { billId: id, amount, currency: null, paymentMethod: cash ? "cash" : "bank_transfer", paymentDate: date, reference: money.reference?.trim() || null, notes: null, createdBy: actor.userId, bankAccountId })
    })
    await notifyBillPaymentRecorded({
      id: applied.bill.id, billNumber: applied.bill.billNumber, vendorName: applied.bill.vendorName, paymentAmount: decimalToNumber(applied.payment.amount), remainingBalance: applied.balanceDue.toNumber(), currency: applied.payment.currency,
    }, actor.orgId)
    return { paymentId: applied.payment.id, taken: await take(actor, money, ofBillPayment(applied.payment.id), decimalToNumber(applied.payment.amount)) }
  }
  const order = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT 1 FROM "payment_orders" WHERE "id" = ${id} AND "organizationId" = ${actor.orgId} FOR UPDATE`
    const one = await tx.paymentOrder.findFirst({ where: { id, organizationId: actor.orgId } })
    if (!one) throw new PayError("NOT_FOUND")
    if (["executed", "cancelled"].includes(one.status)) throw new PayError("MOVED")
    if (money.amount !== null && !parseMoneyAmount(money.amount).toDecimalPlaces(2).eq(one.amount.toFixed(2))) throw new PayError("WHOLE_ONLY")
    if (one.status !== "approved" && (!admin(actor) || !actor.userId)) throw new BillPaymentRefused("NEEDS_APPROVAL")
    if (one.billId) await refuseUnsettled(tx, actor.orgId, one.billId)
    if (bankAccountId) {
      const account = await tx.bankAccount.findFirst({ where: { id: bankAccountId, organizationId: actor.orgId }, select: { currency: true } })
      if (!account) throw new BillPaymentRefused("ACCOUNT_NOT_FOUND")
      if (account.currency.toUpperCase() !== one.currency.toUpperCase()) throw new BillPaymentRefused("ACCOUNT_CURRENCY", { currency: one.currency })
    }
    await tx.paymentOrder.update({
      where: { id },
      data: { bankAccountId, paymentMethod: cash ? "cash" : "bank_transfer", ...(one.status === "approved" ? {} : { status: "approved", approvedAt: new Date(), approvedBy: actor.userId, rejectedAt: null, rejectionReason: null }) },
    })
    return (await executePaymentOrderInTx(tx, { orgId: actor.orgId, orderId: id, at: date, userId: actor.userId })).order
  })
  await notifyPaymentOrderExecuted({ id: order.id, orderNumber: order.orderNumber, counterpartyName: order.counterpartyName, amount: order.amount, currency: order.currency, purpose: order.purpose }, actor.orgId)
  return { paymentId: id, taken: await take(actor, money, ofCarriedOrder(order.id, order.executedAt ?? date), order.amount) }
}
const take = (actor: PayActor, money: PayMoney, head: string, amount: number): Promise<TakenFrom> =>
  money.envelope ? takeForPayment({ orgId: actor.orgId, userId: actor.userId, admin: admin(actor) }, money.envelope, head, amount) : Promise.resolve(null)

/** «Geri al»: the payment is off the bill, or the order is no longer carried out. An administrator's. */
export async function takePayBack(actor: PayActor, key: string, paymentId: string): Promise<void> {
  await takeOff(actor, key, paymentId)
  // What was taken for it returns to its envelope.
  giveBackSoon(actor.orgId)
}

async function takeOff(actor: PayActor, key: string, paymentId: string): Promise<void> {
  const { kind, id } = target(key)
  if (kind === "order") { await undoPaymentOrder(actor.orgId, actor.userId, id); return }
  try {
    if (!(await takeBillPaymentOff(actor.orgId, actor.userId, id, paymentId))) throw new PayError("NOT_FOUND")
  } catch (error) {
    // Paid by an order of the old kind: the two are one fact and are taken back together.
    if (!(error instanceof BillPaymentRefused) || error.code !== "PAYMENT_OF_ORDER") throw error
    const order = await prisma.paymentOrder.findFirst({ where: { organizationId: actor.orgId, orderNumber: String(error.details.orderNumber) }, select: { id: true } })
    if (!order) throw error
    await undoPaymentOrder(actor.orgId, actor.userId, order.id)
  }
}

export interface PressResult { done: { key: string; paymentId?: string }[]; failed: { key: string; code: string }[] }
/** One press over several payments: each is a decision of its own, and one refused does not hold the rest. */
async function each(keys: readonly string[], act: (key: string) => Promise<{ paymentId: string } | void>): Promise<PressResult> {
  const result: PressResult = { done: [], failed: [] }
  for (const key of new Set(keys)) {
    try {
      const answer = await act(key)
      result.done.push({ key, ...(answer ? { paymentId: answer.paymentId } : {}) })
    } catch (error) { result.failed.push({ key, code: codeOf(error) }) }
  }
  return result
}
export const agreeToMany = (actor: PayActor, keys: readonly string[]) => each(keys, (key) => answerConsent(actor, key, "yes", null))
export const payMany = (actor: PayActor, keys: readonly string[], money: Omit<PayMoney, "amount" | "envelope">) => each(keys, (key) => recordPay(actor, key, { ...money, amount: null }))

// ─── Writing one ─────────────────────────────────────────────────────────────

export const payFormSchema = z.object({
  vendorId: z.string().max(100).nullish(),
  vendorName: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(300),
  amount: z.union([z.string().min(1).max(64), z.number()]),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  /** Empty — the program numbers it. */
  number: z.string().trim().max(50).nullish(),
  issueDate: z.string().max(50).nullish(),
  dueDate: z.string().max(50).nullish(),
  category: z.string().trim().max(100).nullish(),
  notes: z.string().trim().max(2000).nullish(),
  draft: z.boolean().optional(),
  monthly: z.boolean().optional(),
  /** The incoming invoice this payment was read from. */
  eqaimeId: z.string().max(64).nullish(),
  /** The supplier order it is for: of a new payment only (order-bills.ts). */
  purchaseOrderId: z.string().max(64).nullish(),
  /** The person has seen the bill that looks the same and says this is another purchase. */
  evenIfSimilar: z.boolean().optional(),
  /** What the form was filled from (PayCard.version). */
  version: z.string().max(40).nullish(),
})
export type PayForm = z.infer<typeof payFormSchema>

const OWN_NUMBER = { az: "Ö", ru: "П", en: "P" }
/** A payment with no number on its paper: «Ö-12» after «Ö-11», counted among the company's own. */
async function ownNumber(orgId: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const prefix = OWN_NUMBER[organizationLocale(org?.settings)]
  const rows: { billNumber: string }[] = await prisma.bill.findMany({ where: { organizationId: orgId, billNumber: { startsWith: `${prefix}-` } }, select: { billNumber: true } })
  return `${prefix}-${rows.reduce((last, row) => Math.max(last, /^\d{1,9}$/.test(row.billNumber.slice(2)) ? Number(row.billNumber.slice(2)) : 0), 0) + 1}`
}

/** Told once it is written: whoever may agree hears of a payment that waits for them. */
async function tellIfAsked(orgId: string, bill: Bill, since: Date): Promise<void> {
  if (bill.approvalAskedAt && bill.approvalAskedAt >= since && !bill.approvedAt && bill.status !== "draft") await notifyPayConsentAsked(ofBill(bill), orgId)
}

export async function addPayment(actor: PayActor, form: PayForm): Promise<{ key: string }> {
  const { orgId, userId, role } = actor
  const tie = form.eqaimeId ? await alongEQaime(orgId, form.eqaimeId, form.evenIfSimilar === true) : null
  const since = new Date()
  const input: NewBill = {
    billNumber: form.number || await ownNumber(orgId), vendorId: form.vendorId || null, vendorName: form.vendorName, title: form.title, totalAmount: form.amount, currency: form.currency,
    issueDate: form.issueDate || undefined, dueDate: form.dueDate || null, category: form.category || null, notes: form.notes || null, status: form.draft ? "draft" : "pending",
  }
  const bill = await createBill(orgId, userId, input, {
    role, before: tie?.before,
    after: async (tx, made) => {
      await tie?.after(tx, made)
      if (form.purchaseOrderId) await tieBillToOrder(tx, orgId, made.id, form.purchaseOrderId)
      if (form.monthly && made.dueDate) await startMonthly(tx, orgId, userId, made, made.dueDate.getUTCDate(), made.dueDate)
    },
  })
  await tellIfAsked(orgId, bill, since)
  return { key: `bill-${bill.id}` }
}

/** «Ödənişə yaz» on «E-qaimə»: the payment is the invoice's own, the person says only until when. The rule of consent is the same. */
export async function payEQaime(actor: PayActor, invoiceId: string, answer: { dueDate: string | null; evenIfSimilar: boolean }): Promise<{ key: string }> {
  const { billNumber, totalAmount, ...invoice } = await billOfEQaime(actor.orgId, invoiceId)
  return addPayment(actor, { ...invoice, number: billNumber, amount: totalAmount, dueDate: answer.dueDate, eqaimeId: invoiceId, evenIfSimilar: answer.evenIfSimilar })
}

const UNDO_MS = 10 * 60_000
/**
 * «Geri al» after it. A bill that was there before (`keep`: the person tied it; or its number is its own) is only untied,
 * whenever: it stays as it was. One written from the invoice goes away while it is this person's own and fresh, and nobody
 * has paid it, agreed to it or put a file to it.
 */
export async function takeBackEQaime(actor: PayActor, invoiceId: string, keep: boolean): Promise<void> {
  const { orgId, userId } = actor
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT 1 FROM "e_qaime_invoices" WHERE "id" = ${invoiceId} AND "organizationId" = ${orgId} FOR UPDATE`
    const invoice = await tx.eQaimeInvoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: { serialNumber: true, billId: true } })
    if (!invoice) throw new PayError("NOT_FOUND")
    if (!invoice.billId) throw new PayError("MOVED")
    // A payment being recorded holds the bill: what is counted below is counted after it.
    await tx.$executeRaw`SELECT 1 FROM "bills" WHERE "id" = ${invoice.billId} AND "organizationId" = ${orgId} FOR UPDATE`
    const bill = await tx.bill.findFirstOrThrow({
      where: { id: invoice.billId, organizationId: orgId },
      select: { id: true, billNumber: true, createdBy: true, createdAt: true, approvedBy: true, refusedAt: true, vendorName: true, totalAmount: true, currency: true, _count: { select: { payments: true, files: true } } },
    })
    if (keep || bill.billNumber !== invoice.serialNumber) return void await tx.eQaimeInvoice.update({ where: { id: invoiceId }, data: { billId: null } })
    const touched = bill._count.payments + bill._count.files + await tx.paymentOrder.count({ where: { organizationId: orgId, billId: bill.id } }) > 0 || !!bill.refusedAt || (!!bill.approvedBy && bill.approvedBy !== userId)
    if (!userId || bill.createdBy !== userId || Date.now() - bill.createdAt.getTime() > UNDO_MS || touched) throw new PayError("UNDO_LATE")
    await tx.bill.delete({ where: { id: bill.id } })
    await logAudit(orgId, "delete", "bill", bill.id, bill.billNumber, { oldValue: { vendorName: bill.vendorName, totalAmount: String(bill.totalAmount), currency: bill.currency }, userId }, tx)
  })
}

/** «Yadda saxla»: what is sent changes. A draft saved without `draft` goes into work. */
export async function changePayment(actor: PayActor, key: string, form: PayForm): Promise<{ key: string }> {
  const { kind, id } = target(key)
  const { orgId, userId, role } = actor
  const stale = (updatedAt: Date) => !!form.version && updatedAt.toISOString() !== form.version
  if (kind === "order") {
    const seen = await prisma.paymentOrder.findFirst({ where: { id, organizationId: orgId }, select: { updatedAt: true } })
    if (!seen) throw new PayError("NOT_FOUND")
    if (stale(seen.updatedAt)) throw new PayError("MOVED")
    await updatePaymentOrder(orgId, id, { counterpartyName: form.vendorName, counterpartyId: form.vendorId || null, amount: parseMoneyAmount(form.amount).toNumber(), currency: form.currency, purpose: form.title })
    if (!form.draft) await sendOrder(actor, id)
    return { key }
  }
  const fields: BillFields = {
    vendorId: form.vendorId || null, vendorName: form.vendorName, title: form.title, totalAmount: form.amount, currency: form.currency, dueDate: form.dueDate || null,
    ...(form.number ? { billNumber: form.number } : {}), ...(form.issueDate ? { issueDate: form.issueDate } : {}), ...(form.category === undefined ? {} : { category: form.category }), ...(form.notes === undefined ? {} : { notes: form.notes }),
  }
  const before = await prisma.bill.findFirst({ where: { id, organizationId: orgId }, select: { status: true, monthlyBillId: true } })
  if (!before) throw new PayError("NOT_FOUND")
  const since = new Date()
  const bill = await updateBill(orgId, userId, id, { ...fields, ...(before.status === "draft" && !form.draft ? { status: "pending" } : {}) }, {
    role,
    // Under the bill's lock: a consent given or a payment written since the form was opened is not written over.
    before: async (tx) => { if (stale((await tx.bill.findFirst({ where: { id, organizationId: orgId }, select: { updatedAt: true } }))!.updatedAt)) throw new PayError("MOVED") },
    after: async (tx, made) => { if (form.monthly && made.dueDate && !before.monthlyBillId) await startMonthly(tx, orgId, userId, made, made.dueDate.getUTCDate(), made.dueDate) },
  })
  await tellIfAsked(orgId, bill, since)
  return { key }
}

/** A draft order goes for consent; an administrator's own is agreed to at once. */
async function sendOrder(actor: PayActor, id: string): Promise<void> {
  const order = await submitPaymentOrder(actor.orgId, id)
  if (admin(actor) && actor.userId) await prisma.paymentOrder.updateMany({ where: { id, organizationId: actor.orgId, status: "pending_approval" }, data: { status: "approved", approvedAt: new Date(), approvedBy: actor.userId } })
  else await notifyPayConsentAsked(ofOrder(order), actor.orgId)
}

export type PayMove = "send" | "cancel" | "restore" | "hide" | "show"

/** What is pressed without a form: a draft goes into work, one is taken off the list and brought back. */
export async function movePayment(actor: PayActor, key: string, move: PayMove): Promise<void> {
  const read = readKey(key)
  if (!read) throw new PayError("NOT_FOUND")
  const { orgId, userId, role } = actor
  if (read.kind === "eqaime") {
    if (move !== "hide" && move !== "show") throw new PayError("MOVED")
    const moved = await prisma.eQaimeInvoice.updateMany({ where: { id: read.id, organizationId: orgId, billId: null }, data: { payHiddenAt: move === "hide" ? new Date() : null } })
    if (moved.count !== 1) throw new PayError("NOT_FOUND")
    return
  }
  if (read.kind === "order") {
    if (move === "cancel") return void await cancelPaymentOrder(orgId, userId, read.id)
    if (move === "send") return sendOrder(actor, read.id)
    throw new PayError("MOVED")
  }
  if (move === "hide" || move === "show") throw new PayError("MOVED")
  const since = new Date()
  const bill = await updateBill(orgId, userId, read.id, { status: move === "cancel" ? "cancelled" : "pending" }, {
    role,
    // An order of the old kind still on its way for it is closed with it.
    after: async (tx) => { if (move === "cancel") await tx.paymentOrder.updateMany({ where: { organizationId: orgId, billId: read.id, status: { in: ["draft", "pending_approval", "approved"] } }, data: { status: "cancelled" } }) },
  })
  await tellIfAsked(orgId, bill, since)
}

/** The monthly bills just made: the ones that need a consent are asked about. */
export async function tellOfMonthly(orgId: string, bills: readonly Bill[]): Promise<void> {
  for (const bill of bills) if (bill.approvalAskedAt && !bill.approvedAt) await notifyPayConsentAsked(ofBill(bill), orgId)
}
