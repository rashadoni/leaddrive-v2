import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { PAGE_SIZE } from "@/lib/constants"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { withRls } from "@/lib/with-rls"
import { readerMay } from "@/lib/reader-sections"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { getFieldPermissions, isFieldVisible } from "@/lib/field-filter"
import { buildTaskListWhere, parseTaskListFilters } from "@/lib/tasks/list-query"

export const GET = withRls(async (req, { orgId, session }) => {
  // Search answers out of two modules at once, so its path belongs to neither
  // and no gate refuses it. What a person does not find in a section's own
  // list — the section is closed to their role or hidden from them, the deal is
  // a colleague's, the field is hidden — they must not find here instead.
  const role = session?.role ?? "viewer"
  const userId = session?.userId ?? ""

  const q = req.nextUrl.searchParams.get("q")?.trim() || ""
  if (q.length < 2) return NextResponse.json({ success: true, data: [] })

  const contains = q
  const mode = "insensitive" as const

  try {
    const [contactFields, dealFields, leadFields, companyFields] = await Promise.all(
      ["contact", "deal", "lead", "company"].map((entity) => getFieldPermissions(orgId, role, entity)),
    )
    const taskList = readerMay(session, "tasks") ? await buildTaskListWhere(orgId, userId, role, parseTaskListFilters(new URLSearchParams())) : null
    const [companies, contacts, deals, leads, tasks] = await Promise.all([
      !readerMay(session, "companies") || !isFieldVisible(companyFields, role, "name") ? [] : prisma.company.findMany({
        where: { organizationId: orgId, name: { contains, mode } },
        select: { id: true, name: true, industry: true },
        take: PAGE_SIZE.SEARCH,
      }),
      !readerMay(session, "contacts") || !isFieldVisible(contactFields, role, "fullName") ? [] : prisma.contact.findMany({
        where: { organizationId: orgId, fullName: { contains, mode } },
        select: { id: true, fullName: true, company: { select: { name: true } } },
        take: PAGE_SIZE.SEARCH,
      }),
      !readerMay(session, "deals") || !isFieldVisible(dealFields, role, "name") ? [] : prisma.deal.findMany({
        where: await applyRecordFilter(orgId, userId, role, "deal", { organizationId: orgId, name: { contains, mode } }),
        select: { id: true, name: true, valueAmount: true, currency: true },
        take: PAGE_SIZE.SEARCH,
      }),
      !readerMay(session, "leads") || !isFieldVisible(leadFields, role, "contactName") ? [] : prisma.lead.findMany({
        where: await applyRecordFilter(orgId, userId, role, "lead", {
          organizationId: orgId,
          OR: [{ contactName: { contains, mode } }, ...(isFieldVisible(leadFields, role, "companyName") ? [{ companyName: { contains, mode } }] : [])],
        }),
        select: { id: true, contactName: true, companyName: true },
        take: PAGE_SIZE.SEARCH,
      }),
      !taskList || taskList.blocked ? [] : prisma.task.findMany({
        where: { organizationId: orgId, AND: [taskList.where, { title: { contains, mode } }] },
        select: { id: true, title: true, priority: true },
        take: PAGE_SIZE.SEARCH,
      }),
    ])

    const results = [
      ...companies.map((c: any) => ({ id: c.id, type: "company" as const, name: c.name, subtitle: isFieldVisible(companyFields, role, "industry") ? c.industry || "" : "", href: `/companies/${c.id}` })),
      ...contacts.map((c: any) => ({ id: c.id, type: "contact" as const, name: c.fullName, subtitle: c.company?.name || "", href: `/contacts/${c.id}` })),
      ...deals.map((d: any) => ({ id: d.id, type: "deal" as const, name: d.name, subtitle: isFieldVisible(dealFields, role, "valueAmount") ? `${decimalToNumber(d.valueAmount)} ${d.currency || "₼"}` : "", href: `/deals/${d.id}` })),
      ...leads.map((l: any) => ({ id: l.id, type: "lead" as const, name: l.contactName, subtitle: isFieldVisible(leadFields, role, "companyName") ? l.companyName || "" : "", href: `/leads/${l.id}` })),
      ...tasks.map((t: any) => ({ id: t.id, type: "task" as const, name: t.title, subtitle: t.priority, href: `/tasks/${t.id}` })),
    ]

    return NextResponse.json({ success: true, data: results })
  } catch (err) {
    console.error("Search error:", err)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
