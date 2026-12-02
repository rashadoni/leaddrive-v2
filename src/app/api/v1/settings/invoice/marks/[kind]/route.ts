import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { COMPANY_MARKS, readCompanyMark, type CompanyMark } from "@/lib/company-marks"

/**
 * The stamp or a signature as the settings page shows it (src/lib/company-marks.ts). Only those who may change
 * the settings open it: everyone else meets the stamp only on a PDF the company sends.
 */
export const GET = withRlsAuth("settings", "write", async (_req, auth, { params }: { params: Promise<{ kind: string }> }) => {
  const { kind } = await params
  if (!(COMPANY_MARKS as readonly string[]).includes(kind)) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const org = await prisma.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } })
  const invoice = (((org?.settings ?? {}) as Record<string, unknown>).invoice ?? {}) as Record<string, unknown>
  const image = await readCompanyMark(auth.orgId, invoice, kind as CompanyMark)
  if (!image) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return new NextResponse(new Uint8Array(image.bytes), {
    headers: {
      "Content-Type": image.type === "png" ? "image/png" : "image/jpeg",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
})
