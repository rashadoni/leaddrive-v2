/**
 * PUT — an administrator changes a kind (a ready one gets its row now). Requests already sent keep the
 * people and the fields they were sent with. DELETE — a ready kind goes back to how it came; the
 * organization's own is removed, its requests stay and keep its name.
 */
import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { isAdmin } from "@/lib/permissions"
import { isReadyKey } from "@/lib/requests/types"
import { readTypeInput } from "@/lib/requests/type-input"

type Params = { params: Promise<{ key: string }> }
const adminOnly = () => NextResponse.json({ error: "Administrators only", code: "ADMIN_ONLY" }, { status: 403 })

export const PUT = withRlsAuth("requests", "write", async (req, auth, { params }: Params) => {
  if (!isAdmin(auth.role)) return adminOnly()
  const { key } = await params
  const before = await prisma.approvalType.findFirst({ where: { organizationId: auth.orgId, key }, select: { name: true, fields: true, steps: true, after: true, remindDaily: true, isActive: true } })
  if (!before && !isReadyKey(key)) return NextResponse.json({ error: "Not found", code: "TYPE_NOT_FOUND" }, { status: 404 })
  const read = await readTypeInput(auth.orgId, key, await req.json().catch(() => null), before?.after)
  if (!read.ok) return NextResponse.json({ error: "The kind is not complete", code: "TYPE", problems: read.problems }, { status: 400 })
  await prisma.approvalType.upsert({
    where: { organizationId_key: { organizationId: auth.orgId, key } },
    create: { organizationId: auth.orgId, key, updatedBy: auth.userId, ...read.data },
    update: { updatedBy: auth.userId, ...read.data },
  })
  logAudit(auth.orgId, "update", "approval_type", key, read.data.name ?? key, { oldValue: before, newValue: read.data, userId: auth.userId })
  return NextResponse.json({ success: true, data: { key } })
})

export const DELETE = withRlsAuth("requests", "write", async (_req, auth, { params }: Params) => {
  if (!isAdmin(auth.role)) return adminOnly()
  const { key } = await params
  const removed = await prisma.approvalType.deleteMany({ where: { organizationId: auth.orgId, key } })
  if (removed.count === 0 && !isReadyKey(key)) return NextResponse.json({ error: "Not found", code: "TYPE_NOT_FOUND" }, { status: 404 })
  logAudit(auth.orgId, "delete", "approval_type", key, key, { userId: auth.userId })
  return NextResponse.json({ success: true })
})
