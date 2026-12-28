/**
 * Recording a payment against a customer invoice — the one write path for a
 * payment a person enters (POST /api/v1/invoices/[id]/payments) and for a
 * card payment the bank confirms (src/lib/payments/kapitalbank/invoice-checkout.ts).
 *
 * Inside the caller's transaction: lock the invoice row, add the payment, move
 * paidAmount / balanceDue / status, write the payment-registry row and finish
 * an active reminder chain once nothing is owed. After commit:
 * `afterInvoicePaymentRecorded` sends the "paid" notice and the loyalty /
 * profile refreshes, none of which may fail the payment. Taking a payment off is
 * `removeInvoicePaymentInTx` and, after commit, `afterInvoicePaymentRemoved`: whoever
 * records or removes a payment calls the pair, so the consequences stand in one place.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { fundRulesSoon } from "@/lib/finance/fund-rules"
import { OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { calculateBalance } from "@/lib/invoice-calculations"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { refreshProfileForSource } from "@/lib/unified-profile/profile-builder"
import { invoicePaidNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage } from "@/lib/notifications/notify-in-language"
import { applyAutoEarn, reverseAutoEarn } from "@/lib/loyalty"

export interface RecordInvoicePaymentInput {
  orgId: string
  invoiceId: string
  amount: number
  /** Defaults to the invoice's currency; any other currency is refused. */
  currency?: string
  paymentMethod: string
  paymentDate: Date
  reference?: string | null
  notes?: string | null
  createdBy?: string | null
  /** The payment of the accounting it is recorded by (ERP card 036): it is taken off there. */
  erpDocumentId?: string
}

type InvoiceRow = NonNullable<Awaited<ReturnType<typeof prisma.invoice.findFirst>>>
type PaymentRow = Awaited<ReturnType<typeof prisma.invoicePayment.create>>

export type RecordInvoicePaymentOutcome =
  | { kind: "not_found" }
  | { kind: "currency_mismatch" }
  | { kind: "created"; invoice: InvoiceRow; payment: PaymentRow; newBalanceDue: number }

