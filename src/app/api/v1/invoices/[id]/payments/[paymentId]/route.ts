import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { heldByBooks } from "@/lib/invoices/books-link"
import { afterInvoicePaymentRemoved, removeInvoicePaymentInTx } from "@/lib/invoices/record-invoice-payment"
import { withRlsAuth } from "@/lib/with-rls"

export const DELETE = withRlsAuth("invoices", "delete", async (_req, authResult, { params }: { params: Promise<{ id: string; paymentId: string }> }) => {
  const orgId = authResult.orgId
  const { id, paymentId } = await params

  try {
    // Recorded by a payment of the accounting, or taken into it: it is taken back in that document (ERP card 036).
    const held = await heldByBooks(orgId, id, paymentId)
    if (held) return NextResponse.json({ error: "This payment is taken back in the accounting", ...held }, { status: 409 })
    const outcome = await prisma.$transaction((tx) => removeInvoicePaymentInTx(tx, orgId, id, paymentId))

    if (!outcome) return NextResponse.json({ error: "Payment not found" }, { status: 404 })
    afterInvoicePaymentRemoved(orgId, outcome, { actorUserId: authResult.userId, because: "payment deleted" })

    return NextResponse.json({ success: true })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
