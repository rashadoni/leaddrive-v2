import type { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { organizationHasModule } from "@/lib/org-module-check"
import { invoiceInBooks } from "@/lib/invoices/books-link"
import { removeAnswerFiles } from "@/lib/invoices/answer-files"
import { loadCardExtras } from "@/lib/invoices/screen-data"
import { stateAfterNewSum } from "@/lib/invoices/record-invoice-payment"
import { calculateItemTotal, calculateInvoiceTotals, calculateBalance } from "@/lib/invoice-calculations"
import { normalPaymentTerms } from "@/lib/invoices/payment-terms"
import { decimalToNumber, normalizeInvoiceRow, normalizeInvoiceItemRow, normalizeInvoicePaymentRow } from "@/lib/prisma-decimal"
import {
  invoiceDiscountError,
  nonNegativeFinancialAmountSchema,
  normalizeTaxRate,
  taxRateSchema,
} from "@/lib/validation/numeric"

const itemSchema = z.object({
  id: z.string().optional(),
  productId: z.string().optional().nullable(),
  name: z.string().min(1),
  description: z.string().optional().nullable(),
  quantity: z.number().min(0.01).default(1),
  unitPrice: z.number().min(0).default(0),
  discount: z.number().min(0).max(100).default(0),
  taxRate: taxRateSchema.optional().nullable(),
  sortOrder: z.number().int().default(0),
  /** The invoice's own columns of the row («Layihə», «Ö/V»…): a correction that does not send them would erase them. */
  customFields: z.record(z.string(), z.string()).optional().nullable(),
})

const updateSchema = z.object({
  title: z.string().optional(),
  companyId: z.string().optional().nullable(),
  contactId: z.string().optional().nullable(),
  dealId: z.string().optional().nullable(),
  contractId: z.string().optional().nullable(),
  status: z.string().optional(),
  currency: z.string().optional(),
  discountType: z.enum(["percentage", "fixed"]).optional(),
  // Was `min(0).max(100)` for both. That capped a FIXED discount at 100, so a
  // legitimate 500-unit discount was rejected outright; and it let taxRate reach
  // 100, which this codebase reads as a multiplier (0.18 = 18%), i.e. a 10 000%
  // tax that inflates the total by 101x. The type-dependent discount rule moves
  // to invoiceDiscountError, applied on the EFFECTIVE values below.
  discountValue: nonNegativeFinancialAmountSchema.optional(),
  taxRate: taxRateSchema.optional(),
  includeVat: z.boolean().optional(),
  voen: z.string().optional().nullable(),
  sellerVoen: z.string().optional().nullable(),
  issueDate: z.string().optional(),
  dueDate: z.string().optional().nullable(),
  paymentTerms: z.string().transform(normalPaymentTerms).optional(),
  paymentTermsDays: z.number().optional().nullable(),
  recipientEmail: z.string().optional().nullable(),
  recipientName: z.string().optional().nullable(),
  billingAddress: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  termsAndConditions: z.string().optional().nullable(),
  footerNote: z.string().optional().nullable(),
  signerName: z.string().optional().nullable(),
  signerTitle: z.string().optional().nullable(),
  contractNumber: z.string().optional().nullable(),
  contractDate: z.string().optional().nullable(),
  documentLanguage: z.string().optional(),
  /** The company's own columns of the rows: their cells come with the items. */
  customColumns: z.array(z.object({ key: z.string().min(1).max(64), label: z.string().trim().min(1).max(80) })).max(12).optional(),
  items: z.array(itemSchema).optional(),
})

export const GET = withRls(async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id, organizationId: orgId },
      include: {
        items: { orderBy: { sortOrder: "asc" } },
        payments: { where: { organizationId: orgId }, orderBy: { paymentDate: "desc" } },
        company: { select: { id: true, name: true, address: true, email: true, phone: true } },
        contact: { select: { id: true, fullName: true, email: true, phone: true } },
        deal: { select: { id: true, name: true } },
        contract: { select: { id: true, title: true, contractNumber: true } },
      },
    })

    if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const normalized = normalizeInvoiceRow(invoice)
    return NextResponse.json({
      success: true,
      data: {
        ...normalized,
        items: invoice.items.map(normalizeInvoiceItemRow),
        payments: invoice.payments.map(normalizeInvoicePaymentRow),
        ...(await loadCardExtras(orgId, invoice)),
      },
    })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

