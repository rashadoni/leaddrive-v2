import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { checkRateLimit } from "@/lib/rate-limit"
import { withRlsAuth } from "@/lib/with-rls"
import { conflict, notFound } from "@/lib/procurement/access"
import { readIncomingFile, removeProcurementFiles, storeProcurementFile } from "@/lib/procurement/files"
import { MAX_FILES } from "@/lib/procurement/inquiry/rules"

/** A drawing or a specification of what is bought: every asked supplier sees it on their page. */
type Ctx = { params: Promise<{ id: string }> }

export const POST = withRlsAuth("procurement", "write", async (req, { orgId, userId }, { params }: Ctx) => {
  const { id } = await params
  if (!checkRateLimit(`procurement-file:${userId}`, { maxRequests: 30, windowMs: 60_000 })) return NextResponse.json({ error: "Too many", code: "SLOW" }, { status: 429 })
  const request = await prisma.purchaseRequest.findFirst({ where: { id, organizationId: orgId }, select: { id: true, title: true } })
  if (!request) return notFound()
  const form = await req.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: "Too large", code: "FILE_SIZE" }, { status: 413 })
  const file = await readIncomingFile(form.get("file"))
  if (typeof file === "string") return NextResponse.json({ error: file, code: file }, { status: file === "FILE_SIZE" ? 413 : 400 })
  const fileName = await storeProcurementFile(orgId, file)
  let row: { id: string; originalName: string; fileSize: number } | null
  try {
    row = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT "id" FROM "purchase_requests" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
      if (await tx.procurementFile.count({ where: { requestId: id, organizationId: orgId } }) >= MAX_FILES) return null
      return tx.procurementFile.create({ data: { organizationId: orgId, requestId: id, fileName, originalName: file.name, fileSize: file.bytes.length, mimeType: file.mimeType, uploadedById: userId }, select: { id: true, originalName: true, fileSize: true } })
    })
  } catch (error) {
    await removeProcurementFiles(orgId, [fileName])
    throw error
  }
  if (!row) { await removeProcurementFiles(orgId, [fileName]); return conflict("Too many files", "TOO_MANY") }
  logAudit(orgId, "file_added", "purchase_request", id, request.title, { newValue: { file: row.originalName }, userId })
  return NextResponse.json({ success: true, data: { id: row.id, name: row.originalName, size: row.fileSize } }, { status: 201 })
})
