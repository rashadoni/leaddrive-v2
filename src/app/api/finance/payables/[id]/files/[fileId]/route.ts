/** One file of a supplier's bill: to those who read «Finance», and removed by those who may delete there. */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { readBillFile, removeBillFiles } from "@/lib/finance/bill-files"

type RouteContext = { params: Promise<{ id: string; fileId: string }> }
const missing = () => NextResponse.json({ error: "Not found" }, { status: 404 })

export const GET = withRlsAuth<RouteContext>("finance", "read", async (_req, { orgId }, { params }) => {
  const { id: billId, fileId } = await params
  const file = await prisma.billFile.findFirst({ where: { id: fileId, billId, organizationId: orgId }, select: { fileName: true, fileKey: true, mimeType: true } })
  if (!file) return missing()
  try {
    const bytes = await readBillFile(orgId, file.fileKey)
    // A browser draws a PDF and a picture; a Word or an Excel file is saved.
    const inline = file.mimeType === "application/pdf" || file.mimeType.startsWith("image/")
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(bytes.length),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    console.error("[bill file]", error instanceof Error ? error.name : typeof error)
    return missing()
  }
})

export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, { orgId }, { params }) => {
  const { id: billId, fileId } = await params
  const where = { id: fileId, billId, organizationId: orgId }
  const file = await prisma.billFile.findFirst({ where, select: { fileKey: true } })
  if (!file) return missing()
  await prisma.billFile.deleteMany({ where })
  await removeBillFiles(orgId, [file.fileKey])
  return NextResponse.json({ data: { success: true } })
})
