import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { invoiceInBooks } from "@/lib/erp/crm-invoice-store"
import { afterInvoicePaymentRemoved, removeInvoicePaymentInTx } from "@/lib/invoices/record-invoice-payment"
import { withRlsAuth } from "@/lib/with-rls"

export const DELETE = withRlsAuth("invoices", "delete", async (_req, authResult, { params }: { params: Promise<{ id: string; paymentId: string }> }) => {
  const orgId = authResult.orgId
  const { id, paymentId } = await params

  try {
    // Recorded by a payment of the accounting, or taken into it: it is taken back in that document (ERP card 036).
    const held = await prisma.invoicePayment.findFirst({ where: { id: paymentId, invoiceId: id, organizationId: orgId }, select: { erpDocumentId: true } })
    if (held?.erpDocumentId) {
      const document = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id: held.erpDocumentId }, select: { id: true, kind: true, number: true } })
      return NextResponse.json({ error: "This payment is a document of the accounting", code: "PAYMENT_IN_BOOKS", document }, { status: 409 })
    }
    const books = await invoiceInBooks(orgId, id)
    if (books) return NextResponse.json({ error: "This invoice is paid in the accounting", code: "INVOICE_IN_BOOKS", saleId: books.saleId }, { status: 409 })
    const outcome = await prisma.$transaction((tx) => removeInvoicePaymentInTx(tx, orgId, id, paymentId))

    if (!outcome) return NextResponse.json({ error: "Payment not found" }, { status: 404 })
    afterInvoicePaymentRemoved(orgId, outcome, { actorUserId: authResult.userId, because: "payment deleted" })

    return NextResponse.json({ success: true })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
