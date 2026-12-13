import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { createNotification } from "@/lib/notifications"
import { routeNewCompanyToTerritories } from "@/lib/territory-routing"
import { getFieldPermissions, filterEntityFields, filterWritableFields, isFieldVisible } from "@/lib/field-filter"
import {
  LIST_IDS_MAX,
  LIST_VIEW_MAX_LIMIT,
  containsInsensitive,
  isListView,
  listPaging,
  listSearchTerm,
} from "@/lib/list-view"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { nonNegativeFinancialAmountSchema } from "@/lib/validation/numeric"
import { voenInput } from "@/lib/companies/az-taxpayer-registry"
import { companyBankFields } from "@/lib/companies/bank-requisites"
import { NON_CUSTOMER_COMPANY_CATEGORIES } from "@/lib/procurement/suppliers"
import { ownFieldsInput } from "@/lib/crm-commands/schemas/own-fields"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import { loadOwnFields, newRecordOwnFields } from "@/lib/custom-fields/own-fields-store"
import { ownFieldRefusal } from "@/lib/custom-fields/own-fields-response"
import { COMPANY_COLUMN_SPECS } from "@/lib/companies/list-columns"
import { filtersWhere, groupAsFilter, groupableBy, permissionFieldOf, readColumnFilters } from "@/lib/list-filters"
import { countListGroups } from "@/lib/list-groups"
import { inOrderOf, ownSortValue, parseOwnSort, valueSortedPage } from "@/lib/list-own-sort"

const createCompanySchema = z.object({
  name: z.string().min(1).max(200),
  industry: z.string().max(100).optional(),
  website: z.string().url().optional().or(z.literal("")),
  phone: z.string().max(50).optional(),
  email: z.string().email().optional().or(z.literal("")),
  address: z.string().max(500).optional(),
  city: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
  description: z.string().max(5000).optional(),
  status: z.enum(["active", "inactive", "prospect"]).optional(),
  slaPolicyId: z.string().nullable().optional(),
  creditLimit: nonNegativeFinancialAmountSchema.nullable().optional(),
  creditCurrency: z.string().max(10).nullable().optional(),
  voen: z.string().max(40).nullable().optional(),
  director: z.string().max(200).nullable().optional(),
  ...companyBankFields,
  customFields: ownFieldsInput.optional(),
})

/** What a card or a table row of the list screen shows — and nothing else (`view=list`). */
const COMPANY_LIST_SELECT = {
  id: true,
  name: true,
  industry: true,
  city: true,
  website: true,
  phone: true,
  email: true,
  voen: true,
  customFields: true,
  createdAt: true,
  status: true,
  category: true,
  leadStatus: true,
  leadScore: true,
  leadTemperature: true,
  userCount: true,
  slaPolicy: { select: { id: true, name: true } },
  _count: { select: { contacts: true, deals: true } },
} satisfies Prisma.CompanySelect

/*
 * «Hot → Cold» sorts by the score, because that is what the card's HOT / WARM /
 * COLD badge is drawn from (≥ 70 / ≥ 40 / below). The separate, hand-set
 * `leadTemperature` column has no order Postgres can sort by without a CASE.
 */
const COMPANY_LIST_SORTS: Record<string, Prisma.CompanyOrderByWithRelationInput[]> = {
  name_asc: [{ name: "asc" }],
  name_desc: [{ name: "desc" }],
  hot_cold: [{ leadScore: "desc" }, { name: "asc" }],
  cold_hot: [{ leadScore: "asc" }, { name: "asc" }],
  score: [{ leadScore: "desc" }, { name: "asc" }],
  contacts: [{ contacts: { _count: "desc" } }, { name: "asc" }],
  contacts_asc: [{ contacts: { _count: "asc" } }, { name: "asc" }],
  deals_desc: [{ deals: { _count: "desc" } }, { name: "asc" }],
  deals_asc: [{ deals: { _count: "asc" } }, { name: "asc" }],
  created_desc: [{ createdAt: "desc" }],
  created_asc: [{ createdAt: "asc" }],
  status_asc: [{ status: "asc" }, { name: "asc" }],
  status_desc: [{ status: "desc" }, { name: "asc" }],
}

