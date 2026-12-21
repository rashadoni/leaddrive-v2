/**
 * GET /api/v1/signatures/links?q= — whom a document can be sent to and which card it can belong to,
 * under the section's own right: an organization with «İmzalar» and no CRM module gets 403 from the
 * CRM's lists, though its people exist.
 *
 *  - people: colleagues (name, their e-mail, and the phone on their own user card) and — for a role that
 *    reads contacts — contacts with the number and address the link would go to;
 *  - companies, contacts, deals: names only, each for a role that reads them, else `null`.
 *
 * `?everyone=1` — all the colleagues and nothing else: the list a document is sent to each of.
 *
 * Only what this organization's role would see in those lists; a phone hidden from operators stays
 * hidden here too (with-rls masks it).
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { filterEntityFields, getFieldPermissions } from "@/lib/field-filter"
import { applyRecordFilter } from "@/lib/sharing-rules"

const PER_GROUP = 6

export const GET = withRlsAuth("signatures", "read", async (req, { orgId, userId, role }) => {
  const query = new URL(req.url).searchParams
  if (query.get("everyone") === "1") {
    const users = await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, role: { not: "reviewer" } }, select: { id: true, name: true, email: true, phone: true }, orderBy: { name: "asc" }, take: 500 })
    return NextResponse.json({ success: true, data: { me: userId ?? null, users, contacts: null, companies: null, deals: null } })
  }
  const q = (query.get("q") ?? "").trim().slice(0, 100)
  const access = orgRoleAccess(orgId)
  const may = (scope: "companies" | "contacts" | "deals") => checkPermission(role as Role, scope, "read", access)
  const named = { contains: q, mode: "insensitive" as const }
  // A role that does not see a contact's phone or e-mail does not see it here either.
  const contactFields = may("contacts") ? await getFieldPermissions(orgId, role, "contact") : {}
  try {
    const [self, others, contacts, companies, deals] = await Promise.all([
      // «Mən də imzalayıram» is the person themselves, whatever letter their name starts with: in a
      // company of seven people or more the first six by name did not always include them.
      !q && userId ? prisma.user.findFirst({ where: { id: userId, organizationId: orgId, isActive: true, role: { not: "reviewer" } }, select: { id: true, name: true, email: true, phone: true } }) : Promise.resolve(null),
      prisma.user.findMany({
        where: { organizationId: orgId, isActive: true, role: { not: "reviewer" }, ...(q ? { OR: [{ name: named }, { email: named }] } : {}) },
        select: { id: true, name: true, email: true, phone: true },
        orderBy: { name: "asc" },
        take: PER_GROUP,
      }),
      may("contacts")
        ? prisma.contact.findMany({
            where: { organizationId: orgId, isActive: true, ...(q ? { OR: [{ fullName: named }, { company: { name: named } }] } : {}) },
            select: { id: true, fullName: true, email: true, phone: true, company: { select: { id: true, name: true } } },
            orderBy: { createdAt: "desc" },
            take: PER_GROUP,
          })
        : Promise.resolve(null),
      may("companies")
        ? prisma.company.findMany({ where: { organizationId: orgId, ...(q ? { name: named } : {}) }, select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: PER_GROUP })
        : Promise.resolve(null),
      may("deals")
        ? applyRecordFilter(orgId, userId, role, "deal", { organizationId: orgId, ...(q ? { name: named } : {}) }).then((where) =>
            prisma.deal.findMany({ where, select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: PER_GROUP }),
          )
        : Promise.resolve(null),
    ])
    const users = self ? [self, ...others.filter((user) => user.id !== self.id)].slice(0, PER_GROUP) : others
    return NextResponse.json({ success: true, data: { me: userId ?? null, users, contacts: contacts ? contacts.map((contact: Record<string, unknown>) => filterEntityFields(contact, contactFields, role)) : null, companies, deals } })
  } catch (error) {
    console.error("[signatures/links GET]", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
