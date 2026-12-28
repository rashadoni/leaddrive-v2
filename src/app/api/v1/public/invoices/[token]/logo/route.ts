/**
 * The seller's logo on the page a customer opens from the link of an invoice. The token is the whole credential, as for the
 * page beside it (`../route.ts`); nothing of the company is given but this picture.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { readCompanyMark } from "@/lib/company-marks"
import { findInvoiceByViewToken } from "@/lib/payments/kapitalbank/invoice-checkout"

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const found = await findInvoiceByViewToken(token)
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const image = await runWithTenant(found.orgId, async () => {
    const org = await prisma.organization.findUnique({ where: { id: found.orgId }, select: { settings: true } })
    return readCompanyMark(found.orgId, ((org?.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}, "logo")
  }).catch((error: unknown) => {
    console.error("[public/invoices] logo unreadable", error instanceof Error ? error.name : typeof error)
    return null
  })
  if (!image) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return new NextResponse(new Uint8Array(image.bytes), {
    headers: { "Content-Type": image.type === "png" ? "image/png" : "image/jpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
  })
}