export async function recordInvoicePaymentInTx(
  tx: Prisma.TransactionClient,
  input: RecordInvoicePaymentInput,
): Promise<RecordInvoicePaymentOutcome> {
  const { orgId, invoiceId: id } = input
  // Serialize every add/remove operation on this invoice. The lock is
  // acquired before reading paidAmount, so two concurrent payments cannot
  // both derive their update from the same stale balance.
  await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`

  const invoice = await tx.invoice.findFirst({
    where: { id, organizationId: orgId },
  })
  if (!invoice) return { kind: "not_found" }
  const invoiceCurrency = invoice.currency.toUpperCase()
  const paymentCurrency = input.currency?.toUpperCase() ?? invoiceCurrency
  if (paymentCurrency !== invoiceCurrency) {
    // FX conversion is not implemented here. Never apply a nominal amount
    // from one currency directly to an invoice denominated in another.
    return { kind: "currency_mismatch" }
  }

  const payment = await tx.invoicePayment.create({
    data: {
      organizationId: orgId,
      invoiceId: id,
      amount: input.amount,
      currency: paymentCurrency,
      paymentMethod: input.paymentMethod,
      paymentDate: input.paymentDate,
      reference: input.reference,
      notes: input.notes,
      ...(input.createdBy ? { createdBy: input.createdBy } : {}),
      ...(input.erpDocumentId ? { erpDocumentId: input.erpDocumentId } : {}),
    },
  })

  const newPaidAmount = decimalToNumber(invoice.paidAmount) + input.amount
  const newBalanceDue = calculateBalance(decimalToNumber(invoice.totalAmount), newPaidAmount)
  const newStatus = newBalanceDue <= 0
    ? "paid"
    : newPaidAmount > 0
      ? "partially_paid"
      : invoice.status

  const updated = await tx.invoice.updateMany({
    where: { id, organizationId: orgId },
    data: {
      paidAmount: newPaidAmount,
      balanceDue: Math.max(0, newBalanceDue),
      status: newStatus,
      ...(newBalanceDue <= 0 ? { paidAt: new Date() } : {}),
    },
  })
  if (updated.count !== 1) throw new Error("Invoice changed during payment update")

  await tx.paymentRegistryEntry.create({
    data: {
      organizationId: orgId,
      direction: "incoming",
      amount: input.amount,
      currency: paymentCurrency,
      // The company paid for, when the invoice names no recipient: «Unknown» stood in the registry until 2026-12-15.
      counterpartyName: invoice.recipientName
        || (invoice.companyId ? (await tx.company.findFirst({ where: { id: invoice.companyId, organizationId: orgId }, select: { name: true } }))?.name : null)
        || "—",
      counterpartyId: invoice.companyId,
      sourceType: input.erpDocumentId ? "erp_payment" : "invoice_payment",
      sourceId: input.erpDocumentId ?? payment.id,
      invoiceId: id,
      category: "revenue",
      paymentDate: input.paymentDate,
      description: `Оплата по инвойсу ${invoice.invoiceNumber}`,
    },
  })

  if (newBalanceDue <= 0) {
    const activeChain = await tx.journeyEnrollment.findFirst({
      where: { invoiceId: id, organizationId: orgId, status: "active" },
    })
    if (activeChain) {
      const completed = await tx.journeyEnrollment.updateMany({
        where: { id: activeChain.id, organizationId: orgId, status: "active" },
        data: {
          status: "completed",
          completedAt: new Date(),
          processingToken: null,
          processingLeaseUntil: null,
        },
      })
      if (completed.count === 1) {
        await tx.journey.updateMany({
          where: { id: activeChain.journeyId, organizationId: orgId },
          data: { activeCount: { decrement: 1 }, completedCount: { increment: 1 } },
        })
      }
    }
  }

  return { kind: "created", invoice, payment, newBalanceDue }
}

/**
 * The state of an invoice whose sum was changed after money came in: the payments decide it, as they do when one is
 * recorded. Nothing paid, a draft or a cancelled one — the state is not the payments' to say. An overdue one stays so.
 */
export function stateAfterNewSum(row: { status: string; paidAmount: unknown; paidAt: Date | null }, balance: number): { status?: string; paidAt?: Date | null } {
  if (decimalToNumber(row.paidAmount) <= 0 || !(row.status === "paid" || OPEN_INVOICE_STATUSES.includes(row.status))) return {}
  if (balance <= 0) return { status: "paid", paidAt: row.paidAt ?? new Date() }
  return { status: row.status === "overdue" ? "overdue" : "partially_paid", paidAt: null }
}

/**
 * Taking a payment off an invoice: the payment, its registry row and the invoice's totals, inside the caller's
 * transaction under the same invoice lock as recording one. Null — no such payment on this invoice. After commit the
 * caller calls `afterInvoicePaymentRemoved`.
 */
export async function removeInvoicePaymentInTx(tx: Prisma.TransactionClient, orgId: string, invoiceId: string, paymentId: string) {
  await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${invoiceId} AND "organizationId" = ${orgId} FOR UPDATE`
  const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, organizationId: orgId } })
  if (!invoice) return null
  const payment = await tx.invoicePayment.findFirst({ where: { id: paymentId, invoiceId, organizationId: orgId } })
  if (!payment) return null

  await tx.invoicePayment.delete({ where: { id: paymentId } })
  // The registry row written with the payment has no foreign key to it, so
  // nothing takes it out but this. Left behind, it kept the payment listed
  // as received and counted in the registry's totals.
  await tx.paymentRegistryEntry.deleteMany({
    where: { organizationId: orgId, ...(payment.erpDocumentId ? { sourceType: "erp_payment", sourceId: payment.erpDocumentId } : { sourceType: "invoice_payment", sourceId: paymentId }) },
  })
  const newPaidAmount = decimalToNumber(invoice.paidAmount) - decimalToNumber(payment.amount)
  const newBalanceDue = calculateBalance(decimalToNumber(invoice.totalAmount), newPaidAmount)
  const remainsFullyPaid = newBalanceDue <= 0
  const newStatus = remainsFullyPaid ? "paid" : newPaidAmount <= 0 ? "sent" : "partially_paid"

  const updated = await tx.invoice.updateMany({
    where: { id: invoiceId, organizationId: orgId },
    data: {
      paidAmount: Math.max(0, newPaidAmount),
      balanceDue: Math.max(0, newBalanceDue),
      status: newStatus,
      paidAt: remainsFullyPaid ? (invoice.paidAt ?? new Date()) : null,
    },
  })
  if (updated.count !== 1) throw new Error("Invoice changed during payment deletion")
  return { invoice, newBalanceDue }
}

