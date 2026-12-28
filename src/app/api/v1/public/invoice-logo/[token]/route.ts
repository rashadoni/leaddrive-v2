/** The company's logo in a letter with an invoice and on the customer's page (src/lib/invoices/logo-link.ts). */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { readCompanyMark } from "@/lib/company-marks"
import { organizationOfLogo } from "@/lib/invoices/logo-link"

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const orgId = organizationOfLogo((await params).token)
  if (!orgId) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const image = await runWithTenant(orgId, async () => {
    const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    return readCompanyMark(orgId, ((org?.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}, "logo")
  }).catch((error: unknown) => {
    console.error("[public/invoice-logo] unreadable", error instanceof Error ? error.name : typeof error)
    return null
  })
  if (!image) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return new NextResponse(new Uint8Array(image.bytes), {
    headers: { "Content-Type": image.type === "png" ? "image/png" : "image/jpeg", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" },
  })
}
