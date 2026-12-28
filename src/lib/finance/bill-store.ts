/**
 * Writing a supplier's bill: the only place that sets its number, supplier, currency and total (bills.ts says what is
 * allowed). Until 2026-12-14 the screen could enter a bill and never correct it, and the second supplier with a bill
 * «15» could not be entered at all.
 *
 * - **A number belongs to its supplier**: refused only when the same supplier has it already this year. Read and
 *   written under the lock of the organization's row, so two people entering one bill at once get one bill.
 * - **What was paid stays**: the balance is the new total less the payments, the currency does not change once there
 *   are payments, and the total does not go below them. The bill's row is locked first: a payment recorded at the same
 *   moment waits, and is counted.
 * - A corrected supplier, number or category goes into the registry rows of the bill's own payments too: they are the
 *   same fact (the rows of payment orders describe the order and stay).
 * - **The consent to pay it is asked when it is taken into work** (src/lib/finance/pay/board.ts): an administrator's own
 *   bill carries theirs. What was agreed to is what was seen: a bigger sum, another currency or another supplier is asked
 *   again, and a refused bill put right is asked again too.
 */
import { Prisma, type Bill } from "@prisma/client"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { logAudit, prisma } from "@/lib/prisma"
import { applyBillPayment, BillPaymentRefused, InvalidMoneyAmountError, parseMoneyAmount } from "@/lib/finance/bill-payment"
import { billStatus, type BillRefusal } from "@/lib/finance/bills"
import { needsConsent, readPayApproval } from "@/lib/finance/pay/board"
import { organizationToday } from "@/lib/finance/today"
import { isAdmin, type Role } from "@/lib/permissions"

export class BillError extends Error {
  constructor(readonly code: BillRefusal, readonly details: Record<string, unknown> = {}) {
    super(code)
  }
}

export interface BillFields {
  billNumber?: string
  /** A supplier's card; null — a name only. */
  vendorId?: string | null
  vendorName?: string
  title?: string
  totalAmount?: string | number
  currency?: string
  issueDate?: string
  dueDate?: string | null
  category?: string | null
  notes?: string | null
  status?: string
}

export const billPaymentDescription = (billNumber: string) => `Оплата по счёту ${billNumber}`

function moneyOf(value: string | number): Prisma.Decimal {
  try {
    return parseMoneyAmount(value, { allowZero: true })
  } catch (error) {
    if (error instanceof InvalidMoneyAmountError) throw new BillError("AMOUNT_INVALID", { reason: error.message })
    throw error
  }
}

function dayOf(value: string): Date {
  const day = new Date(value)
  if (Number.isNaN(day.getTime())) throw new BillError("DATE_INVALID")
  return day
}

/** The supplier's card names the bill; a name without a card is taken as typed. */
async function supplierOf(tx: Prisma.TransactionClient, orgId: string, vendorId: string | null | undefined, vendorName: string | undefined) {
  if (!vendorId) return vendorName
  const card = await tx.company.findFirst({ where: { id: vendorId, organizationId: orgId }, select: { name: true } })
  if (!card) throw new BillError("SUPPLIER_NOT_FOUND")
  return card.name
}

