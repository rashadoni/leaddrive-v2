/**
 * GET — the kinds of requests: everybody gets those offered; an administrator all of them, with the
 *       people a step may name. POST — a new kind of the organization's own (administrator).
 */
import { randomBytes } from "node:crypto"
import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { isAdmin } from "@/lib/permissions"
import { userOpensModule } from "@/lib/user-module-access"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { listRequestTypes } from "@/lib/requests/type-store"
import { leaveBelongsToPersonnel } from "@/lib/requests/server"
import { readTypeInput } from "@/lib/requests/type-input"
import { possibleOutcomes } from "@/lib/requests/outcome"

export const GET = withRlsAuth("requests", "read", async (_req, auth) => {
  const admin = isAdmin(auth.role)
  const [types, outcomes, currency, leaveElsewhere] = await Promise.all([listRequestTypes(auth.orgId), possibleOutcomes(auth.orgId), resolveOrgDefaultCurrency(auth.orgId), leaveBelongsToPersonnel(auth.orgId, auth.userId)])
  const people = admin
    ? ((await prisma.user.findMany({ where: { organizationId: auth.orgId, isActive: true, anonymizedAt: null, role: { not: "reviewer" } }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true, hiddenModules: true } })) as Array<{ id: string; name: string; role: string; hiddenModules: unknown }>)
        .filter((person) => userOpensModule(person, "approvals")).map(({ id, name, role }) => ({ id, name, role }))
    : []
  return NextResponse.json({ success: true, data: { types: admin ? types : types.filter((type) => type.isActive), outcomes, currency, leaveElsewhere, mayManage: admin, people } })
})

export const POST = withRlsAuth("requests", "write", async (req, auth) => {
  if (!isAdmin(auth.role)) return NextResponse.json({ error: "Administrators only", code: "ADMIN_ONLY" }, { status: 403 })
  const key = `own-${randomBytes(8).toString("hex")}`
  const read = await readTypeInput(auth.orgId, key, await req.json().catch(() => null))
  if (!read.ok) return NextResponse.json({ error: "The kind is not complete", code: "TYPE", problems: read.problems }, { status: 400 })
  const count = await prisma.approvalType.count({ where: { organizationId: auth.orgId } })
  if (count >= 50) return NextResponse.json({ error: "Too many kinds", code: "TOO_MANY_TYPES" }, { status: 409 })
  await prisma.approvalType.create({ data: { organizationId: auth.orgId, key, sortOrder: 100 + count, updatedBy: auth.userId, ...read.data } })
  logAudit(auth.orgId, "create", "approval_type", key, read.data.name ?? key, { newValue: read.data, userId: auth.userId })
  return NextResponse.json({ success: true, data: { key } }, { status: 201 })
})
