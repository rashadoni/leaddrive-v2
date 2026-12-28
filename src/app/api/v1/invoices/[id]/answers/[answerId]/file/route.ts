/** GET — the payment order a customer attached to «we have paid»: to those who read invoices. */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { openAnswerFile } from "@/lib/invoices/answer-files"

type RouteContext = { params: Promise<{ id: string; answerId: string }> }
const missing = () => NextResponse.json({ error: "Not found" }, { status: 404 })

export const GET = withRlsAuth<RouteContext>("invoices", "read", async (_req, { orgId }, { params }) => {
  const { id, answerId } = await params
  const file: { fileName: string | null; fileKey: string | null; fileType: string | null } | null = await prisma.invoiceAnswer.findFirst({ where: { id: answerId, invoiceId: id, organizationId: orgId }, select: { fileName: true, fileKey: true, fileType: true } })
  if (!file?.fileKey || !file.fileName || !file.fileType) return missing()
  try {
    const bytes = await openAnswerFile(orgId, file.fileKey)
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": file.fileType, "Content-Length": String(bytes.length), "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        // A stranger sent it: nothing in it runs.
        "Content-Security-Policy": "default-src 'none'; sandbox", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    console.error("[invoice answer file]", error instanceof Error ? error.name : typeof error)
    return missing()
  }
})