async function refuseTakenNumber(tx: Prisma.TransactionClient, orgId: string, bill: { id: string; vendorName: string; billNumber: string; issueDate: Date }) {
  const [taken] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "bills"
    WHERE "organizationId" = ${orgId} AND "id" <> ${bill.id} AND lower("vendorName") = lower(${bill.vendorName})
      AND "billNumber" = ${bill.billNumber} AND EXTRACT(YEAR FROM "issueDate") = ${bill.issueDate.getUTCFullYear()}
    LIMIT 1`
  if (taken) throw new BillError("NUMBER_TAKEN", { billId: taken.id })
}

// NO KEY: a payment being recorded holds the key of both rows through its foreign keys, and a full lock would wait for
// it while it waits for us.
export const lockOrganization = (tx: Prisma.TransactionClient, orgId: string) => tx.$executeRaw`SELECT 1 FROM "organizations" WHERE "id" = ${orgId} FOR NO KEY UPDATE`

export type NewBill = BillFields & Required<Pick<BillFields, "billNumber" | "vendorName" | "title" | "totalAmount">>

/** What else belongs to the same transaction: a bill made from an e-qaimə is tied to it, or neither is written. */
export interface WithBill {
  /** The role of the person who writes it: an administrator needs nobody's consent. Not said — the consent is asked. */
  role?: string
  before?: (tx: Prisma.TransactionClient) => Promise<void>
  after?: (tx: Prisma.TransactionClient, bill: Bill) => Promise<void>
}

const NO_CONSENT = { approvalAskedAt: null, approvedAt: null, approvedBy: null, refusedAt: null, refusedBy: null, refusalReason: null }

/** What a bill taken into work says about its consent: nothing, the administrator's own, or asked from now on. */
function consentOnEntry(bill: { total: Prisma.Decimal; currency: string }, settings: unknown, own: string, userId: string | null, role: string | undefined) {
  if (!needsConsent({ total: bill.total.toNumber(), currency: bill.currency.toUpperCase() }, readPayApproval(settings), own)) return NO_CONSENT
  const now = new Date()
  return userId && role && isAdmin(role as Role) ? { ...NO_CONSENT, approvedAt: now, approvedBy: userId } : { ...NO_CONSENT, approvalAskedAt: now }
}

export async function createBill(orgId: string, userId: string | null, input: NewBill, along: WithBill = {}): Promise<Bill> {
  const total = moneyOf(input.totalAmount)
  const own = await resolveOrgDefaultCurrency(orgId)
  const currency = input.currency ?? own
  const issueDate = input.issueDate ? dayOf(input.issueDate) : new Date()
  const dueDate = input.dueDate ? dayOf(input.dueDate) : null

  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await lockOrganization(tx, orgId)
    await along.before?.(tx)
    const vendorName = await supplierOf(tx, orgId, input.vendorId, input.vendorName) ?? input.vendorName
    await refuseTakenNumber(tx, orgId, { id: "", vendorName, billNumber: input.billNumber, issueDate })
    const org = await tx.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    const bill = await tx.bill.create({
      data: {
        organizationId: orgId,
        billNumber: input.billNumber,
        vendorId: input.vendorId || null,
        vendorName,
        title: input.title,
        status: billStatus({ status: input.status === "draft" ? "draft" : "pending", total: total.toNumber(), paid: 0, dueDate }, organizationToday(org?.settings, new Date()).today),
        totalAmount: total,
        balanceDue: total,
        currency,
        issueDate,
        dueDate,
        category: input.category || null,
        notes: input.notes || null,
        createdBy: userId,
        ...(input.status === "draft" ? {} : consentOnEntry({ total, currency }, org?.settings, own, userId, along.role)),
      },
    })
    await logAudit(orgId, "create", "bill", bill.id, bill.billNumber, {
      newValue: { vendorName, totalAmount: total.toString(), currency }, userId: userId ?? undefined,
    }, tx)
    await along.after?.(tx, bill)
    return bill
  })
}

/** For the journal: a date and an exact amount as text. */
const shown = (value: unknown) => (value instanceof Date ? value.toISOString() : Prisma.Decimal.isDecimal(value) ? value.toString() : value)

export async function updateBill(orgId: string, userId: string | null, billId: string, input: BillFields, along: WithBill = {}): Promise<Bill> {
  const own = await resolveOrgDefaultCurrency(orgId)
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const renumbered = input.billNumber !== undefined || input.vendorName !== undefined || input.vendorId !== undefined || input.issueDate !== undefined
    if (renumbered) await lockOrganization(tx, orgId)
    await tx.$executeRaw`SELECT 1 FROM "bills" WHERE "id" = ${billId} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
    const before: Bill | null = await tx.bill.findFirst({ where: { id: billId, organizationId: orgId } })
    if (!before) throw new BillError("NOT_FOUND")
    await along.before?.(tx)

    const paid = new Prisma.Decimal(String(before.paidAmount))
    const total = input.totalAmount === undefined ? new Prisma.Decimal(String(before.totalAmount)) : moneyOf(input.totalAmount)
    if (!total.eq(String(before.totalAmount)) && total.lt(paid)) throw new BillError("TOTAL_BELOW_PAID", { paid: paid.toNumber(), currency: before.currency })
    const currency = input.currency ?? before.currency
    if (currency !== before.currency && paid.gt(0)) throw new BillError("CURRENCY_HAS_PAYMENTS", { currency: before.currency })

    if (input.status === "cancelled" && before.status !== "cancelled" && paid.gt(0)) throw new BillError("HAS_PAYMENTS", { paid: paid.toNumber(), currency: before.currency })

    // The same card again does not rename the bill: it keeps the name the supplier had then.
    const sameCard = input.vendorId !== undefined && input.vendorId === before.vendorId && input.vendorId !== null
    const vendorId = input.vendorId === undefined ? before.vendorId : input.vendorId || null
    const vendorName = sameCard ? before.vendorName : await supplierOf(tx, orgId, input.vendorId, input.vendorName) ?? before.vendorName
    const billNumber = input.billNumber ?? before.billNumber
    const issueDate = input.issueDate === undefined ? before.issueDate : dayOf(input.issueDate)
    const dueDate = input.dueDate === undefined ? before.dueDate : input.dueDate ? dayOf(input.dueDate) : null
    if (billNumber !== before.billNumber || vendorName !== before.vendorName || issueDate.getUTCFullYear() !== before.issueDate.getUTCFullYear()) {
      await refuseTakenNumber(tx, orgId, { id: billId, vendorName, billNumber, issueDate })
    }

    const org = await tx.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    const status = billStatus({ status: input.status ?? before.status, total: total.toNumber(), paid: paid.toNumber(), dueDate }, organizationToday(org?.settings, new Date()).today)
    const next = {
      billNumber, vendorId, vendorName, currency, issueDate, dueDate, status,
      title: input.title ?? before.title,
      category: input.category === undefined ? before.category : input.category || null,
      notes: input.notes === undefined ? before.notes : input.notes || null,
      totalAmount: total,
      balanceDue: total.lt(paid) ? new Prisma.Decimal(0) : total.minus(paid),
      paidAt: status !== "paid" ? null : before.paidAt ?? (before.status === "paid" ? null : new Date()),
    }
    const more = total.gt(String(before.totalAmount)) || currency !== before.currency || vendorId !== before.vendorId || vendorName !== before.vendorName
    const putRight = more || !total.eq(String(before.totalAmount)) || billNumber !== before.billNumber || next.title !== before.title || String(dueDate) !== String(before.dueDate)
    const entered = before.status === "draft" && status !== "draft"
    const askAgain = status !== "cancelled" && status !== "draft" && (entered || (before.approvedAt && more && !(along.role && isAdmin(along.role as Role))) || (before.refusedAt && putRight))
    const bill: Bill = await tx.bill.update({ where: { id: billId }, data: { ...next, ...(askAgain ? consentOnEntry({ total, currency }, org?.settings, own, userId, along.role) : {}) } })

    if (vendorName !== before.vendorName || vendorId !== before.vendorId || billNumber !== before.billNumber || next.category !== before.category) {
      await tx.paymentRegistryEntry.updateMany({
        where: { organizationId: orgId, sourceType: "bill_payment", billId },
        data: { counterpartyName: vendorName, counterpartyId: vendorId, category: next.category || "vendor_payment", description: billPaymentDescription(billNumber) },
      })
    }

    const changed = (Object.keys(next) as Array<keyof typeof next>)
      .filter((key) => key !== "balanceDue" && key !== "paidAt" && String(shown(next[key]) ?? "") !== String(shown(before[key]) ?? ""))
    if (changed.length > 0) {
      const of = (row: Record<string, unknown>) => Object.fromEntries(changed.map((key) => [key, shown(row[key]) ?? null]))
      await logAudit(orgId, "update", "bill", billId, billNumber, { oldValue: of(before as unknown as Record<string, unknown>), newValue: of(next), userId: userId ?? undefined }, tx)
    }
    await along.after?.(tx, bill)
    return bill
  })
}