class InvoiceGone extends Error {}

export const PUT = withRls(async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  const body = await req.json()
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }

  try {
    const existing = await prisma.invoice.findFirst({
      where: { id, organizationId: orgId },
      include: { payments: { where: { organizationId: orgId } } },
    })
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })

    // Prevent modifying paid invoices (only status change allowed) — except where the goods of invoices are shipped
    // from «Склад»: there an invoice paid and shipped is edited whole, as in 1C (ERP card 016, rule CH-07).
    if (existing.status === "paid" && parsed.data.status !== "paid" && !(await organizationHasModule(orgId, "warehouse"))) {
      return NextResponse.json({ error: "Cannot modify a paid invoice" }, { status: 400 })
    }

    const d = parsed.data
    // «Изменить статус» is for an invoice no «Реализация» names: the state of the others is counted from the payments (ERP card 036, rule CH-05).
    if (d.status !== undefined && d.status !== existing.status) {
      const books = await invoiceInBooks(orgId, id)
      if (books) return NextResponse.json({ error: "The state of this invoice is counted from its payments in the accounting", code: "INVOICE_IN_BOOKS", saleId: books.saleId }, { status: 409 })
    }
    const { items, issueDate, dueDate, ...rest } = d

    // Effective values, resolved BEFORE anything is written. These three fields
    // reach the row through `...rest` whether or not `items` is present, so a
    // check that lives inside `if (items)` is simply skipped by a PUT that omits
    // them — the row then stores a discount that its own totals do not describe.
    const discountType = (d.discountType || existing.discountType) as "percentage" | "fixed"
    // decimalToNumber, as for paidAmount below: existing.discountValue is a
    // Prisma Decimal, and invoiceDiscountError's Number.isFinite() is false for
    // one, so an omitted discountValue would otherwise 400 every PUT.
    const discountValue = d.discountValue ?? decimalToNumber(existing.discountValue)
    // Normalized, not just validated: 43 live invoices store taxRate as 18
    // rather than 0.18, and recomputing one of those raw bills it at 1800%.
    const taxRate = normalizeTaxRate(d.taxRate ?? existing.taxRate)
    const includeVat = d.includeVat ?? existing.includeVat

    // The money the discount is measured against. Needed for the subtotal check,
    // and it is the current row's subtotal when the request sends no new items.
    const effectiveSubtotal = items
      ? items.reduce((sum, item) => sum + calculateItemTotal(item), 0)
      : decimalToNumber(existing.subtotal)

    const discountProblem = invoiceDiscountError(discountType, discountValue, effectiveSubtotal)
    if (discountProblem) {
      return NextResponse.json({ error: discountProblem }, { status: 400 })
    }

    const updateData: Record<string, unknown> = { ...rest }
    // A change to any of the three re-prices the invoice, so the stored totals
    // must be recomputed even when the caller sent no items — otherwise the row
    // keeps totals describing the previous discount.
    const repricing =
      d.discountType !== undefined || d.discountValue !== undefined ||
      d.taxRate !== undefined || d.includeVat !== undefined
    if (issueDate) updateData.issueDate = new Date(issueDate)
    if (dueDate !== undefined) updateData.dueDate = dueDate ? new Date(dueDate) : null

    // Marked as sent by hand (paper, WhatsApp): the day it left is today, as a letter's would be.
    if (d.status === "sent" && existing.status === "draft" && !existing.sentAt) updateData.sentAt = new Date()

    // The rows and the totals are one fact: a failure between them used to leave an invoice without its rows.
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      if (items || repricing) {
        // What is paid is read under the lock every payment takes: one recorded while this form was being saved stays counted.
        const [held] = await tx.$queryRaw<{ paidAmount: Prisma.Decimal; status: string; paidAt: Date | null }[]>`
          SELECT "paidAmount", "status", "paidAt" FROM "invoices" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
        if (!held) throw new InvoiceGone()
        if (items) {
          await tx.invoiceItem.deleteMany({ where: { invoiceId: id } })
          await tx.invoiceItem.createMany({
            data: items.map((item, idx) => ({
              invoiceId: id,
              productId: item.productId || undefined,
              name: item.name,
              description: item.description,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              discount: item.discount,
              taxRate: item.taxRate,
              total: calculateItemTotal(item),
              sortOrder: item.sortOrder || idx,
              customFields: item.customFields ?? undefined,
            })),
          })
        }

        // Reprice against the items that will actually be stored: the request's,
        // or the ones already on the row when this is a discount-only change.
        const pricedItems = items ?? (await tx.invoiceItem.findMany({
          where: { invoiceId: id },
          select: { quantity: true, unitPrice: true, discount: true, taxRate: true },
        })).map((it: { quantity: unknown; unitPrice: unknown; discount: unknown; taxRate: number | null }) => ({
          quantity: decimalToNumber(it.quantity),
          unitPrice: decimalToNumber(it.unitPrice),
          discount: decimalToNumber(it.discount),
          taxRate: it.taxRate,
        }))

        const totals = calculateInvoiceTotals(pricedItems, discountType, discountValue, taxRate, includeVat)
        // Persist the normalized rate so the row stops disagreeing with its own
        // taxAmount, rather than leaving 18 in place to be re-read next time.
        updateData.taxRate = taxRate
        updateData.subtotal = totals.subtotal
        updateData.discountAmount = totals.discountAmount
        updateData.taxAmount = totals.taxAmount
        updateData.totalAmount = totals.totalAmount
        const balance = calculateBalance(totals.totalAmount, decimalToNumber(held.paidAmount))
        updateData.balanceDue = Math.max(0, balance)
        // A new sum is paid whole or in part by the money already in: the state follows it, unless the person names one.
        if (d.status === undefined || d.status === existing.status) Object.assign(updateData, stateAfterNewSum(held, balance))
      }

      await tx.invoice.updateMany({
        where: { id, organizationId: orgId },
        data: updateData,
      })
    })
    const invoice = await prisma.invoice.findFirst({
      where: { id, organizationId: orgId },
      include: {
        items: { orderBy: { sortOrder: "asc" } },
        company: { select: { id: true, name: true } },
      },
    })

    const normalizedPut = normalizeInvoiceRow(invoice!)
    return NextResponse.json({
      success: true,
      data: {
        ...normalizedPut,
        items: invoice!.items.map(normalizeInvoiceItemRow),
      },
    })
  } catch (e) {
    if (e instanceof InvoiceGone) return NextResponse.json({ error: "Not found" }, { status: 404 })
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRls(async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    // The rows go with the invoice, the sealed files do not go by themselves.
    const files: { fileKey: string | null }[] = await prisma.invoiceAnswer.findMany({ where: { invoiceId: id, organizationId: orgId, fileKey: { not: null } }, select: { fileKey: true } })
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const gone: { contractId: string | null; billingMonth: string | null } | null = await tx.invoice.findFirst({
        where: { id, organizationId: orgId },
        select: { contractId: true, billingMonth: true },
      })
      // The invoice goes first: deleting it waits for a payment that is being
      // recorded on it right now, so the registry rows removed below include
      // that payment's.
      await tx.invoice.deleteMany({ where: { id, organizationId: orgId } })
      // A contract's monthly invoice gives its month back: «Выставить счёт» may invoice it again, the finance job
      // does not (owner 2026-12-07; src/lib/clm/contract-billing.ts `contractMonthTaken`).
      if (gone?.contractId && gone.billingMonth) {
        await tx.$executeRaw`UPDATE "contracts" SET "releasedBillingMonths" = array_append("releasedBillingMonths", ${gone.billingMonth}) WHERE id = ${gone.contractId} AND "organizationId" = ${orgId} AND NOT (${gone.billingMonth} = ANY("releasedBillingMonths"))`
      }
      // The database deletes the invoice's payments with it. Their registry
      // rows have no foreign key and would stay, still counted as money received.
      await tx.paymentRegistryEntry.deleteMany({
        where: { organizationId: orgId, sourceType: { in: ["invoice_payment", "erp_payment"] }, invoiceId: id },
      })
    })
    await removeAnswerFiles(orgId, files.flatMap((file) => file.fileKey ?? []))
    return NextResponse.json({ success: true })
  } catch (e) {
    // A posted «Реализация» names this invoice: the database keeps it (ERP card 016).
    if (String((e as { message?: string })?.message ?? "").includes("ERP_INVOICE_IN_POSTED_SALE")) {
      return NextResponse.json({ error: "The invoice has a posted sale", code: "INVOICE_IN_POSTED_SALE" }, { status: 409 })
    }
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
