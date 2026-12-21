/**
 * «Сроки и обязательства» of a contract — list and create (src/lib/clm/contract-deadlines.ts).
 *
 * GET  /api/v1/contracts/[id]/milestones — the contract's deadlines, the dated first, then the ones
 *      waiting for an event. requireAuth("contracts", "read").
 * POST /api/v1/contracts/[id]/milestones — a deadline: label; a day (`dueAt`), or an event
 *      (`eventText`, `afterEventDays`, `afterEventWorkingDays`); `repeat: "monthly"`; whose
 *      (`party`); who watches it (`ownerUserId`, an active user of this organization); how early to
 *      remind (`remindDaysBefore`); the clause (`clauseRef`). requireAuth("contracts", "write").
 *
 * Refusals carry a `code` the card turns into words. All rows scoped to the organization; the
 * contract must be the organization's (404 otherwise).
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { createDeadlineSchema, deadlineRowProblem, isDeadlineCheckViolation } from "@/lib/clm/contract-deadline-input"

export const GET = withRlsAuth("contracts", "read", async (_req: NextRequest, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const { id } = await params

  try {
    const contract = await prisma.contract.findFirst({ where: { id, organizationId: orgId }, select: { id: true } })
    if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const milestones = await prisma.contractMilestone.findMany({
      where: { organizationId: orgId, contractId: id },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    })

    return NextResponse.json({ success: true, data: milestones })
  } catch (e) {
    console.error("[milestones GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("contracts", "write", async (req: NextRequest, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const userId = auth.userId
  const { id } = await params

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }) }

  const parsed = createDeadlineSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message, code: "DEADLINE_INVALID" }, { status: 400 })
  }
  const input = parsed.data
  const columns = {
    dueAt: input.dueAt ?? null,
    eventText: input.eventText ?? null,
    eventAt: null,
    repeat: input.repeat ?? null,
  }
  const problem = deadlineRowProblem(columns)
  if (problem) return NextResponse.json({ error: problem, code: problem }, { status: 400 })

  try {
    const contract = await prisma.contract.findFirst({ where: { id, organizationId: orgId }, select: { id: true } })
    if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 })

    if (input.ownerUserId) {
      const owner = await prisma.user.findFirst({
        where: { id: input.ownerUserId, organizationId: orgId, isActive: true },
        select: { id: true },
      })
      if (!owner) return NextResponse.json({ error: "OWNER_NOT_FOUND", code: "OWNER_NOT_FOUND" }, { status: 400 })
    }

    const status = input.status ?? "pending"
    const milestone = await prisma.contractMilestone.create({
      data: {
        organizationId: orgId,
        contractId: id,
        label: input.label,
        description: input.description ?? null,
        ...columns,
        party: input.party ?? "ours",
        afterEventDays: input.afterEventDays ?? null,
        afterEventWorkingDays: input.afterEventWorkingDays ?? false,
        remindDaysBefore: input.remindDaysBefore ?? null,
        clauseRef: input.clauseRef || null,
        status,
        completedAt: status === "completed" ? new Date() : null,
        ownerUserId: input.ownerUserId ?? null,
        metadata: (input.metadata ?? {}) as object,
        createdBy: userId ?? null,
      },
    })

    return NextResponse.json({ success: true, data: milestone }, { status: 201 })
  } catch (e) {
    if (isDeadlineCheckViolation(e)) return NextResponse.json({ error: "DEADLINE_INVALID", code: "DEADLINE_INVALID" }, { status: 400 })
    console.error("[milestones POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