export interface BillPaymentRecord {
  billId: string
  amount: Prisma.Decimal
  currency: string | null
  paymentMethod: string
  paymentDate: Date
  reference: string | null
  notes: string | null
  createdBy: string | null
  bankAccountId?: string | null
}

/** A payment on a supplier's bill with its row in the payment registry — one fact in two places, in one transaction. */
export async function recordBillPaymentInTx(tx: Prisma.TransactionClient, orgId: string, input: BillPaymentRecord) {
  const result = await applyBillPayment(tx, { organizationId: orgId, ...input })
  await tx.paymentRegistryEntry.create({
    data: {
      organizationId: orgId,
      direction: "outgoing",
      // The registry column is still a Float; the exact figure lives on the payment row.
      amount: input.amount.toNumber(),
      currency: result.payment.currency,
      counterpartyName: result.bill.vendorName,
      counterpartyId: result.bill.vendorId,
      sourceType: "bill_payment",
      sourceId: result.payment.id,
      billId: result.bill.id,
      category: result.bill.category || "vendor_payment",
      paymentDate: input.paymentDate,
      description: billPaymentDescription(result.bill.billNumber),
      createdBy: input.createdBy,
    },
  })
  return result
}

/**
 * Taking a payment off a supplier's bill: the payment, its registry row, and the bill's paid sum, balance and status.
 * The bill's row is locked first, as a payment being recorded locks it. Null — no such payment.
 */
