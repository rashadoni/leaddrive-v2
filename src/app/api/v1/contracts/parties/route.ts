/**
 * GET /api/v1/contracts/parties — the companies, people and deals a contract may be tied to, for the contract form
 * and «Создать из шаблона» (audit 2026-12-03, «договоры без других модулей»).
 *
 * Both asked `/api/v1/companies`, `/api/v1/contacts` and `/api/v1/deals` — the CRM's and Sales' lists. An organization
 * with Contracts and no CRM got 403 on all three, and its pickers were empty, though its companies and people are
 * there: the wizard makes them. (The form also asked deals with `limit=500`, which that route refuses above 200 — its
 * deal picker was empty for everyone.) Here, under the contracts module, only what a picker shows:
 *
 * - companies: id and name — tenant-wide reference data, as on the CRM's own list (sharing-rules.ts);
 * - contacts: id, name and company, for whoever's role reads contacts; else `null`;
 * - deals: id, name and company, only where Sales is on for the organization and for this person, and by the same
 *   owner filter the deals list applies; else `null` — the picker is not drawn.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { organizationHasModule } from "@/lib/org-module-check"
import { checkPermission } from "@/lib/permissions"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { effectiveHiddenModules } from "@/lib/user-module-access"

const LIMIT = 500

export const GET = withRlsAuth("contracts", "read", async (_req, auth) => {
  const { orgId, userId, role } = auth
  try {
    const mayCompanies = checkPermission(role, "companies", "read")
    const mayContacts = checkPermission(role, "contacts", "read")
    const salesOn =
      role === "superadmin" ||
      ((await organizationHasModule(orgId, "sales")) && !effectiveHiddenModules(role, auth.hiddenModules).includes("sales"))
    const mayDeals = salesOn && checkPermission(role, "deals", "read")

    const [companies, contacts, deals] = await Promise.all([
      mayCompanies
        ? prisma.company.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: LIMIT })
        : Promise.resolve([]),
      mayContacts
        ? prisma.contact.findMany({ where: { organizationId: orgId }, select: { id: true, fullName: true, companyId: true }, orderBy: { fullName: "asc" }, take: LIMIT })
        : Promise.resolve(null),
      mayDeals
        ? applyRecordFilter(orgId, userId, role, "deal", { organizationId: orgId }).then((where) =>
            prisma.deal.findMany({ where, select: { id: true, name: true, companyId: true }, orderBy: { createdAt: "desc" }, take: LIMIT }),
          )
        : Promise.resolve(null),
    ])
    return NextResponse.json({ success: true, data: { companies, contacts, deals } })
  } catch (e) {
    console.error("[contracts/parties GET]", e)
    return NextResponse.json({ error: "Failed to fetch parties" }, { status: 500 })
  }
})
