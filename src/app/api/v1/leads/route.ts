import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { getFieldPermissions, filterEntityFields, isFieldVisible } from "@/lib/field-filter"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import { ownFieldProblemOf } from "@/lib/custom-fields/own-fields-store"
import { ownFieldRefusal } from "@/lib/custom-fields/own-fields-response"
import { withLeadCompanyVisibility } from "@/lib/leads/lead-company"
import { createLeadCommand } from "@/lib/crm-commands/lead/create-lead"
import { modelConversionProbability } from "@/lib/leads/conversion-probability"
import { LEAD_COLUMN_SPECS, LEAD_TEXT_SORTS } from "@/lib/leads/list-columns"
import { customerPhonesHiddenFrom } from "@/lib/customer-phone-privacy"
import { countListGroups } from "@/lib/list-groups"
import { inOrderOf } from "@/lib/list-own-sort"
import { pageByValue, readListQuery, type ValueSort } from "@/lib/list-query"
import { LIST_VIEW_MAX_LIMIT, containsInsensitive, isListView, listPaging, listSearchTerm } from "@/lib/list-view"

/** What a row of the leads table shows — and nothing else (`view=list`). */
const LEAD_LIST_SELECT = {
  id: true, contactName: true, companyName: true, companyId: true, company: { select: { id: true, name: true } },
  email: true, phone: true, source: true, brand: true, category: true, status: true, priority: true,
  score: true, scoreDetails: true, estimatedValue: true, interest: true, pipelineId: true, assignedTo: true, createdAt: true, customFields: true,
} satisfies Prisma.LeadSelect

const NEWEST: Prisma.LeadOrderByWithRelationInput = { createdAt: "desc" }
/** The orders the database can give; a probability and text columns are ordered by value below. */
const LEAD_LIST_SORTS: Record<string, { by: Prisma.LeadOrderByWithRelationInput[]; field?: string }> = {
  newest: { by: [NEWEST] },
  oldest: { by: [{ createdAt: "asc" }] },
  score_desc: { by: [{ score: "desc" }, NEWEST], field: "score" },
  score_asc: { by: [{ score: "asc" }, NEWEST], field: "score" },
  name_asc: { by: [{ contactName: "asc" }, NEWEST] },
  name_desc: { by: [{ contactName: "desc" }, NEWEST] },
  status_asc: { by: [{ status: "asc" }, NEWEST], field: "status" },
  status_desc: { by: [{ status: "desc" }, NEWEST], field: "status" },
  value_asc: { by: [{ estimatedValue: { sort: "asc", nulls: "last" } }, NEWEST], field: "estimatedValue" },
  value_desc: { by: [{ estimatedValue: { sort: "desc", nulls: "last" } }, NEWEST], field: "estimatedValue" },
}

/** `sort` values that are not `<column>_asc|_desc` of the database's column: what the screen calls the column. */
const SORT_COLUMN: Record<string, string> = { company: "companyName" }

/** low → medium → high, not the alphabet. */
const PRIORITY_ORDER = ["low", "medium", "high"]

