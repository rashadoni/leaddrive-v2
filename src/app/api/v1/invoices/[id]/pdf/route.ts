import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { generateInvoicePdf, invoicePdfFilename } from "@/lib/invoice-pdf"
import { invoiceSettingsWithPictures } from "@/lib/company-marks"

/**
 * The invoice as its customer gets it. `stamp=true` — signed and stamped, as it leaves by e-mail; `format=pdf` — to be
 * saved, without it the browser opens it. Until 2026-12-28 the second was a page of HTML that looked like neither.
 */
export const GET = withRls(async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id, organizationId: orgId },
      include: { items: { orderBy: { sortOrder: "asc" } }, company: true, contact: true },
    })
    if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
    const settings = ((org?.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
    const { searchParams } = new URL(req.url)
    const pdf = generateInvoicePdf({
      invoice: invoice as unknown as Parameters<typeof generateInvoicePdf>[0]["invoice"], orgName: org?.name || "",
      settings: await invoiceSettingsWithPictures(orgId, settings, searchParams.get("stamp") === "true"),
    })
    const place = searchParams.get("format") === "pdf" ? "attachment" : "inline"
    return new NextResponse(Buffer.from(pdf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `${place}; filename="${invoicePdfFilename(invoice.invoiceNumber)}"`, "Cache-Control": "private, no-store" },
    })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
