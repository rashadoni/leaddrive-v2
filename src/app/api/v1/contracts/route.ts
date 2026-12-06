import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { normalizeContractRow } from "@/lib/prisma-decimal"
import { CONTRACT_STATUSES } from "@/lib/contract-lifecycle/types"
import { upsertRenewalAlerts } from "@/lib/contract-lifecycle/upsert-renewal-alerts"
import { isContractNumberTaken } from "@/lib/clm/contract-safety"
import { withRlsAuth } from "@/lib/with-rls"
import { nonNegativeFinancialAmountSchema } from "@/lib/validation/numeric"

const createContractSchema = z.object({
  contractNumber: z.string().min(1).max(100),
  title: z.string().min(1).max(255),
  companyId: z.string().max(64).optional(),
  dealId: z.string().max(64).optional(),
  contactId: z.string().max(64).optional(),
  type: z.string().max(60).optional(),
  status: z.literal("draft").optional(),
  startDate: z.string().max(40).optional(),
  endDate: z.string().max(40).optional(),
  valueAmount: nonNegativeFinancialAmountSchema.optional(),
  currency: z.string().max(10).optional(),
  notes: z.string().max(10_000).optional(),
})

/**
 * The list is bounded (audit 2026-12-05): `limit` went to the database as it came, so one request read
 * every contract with its full text, and a `limit` that was not a number ended in a 500. The contracts page
 * itself asks for 500 (src/app/(dashboard)/contracts/page.tsx) — hence the ceiling. Anything that is not a
 * number reads as the default.
 */
const MAX_LIST_LIMIT = 500
function listNumber(raw: string | null, fallback: number, max: number): number {
  const n = raw === null ? Number.NaN : Number.parseInt(raw, 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(1, n)) : fallback
}

/** A day the form or an API caller gave: "" and absent are «not given»; anything unreadable is refused. */
function dayGiven(raw: string | undefined): { ok: true; date: Date | undefined } | { ok: false } {
  if (raw === undefined || raw === "") return { ok: true, date: undefined }
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? { ok: false } : { ok: true, date }
}

