/** One payment of «Biz ödəyirik» with everything its page shows (docs/mockups/we-pay). Inside the tenant scope of the route. */
import type { EnvelopeOf } from "@/lib/finance/envelopes/plan"
import { envelopesToPayFrom } from "@/lib/finance/envelopes/store"
import { prisma } from "@/lib/prisma"
import { loadAccountsNow } from "@/lib/finance/accounts-now"
import { loadAdvance } from "@/lib/finance/bank-statement/split-store"
import { markOverdue } from "@/lib/finance/mark-overdue"
import { orderOfBill, type BillOrder } from "@/lib/finance/order-bills"
import { cents } from "@/lib/finance/open-items"
import { readKey, type PayRow } from "@/lib/finance/pay/board"
import {
  BILL_SELECT, billRow, eQaimeRow, lineOf, loadRequisites, loadUnseenEQaime, nameThem, ORDER_SELECT, orderRow, payScene,
  type PayReader, type PayRequisites, type StoredBill, type StoredEQaime, type StoredOrder,
} from "@/lib/finance/pay/store"
import type { AdvanceSeen } from "@/lib/finance/types"
import type { PayAccount, PayApproval } from "@/lib/finance/pay/board"
import { billsInBooks } from "@/lib/invoices/books-link"
import { decimalToNumber } from "@/lib/prisma-decimal"

export interface PayCardPayment { id: string; amount: number; currency: string; at: string; account: string | null; cash: boolean; reference: string | null; by: string | null; confirmed: { at: string; account: string } | null }
export interface PayCardEvent { at: string; kind: "came" | "agreed" | "refused" | "paid" | "bank" | "off"; by: string | null; note: string | null; amount: number | null }
/** The portal's own document, line by line: what the sheet draws when there is no file. */
export interface PayCardEQaime { id: string; number: string; day: string; seller: string; sellerVoen: string | null; buyer: string; buyerVoen: string | null; net: number; vat: number; total: number; lines: { name: string; quantity: string | null; price: number | null; amount: number | null }[]; /** Lines of the invoice that are not drawn. */ more: number; pdf: boolean }

export interface PayCard {
  row: PayRow
  /** When it was last changed: a form sends it back, and one changed by somebody meanwhile is not written over. */
  version: string | null
  today: string
  own: string
  rule: PayApproval
  approver: string | null
  accounts: PayAccount[]
  /** Money set aside that it may be taken from. */
  envelopes: EnvelopeOf[]
  requisites: PayRequisites
  files: { id: string; name: string; mime: string; size: number }[]
  eqaime: PayCardEQaime | null
  payments: PayCardPayment[]
  history: PayCardEvent[]
  category: string | null
  notes: string | null
  addedBy: string | null
  addedAt: string
  issueDate: string
  monthlyId: string | null
  /** To this supplier in this currency: paid since January, and the last time before this one. */
  supplier: { year: number; last: { amount: number; at: string } | null }
  /** What this supplier was paid ahead and no bill has used yet. */
  advance?: AdvanceSeen | null
  /** The supplier order it is for, and whether the three papers agree. */
  purchase?: BillOrder | null
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10)
/** A longer invoice is read in its own file. */
const SHEET_LINES = 40

const number = (value: unknown): number | null => { const read = Number(value); return value === null || value === undefined || value === "" || Number.isNaN(read) ? null : read }
/** The two sides as the document names them: of an outgoing invoice we are the seller. */
export function sheetOf(invoice: Pick<StoredEQaime, "id" | "serialNumber" | "issuedAt" | "counterpartyName" | "counterpartyVoen" | "ownName" | "ownVoen" | "netAmount" | "vatAmount" | "totalAmount" | "items" | "pdfFile">, direction = "inbox"): PayCardEQaime {
  const lines = (Array.isArray(invoice.items) ? invoice.items : []) as Record<string, unknown>[]
  const [us, them] = [{ name: invoice.ownName, voen: invoice.ownVoen as string | null }, { name: invoice.counterpartyName, voen: invoice.counterpartyVoen }]
  const [seller, buyer] = direction === "outbox" ? [us, them] : [them, us]
  return {
    id: invoice.id, number: invoice.serialNumber, day: dayOf(invoice.issuedAt), seller: seller.name, sellerVoen: seller.voen, buyer: buyer.name, buyerVoen: buyer.voen,
    net: cents(decimalToNumber(invoice.netAmount)), vat: cents(decimalToNumber(invoice.vatAmount)), total: cents(decimalToNumber(invoice.totalAmount)), pdf: !!invoice.pdfFile,
    lines: lines.slice(0, SHEET_LINES).map((line) => {
      const [quantity, amount] = [number(line.quantity), number(line.cost)]
      return { name: String(line.name ?? ""), quantity: quantity === null ? null : `${quantity}${line.unit ? ` ${line.unit}` : ""}`, price: quantity && amount !== null ? amount / quantity : null, amount }
    }),
    more: Math.max(0, lines.length - SHEET_LINES),
  }
}

