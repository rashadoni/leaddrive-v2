import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { generateInvoiceHtml } from "@/lib/invoice-html"
import { generateInvoicePdf, invoicePdfFilename } from "@/lib/invoice-pdf"
import { invoiceSettingsWithStamp } from "@/lib/company-marks"

/** The invoice as its customer gets it: a page (the preview, `format=html` or none) or, with `format=pdf`, the file. */
export const GET = withRls(async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id, organizationId: orgId },
      include: {
        items: { orderBy: { sortOrder: "asc" } },
        company: true,
        contact: true,
      },
    })
    if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { name: true, settings: true },
    })

    const settings = (org?.settings as Record<string, unknown>) || {}
    const invoiceSettings = (settings.invoice as Record<string, unknown>) || {}

    const { searchParams } = new URL(req.url)
    const format = searchParams.get("format")
    const withStamp = searchParams.get("stamp") === "true"

    if (format === "pdf") {
      const pdf = generateInvoicePdf({
        invoice: invoice as unknown as Parameters<typeof generateInvoicePdf>[0]["invoice"], orgName: org?.name || "",
        settings: withStamp ? await invoiceSettingsWithStamp(orgId, invoiceSettings) : invoiceSettings,
      })
      return new NextResponse(Buffer.from(pdf), {
        headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${invoicePdfFilename(invoice.invoiceNumber)}"`, "Cache-Control": "private, no-store" },
      })
    }

    const html = generateInvoiceHtml(invoice, org?.name || "", withStamp ? await invoiceSettingsWithStamp(orgId, invoiceSettings) : invoiceSettings, withStamp)

    if (format === "html") {
      return new NextResponse(html, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      })
    }

    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `inline; filename="invoice-${invoice.invoiceNumber}.html"`,
      },
    })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
