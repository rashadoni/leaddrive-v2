/**
 * CLM Slice 5a — Contract Milestone: single-item operations
 *
 * PATCH /api/v1/contracts/[id]/milestones/[milestoneId]
 *   Update label/description/dueAt/status/ownerUserId/metadata.
 *   status → "completed"  sets completedAt = now (idempotent if already set).
 *   status → other value  clears completedAt.
 *   ownerUserId validated same-org (400 if foreign or inactive).
 *   Full-predicate CAS: updateMany({id, organizationId, contractId}), count===1 → 404.
 *   requireAuth("contracts", "write")
 *
 * DELETE /api/v1/contracts/[id]/milestones/[milestoneId]
 *   Full-predicate CAS: deleteMany({id, organizationId, contractId}), count===1 → 404.
 *   requireAuth("contracts", "delete")
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { deadlineRowProblem, isDeadlineCheckViolation, patchDeadlineSchema } from "@/lib/clm/contract-deadline-input"

export const PATCH = withRlsAuth("contracts", "write", async (req, auth, { params }: { params: Promise<{ id: string; milestoneId: string }> }) => {
  const orgId = auth.orgId
  const { id, milestoneId } = await params

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }) }

  const parsed = patchDeadlineSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message, code: "DEADLINE_INVALID" }, { status: 400 })
  }

  const { label, description, dueAt, status, ownerUserId, metadata } = parsed.data
  // «Сроки и обязательства» (src/lib/clm/contract-deadlines.ts): the kind of deadline and who watches it.
  const deadline = {
    party: parsed.data.party,
    repeat: parsed.data.repeat,
    eventText: parsed.data.eventText,
    afterEventDays: parsed.data.afterEventDays,
    afterEventWorkingDays: parsed.data.afterEventWorkingDays,
    remindDaysBefore: parsed.data.remindDaysBefore,
    clauseRef: parsed.data.clauseRef === undefined ? undefined : parsed.data.clauseRef || null,
  }

  try {
    // Validate ownerUserId same-org guard (when being set to a non-null value)
    if (ownerUserId != null && ownerUserId !== undefined) {
      const owner = await prisma.user.findFirst({
        where: { id: ownerUserId, organizationId: orgId, isActive: true },
        select: { id: true },
      })
      if (!owner) {
        return NextResponse.json(
          { error: "OWNER_NOT_FOUND", code: "OWNER_NOT_FOUND" },
          { status: 400 },
        )
      }
    }

    // Build the data payload
    const now = new Date()
    const data: Record<string, unknown> = {}
    if (label       !== undefined) data.label       = label
    if (description !== undefined) data.description = description
    if (dueAt       !== undefined) data.dueAt       = dueAt
    if (metadata    !== undefined) data.metadata    = metadata
    if (ownerUserId !== undefined) data.ownerUserId = ownerUserId
    for (const [key, value] of Object.entries(deadline)) if (value !== undefined) data[key] = value

    // The row the change leaves must still be a deadline: a day, or an event still awaited.
    const touchesKind = dueAt !== undefined || deadline.eventText !== undefined || deadline.repeat !== undefined
    if (touchesKind) {
      const current = await prisma.contractMilestone.findFirst({
        where: { id: milestoneId, organizationId: orgId, contractId: id },
        select: { dueAt: true, eventText: true, eventAt: true, repeat: true },
      })
      if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 })
      const next = {
        dueAt: dueAt !== undefined ? dueAt : current.dueAt,
        eventText: deadline.eventText !== undefined ? deadline.eventText : current.eventText,
        // a new event («после события» chosen again) waits anew
        eventAt: deadline.eventText !== undefined && deadline.eventText !== current.eventText ? null : current.eventAt,
        repeat: deadline.repeat !== undefined ? deadline.repeat : current.repeat,
      }
      const problem = deadlineRowProblem(next)
      if (problem) return NextResponse.json({ error: problem, code: problem }, { status: 400 })
      if (next.eventAt !== current.eventAt) data.eventAt = next.eventAt
    }

    if (status !== undefined) {
      data.status = status
      if (status === "completed") {
        // Only set completedAt if not already set (idempotent)
        const existing = await prisma.contractMilestone.findFirst({
          where: { id: milestoneId, organizationId: orgId, contractId: id },
          select: { completedAt: true },
        })
        data.completedAt = existing?.completedAt ?? now
      } else {
        // Transitioning away from completed → clear completedAt
        data.completedAt = null
      }
    }

    // Full-predicate CAS: all three predicates must match
    const result = await prisma.contractMilestone.updateMany({
      where: { id: milestoneId, organizationId: orgId, contractId: id },
      data,
    })

    if (result.count === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const updated = await prisma.contractMilestone.findFirst({
      where: { id: milestoneId, organizationId: orgId, contractId: id },
    })

    return NextResponse.json({ success: true, data: updated })
  } catch (e) {
    if (isDeadlineCheckViolation(e)) return NextResponse.json({ error: "DEADLINE_INVALID", code: "DEADLINE_INVALID" }, { status: 400 })
    console.error("[milestones PATCH]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRlsAuth("contracts", "delete", async (_req, auth, { params }: { params: Promise<{ id: string; milestoneId: string }> }) => {
  const orgId = auth.orgId
  const { id, milestoneId } = await params

  try {
    // Full-predicate CAS delete
    const result = await prisma.contractMilestone.deleteMany({
      where: { id: milestoneId, organizationId: orgId, contractId: id },
    })

    if (result.count === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    return NextResponse.json({ success: true, data: { deleted: milestoneId } })
  } catch (e) {
    console.error("[milestones DELETE]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
