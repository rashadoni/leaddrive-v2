/**
 * «PDF yüklə» of the invoice a customer opens from its link: the same file its letter carries. The token is the whole
 * credential, as for the page beside it (`../route.ts`).
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { invoiceSettingsWithPictures } from "@/lib/company-marks"
import { generateInvoicePdf, invoicePdfFilename } from "@/lib/invoice-pdf"
import { SHEET_LANGUAGES } from "@/lib/invoices/sheet-words"
import { findInvoiceByViewToken } from "@/lib/payments/kapitalbank/invoice-checkout"

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const found = await findInvoiceByViewToken(token)
  // The page has AZ · RU · EN: the file is in the language it is read in there. Without it — in the invoice's own.
  const asked = req.nextUrl.searchParams.get("lang")
  const language = (SHEET_LANGUAGES as readonly (string | null)[]).includes(asked) ? asked : null
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 })

  try {
    const file = await runWithTenant(found.orgId, async () => {
      const invoice = await prisma.invoice.findFirst({
        where: { id: found.invoiceId, organizationId: found.orgId },
        include: { items: { orderBy: { sortOrder: "asc" } }, company: true, contact: true },
      })
      if (!invoice) return null
      const org = await prisma.organization.findUnique({ where: { id: found.orgId }, select: { name: true, settings: true } })
      const own = ((org?.settings as Record<string, unknown> | null)?.invoice as Record<string, unknown> | undefined) ?? {}
      const bytes = generateInvoicePdf({
        invoice: { ...invoice, ...(language ? { documentLanguage: language } : {}) } as unknown as Parameters<typeof generateInvoicePdf>[0]["invoice"], orgName: org?.name || "", settings: await invoiceSettingsWithPictures(found.orgId, own, true),
      })
      return { bytes, name: invoicePdfFilename(invoice.invoiceNumber) }
    })
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return new NextResponse(Buffer.from(file.bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${file.name}"`, "Cache-Control": "private, no-store" },
    })
  } catch (e) {
    console.error("[public/invoices] pdf failed", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
