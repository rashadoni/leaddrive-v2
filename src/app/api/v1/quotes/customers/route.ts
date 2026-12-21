/**
 * GET /api/v1/quotes/customers?q= — whom a quote can be made out to: companies, people and deals, for the
 * quote's «Customer» field (owner 2026-12-07: «кп может быть и конкретному человеку и компании так как
 * может запросить физ лицо»; rules — src/lib/cpq/quote-customer.ts).
 *
 * The field used to ask `/api/v1/deals` and nothing else, so a person or a company with no deal yet could
 * not be chosen. It does not ask the CRM's own lists (`/api/v1/companies`, `/api/v1/contacts`) either: an
 * organization with Sales and no CRM module gets 403 there, though its companies and people exist. Here,
 * under the quote's own scope, only what the list shows:
 *
 *  - companies: id and name, for a role that reads companies; else `null`;
 *  - people: id, name and their company, for a role that reads contacts; else `null`;
 *  - deals: id, name and company, for a role that reads deals, by the same owner filter the deals list
 *    applies; else `null`.
 *
 * `null` — the group is not drawn; `[]` — nothing found. Without `q` the newest of each come first, so
 * the list is not empty when the field is opened.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { applyRecordFilter } from "@/lib/sharing-rules"

const PER_GROUP = 6

export const GET = withRlsAuth("offers", "read", async (req, { orgId, userId, role }) => {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 100)
  const roleAccess = orgRoleAccess(orgId)
  const mayCompanies = checkPermission(role, "companies", "read", roleAccess)
  const mayContacts = checkPermission(role, "contacts", "read", roleAccess)
  const mayDeals = checkPermission(role, "deals", "read", roleAccess)
  const named = (field: string) => (q ? { [field]: { contains: q, mode: "insensitive" as const } } : {})

  try {
    const [companies, people, deals] = await Promise.all([
      mayCompanies
        ? prisma.company.findMany({
            where: { organizationId: orgId, ...named("name") },
            select: { id: true, name: true },
            orderBy: { createdAt: "desc" },
            take: PER_GROUP,
          })
        : Promise.resolve(null),
      mayContacts
        ? prisma.contact.findMany({
            where: {
              organizationId: orgId,
              isActive: true,
              ...(q
                ? { OR: [{ fullName: { contains: q, mode: "insensitive" as const } }, { company: { name: { contains: q, mode: "insensitive" as const } } }] }
                : {}),
            },
            select: { id: true, fullName: true, company: { select: { id: true, name: true } } },
            orderBy: { createdAt: "desc" },
            take: PER_GROUP,
          })
        : Promise.resolve(null),
      mayDeals
        ? applyRecordFilter(orgId, userId, role, "deal", {
            organizationId: orgId,
            ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { company: { name: { contains: q, mode: "insensitive" as const } } }] } : {}),
          }).then((where) =>
            prisma.deal.findMany({
              where,
              select: { id: true, name: true, company: { select: { id: true, name: true } } },
              orderBy: { createdAt: "desc" },
              take: PER_GROUP,
            }),
          )
        : Promise.resolve(null),
    ])
    return NextResponse.json({ success: true, data: { companies, people, deals } })
  } catch (error) {
    console.error("[quotes/customers GET]", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Failed to find customers" }, { status: 500 })
  }
})
