import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { contentDispositionAttachment } from "@/lib/export/tabular"
import { notFound } from "@/lib/procurement/access"
import { reportLang } from "@/lib/procurement/report-files"
import { tenderProtocol } from "@/lib/procurement/tender/protocol"
import { readTender } from "@/lib/procurement/tender/store"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"

/** The file of a tender as a PDF. Before the opening it holds no price either. */
export const GET = withRlsAuth("procurement-costs", "read", async (req, { orgId, userId }, { params }: { params: Promise<{ id: string }> }) => {
  const [card, organization] = await Promise.all([readTender(orgId, (await params).id, { userId, sums: true, send: false }), prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })])
  if (!card) return notFound()
  const pdf = tenderProtocol(card, reportLang(req.nextUrl.searchParams.get("lang")), organization?.name ?? "", organizationTimezone(organization?.settings) ?? "Asia/Baku")
  return new NextResponse(Buffer.from(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDispositionAttachment(`${card.number}.pdf`), "Cache-Control": "private, no-store" } })
})
