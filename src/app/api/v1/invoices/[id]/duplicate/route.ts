import { NextResponse } from "next/server"
import { planForNewInvoice } from "@/lib/invoices/reminder-default"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { generateInvoiceNumber } from "@/lib/invoice-number"
import { calculateDueDate } from "@/lib/invoice-calculations"
import crypto from "crypto"
import { normalizeInvoiceRow, normalizeInvoiceItemRow } from "@/lib/prisma-decimal"

export const POST = withRls(async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const original = await prisma.invoice.findFirst({
      where: { id, organizationId: orgId },
      include: { items: true },
    })
    if (!original) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const invoiceNumber = await generateInvoiceNumber(orgId)
    const issueDate = new Date()

    const invoice = await prisma.invoice.create({
      data: {
        reminderPlan: await planForNewInvoice(original.organizationId),
        organizationId: original.organizationId,
        invoiceNumber,
        title: original.title,
        status: "draft",
        dealId: original.dealId,
        companyId: original.companyId,
        contactId: original.contactId,
        contractId: original.contractId,
        offerId: original.offerId,
        currency: original.currency,
        discountType: original.discountType,
        discountValue: original.discountValue,
        discountAmount: original.discountAmount,
        taxRate: original.taxRate,
        taxAmount: original.taxAmount,
        subtotal: original.subtotal,
        totalAmount: original.totalAmount,
        paidAmount: 0,
        balanceDue: original.totalAmount,
        includeVat: original.includeVat,
        voen: original.voen,
        sellerVoen: original.sellerVoen,
        issueDate,
        // A copy is a new invoice: its day to pay counts from today, by the terms of the one it is made from.
        dueDate: calculateDueDate(issueDate, original.paymentTerms, original.paymentTermsDays),
        paymentTerms: original.paymentTerms,
        paymentTermsDays: original.paymentTermsDays,
        recipientEmail: original.recipientEmail,
        recipientName: original.recipientName,
        billingAddress: original.billingAddress,
        notes: original.notes,
        termsAndConditions: original.termsAndConditions,
        footerNote: original.footerNote,
        signerName: original.signerName,
        signerTitle: original.signerTitle,
        contractNumber: original.contractNumber,
        contractDate: original.contractDate,
        documentLanguage: original.documentLanguage,
        customColumns: original.customColumns ?? undefined,
        viewToken: crypto.randomUUID(),
        items: {
          create: original.items.map((oi: any) => ({
            productId: oi.productId || undefined,
            name: oi.name,
            description: oi.description,
            quantity: oi.quantity,
            unitPrice: oi.unitPrice,
            discount: oi.discount,
            taxRate: oi.taxRate,
            total: oi.total,
            sortOrder: oi.sortOrder,
            customFields: oi.customFields ?? undefined,
          })),
        },
      },
      include: { items: true },
    })

    return NextResponse.json({
      success: true,
      data: {
        ...normalizeInvoiceRow(invoice),
        items: invoice.items.map(normalizeInvoiceItemRow),
      },
    }, { status: 201 })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