/**
 * Best-effort follow-ups once the payment has committed. Runs under the same
 * tenant scope as the transaction.
 */
export function afterInvoicePaymentRecorded(orgId: string, invoice: InvoiceRow, newBalanceDue: number): void {
  // A fund's share of every customer payment, part or whole (src/lib/finance/fund-rules.ts).
  fundRulesSoon(orgId)
  if (newBalanceDue > 0) return

  // Org-wide (userId: "") so Finance-team members with access see it.
  // Org-wide = in-app only (no per-recipient push target).
  notifyInLanguage({
    organizationId: orgId,
    userId: "",
    type: "success",
    text: invoicePaidNotice({ number: invoice.invoiceNumber }),
    entityType: "invoice",
    entityId: invoice.id,
    kind: "invoice.paid",
  }).catch(() => {})

  // CDP: invoice fully paid → refresh the buyer's profile so totalSpent / LTV
  // reflect it immediately. Keyed by the invoice's contact (company-only
  // invoices are picked up by the hourly cron). Fire-and-forget.
  if (invoice.contactId) {
    refreshProfileForSource(prisma, orgId, "contact", invoice.contactId).catch((e) =>
      console.error("[cdp-hook] invoice-paid profile refresh failed", e),
    )
    // Loyalty auto-earn: invoice fully paid → award purchase points.
    // Opt-in per tenant (settings.loyaltyAutoEarn); no-op if disabled or
    // no active 'purchase' EarnRule. Idempotent on referenceId=invoice.id
    // (a re-fire can't double-award). Fire-and-forget — a loyalty failure
    // must never fail the payment.
    applyAutoEarn(prisma, {
      orgId,
      contactId: invoice.contactId,
      trigger: "purchase",
      orderAmount: decimalToNumber(invoice.totalAmount),
      currency: invoice.currency,
      referenceId: invoice.id,
      reason: `Invoice ${invoice.invoiceNumber} paid`,
      requireAutoEarnEnabled: true,
    }).catch((e) => console.error("[loyalty auto-earn] invoice-paid", e))
    // «После оплаты счёта» of the surveys: asks the client once in 90 days, whichever invoice was paid.
    const payer = invoice.contactId
    import("@/lib/survey-triggers")
      .then(({ triggerSurveysOnInvoicePaid }) => triggerSurveysOnInvoicePaid(orgId, payer))
      .catch((e) => console.error("[survey trigger] invoice-paid", e))
  }
}

/** The same for a payment taken off; `because` ends the reason written with the points: «payment deleted». */
export function afterInvoicePaymentRemoved(
  orgId: string, { invoice, newBalanceDue }: { invoice: Pick<InvoiceRow, "id" | "invoiceNumber">; newBalanceDue: number },
  { actorUserId, because }: { actorUserId?: string | null; because: string },
): void {
  // A fund's share of this payment goes back out (src/lib/finance/fund-rules.ts).
  fundRulesSoon(orgId)
  if (newBalanceDue <= 0) return
  // No longer fully paid: the points earned for the invoice are taken back, never below what the member still has;
  // the tier stays. Nothing earned or already taken back — nothing happens.
  reverseAutoEarn(prisma, {
    orgId,
    referenceId: invoice.id,
    reason: `Reversed: invoice ${invoice.invoiceNumber} no longer fully paid (${because})`,
    actorUserId,
  }).catch((e) => console.error("[loyalty auto-earn] reverse on payment removal", e))
}
