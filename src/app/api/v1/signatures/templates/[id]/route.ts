/** DELETE — a template is no longer offered. Documents made from it have files of their own and stay. Its author's and an administrator's. */
import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { isSignAdmin } from "@/lib/sign-docs/access"
import { removeSignFile } from "@/lib/sign-docs/files"

export const DELETE = withRlsAuth("signatures", "write", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const template = await prisma.signTemplate.findFirst({ where: { id, organizationId: auth.orgId }, select: { title: true, fileKey: true, createdBy: true } })
    if (!template) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (!isSignAdmin(auth.role) && template.createdBy !== auth.userId) return NextResponse.json({ error: "Not yours", code: "NOT_YOURS" }, { status: 403 })
    const removed = await prisma.signTemplate.deleteMany({ where: { id, organizationId: auth.orgId, fileKey: template.fileKey } })
    if (removed.count !== 1) return NextResponse.json({ error: "The template changed", code: "CHANGED" }, { status: 409 })
    await removeSignFile(auth.orgId, template.fileKey)
    logAudit(auth.orgId, "delete", "sign_template", id, template.title, auth.userId ? { userId: auth.userId } : undefined)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[signatures/templates DELETE]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
