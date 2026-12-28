/**
 * «Make a bill» from an incoming e-qaimə (owner 2026-12-24). The number, the day, the supplier and the sum come from the
 * invoice; the accountant adds the due day and takes the draft into work.
 *
 *  - One invoice is one bill (`e_qaime_invoices.billId` is unique, and the invoice's row is locked before the bill is
 *    written): two presses at once give one bill.
 *  - It is a **draft**, like a bill read from a file: no debt until a person takes it into work.
 *  - A bill of this supplier for the same sum within 45 days that is tied to no invoice may be this very purchase,
 *    entered by hand: the person is asked whether it is, instead of the debt being written twice.
 *  - An advance, a return, goods on commission and a cancelled invoice are no debt for goods: refused.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { createBill, type WithBill } from "@/lib/finance/bill-store"
import { billRefusalOf } from "@/lib/finance/e-qaime-analysis"
import { SIMILAR_DAYS } from "@/lib/finance/e-qaime-board"

export type EQaimeBillRefusal = "NOT_FOUND" | "NOT_A_PURCHASE" | "INVOICE_DEAD" | "BILL_EXISTS" | "SIMILAR_BILL" | "BILL_NOT_FOUND" | "BILL_TIED"
export class EQaimeBillError extends Error {
  constructor(readonly code: EQaimeBillRefusal, readonly details: Record<string, unknown> = {}) { super(code) }
}

const DAY_MS = 86_400_000

/** «Kərpic +2»: what was bought, short enough for the bill's title. */
export function billTitle(items: unknown, serialNumber: string): string {
  const names = (Array.isArray(items) ? items : []).map((line) => String((line as { name?: unknown })?.name ?? "").trim()).filter(Boolean)
  if (names.length === 0) return `E-qaimə ${serialNumber}`
  return `${names[0].slice(0, 280)}${names.length > 1 ? ` +${names.length - 1}` : ""}`
}

const INVOICE = {
  id: true, direction: true, kind: true, status: true, serialNumber: true, issuedAt: true, totalAmount: true, items: true, billId: true,
  counterpartyVoen: true, counterpartyName: true, counterpartyCompanyId: true, counterpartyCompany: { select: { name: true } },
} as const

/** The invoice's row is held until the end: the second press waits and then finds the bill. */
async function takeInvoice(tx: Prisma.TransactionClient, orgId: string, invoiceId: string) {
  await tx.$executeRaw`SELECT 1 FROM "e_qaime_invoices" WHERE "id" = ${invoiceId} AND "organizationId" = ${orgId} FOR UPDATE`
  const invoice = await tx.eQaimeInvoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: INVOICE })
  if (!invoice) throw new EQaimeBillError("NOT_FOUND")
  if (invoice.billId) throw new EQaimeBillError("BILL_EXISTS", { billId: invoice.billId })
  const refusal = billRefusalOf(invoice)
  if (refusal) throw new EQaimeBillError(refusal)
  return invoice
}

type Seen = NonNullable<Awaited<ReturnType<typeof readInvoice>>>
const readInvoice = (orgId: string, invoiceId: string) => prisma.eQaimeInvoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: INVOICE })
// The bill keeps qəpik; the portal's six decimals are a product of prices.
const totalOf = (seen: Seen) => new Prisma.Decimal(String(seen.totalAmount)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
const vendorOf = (seen: Seen): string => (seen.counterpartyCompany?.name ?? seen.counterpartyName).trim().slice(0, 200) || seen.counterpartyVoen || seen.serialNumber

/**
 * What ties a bill being written to its invoice, for whoever writes it: the draft made here and the payment a person has
 * checked on «Biz ödəyirik». `evenIfSimilar`: the person has seen the likely bills and says this is another purchase.
 */
export async function alongEQaime(orgId: string, invoiceId: string, evenIfSimilar: boolean): Promise<Required<Pick<WithBill, "before" | "after">>> {
  const seen = await readInvoice(orgId, invoiceId)
  if (!seen) throw new EQaimeBillError("NOT_FOUND")
  const total = totalOf(seen)
  const vendorName = vendorOf(seen)
  return {
    before: async (tx) => {
      await takeInvoice(tx, orgId, invoiceId)
      if (evenIfSimilar) return
      const similar = await tx.bill.findMany({
        where: {
          organizationId: orgId, currency: "AZN", totalAmount: total, status: { not: "cancelled" }, eQaime: { is: null },
          issueDate: { gte: new Date(seen.issuedAt.getTime() - SIMILAR_DAYS * DAY_MS), lte: new Date(seen.issuedAt.getTime() + SIMILAR_DAYS * DAY_MS) },
          OR: [
            ...(seen.counterpartyCompanyId ? [{ vendorId: seen.counterpartyCompanyId }] : []),
            { vendorName: { equals: vendorName, mode: "insensitive" as const } },
            { vendorName: { equals: seen.counterpartyName, mode: "insensitive" as const } },
          ],
        },
        select: { id: true, billNumber: true, title: true, issueDate: true }, orderBy: { issueDate: "desc" }, take: 3,
      })
      if (similar.length > 0) {
        throw new EQaimeBillError("SIMILAR_BILL", { bills: similar.map((row: { id: string; billNumber: string; title: string; issueDate: Date }) => ({ id: row.id, number: row.billNumber, title: row.title, day: row.issueDate.toISOString() })) })
      }
    },
    after: async (tx, made) => { await tx.eQaimeInvoice.update({ where: { id: invoiceId }, data: { billId: made.id } }) },
  }
}

/** What the invoice itself says of the bill: the number, the day, the supplier and the sum are the portal's. */
export async function billOfEQaime(orgId: string, invoiceId: string) {
  const seen = await readInvoice(orgId, invoiceId)
  if (!seen) throw new EQaimeBillError("NOT_FOUND")
  return {
    billNumber: seen.serialNumber,
    vendorId: seen.counterpartyCompanyId as string | null,
    vendorName: vendorOf(seen),
    title: billTitle(seen.items, seen.serialNumber),
    totalAmount: totalOf(seen).toString(),
    currency: "AZN",
    issueDate: seen.issuedAt.toISOString(),
  }
}

export async function billFromEQaime(orgId: string, userId: string | null, invoiceId: string, evenIfSimilar: boolean): Promise<{ billId: string }> {
  const bill = await createBill(orgId, userId, { ...await billOfEQaime(orgId, invoiceId), status: "draft" }, await alongEQaime(orgId, invoiceId, evenIfSimilar))
  return { billId: bill.id }
}

/** «This is that bill»: the invoice is tied to a bill already entered; the bill itself is not changed. */
export async function tieBillToEQaime(orgId: string, invoiceId: string, billId: string): Promise<{ billId: string }> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await takeInvoice(tx, orgId, invoiceId)
    await tx.$executeRaw`SELECT 1 FROM "bills" WHERE "id" = ${billId} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
    const bill = await tx.bill.findFirst({ where: { id: billId, organizationId: orgId }, select: { id: true, eQaime: { select: { id: true } } } })
    if (!bill) throw new EQaimeBillError("BILL_NOT_FOUND")
    if (bill.eQaime) throw new EQaimeBillError("BILL_TIED")
    await tx.eQaimeInvoice.update({ where: { id: invoiceId }, data: { billId } })
    return { billId }
  })
}
