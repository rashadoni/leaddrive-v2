/** POST — a new draft from a template: the same PDF, its places, its colleagues. The other side is named on the draft's page. */
import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { readSignFile, removeSignFile, SignFileError, storeSignFile } from "@/lib/sign-docs/files"

export const POST = withRlsAuth("signatures", "write", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { orgId, userId } = auth
  let key: string | null = null
  try {
    const template = await prisma.signTemplate.findFirst({ where: { id: (await params).id, organizationId: orgId } })
    if (!template) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const stored = await storeSignFile(orgId, await readSignFile(orgId, template.fileKey, template.fileHash))
    key = stored.key
    const document = await prisma.signDocument.create({
      data: {
        organizationId: orgId, title: template.title, fileName: template.fileName, fileKey: stored.key, fileHash: stored.hash, fileSize: template.fileSize, createdBy: userId ?? null,
        pages: template.pages as Prisma.InputJsonValue, places: template.places as Prisma.InputJsonValue, draft: template.draft as Prisma.InputJsonValue,
      },
      select: { id: true },
    })
    key = null
    logAudit(orgId, "create", "sign_document", document.id, template.title, { newValue: { templateId: template.id, fileHash: stored.hash }, ...(userId ? { userId } : {}) })
    return NextResponse.json({ success: true, data: document }, { status: 201 })
  } catch (error) {
    if (error instanceof SignFileError) return NextResponse.json({ error: "The template's file cannot be read", code: "FILE_UNAVAILABLE" }, { status: 503 })
    console.error("[signatures/templates use]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  } finally {
    if (key) await removeSignFile(orgId, key)
  }
})
