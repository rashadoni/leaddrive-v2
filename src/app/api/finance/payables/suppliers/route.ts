/**
 * Suppliers for a bill's form: the organization's own companies, suppliers first, and a new one made on the spot
 * (owner: «если нет компании в списке, чтоб предлагал создавать там же»). It does not ask the CRM's
 * `/api/v1/companies`: an organization with «Finance» and no CRM module gets 403 there. A supplier is a company of the
 * category `supplier`, the same card «Təchizat» works with (src/lib/procurement/suppliers.ts).
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { containsInsensitive } from "@/lib/list-view"
import { newRecordOwnFields } from "@/lib/custom-fields/own-fields-store"
import { checkPermission } from "@/lib/permissions"
import { logAudit, prisma } from "@/lib/prisma"
import { SUPPLIER_CATEGORY } from "@/lib/procurement/suppliers"
import { orgRoleAccess } from "@/lib/role-access-server"
import { withRlsAuth } from "@/lib/with-rls"

const SHOWN = 8

export const GET = withRlsAuth("finance", "read", async (req, { orgId, role }) => {
  if (!checkPermission(role, "companies", "read", orgRoleAccess(orgId))) return NextResponse.json({ data: { companies: [] } })
  const search = (req.nextUrl.searchParams.get("search") ?? "").trim().slice(0, 120)
  const where = { organizationId: orgId, ...(search ? { name: containsInsensitive(search) } : {}) }
  const select = { id: true, name: true, city: true } as const
  const orderBy = [{ name: "asc" as const }, { id: "asc" as const }]
  const suppliers = await prisma.company.findMany({ where: { ...where, category: SUPPLIER_CATEGORY }, select, orderBy, take: SHOWN })
  const others = suppliers.length === SHOWN ? [] : await prisma.company.findMany({ where: { ...where, category: { not: SUPPLIER_CATEGORY } }, select, orderBy, take: SHOWN - suppliers.length })
  return NextResponse.json({ data: { companies: [...suppliers, ...others] } })
})

export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId, role }) => {
  if (!checkPermission(role, "companies", "write", orgRoleAccess(orgId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const parsed = z.object({ name: z.string().trim().min(1).max(200) }).safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  const supplier = await prisma.company.create({
    data: {
      organizationId: orgId, name: parsed.data.name, category: SUPPLIER_CATEGORY, status: "active", leadStatus: "converted",
      customFields: await newRecordOwnFields(prisma, orgId, "company"),
    },
    select: { id: true, name: true },
  })
  await logAudit(orgId, "create", "company", supplier.id, supplier.name, { newValue: { category: SUPPLIER_CATEGORY }, userId })
  return NextResponse.json({ data: supplier }, { status: 201 })
})
