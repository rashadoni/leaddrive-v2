import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { readCompanyMark } from "@/lib/company-marks"

/** The company's logo as the sheet of an invoice shows it: for everyone who sees invoices (src/lib/company-marks.ts). */
export const GET = withRls(async (_req, { orgId }) => {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const invoice = ((org?.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  const image = await readCompanyMark(orgId, invoice, "logo")
  if (!image) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return new NextResponse(new Uint8Array(image.bytes), {
    // The address changes with the picture (`?v=`), so a browser may keep it.
    headers: { "Content-Type": image.type === "png" ? "image/png" : "image/jpeg", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
  })
})
