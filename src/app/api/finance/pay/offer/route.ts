import { NextResponse } from "next/server"
import { payScene } from "@/lib/finance/pay/store"
import { prisma } from "@/lib/prisma"
import { checkPermission, isAdmin, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { withRlsAuth } from "@/lib/with-rls"

const SHOWN = 6

/** GET — what the form of a new payment starts with: the suppliers paid lately, the currency and the consent rule. */
export const GET = withRlsAuth("finance", "read", async (_req, { orgId, role }) => {
  const scene = await payScene(orgId, new Date())
  const [admins, bills] = await Promise.all([
    prisma.user.findMany({ where: { organizationId: orgId, role: "admin", isActive: true }, select: { name: true, email: true }, take: 2 }) as Promise<{ name: string | null; email: string }[]>,
    prisma.bill.findMany({ where: { organizationId: orgId, vendorId: { not: null } }, orderBy: { createdAt: "desc" }, take: 60, select: { vendorId: true, vendorName: true, title: true } }) as Promise<{ vendorId: string; vendorName: string; title: string }[]>,
  ])
  const recent = new Map<string, { id: string; name: string; title: string }>()
  if (checkPermission(role as Role, "companies", "read", orgRoleAccess(orgId))) {
    for (const bill of bills) if (recent.size < SHOWN && !recent.has(bill.vendorId)) recent.set(bill.vendorId, { id: bill.vendorId, name: bill.vendorName, title: bill.title })
  }
  return NextResponse.json({ data: {
    currency: scene.own, rule: scene.rule, today: scene.today.toISOString().slice(0, 10), approver: admins.length === 1 ? admins[0].name || admins[0].email : null, mine: isAdmin(role as Role), recent: [...recent.values()],
  } })
})