/** Text a form leaves "" and an import null: sorted by value, the empty ones last both ways (src/lib/list-own-sort.ts). */
const TEXT_SORT = /^(industry|city|phone|email|voen)_(asc|desc)$/

/** The field a sort reads: ordering by a column the role cannot see would leak it. */
const sortFieldOf = (sortKey: string): string =>
  sortKey === "hot_cold" || sortKey === "cold_hot" || sortKey === "score" ? "leadScore" : sortKey.replace(/_(asc|desc)$/, "")

const COMPANY_STATUSES = new Set(["active", "inactive", "prospect"])

/** The categories the companies screen lists and counts (suppliers have their own screen). */
const LISTED_CATEGORIES = ["client", "partner", "prospect", "inactive"]

/** Pickers across the app ask for up to 500 companies; nothing asks for more. */
const LEGACY_MAX_LIMIT = 500

export const GET = withRlsAuth("companies", "read", async (req, auth) => {
  const { orgId, role, userId } = auth

  const { searchParams } = new URL(req.url)
  const listView = isListView(searchParams)
  const search = listSearchTerm(searchParams)
  const { page, limit, skip } = listPaging(searchParams, {
    defaultLimit: 50,
    maxLimit: listView ? LIST_VIEW_MAX_LIMIT : LEGACY_MAX_LIMIT,
  })
  const category = searchParams.get("category") // client, partner, prospect, all
  const status = searchParams.get("status") || ""
  if (status && !COMPANY_STATUSES.has(status)) {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 })
  }

  try {
    const categoryWhere = category && category !== "all" ? { category } : { category: { notIn: [...NON_CUSTOMER_COMPANY_CATEGORIES] } }

    // The screen's tabs count every status of the chosen category, whatever
    // is typed in the search box — the same set the "All" tab shows.
    const tabsWhere = (await applyRecordFilter(orgId, userId, role, "company", {
      organizationId: orgId,
      ...categoryWhere,
    })) as Prisma.CompanyWhereInput

    let where: any = {
      organizationId: orgId,
      ...(search ? { name: containsInsensitive(search) } : {}),
      ...categoryWhere,
      ...(status ? { status } : {}),
    }

    // Field permissions decide the visible columns, what the list may be
    // filtered and grouped by, and what it may be sorted by.
    const fieldPerms = await getFieldPermissions(orgId, role, "company")
    const visible = (field: string) => isFieldVisible(fieldPerms, role, field)
    const locale = req.cookies?.get("NEXT_LOCALE")?.value || "az"

    // Filters by column and grouping (src/lib/list-filters.ts) — the list screen only.
    const sortKey = listView ? searchParams.get("sort") || "" : ""
    const ownSort = listView ? parseOwnSort(sortKey) : null
    const columnFilters = listView ? readColumnFilters(searchParams.get("cf")) : {}
    const groupBy = listView ? searchParams.get("groupBy") || "" : ""
    // The companies of one group: the list's filters and that group's value — both.
    const inGroup = listView ? searchParams.get("inGroup") || "" : ""
    const ownDefs = ownSort || groupBy || inGroup || Object.keys(columnFilters).length > 0
      ? await loadOwnFields(prisma, orgId, "company")
      : []
    const mayGroupBy = (column: string) => {
      const permission = permissionFieldOf(COMPANY_COLUMN_SPECS, column)
      return groupableBy(COMPANY_COLUMN_SPECS, column, ownDefs) && (!permission || visible(permission))
    }
    if ((groupBy && !mayGroupBy(groupBy)) || (inGroup && !mayGroupBy(inGroup))) {
      return NextResponse.json({ error: "This column cannot group the list", code: "NOT_GROUPABLE" }, { status: 400 })
    }
    const parts = [
      ...filtersWhere(COMPANY_COLUMN_SPECS, columnFilters, ownDefs, visible, Prisma.AnyNull),
      ...(inGroup
        ? filtersWhere(COMPANY_COLUMN_SPECS, { [inGroup]: groupAsFilter(COMPANY_COLUMN_SPECS, inGroup, searchParams.get("groupKey") ?? "") }, ownDefs, visible, Prisma.AnyNull)
        : []),
    ]
    if (parts.length > 0) where.AND = parts

    // Apply record-level sharing rules
    where = await applyRecordFilter(orgId, userId, role, "company", where)

    if (groupBy) {
      const [{ groups, capped }, total] = await Promise.all([
        countListGroups({
          specs: COMPANY_COLUMN_SPECS,
          groupBy,
          ownFields: ownDefs,
          locale,
          countBy: async (field) => {
            const rows = await prisma.company.groupBy({ by: [field as "status"], where, _count: { _all: true } })
            return rows.map((row: Record<string, unknown> & { _count: { _all: number } }) => ({ value: row[field], count: row._count._all }))
          },
          readOwn: (take) => prisma.company.findMany({ where, select: { customFields: true }, orderBy: { id: "asc" }, take }),
        }),
        prisma.company.count({ where }),
      ])
      return NextResponse.json({ success: true, data: { groupBy, groups, total, capped } })
    }

    if (listView && searchParams.get("idsOnly") === "1") {
      const rows = await prisma.company.findMany({ where, select: { id: true }, orderBy: { id: "asc" }, take: LIST_IDS_MAX })
      return NextResponse.json({ success: true, data: { ids: rows.map((r) => r.id), capped: rows.length === LIST_IDS_MAX } })
    }

    if (listView) {
      // A sort by a hidden column would leak its order — it falls back to the name.
      const sort = (visible(sortFieldOf(sortKey)) ? COMPANY_LIST_SORTS[sortKey] : undefined) ?? COMPANY_LIST_SORTS.name_asc
      const ownSortDef = ownSort && visible("customFields") ? ownDefs.find((def) => def.fieldName === ownSort.field) : undefined
      const textSort = TEXT_SORT.exec(sortKey)
      const byValue = ownSort && ownSortDef
        ? { def: ownSortDef, direction: ownSort.direction, column: "customFields" }
        : textSort && visible(textSort[1])
          ? { def: { fieldType: "text", options: [] }, direction: textSort[2] as "asc" | "desc", column: textSort[1] }
          : null
      // The page's ids in the order of a value; null — more companies match than are sorted.
      const ownPage = byValue
        ? await valueSortedPage({
            read: async (take) => {
              const rows: (Record<string, unknown> & { id: string; name: string })[] = await prisma.company.findMany({
                where, select: { id: true, name: true, [byValue.column]: true }, orderBy: { id: "asc" }, take,
              })
              return rows.map((row) => ({ id: row.id, name: row.name, value: ownSortDef ? ownSortValue(row.customFields, ownSortDef.fieldName) : row[byValue.column] }))
            },
            def: byValue.def, direction: byValue.direction, locale, skip, take: limit,
          })
        : undefined
      // How many companies each category holds for this reader — the screen's
      // category choice shows them, so a company moved to «Partner» can be found.
      const categoriesWhere = (await applyRecordFilter(orgId, userId, role, "company", {
        organizationId: orgId,
        category: { in: LISTED_CATEGORIES },
      })) as Prisma.CompanyWhereInput
      const [companies, total, byStatus, byCategory] = await Promise.all([
        ownPage
          ? prisma.company.findMany({ where: { AND: [where, { id: { in: ownPage } }] }, select: COMPANY_LIST_SELECT })
              .then((rows: { id: string }[]) => inOrderOf(ownPage, rows))
          : prisma.company.findMany({
              where,
              skip,
              take: limit,
              // id last: equal names must not swap places between two pages.
              orderBy: [...sort, { id: "asc" }],
              select: COMPANY_LIST_SELECT,
            }),
        prisma.company.count({ where }),
        prisma.company.groupBy({ by: ["status"], where: tabsWhere, _count: { _all: true } }),
        prisma.company.groupBy({ by: ["category"], where: categoriesWhere, _count: { _all: true } }),
      ])
      // Every category the screen can switch to, with zero for an empty one.
      const categoryCounts: Record<string, number> = Object.fromEntries(LISTED_CATEGORIES.map((c) => [c, 0]))
      for (const row of byCategory) categoryCounts[row.category] = row._count._all
      const statusCounts: Record<string, number> = {}
      for (const row of byStatus) statusCounts[row.status] = row._count._all
      const allCount = Object.values(statusCounts).reduce((n, c) => n + c, 0)
      return NextResponse.json({
        success: true,
        data: {
          companies: companies.map((c) => filterEntityFields(c, fieldPerms, role)),
          total,
          page,
          limit,
          search,
          statusCounts,
          allCount,
          categoryCounts,
          ...(ownPage === null ? { sortDeclined: true } : {}),
        },
      })
    }

    const baseWhere = { organizationId: orgId, category: { notIn: [...NON_CUSTOMER_COMPANY_CATEGORIES] } }

    const [companies, total, agg] = await Promise.all([
      prisma.company.findMany({
        where,
        skip,
        take: limit,
        orderBy: { name: "asc" },
        include: {
          _count: { select: { contacts: true, deals: true, contracts: true } },
          slaPolicy: { select: { id: true, name: true, priority: true, resolutionHours: true } },
        },
      }),
      prisma.company.count({ where }),
      prisma.company.aggregate({
        where: baseWhere,
        _sum: { userCount: true },
        _count: true,
      }),
    ])

    // Apply field-level permissions
    const filteredCompanies = companies.map((c: any) => filterEntityFields(c, fieldPerms, role))

    const totalUsers = agg._sum.userCount || 0
    const totalContacts = await prisma.contact.count({ where: { organizationId: orgId } })

    return NextResponse.json({
      success: true,
      data: { companies: filteredCompanies, total, page, limit, search, totalUsers, totalContacts },
    })
  } catch (e) {
    console.error("Companies API error:", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("companies", "write", async (req, { orgId, role }) => {

  const body = await req.json()
  const parsed = createCompanySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }
  const voen = voenInput(parsed.data.voen)
  if (!voen.ok) return NextResponse.json({ error: "VÖEN is ten digits", code: "INVALID_VOEN" }, { status: 400 })

  try {
    // Filter writable fields
    const fieldPerms = await getFieldPermissions(orgId, role, "company")
    const allowedData = filterWritableFields({ ...parsed.data, voen: voen.value, director: parsed.data.director?.trim() || null }, fieldPerms, role)

    // The organisation's own fields: sent by the form — every required one is asked for;
    // not sent (an integration) or not this role's to write — the defaults.
    const { customFields: sentOwnFields, ...columns } = allowedData as Record<string, unknown> & { customFields?: Record<string, unknown> }
    const customFields = await newRecordOwnFields(prisma, orgId, "company", sentOwnFields && { patch: sentOwnFields, role })

    const company = await prisma.company.create({
      data: { organizationId: orgId, ...columns, customFields },
    })
    logAudit(orgId, "create", "company", company.id, company.name)
    createNotification({
      organizationId: orgId,
      type: "info",
      title: "Новая компания",
      message: `Добавлена компания «${company.name}»`,
      entityType: "company",
      entityId: company.id,
    }).catch(() => {})
    // S4 auto-routing — notify reps of any territory whose rules match the
    // new company's profile (fire-and-forget; never blocks creation).
    routeNewCompanyToTerritories(prisma, {
      orgId,
      company: {
        id: company.id,
        name: company.name,
        country: company.country,
        industry: company.industry,
        employeeCount: company.employeeCount,
      },
    }).catch(() => {})
    return NextResponse.json({ success: true, data: company }, { status: 201 })
  } catch (e) {
    if (e instanceof CrmCommandError) return ownFieldRefusal(e)
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
