import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { removeInvoicePaymentInTx } from "@/lib/invoices/record-invoice-payment"
import { withRlsAuth } from "@/lib/with-rls"
import { reverseAutoEarn } from "@/lib/loyalty"
import { fundRulesSoon } from "@/lib/finance/fund-rules"

export const DELETE = withRlsAuth("invoices", "delete", async (_req, authResult, { params }: { params: Promise<{ id: string; paymentId: string }> }) => {
  const orgId = authResult.orgId
  const { id, paymentId } = await params

  try {
    const outcome = await prisma.$transaction((tx) => removeInvoicePaymentInTx(tx, orgId, id, paymentId))

    if (!outcome) return NextResponse.json({ error: "Payment not found" }, { status: 404 })
    const { invoice, newBalanceDue } = outcome
    // A fund's share of this payment goes back out (src/lib/finance/fund-rules.ts).
    fundRulesSoon(orgId)

    // Loyalty: if the invoice is no longer fully paid, the purchase no longer
    // stands → claw back the auto-earned redeemable points (fire-and-forget,
    // same RLS-context pattern as the earn hook; no-ops if nothing was earned
    // or already reversed; tier/lifetime are NOT reduced — system invariant).
    if (newBalanceDue > 0) {
      reverseAutoEarn(prisma, {
        orgId,
        referenceId: id,
        reason: `Reversed: invoice ${invoice.invoiceNumber ?? id} no longer fully paid (payment deleted)`,
        actorUserId: authResult.userId,
      }).catch((e) => console.error("[loyalty auto-earn] reverse on payment-delete", e))
    }

    return NextResponse.json({ success: true })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
