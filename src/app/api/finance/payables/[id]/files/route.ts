/** POST — attach the bill itself, as the supplier sent it: one file a request (src/lib/finance/bill-files.ts). */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { removeBillFiles, storeBillFile } from "@/lib/finance/bill-files"
import { BILL_FILES_MAX, billFileRefusal, billFileType, type BillFileRefusal } from "@/lib/finance/bills"
import { validateUploadBytes } from "@/lib/upload-security"

type RouteContext = { params: Promise<{ id: string }> }
const refused = (code: BillFileRefusal) => NextResponse.json({ error: code, code }, { status: code === "FILE_TOO_BIG" ? 413 : 400 })

export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId, userId }, { params }) => {
  const { id: billId } = await params
  const bill = await prisma.bill.findFirst({ where: { id: billId, organizationId: orgId }, select: { id: true, _count: { select: { files: true } } } })
  if (!bill) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (bill._count.files >= BILL_FILES_MAX) return refused("TOO_MANY_FILES")

  // A body the proxy has cut short is no longer a form.
  const file = (await req.formData().catch(() => null))?.get("file")
  if (!(file instanceof File)) return refused("FILE_TOO_BIG")
  const type = billFileType(file.name)
  const refusal = billFileRefusal(file)
  if (refusal || !type) return refused(refusal ?? "FILE_TYPE")
  const bytes = Buffer.from(await file.arrayBuffer())
  if (validateUploadBytes(type.mimeType, bytes)) return refused("FILE_CONTENT")

  const fileKey = await storeBillFile(orgId, bytes, type.extension)
  try {
    const row = await prisma.billFile.create({
      data: { organizationId: orgId, billId, fileName: file.name.slice(0, 300), fileKey, fileSize: file.size, mimeType: type.mimeType, uploadedBy: userId || null },
      select: { id: true, fileName: true, fileSize: true, mimeType: true },
    })
    return NextResponse.json({ data: row }, { status: 201 })
  } catch (error) {
    // The bill went while the file was on its way.
    await removeBillFiles(orgId, [fileKey])
    throw error
  }
})
