/**
 * The invoice a customer opens from its link (`/portal/invoice/<viewToken>`):
 * what is owed and whether it can be paid by card here. The token is the
 * whole credential; the page shows what the e-mailed invoice already shows.
 */
import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { publicInvoiceView } from "@/lib/invoices/public-view"
import { findInvoiceByViewToken } from "@/lib/payments/kapitalbank/invoice-checkout"

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const found = await findInvoiceByViewToken(token)
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 })

  try {
    // Somebody of the CRM looking at the page is not the customer who opened it.
    const staff = await auth().then((session) => !!session?.user, () => false)
    const view = await runWithTenant(found.orgId, async () => {
      // «Müştəri açıb» of «Счета»: the first time only, and only of an invoice that was sent. Until 2026-12-27 nothing wrote it.
      if (!staff) await prisma.invoice.updateMany({ where: { id: found.invoiceId, organizationId: found.orgId, viewedAt: null, status: { not: "draft" } }, data: { viewedAt: new Date() } }).catch((error: unknown) => console.error("[public/invoices] the opening was not kept", error instanceof Error ? error.name : typeof error))
      return publicInvoiceView(found.orgId, found.invoiceId)
    })
    if (!view) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json({ success: true, data: view }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    console.error("[public/invoices] view failed", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