export const GET = withRlsAuth("contracts", "read", async (req: NextRequest, auth) => {
  const orgId = auth.orgId

  const { searchParams } = new URL(req.url)
  const search = searchParams.get("search") || ""
  const page = listNumber(searchParams.get("page"), 1, 1_000_000)
  const limit = listNumber(searchParams.get("limit"), 50, MAX_LIST_LIMIT)
  const status = searchParams.get("status")
  const companyId = searchParams.get("companyId")
  // A private person's contracts, for the «Договоры» tab of their contact card (owner 2026-12-02).
  const contactId = searchParams.get("contactId")
  // The deal page lists its own contracts (src/components/deals/deal-contracts.tsx).
  const dealId = searchParams.get("dealId")
  const type = searchParams.get("type") || undefined
  const sortBy = searchParams.get("sortBy") || "date_desc"

  if (status && !(CONTRACT_STATUSES as readonly string[]).includes(status)) {
    return NextResponse.json(
      { error: `Invalid contract status filter "${status}"`, code: "INVALID_CONTRACT_STATUS" },
      { status: 400 },
    )
  }

  // tagIds: comma-separated list of ContractTag ids
  const tagIdsRaw = searchParams.get("tagIds")
  const tagIds = tagIdsRaw ? tagIdsRaw.split(",").filter(Boolean) : []

  // hasDeviations: "true" → contracts with ≥1 open (flagged) deviation
  const hasDeviationsRaw = searchParams.get("hasDeviations")
  const hasDeviations = hasDeviationsRaw === "true"

  // value range — ignore if not valid numbers
  const valueMinRaw = searchParams.get("valueMin")
  const valueMaxRaw = searchParams.get("valueMax")
  const valueMin = valueMinRaw && !isNaN(Number(valueMinRaw)) ? Number(valueMinRaw) : undefined
  const valueMax = valueMaxRaw && !isNaN(Number(valueMaxRaw)) ? Number(valueMaxRaw) : undefined

  // date range helpers — ignore invalid dates
  function parseDate(raw: string | null): Date | undefined {
    if (!raw) return undefined
    const d = new Date(raw)
    return isNaN(d.getTime()) ? undefined : d
  }
  const startFrom = parseDate(searchParams.get("startFrom"))
  const startTo = parseDate(searchParams.get("startTo"))
  const endFrom = parseDate(searchParams.get("endFrom"))
  const endTo = parseDate(searchParams.get("endTo"))

  // Sort map
  const orderBy = (() => {
    switch (sortBy) {
      case "date_asc": return { createdAt: "asc" as const }
      case "value_desc": return { valueAmount: "desc" as const }
      case "value_asc": return { valueAmount: "asc" as const }
      case "expiry": return { endDate: "asc" as const }
      case "company": return { company: { name: "asc" as const } }
      default: return { createdAt: "desc" as const } // date_desc
    }
  })()

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {
      organizationId: orgId,
      // Full-text: OR across title, contractNumber, notes, renderedBody, company.name
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              { contractNumber: { contains: search, mode: "insensitive" } },
              { notes: { contains: search, mode: "insensitive" } },
              { renderedBody: { contains: search, mode: "insensitive" } },
              { company: { name: { contains: search, mode: "insensitive" } } },
              // a contract with a private person names them, not a company
              { contact: { fullName: { contains: search, mode: "insensitive" } } },
            ],
          }
        : {}),
      ...(status ? { status } : {}),
      ...(companyId ? { companyId } : {}),
      ...(contactId ? { contactId } : {}),
      ...(dealId ? { dealId } : {}),
      ...(type ? { type } : {}),
      // Tag filter: contract must have ANY of the specified tags
      ...(tagIds.length > 0
        ? { tags: { some: { id: { in: tagIds }, organizationId: orgId } } }
        : {}),
      // CLM Slice 4c: contracts with at least one open (flagged) deviation.
      // organizationId: orgId is defense-in-depth (mirrors the tag filter pattern).
      ...(hasDeviations
        ? { deviationFlags: { some: { status: "flagged", organizationId: orgId } } }
        : {}),
      // Value range
      ...(valueMin !== undefined || valueMax !== undefined
        ? {
            valueAmount: {
              ...(valueMin !== undefined ? { gte: valueMin } : {}),
              ...(valueMax !== undefined ? { lte: valueMax } : {}),
            },
          }
        : {}),
      // Start date range
      ...(startFrom !== undefined || startTo !== undefined
        ? {
            startDate: {
              ...(startFrom ? { gte: startFrom } : {}),
              ...(startTo ? { lte: startTo } : {}),
            },
          }
        : {}),
      // End date range
      ...(endFrom !== undefined || endTo !== undefined
        ? {
            endDate: {
              ...(endFrom ? { gte: endFrom } : {}),
              ...(endTo ? { lte: endTo } : {}),
            },
          }
        : {}),
    }

    const [contracts, total] = await Promise.all([
      prisma.contract.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy,
        include: {
          company: { select: { id: true, name: true } },
          deal: { select: { id: true, name: true } },
          contact: { select: { id: true, fullName: true } },
          // FIX 2: org-filter tag reads — defense-in-depth vs implicit m2m
          tags: { where: { organizationId: orgId }, select: { id: true, name: true, color: true } },
          // CLM Slice 4c: include open deviation flags count for list indicator
          deviationFlags: {
            where: { status: "flagged" },
            select: { id: true, severity: true },
          },
        },
      }),
      prisma.contract.count({ where }),
    ])

    return NextResponse.json({
      success: true,
      data: { contracts: contracts.map(normalizeContractRow), total, page, limit, search },
    })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("contracts", "write", async (req: NextRequest, auth) => {
  const orgId = auth.orgId

  // A body that is not JSON is the caller's mistake: 400, not a 500 from the parser.
  const body = await req.json().catch(() => undefined)
  if (body === undefined) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  const parsed = createContractSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }
  // An unreadable date became «Invalid Date» and a 500 from the database; an end before the start was stored.
  const start = dayGiven(parsed.data.startDate)
  const end = dayGiven(parsed.data.endDate)
  if (!start.ok || !end.ok) {
    return NextResponse.json({ error: "A date of the contract is not a date", code: "INVALID_DATE" }, { status: 400 })
  }
  if (start.date && end.date && end.date.getTime() < start.date.getTime()) {
    return NextResponse.json({ error: "The contract ends before it starts", code: "END_BEFORE_START" }, { status: 400 })
  }

  try {
    // Cross-tenant FK guard: validate supplied companyId/dealId/contactId belong to
    // this org BEFORE the write. Mirrors the guard in contract-templates/:id/generate.
    if (parsed.data.companyId) {
      const c = await prisma.company.findFirst({
        where: { id: parsed.data.companyId, organizationId: orgId },
        select: { id: true },
      })
      if (!c) return NextResponse.json({ error: "Company not found in this tenant" }, { status: 404 })
    }
    if (parsed.data.dealId) {
      const d = await prisma.deal.findFirst({
        where: { id: parsed.data.dealId, organizationId: orgId },
        select: { id: true },
      })
      if (!d) return NextResponse.json({ error: "Deal not found in this tenant" }, { status: 404 })
    }
    if (parsed.data.contactId) {
      const ct = await prisma.contact.findFirst({
        where: { id: parsed.data.contactId, organizationId: orgId },
        select: { id: true },
      })
      if (!ct) return NextResponse.json({ error: "Contact not found in this tenant" }, { status: 404 })
    }

    const contract = await prisma.contract.create({
      data: {
        organizationId: orgId,
        ...parsed.data,
        startDate: start.date,
        endDate: end.date,
        // The author, as the wizard records it (create-contract-draft.ts): renewal reminders, the monthly
        // invoice notice and the «signed» notice go to this person; without one they went to everybody.
        ...(auth.userId ? { createdBy: auth.userId } : {}),
      },
      include: {
        company: { select: { id: true, name: true } },
        deal: { select: { id: true, name: true } },
        contact: { select: { id: true, fullName: true } },
      },
    })
    // Schedule renewal alerts if endDate is set. Fire-and-forget — contract
    // is already persisted; alert failure must not roll back the creation.
    if (contract.endDate) {
      upsertRenewalAlerts(orgId, contract.id, contract.endDate).catch((err) =>
        console.error("[contracts POST] upsertRenewalAlerts failed:", err),
      )
    }
    return NextResponse.json({ success: true, data: normalizeContractRow(contract) }, { status: 201 })
  } catch (e) {
    // One number, one contract, in an organization (src/lib/clm/contract-safety.ts).
    if (isContractNumberTaken(e)) {
      return NextResponse.json({ error: "CONTRACT_NUMBER_TAKEN", code: "CONTRACT_NUMBER_TAKEN" }, { status: 409 })
    }
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
