/**
 * What the company is to pay now, document by document — the one reading for the overview, its Excel file and the debt to
 * suppliers: open bills and the payment orders on their way that pay no bill (open-items.ts). Until 2026-12-27 an order
 * for a salary stood in «Payments» and in no debt.
 */
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { openBillsWhere, openOrdersWhere } from "@/lib/finance/open-items"

export interface OpenPayable { number: string; party: string; partyId: string | null; total: number; balance: number; currency: string | null; dueDate: Date | null; status: string }

export async function loadOpenPayables(orgId: string, days?: { gte: Date; lte: Date }): Promise<OpenPayable[]> {
  const [bills, orders] = await Promise.all([
    prisma.bill.findMany({
      where: openBillsWhere(orgId, days), orderBy: { dueDate: "asc" },
      select: { billNumber: true, vendorName: true, vendorId: true, totalAmount: true, balanceDue: true, currency: true, dueDate: true, status: true },
    }) as Promise<{ billNumber: string; vendorName: string; vendorId: string | null; totalAmount: unknown; balanceDue: unknown; currency: string | null; dueDate: Date | null; status: string }[]>,
    prisma.paymentOrder.findMany({
      where: openOrdersWhere(orgId, days), orderBy: { createdAt: "asc" },
      select: { orderNumber: true, counterpartyName: true, counterpartyId: true, amount: true, currency: true, status: true },
    }) as Promise<{ orderNumber: string; counterpartyName: string; counterpartyId: string | null; amount: number; currency: string; status: string }[]>,
  ])
  return [
    ...bills.map((bill) => ({
      number: bill.billNumber, party: bill.vendorName, partyId: bill.vendorId, total: decimalToNumber(bill.totalAmount), balance: decimalToNumber(bill.balanceDue), currency: bill.currency, dueDate: bill.dueDate, status: bill.status,
    })),
    ...orders.map((order) => ({ number: order.orderNumber, party: order.counterpartyName, partyId: order.counterpartyId, total: order.amount, balance: order.amount, currency: order.currency, dueDate: null, status: order.status })),
  ]
}
