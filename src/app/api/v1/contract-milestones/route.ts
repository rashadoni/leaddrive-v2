/**
 * CLM Slice 5d — Org-wide Contract Milestones list
 *
 * GET /api/v1/contract-milestones
 *   Returns all ContractMilestones across ALL contracts in the org (org-scoped,
 *   read-only). Each row is joined with the parent contract (contractNumber,
 *   title) and the owner user (name).
 *
 * Query params:
 *   status=pending|in_progress|completed|cancelled  — filter by milestone status
 *   overdue=true                                    — the due DAY is before today AND status NOT IN (completed, cancelled)
 *   upcoming=N                                      — the due day is today or within N days AND status NOT IN (completed, cancelled)
 *   open=1                                          — only open deadlines (not completed or cancelled)
 *   mine=1                                          — only the ones the signed-in person watches (ownerUserId)
 *   party=ours|counterparty                         — whose obligation («Сроки и обязательства»)
 *   companyId=… | contactId=…                       — one counterparty's («Договоры → Контрагенты»)
 *   page=1                                          — 1-based page index (default 1)
 *   pageSize=50                                     — rows per page (default 50, max 200)
 *
 * Each row says who added it (`createdByName`) and whether the contract AI found it (`foundByAi`): «Сроки и
 * обязательства» shows where a deadline came from. The dates contracts have by themselves are another route's
 * (./automatic).
 *
 * requireAuth("contracts", "read"). Org-scoped; no cross-tenant leak possible.
 * Read-only: per-contract create/update/delete stays on /contracts/[id]/milestones.
 */
import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { startOfUtcDay } from "@/lib/contract-lifecycle/expire-ended"

type MilestoneRow = Prisma.ContractMilestoneGetPayload<{
  select: {
    id:          true
    contractId:  true
    label:       true
    description: true
    dueAt:       true
    completedAt: true
    status:      true
    ownerUserId: true
    createdAt:   true
    updatedAt:   true
    party: true
    repeat: true
    eventText: true
    eventAt: true
    afterEventDays: true
    afterEventWorkingDays: true
    remindDaysBefore: true
    clauseRef: true
    createdBy: true
    metadata: true
    contract: { select: { id: true; contractNumber: true; title: true; status: true; company: { select: { name: true } } } }
  }
}>

const VALID_STATUSES = ["pending", "in_progress", "completed", "cancelled"] as const
type MilestoneStatus = (typeof VALID_STATUSES)[number]
const TERMINAL_STATUSES: MilestoneStatus[] = ["completed", "cancelled"]

const PAGE_SIZE_MAX = 200
const PAGE_SIZE_DEFAULT = 50

