import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { canSeeProcurementCosts, canWriteProcurement, notFound } from "@/lib/procurement/access"
import { isSealedFile } from "@/lib/procurement/tender/store"
import { fileResponse, openProcurementFile, removeProcurementFiles } from "@/lib/procurement/files"

/** One file of purchasing. What a supplier attached holds their prices: only for those who see prices; their papers — for those who buy. */
type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth("procurement", "read", async (_req, { orgId, role }, { params }: Ctx) => {
  const row = await prisma.procurementFile.findFirst({ where: { id: (await params).id, organizationId: orgId } })
  if (!row || (row.paperId ? !canWriteProcurement(role) : !row.requestId && !canSeeProcurementCosts(role))) return notFound()
  // What came with an envelope of a tender stays closed as long as the envelope does.
  if (row.inviteId && await isSealedFile(orgId, row.inviteId)) return notFound()
  return fileResponse(row, await openProcurementFile(orgId, row.fileName))
})

export const DELETE = withRlsAuth("procurement", "write", async (_req, { orgId, userId }, { params }: Ctx) => {
  // The supplier's own files are theirs: only what the company attached is taken away here.
  const row = await prisma.procurementFile.findFirst({ where: { id: (await params).id, organizationId: orgId, requestId: { not: null } }, select: { id: true, fileName: true, originalName: true, requestId: true } })
  if (!row) return notFound()
  await prisma.procurementFile.delete({ where: { id: row.id } })
  await removeProcurementFiles(orgId, [row.fileName])
  logAudit(orgId, "file_removed", "purchase_request", row.requestId!, row.originalName, { oldValue: { file: row.originalName }, userId })
  return NextResponse.json({ success: true })
})
