/** A receipt or an offer of a request, to those who see the request. */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { readRequestFile } from "@/lib/requests/files"
import { visibleRequests } from "@/lib/requests/view"
import { requestReader } from "@/lib/requests/server"

export const GET = withRlsAuth("requests", "read", async (_req, auth, { params }: { params: Promise<{ id: string; fileId: string }> }) => {
  const { id, fileId } = await params
  const missing = () => NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  const file = await prisma.approvalFile.findFirst({
    where: { id: fileId, requestId: id, organizationId: auth.orgId, request: await visibleRequests(requestReader(auth), new Date()) },
    select: { fileName: true, fileKey: true, mimeType: true },
  })
  if (!file) return missing()
  try {
    const bytes = await readRequestFile(auth.orgId, file.fileKey)
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(bytes.length),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    console.error("[requests file]", error instanceof Error ? error.name : typeof error)
    return missing()
  }
})