export const GET = withRlsAuth("contracts", "read", async (req, auth) => {
  const orgId = auth.orgId

  const sp = req.nextUrl.searchParams

  // --- Filter params ---
  const statusParam = sp.get("status")
  const overdue = sp.get("overdue") === "true"
  const upcomingRaw = sp.get("upcoming")
  const upcomingDays = upcomingRaw ? parseInt(upcomingRaw, 10) : null

  // --- Pagination ---
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1)
  const pageSize = Math.min(
    PAGE_SIZE_MAX,
    Math.max(1, parseInt(sp.get("pageSize") ?? String(PAGE_SIZE_DEFAULT), 10) || PAGE_SIZE_DEFAULT),
  )

  // --- Build where clause ---
  // «Overdue» is a day that has passed: on its own day a deadline is «today», as the card and the
  // reminder say (deadlineState, src/lib/clm/contract-deadlines.ts). Days are UTC, as there.
  const today = startOfUtcDay(new Date())

  // Status filter (validate against enum, ignore unknown values)
  const statusFilter: MilestoneStatus | undefined =
    statusParam && (VALID_STATUSES as readonly string[]).includes(statusParam)
      ? (statusParam as MilestoneStatus)
      : undefined

  // Overdue = due day before today AND status NOT in (completed, cancelled)
  // Upcoming = due day in [today, today + N days] AND status NOT in (completed, cancelled)
  // These are mutually exclusive; overdue wins if both params set.
  //
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = { organizationId: orgId }
  const upcomingActive = !overdue && upcomingDays !== null && !isNaN(upcomingDays) && upcomingDays > 0

  // Overdue and upcoming stay mutually exclusive — that part is deliberate and
  // documented above. The STATUS filter is different: it used to be dropped
  // whenever either of those was on, so a user picking "overdue" and "in
  // progress" silently got every overdue milestone. The screen showed a
  // selected status and ignored it, which is worse than refusing the
  // combination, because nothing said so.
  //
  // Status now NARROWS the date window instead of competing with it. Choosing a
  // terminal status together with overdue yields nothing — correct, since a
  // completed milestone is not overdue — and an empty list is an honest answer
  // where a full one was a lie.
  if (overdue) {
    where.dueAt = { lt: today }
  } else if (upcomingActive) {
    where.dueAt = { gte: today, lt: new Date(today.getTime() + ((upcomingDays as number) + 1) * 24 * 60 * 60 * 1000) }
  }

  // «Сроки и обязательства»: the deadlines page reads open ones, its own or everybody's, of one side.
  if (sp.get("open") === "1" && !overdue && !upcomingActive) where.status = { notIn: TERMINAL_STATUSES }
  if (sp.get("mine") === "1") where.ownerUserId = auth.userId ?? "__nobody__"
  const party = sp.get("party")
  if (party === "ours" || party === "counterparty") where.party = party
  // «Договоры → Контрагенты»: one counterparty's deadlines — a company's, or a private person's contracts (no company).
  const companyId = sp.get("companyId")
  const contactId = sp.get("contactId")
  if (companyId) where.contract = { organizationId: orgId, companyId }
  else if (contactId) where.contract = { organizationId: orgId, contactId, companyId: null }

  if (overdue || upcomingActive) {
    where.AND = [
      { status: { notIn: TERMINAL_STATUSES } },
      ...(statusFilter ? [{ status: statusFilter }] : []),
    ]
  } else if (statusFilter) {
    where.status = statusFilter
  }

  try {
    const total = await prisma.contractMilestone.count({ where })
    const rows: MilestoneRow[] = await prisma.contractMilestone.findMany({
      where,
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id:          true,
        contractId:  true,
        label:       true,
        description: true,
        dueAt:       true,
        completedAt: true,
        status:      true,
        ownerUserId: true,
        createdAt:   true,
        updatedAt:   true,
        party: true,
        repeat: true,
        eventText: true,
        eventAt: true,
        afterEventDays: true,
        afterEventWorkingDays: true,
        remindDaysBefore: true,
        clauseRef: true,
        createdBy: true,
        metadata: true,
        contract: {
          select: {
            id:             true,
            contractNumber: true,
            title:          true,
            status:         true,
            company:        { select: { name: true } },
          },
        },
      },
    })

    // Attach owner name (optional; ownerUserId may be null). We batch-load in
    // a single extra query to avoid N+1.
    // The same lookup names who added a deadline: the page says where each row came from.
    const ownerIds: string[] = [...new Set(
      rows.flatMap((r) => [r.ownerUserId, r.createdBy]).filter((id): id is string => id !== null)
    )]
    const ownerMap = new Map<string, string | null>()
    if (ownerIds.length > 0) {
      const owners = await prisma.user.findMany({
        where: { id: { in: ownerIds }, organizationId: orgId },
        select: { id: true, name: true },
      })
      for (const o of owners) ownerMap.set(o.id, o.name)
    }

    const data = rows.map((m) => ({
      id: m.id,
      contractId: m.contractId,
      contractNumber: m.contract.contractNumber,
      contractTitle: m.contract.title,
      label: m.label,
      description: m.description,
      dueAt: m.dueAt,
      completedAt: m.completedAt,
      status: m.status,
      isOverdue:
        !TERMINAL_STATUSES.includes(m.status as MilestoneStatus) && m.dueAt !== null && m.dueAt < today,
      party: m.party,
      repeat: m.repeat,
      eventText: m.eventText,
      eventAt: m.eventAt,
      afterEventDays: m.afterEventDays,
      afterEventWorkingDays: m.afterEventWorkingDays,
      remindDaysBefore: m.remindDaysBefore,
      clauseRef: m.clauseRef,
      contractStatus: m.contract.status,
      companyName: m.contract.company?.name ?? null,
      ownerUserId: m.ownerUserId,
      ownerName: m.ownerUserId ? (ownerMap.get(m.ownerUserId) ?? null) : null,
      createdByName: m.createdBy ? (ownerMap.get(m.createdBy) ?? null) : null,
      // The card marks a deadline it made from an obligation the contract AI found (`metadata.foundByAi`).
      foundByAi: (m.metadata as { foundByAi?: unknown } | null)?.foundByAi === true,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    }))

    return NextResponse.json({
      success: true,
      data,
      pagination: {
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      },
    })
  } catch (e) {
    console.error("[contract-milestones GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