export async function removeBillPaymentInTx(tx: Prisma.TransactionClient, orgId: string, paymentId: string) {
  const payment = await tx.billPayment.findFirst({ where: { id: paymentId, organizationId: orgId }, select: { id: true, billId: true, amount: true } })
  if (!payment) return null
  await tx.$executeRaw`SELECT 1 FROM "bills" WHERE "id" = ${payment.billId} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
  const bill = await tx.bill.findFirst({ where: { id: payment.billId, organizationId: orgId } })
  if (!bill) return null
  // Somebody took it off while we waited for the bill.
  if ((await tx.billPayment.deleteMany({ where: { id: payment.id, organizationId: orgId } })).count !== 1) return null
  await tx.paymentRegistryEntry.deleteMany({ where: { organizationId: orgId, sourceType: "bill_payment", sourceId: payment.id } })

  const total = new Prisma.Decimal(String(bill.totalAmount))
  const left = new Prisma.Decimal(String(bill.paidAmount)).minus(String(payment.amount))
  const paid = left.lt(0) ? new Prisma.Decimal(0) : left
  const org = await tx.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const kept = bill.status === "draft" || bill.status === "cancelled" ? bill.status : "pending"
  const status = billStatus({ status: kept, total: total.toNumber(), paid: paid.toNumber(), dueDate: bill.dueDate }, organizationToday(org?.settings, new Date()).today)
  await tx.bill.update({
    where: { id: bill.id },
    data: { paidAmount: paid, balanceDue: total.minus(paid).lt(0) ? new Prisma.Decimal(0) : total.minus(paid), status, paidAt: status === "paid" ? bill.paidAt : null },
  })
  return { billId: bill.id, billNumber: bill.billNumber, amount: payment.amount, currency: bill.currency }
}

/**
 * The same by a person's hand, from the bill's own window. A payment an order made is taken back with the order, or
 * the order would say «executed» with nothing behind it. A payment from a bank statement lets its line go: the
 * database makes the line wait for a decision again (migration 20270221090000).
 */
export async function takeBillPaymentOff(orgId: string, userId: string | null, billId: string, paymentId: string): Promise<boolean> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // The line first, as undoing the line itself locks them.
    await tx.$executeRaw`SELECT 1 FROM "bank_statement_lines" WHERE "organizationId" = ${orgId} AND ("billPaymentId" = ${paymentId} OR "id" IN (SELECT p."lineId" FROM "bank_line_parts" p WHERE p."billPaymentId" = ${paymentId})) FOR UPDATE`
    const payment = await tx.billPayment.findFirst({ where: { id: paymentId, billId, organizationId: orgId }, select: { reference: true } })
    if (!payment) return false
    const order = payment.reference
      ? await tx.paymentOrder.findFirst({ where: { organizationId: orgId, billId, status: "executed", orderNumber: payment.reference }, select: { orderNumber: true } })
      : null
    if (order) throw new BillPaymentRefused("PAYMENT_OF_ORDER", { orderNumber: order.orderNumber })
    const removed = await removeBillPaymentInTx(tx, orgId, paymentId)
    if (!removed) return false
    await logAudit(orgId, "update", "bill", billId, removed.billNumber, {
      oldValue: { payment: String(removed.amount), currency: removed.currency }, newValue: { payment: null }, userId: userId ?? undefined,
    }, tx)
    return true
  })
}