export async function loadPayCard(reader: PayReader, key: string, now = new Date()): Promise<PayCard | null> {
  const { orgId } = reader
  const read = readKey(key)
  if (!read) return null
  const scene = await payScene(orgId, now)
  await markOverdue(orgId, scene.today)
  const admins: { id: string; name: string | null; email: string }[] = await prisma.user.findMany({ where: { organizationId: orgId, role: "admin", isActive: true }, select: { id: true, name: true, email: true }, take: 2 })
  const base = { today: dayOf(scene.today), own: scene.own, rule: scene.rule, approver: admins.length === 1 ? admins[0].name || admins[0].email : null, accounts: await loadAccountsNow(orgId), envelopes: await envelopesToPayFrom(orgId, dayOf(scene.today)) }
  const requisitesOf = async (party: PayRow["party"]) => [...(await loadRequisites(reader, [party])).values()][0]
  const yearStart = new Date(Date.UTC(scene.today.getUTCFullYear(), 0, 1))
  const toSupplier = async (row: PayRow, billId: string | null) => {
    const vendor = row.party.companyId ? { vendorId: row.party.companyId } : { vendorName: { equals: row.party.name, mode: "insensitive" as const } }
    const [year, last] = await Promise.all([
      prisma.billPayment.aggregate({ where: { organizationId: orgId, currency: row.currency, paymentDate: { gte: yearStart }, bill: vendor }, _sum: { amount: true } }),
      prisma.billPayment.findFirst({ where: { organizationId: orgId, currency: row.currency, bill: vendor, ...(billId ? { billId: { not: billId } } : {}) }, orderBy: { paymentDate: "desc" }, select: { amount: true, paymentDate: true } }),
    ])
    return { year: cents(decimalToNumber(year._sum.amount ?? 0)), last: last ? { amount: cents(decimalToNumber(last.amount)), at: dayOf(last.paymentDate) } : null }
  }

  if (read.kind === "eqaime") {
    const [invoice] = await loadUnseenEQaime(orgId, scene.today, read.id)
    if (!invoice) return null
    const row = eQaimeRow(invoice, scene)
    return {
      ...base, row, version: null, requisites: await requisitesOf(row.party), files: [], eqaime: sheetOf(invoice), payments: [], history: [{ at: invoice.issuedAt.toISOString(), kind: "came", by: null, note: null, amount: null }],
      category: null, notes: null, addedBy: null, addedAt: invoice.issuedAt.toISOString(), issueDate: dayOf(invoice.issuedAt), monthlyId: null, supplier: await toSupplier(row, null),
    }
  }

  if (read.kind === "order") {
    const order: StoredOrder | null = await prisma.paymentOrder.findFirst({ where: { id: read.id, organizationId: orgId }, select: ORDER_SELECT })
    if (!order) return null
    await nameThem(scene, orgId, [order.createdBy, order.approvedBy])
    const row = orderRow(order, scene, reader)
    const name = (id: string | null) => (id ? scene.names.get(id) ?? null : null)
    const account = order.bankAccountId ? base.accounts.find((one) => one.id === order.bankAccountId)?.name ?? null : null
    const requisites = await requisitesOf(row.party)
    return {
      ...base, row, version: order.updatedAt.toISOString(), requisites: { ...requisites, note: order.bankDetails?.trim() || null }, files: [], eqaime: null,
      payments: order.executedAt ? [{ id: order.id, amount: cents(order.amount), currency: row.currency, at: dayOf(order.executedAt), account, cash: order.paymentMethod === "cash", reference: null, by: null, confirmed: order.bankLine ? { at: dayOf(order.bankLine.bookedAt), account: order.bankLine.bankAccount.accountName } : null }] : [],
      history: sorted([
        { at: order.createdAt.toISOString(), kind: "came", by: name(order.createdBy), note: null, amount: null },
        order.approvedAt && order.status !== "rejected" && { at: order.approvedAt.toISOString(), kind: "agreed", by: name(order.approvedBy), note: null, amount: null },
        order.rejectedAt && order.status === "rejected" && { at: order.rejectedAt.toISOString(), kind: "refused", by: null, note: order.rejectionReason, amount: null },
        order.executedAt && { at: order.executedAt.toISOString(), kind: "paid", by: null, note: account, amount: cents(order.amount) },
        order.bankLine && { at: order.bankLine.bookedAt.toISOString(), kind: "bank", by: null, note: order.bankLine.bankAccount.accountName, amount: null },
      ]),
      category: null, notes: null, addedBy: name(order.createdBy), addedAt: order.createdAt.toISOString(), issueDate: dayOf(order.createdAt), monthlyId: null, supplier: await toSupplier(row, null),
    }
  }

  const bill: StoredBill | null = await prisma.bill.findFirst({ where: { id: read.id, organizationId: orgId }, select: BILL_SELECT })
  if (!bill) return null
  const beside: { billId: string | null; status: string; approvedAt: Date | null; approvedBy: string | null }[] = await prisma.paymentOrder.findMany({
    where: { organizationId: orgId, billId: bill.id, status: { in: ["pending_approval", "approved"] } }, orderBy: { createdAt: "desc" }, select: { billId: true, status: true, approvedAt: true, approvedBy: true }, take: 1,
  })
  await nameThem(scene, orgId, [bill.createdBy, bill.approvedBy, bill.refusedBy, beside[0]?.approvedBy, ...bill.payments.map((payment) => payment.createdBy)])
  const name = (id: string | null) => (id ? scene.names.get(id) ?? null : null)
  const row = billRow(bill, scene, reader, beside[0] ?? null, (await billsInBooks(orgId, [bill.id])).get(bill.id) ?? null)
  const payments = bill.payments.map((payment): PayCardPayment => ({
    id: payment.id, amount: cents(decimalToNumber(payment.amount)), currency: payment.currency, at: dayOf(payment.paymentDate), account: payment.bankAccount?.accountName ?? null, cash: payment.paymentMethod === "cash", reference: payment.reference, by: name(payment.createdBy),
    confirmed: lineOf(payment) ? { at: dayOf(lineOf(payment)!.bookedAt), account: lineOf(payment)!.bankAccount.accountName } : null,
  }))
  const purchase = await orderOfBill(orgId, bill.id)
  const owes = row.balance > 0 && !row.books && !["paid", "off"].includes(row.group)
  return {
    ...base, purchase, row, version: bill.updatedAt.toISOString(), requisites: await requisitesOf(row.party), files: bill.files.map((file) => ({ id: file.id, name: file.fileName, mime: file.mimeType, size: file.fileSize })), eqaime: bill.eQaime ? sheetOf(bill.eQaime) : null, payments,
    history: sorted([
      { at: bill.createdAt.toISOString(), kind: "came", by: name(bill.createdBy), note: null, amount: null },
      row.consent.state === "given" && row.consent.at ? { at: row.consent.at, kind: "agreed", by: row.consent.by, note: null, amount: null } : null,
      row.consent.state === "refused" && row.consent.at ? { at: row.consent.at, kind: "refused", by: row.consent.by, note: row.consent.reason, amount: null } : null,
      ...bill.payments.map((payment, index) => ({ at: payment.createdAt.toISOString(), kind: "paid" as const, by: name(payment.createdBy), note: payments[index].account, amount: payments[index].amount })),
      ...payments.flatMap((payment) => (payment.confirmed ? [{ at: `${payment.confirmed.at}T12:00:00.000Z`, kind: "bank" as const, by: null, note: payment.confirmed.account, amount: payment.amount }] : [])),
      row.group === "off" && { at: bill.updatedAt.toISOString(), kind: "off", by: null, note: null, amount: null },
    ]),
    category: bill.category, notes: bill.notes, addedBy: name(bill.createdBy), addedAt: bill.createdAt.toISOString(), issueDate: dayOf(bill.issueDate), monthlyId: bill.monthlyBillId, supplier: await toSupplier(row, bill.id),
    advance: owes ? await loadAdvance(orgId, { side: "out", companyId: row.party.companyId, name: row.party.name, currency: row.currency }) : null,
  }
}

/** The newest first. */
const sorted = (events: (PayCardEvent | false | null | undefined)[]): PayCardEvent[] => events.filter((event): event is PayCardEvent => !!event).sort((a, b) => b.at.localeCompare(a.at))
