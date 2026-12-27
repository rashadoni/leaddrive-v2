import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { getFieldPermissions, filterWritableFields } from "@/lib/field-filter"
import { ibanValid } from "@/lib/clm/requisites-read"
import { checkPermission, type Role } from "@/lib/permissions"
import { logAudit, prisma } from "@/lib/prisma"
import { orgRoleAccess } from "@/lib/role-access-server"

type RouteContext = { params: Promise<{ id: string }> }
const field = (max: number) => z.string().trim().max(max).transform((value) => value || null)
const schema = z.object({ voen: field(20), bankAccount: field(60), bankName: field(200), bankCode: field(30), bankSwift: field(30) }).partial().strict()

/** PUT — the supplier's bank details, written where they are first missed. They belong to the company's own card. */
export const PUT = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId, userId, role }, { params }) => {
  const { id } = await params
  if (!checkPermission(role as Role, "companies", "write", orgRoleAccess(orgId))) return NextResponse.json({ error: "Forbidden", code: "COMPANY_RIGHT" }, { status: 403 })
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  if (parsed.data.voen && !/^\d{10}$/.test(parsed.data.voen)) return NextResponse.json({ error: "VÖEN", code: "VOEN_INVALID" }, { status: 400 })
  if (parsed.data.bankAccount && /^[A-Z]{2}\d{2}/i.test(parsed.data.bankAccount) && !ibanValid(parsed.data.bankAccount)) return NextResponse.json({ error: "IBAN", code: "IBAN_INVALID" }, { status: 400 })
  const data = filterWritableFields(parsed.data, await getFieldPermissions(orgId, role, "company"), role)
  if (Object.keys(data).length !== Object.keys(parsed.data).length) return NextResponse.json({ error: "Forbidden", code: "COMPANY_RIGHT" }, { status: 403 })
  const select = { id: true, name: true, voen: true, bankAccount: true, bankName: true, bankCode: true, bankSwift: true } as const
  const before = await prisma.company.findFirst({ where: { id, organizationId: orgId }, select })
  if (!before) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  const after = await prisma.company.update({ where: { id }, data, select })
  await logAudit(orgId, "update", "company", id, before.name, { oldValue: before, newValue: after, userId: userId || undefined })
  return NextResponse.json({ success: true })
})