export const GET = withRlsAuth("leads", "read", async (req, auth) => {
  const { orgId, role, userId } = auth

  const { searchParams } = new URL(req.url)
  // The table asks for its page, filters and order here; the board and the pickers read as before.
  const listView = isListView(searchParams)
  const search = listView ? listSearchTerm(searchParams) : searchParams.get("search") || ""
  const { page, limit, skip } = listView
    ? listPaging(searchParams, { defaultLimit: 50, maxLimit: LIST_VIEW_MAX_LIMIT })
    : legacyPaging(searchParams)

  const status = searchParams.get("status")
  const includeConverted = listView || searchParams.get("includeConverted") === "true"
  // The leads of one company card — the company page's «Лиды» (src/lib/leads/lead-company.ts).
  const companyId = searchParams.get("companyId")
  const category = listView ? searchParams.get("category") : null
  const source = listView ? searchParams.get("source") : null

  try {
    const fieldPerms = await getFieldPermissions(orgId, role, "lead")
    // A role that does not see the lead's company does not learn it by asking for a company's leads.
    if (companyId && !isFieldVisible(fieldPerms, role, "companyName")) {
      return NextResponse.json({ success: true, data: { leads: [], total: 0, page, limit } })
    }
    const phonesMasked = customerPhonesHiddenFrom(auth)
    const visible = (field: string) => isFieldVisible(fieldPerms, role, field) && !(field === "phone" && phonesMasked)

    const contains = listView ? containsInsensitive(search) : { contains: search, mode: "insensitive" as const }
    const searchWhere: Prisma.LeadWhereInput = !search ? {} : {
      OR: [
        { contactName: contains },
        // The table searches what its rows show — each column only if this role may see it.
        ...(!listView || visible("companyName") ? [{ companyName: contains }] : []),
        ...(!listView || visible("email") ? [{ email: contains }] : []),
        ...(listView && visible("phone") ? [{ phone: contains }] : []),
        ...(listView && visible("brand") ? [{ brand: contains }] : []),
      ],
    }

    // Filters by column, grouping and orders by a value (src/lib/list-query.ts) — the table only.
    const askedSort = searchParams.get("sort") || "newest"
    const query = listView
      ? await readListQuery({
          params: withDatabaseSort(searchParams, askedSort), db: prisma, orgId, entity: "lead", specs: LEAD_COLUMN_SPECS, visible,
          textSorts: LEAD_TEXT_SORTS, locale: req.cookies?.get("NEXT_LOCALE")?.value || "az",
        })
      : undefined
    if (query === null) {
      return NextResponse.json({ error: "This column cannot group the list", code: "NOT_GROUPABLE" }, { status: 400 })
    }

    let where: Prisma.LeadWhereInput = {
      organizationId: orgId,
      ...(query && query.where.length > 0 ? { AND: [searchWhere, ...query.where] as Prisma.LeadWhereInput[] } : searchWhere),
      ...(status ? { status } : includeConverted ? {} : { status: { not: "converted" } }),
      ...(companyId ? { companyId } : {}),
      ...(category ? { category } : {}),
    }
    if (source && visible("source")) {
      const bySource: Prisma.LeadWhereInput = source === "__none__" ? { OR: [{ source: null }, { source: "" }] } : { source }
      where = { AND: [where, bySource] }
    }

    where = await applyRecordFilter(orgId, userId, role, "lead", where)

    const nameUsers = async (ids: string[]): Promise<Map<string, string>> => {
      if (ids.length === 0) return new Map()
      const users: { id: string; name: string | null; email: string }[] = await prisma.user.findMany({
        where: { id: { in: ids }, organizationId: orgId },
        select: { id: true, name: true, email: true },
      })
      return new Map(users.map((user) => [user.id, user.name || user.email]))
    }

    if (query?.groupBy) {
      const { groupBy } = query
      const [{ groups, capped }, total] = await Promise.all([
        countListGroups({
          specs: LEAD_COLUMN_SPECS,
          groupBy,
          ownFields: query.ownDefs,
          locale: query.locale,
          countBy: async (field) => {
            const rows = await prisma.lead.groupBy({ by: [field as "source"], where, _count: { _all: true } })
            return rows.map((row: Record<string, unknown> & { _count: { _all: number } }) => ({ value: row[field], count: row._count._all }))
          },
          readOwn: (take) => prisma.lead.findMany({ where, select: { customFields: true }, orderBy: { id: "asc" }, take }),
          labelsOf: async (column, keys) => (column === "assignee" ? nameUsers(keys) : new Map()),
        }),
        prisma.lead.count({ where }),
      ])
      return NextResponse.json({ success: true, data: { groupBy, groups, total, capped } })
    }

    // The page's ids in the order of a value; null — more leads match than are sorted.
    const valueSort = query && (query.valueSort ?? leadValueSort(askedSort, visible))
    const valuePage = query && valueSort
      ? await pageByValue(query, valueSort, {
          read: async (select, take) => {
            const rows: Record<string, unknown>[] = await prisma.lead.findMany({ where, select, orderBy: { id: "asc" }, take })
            return valueSort.column === "scoreDetails"
              ? rows.map((row) => ({ ...row, scoreDetails: modelConversionProbability(row.scoreDetails) }))
              : rows
          },
          nameField: "contactName", skip, take: limit,
        })
      : undefined
    const sort = LEAD_LIST_SORTS[askedSort]
    const orderBy = listView
      // id last: equal values must not swap places between two pages.
      ? [...(sort && (!sort.field || visible(sort.field)) ? sort.by : [NEWEST]), { id: "asc" as const }]
      : NEWEST
    const [leads, total] = await Promise.all([
      listView
        ? valuePage
          ? prisma.lead.findMany({ where: { AND: [where, { id: { in: valuePage } }] }, select: LEAD_LIST_SELECT })
              .then((rows: { id: string }[]) => inOrderOf(valuePage, rows))
          : prisma.lead.findMany({ where, skip, take: limit, orderBy, select: LEAD_LIST_SELECT })
        : prisma.lead.findMany({
            where,
            skip,
            take: limit,
            orderBy,
            include: { company: { select: { id: true, name: true } } },
          }),
      prisma.lead.count({ where }),
    ])

    const assigneeIds: string[] = [...new Set<string>(leads.map((lead: { assignedTo?: string | null }) => lead.assignedTo).filter(Boolean))]
    const assigneeById = await nameUsers(assigneeIds)
    const filteredLeads = leads.map((lead: Record<string, unknown> & { assignedTo?: string | null; scoreDetails?: unknown }) => ({
      ...withLeadCompanyVisibility(filterEntityFields(listView ? { ...lead, scoreDetails: rowScoreDetails(lead.scoreDetails) } : lead, fieldPerms, role)),
      assignedToName: lead.assignedTo ? assigneeById.get(lead.assignedTo) ?? null : null,
    }))

    return NextResponse.json({ success: true, data: { leads: filteredLeads, total, page, limit, ...(valuePage === null ? { sortDeclined: true } : {}) } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

function legacyPaging(searchParams: URLSearchParams): { page: number; limit: number; skip: number } {
  const page = parseInt(searchParams.get("page") || "1")
  const limit = parseInt(searchParams.get("limit") || "50")
  return { page, limit, skip: (page - 1) * limit }
}

/** The request as the shared reader takes it: text orders are named by the database's column there. */
function withDatabaseSort(searchParams: URLSearchParams, sort: string): URLSearchParams {
  const asked = /^(.+)_(asc|desc)$/.exec(sort)
  const column = asked && SORT_COLUMN[asked[1]]
  const params = new URLSearchParams(searchParams)
  params.set("sort", column ? `${column}_${asked[2]}` : sort)
  return params
}

/** The two orders that are neither the database's nor the alphabet's. */
function leadValueSort(sort: string, visible: (field: string) => boolean): ValueSort | null {
  const asked = /^(conversion|priority)_(asc|desc)$/.exec(sort)
  if (!asked) return null
  const direction = asked[2] as "asc" | "desc"
  if (asked[1] === "conversion") return { def: { fieldType: "number", options: [] }, direction, column: "scoreDetails", ownField: null }
  return visible("priority") ? { def: { fieldType: "select", options: PRIORITY_ORDER }, direction, column: "priority", ownField: null } : null
}

/** A row needs only what the probability is read from (src/lib/leads/conversion-probability.ts). */
function rowScoreDetails(details: unknown): Record<string, unknown> {
  const probability = modelConversionProbability(details)
  return probability === null ? {} : { aiPowered: true, conversionProb: probability }
}

export const POST = withRlsAuth("leads", "write", async (req, auth) => {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  try {
    const result = await createLeadCommand(createRestActorContext({
      organizationId: auth.orgId,
      userId: auth.userId,
      role: auth.role,
      requestId: req.headers.get("x-request-id"),
    }), body)
    return NextResponse.json({ success: true, data: result.entity }, { status: 201 })
  } catch (error) {
    if (error instanceof CrmCommandError) {
      if (ownFieldProblemOf(error)) return ownFieldRefusal(error)
      const code = typeof error.safeDetails?.publicCode === "string" ? error.safeDetails.publicCode : error.code
      if (error.status === 403) {
        return NextResponse.json(
          { error: "Forbidden", message: error.message, code },
          { status: error.status },
        )
      }
      return NextResponse.json({ error: error.message, code }, { status: error.status })
    }
    console.error("[Leads POST]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
