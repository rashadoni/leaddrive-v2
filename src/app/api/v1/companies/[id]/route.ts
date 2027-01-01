import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { getFieldPermissions, filterEntityFields, filterEmbeddedList } from "@/lib/field-filter"
import { clearTaskRelations } from "@/lib/tasks/clear-task-relations"
import { updateCompanyAnswer } from "@/lib/companies/update-company"
import { pharmacyListSyncedAt, pharmacySyncedAt } from "@/lib/pharmacy-orders/pharmacy-companies"

export const GET = withRlsAuth("companies", "read", async (_req, { orgId, role }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const company = await prisma.company.findFirst({
      where: { id, organizationId: orgId },
      include: {
        contacts: { where: { organizationId: orgId }, orderBy: { fullName: "asc" } },
        deals: { where: { organizationId: orgId }, orderBy: { createdAt: "desc" } },
        contracts: { where: { organizationId: orgId }, orderBy: { createdAt: "desc" } },
        activities: { where: { organizationId: orgId }, orderBy: { createdAt: "desc" }, take: 20 },
        slaPolicy: { select: { id: true, name: true, priority: true, resolutionHours: true, firstResponseHours: true } },
        manager: { select: { id: true, name: true } },
      },
    })
    if (!company) return NextResponse.json({ error: "Not found" }, { status: 404 })
    // A 1C pharmacy unchanged by the last whole list is not rewritten; the
    // list's time is kept once (pharmacy-companies.ts).
    if (company.externalSource) company.externalSyncedAt = pharmacySyncedAt(company, await pharmacyListSyncedAt(prisma, orgId))
    const [fieldPerms, contactPerms, dealPerms] = await Promise.all([
      getFieldPermissions(orgId, role, "company"),
      getFieldPermissions(orgId, role, "contact"),
      getFieldPermissions(orgId, role, "deal"),
    ])
    const filtered = filterEntityFields(company, fieldPerms, role) as Record<string, unknown>
    // Embedded related rows carry their own field permissions: a contact's phone
    // or a deal's name hidden for this role must not leak through the company
    // payload (pentest M-1).
    if (Array.isArray(company.contacts)) filtered.contacts = filterEmbeddedList(company.contacts as Record<string, unknown>[], contactPerms, role)
    if (Array.isArray(company.deals)) filtered.deals = filterEmbeddedList(company.deals as Record<string, unknown>[], dealPerms, role)
    return NextResponse.json({ success: true, data: filtered })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRlsAuth("companies", "write", async (req, { orgId, role }, { params }: { params: Promise<{ id: string }> }) =>
  updateCompanyAnswer((await params).id, await req.json(), { orgId, role }))
// PATCH = partial-update alias of PUT (inline-edit consumers use PATCH verb).
// PUT already does partial updates; only fields in the body are written.
export const PATCH = PUT

export const DELETE = withRlsAuth("companies", "delete", async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const existing = await prisma.company.findFirst({ where: { id, organizationId: orgId }, select: { name: true, externalSource: true } })
    // A pharmacy from 1C is closed in 1C: deleted here, the next load brings it back.
    if (existing?.externalSource) return NextResponse.json({ error: "Edited in 1C", code: "SOURCE_MANAGED" }, { status: 409 })
    const result = await prisma.company.deleteMany({ where: { id, organizationId: orgId } })
    if (result.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
    // Null out tasks that linked to this now-deleted company (no FK → not auto-nulled).
    await clearTaskRelations(orgId, "company", id)
    logAudit(orgId, "delete", "company", id, existing?.name || "")
    return NextResponse.json({ success: true, data: { deleted: id } })
  } catch (e) {
    // A company named in a document of the books («Склад», «Бухгалтерия») stays: its key refuses the delete.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
      return NextResponse.json({ error: "The company is named in documents of the books", code: "COMPANY_IN_DOCUMENTS" }, { status: 409 })
    }
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
