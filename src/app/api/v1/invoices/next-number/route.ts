import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { generateInvoiceNumber } from "@/lib/invoice-number"
import { invoiceDefaults } from "@/lib/invoices/defaults"
import { loadFormOffer, sellerOf } from "@/lib/invoices/screen-data"
import { prisma } from "@/lib/prisma"

/** What the form of a new invoice opens with: its number, the terms and the VAT rate the company set, its requisites, its last customers. */
export const GET = withRls(async (_req, { orgId }) => {
  try {
    const number = await generateInvoiceNumber(orgId)
    const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
    const { paymentTerms, taxRate, includeVat } = invoiceDefaults(org?.settings)
    return NextResponse.json({ success: true, data: { number, paymentTerms, taxRate, includeVat, seller: sellerOf(org?.name, org?.settings, orgId), ...(await loadFormOffer(orgId)) } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
