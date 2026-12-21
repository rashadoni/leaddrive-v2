/**
 * «Готово» and «Наступило» of a contract deadline (src/lib/clm/contract-deadlines.ts).
 *
 * POST /api/v1/contracts/[id]/milestones/[milestoneId]/progress  { step: "done" | "event" }
 *   done  — a monthly deadline moves to its next day past today and stays open; any other closes.
 *   event — the event of a deadline waiting for it happened today: the day is today plus its days.
 *
 * Compare-and-swap on what was read (status, day, event), so two clicks — or a click and the
 * reminder job — never move a monthly deadline twice. 409 `DEADLINE_NOT_OPEN` / `DEADLINE_NOT_WAITING`
 * when the row is no longer what the click was about. The step is written to the contract's journal.
 * Who may: whoever edits contracts, and the person who watches this deadline — a sales rep who only
 * reads contracts marks their own deadline done (403 `DEADLINE_FORBIDDEN` for anyone else).
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { doneChange, eventChange, isOpen, isWaitingForEvent } from "@/lib/clm/contract-deadlines"

const bodySchema = z.object({ step: z.enum(["done", "event"]) })

export const POST = withRlsAuth("contracts", "read", async (req, auth, { params }: { params: Promise<{ id: string; milestoneId: string }> }) => {
  const orgId = auth.orgId
  const { id, milestoneId } = await params

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }) }
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: "step must be done or event" }, { status: 400 })
  const { step } = parsed.data

  try {
    const row = await prisma.contractMilestone.findFirst({
      where: { id: milestoneId, organizationId: orgId, contractId: id },
      include: { contract: { select: { title: true, contractNumber: true } } },
    })
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const mayEdit = Boolean(auth.role && checkPermission(auth.role as Role, "contracts", "write"))
    if (!mayEdit && (!auth.userId || row.ownerUserId !== auth.userId)) {
      return NextResponse.json({ error: "DEADLINE_FORBIDDEN", code: "DEADLINE_FORBIDDEN" }, { status: 403 })
    }

    const now = new Date()
    const read = { id: milestoneId, organizationId: orgId, contractId: id, status: row.status, dueAt: row.dueAt, eventAt: row.eventAt }
    let data: Record<string, unknown>
    let journal: Record<string, unknown>

    if (step === "done") {
      if (!isOpen(row)) return NextResponse.json({ error: "DEADLINE_NOT_OPEN", code: "DEADLINE_NOT_OPEN" }, { status: 409 })
      if (row.dueAt === null) return NextResponse.json({ error: "DEADLINE_NOT_OPEN", code: "DEADLINE_NOT_OPEN" }, { status: 409 })
      const metadata = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {}
      const change = doneChange(row, now, metadata.monthlyDay)
      if (change.kind === "next") {
        const done = Array.isArray(metadata.done) ? (metadata.done as unknown[]).slice(-23) : []
        // The day of the month is kept beside the date: the 31st, due on 28 February, is the 31st again in March.
        data = {
          dueAt: change.dueAt,
          lastRemindedAt: null,
          metadata: { ...metadata, monthlyDay: change.monthlyDay, done: [...done, { for: row.dueAt.toISOString(), at: now.toISOString() }] },
        }
        journal = { deadline: row.label, step: "done", repeat: "monthly", next: change.dueAt.toISOString() }
      } else {
        data = { status: "completed", completedAt: change.completedAt }
        journal = { deadline: row.label, step: "done" }
      }
    } else {
      if (!isOpen(row) || !isWaitingForEvent(row)) {
        return NextResponse.json({ error: "DEADLINE_NOT_WAITING", code: "DEADLINE_NOT_WAITING" }, { status: 409 })
      }
      const change = eventChange(row, now)
      data = { eventAt: change.eventAt, dueAt: change.dueAt, lastRemindedAt: null }
      journal = { deadline: row.label, step: "event", event: row.eventText, due: change.dueAt.toISOString() }
    }

    const result = await prisma.contractMilestone.updateMany({ where: read, data })
    if (result.count === 0) {
      return NextResponse.json({ error: step === "done" ? "DEADLINE_NOT_OPEN" : "DEADLINE_NOT_WAITING", code: step === "done" ? "DEADLINE_NOT_OPEN" : "DEADLINE_NOT_WAITING" }, { status: 409 })
    }

    await logAudit(orgId, "update", "contract", id, row.contract.title ?? row.contract.contractNumber ?? id, {
      newValue: journal,
      ...(auth.userId ? { userId: auth.userId } : {}),
    })

    const updated = await prisma.contractMilestone.findFirst({ where: { id: milestoneId, organizationId: orgId, contractId: id } })
    return NextResponse.json({ success: true, data: updated })
  } catch (e) {
    console.error("[milestones progress]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
