/** A request as a PDF, to those who see it: what was asked and who decided. `?lang=` — the reader's screen. */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { requestPdf } from "@/lib/requests/pdf"
import { loadRequest } from "@/lib/requests/view"
import { requestReader } from "@/lib/requests/server"

export const GET = withRlsAuth("requests", "read", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const request = await loadRequest(requestReader(auth), (await params).id)
  if (!request) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  const organization = await prisma.organization.findUnique({ where: { id: auth.orgId }, select: { name: true, settings: true } })
  const asked = new URL(req.url).searchParams.get("lang")
  const locale = asked === "az" || asked === "ru" || asked === "en" ? asked : organizationLocale(organization?.settings)
  const bytes = requestPdf({ request, organizationName: organization?.name ?? "", locale, timeZone: organizationTimezone(organization?.settings) ?? "Asia/Baku" })
  return new NextResponse(Buffer.from(bytes), { headers: pdfResponseHeaders(`sorgu-${request.number}.pdf`, false) })
})
