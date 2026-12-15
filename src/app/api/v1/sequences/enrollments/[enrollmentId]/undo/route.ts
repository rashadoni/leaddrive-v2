import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { readStepLog, undoable } from "@/lib/sequence-step-log"

/**
 * POST /api/v1/sequences/enrollments/[enrollmentId]/undo
 *
 * «Вернуть» — takes back the reader's own last press on this sequence: the step is current again on the day it
 * was due, the timeline row the press wrote is gone, a stopped plan goes on. For ten minutes, and never a letter
 * that has been sent (src/lib/sequence-step-log.ts). Compare-and-set on `updatedAt`: if the client's reply, the
 * runner or a colleague changed the enrollment since, nothing is taken back.
 */
export const POST = withRlsAuth(undefined, undefined, async (_req, auth, { params }: { params: Promise<{ enrollmentId: string }> }) => {
  const { enrollmentId } = await params
  const enrollment = await prisma.sequenceEnrollment.findFirst({ where: { id: enrollmentId, organizationId: auth.orgId } })
  if (!enrollment) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const entry = undoable(enrollment, auth.userId ?? null, new Date())
  const nothing = () => NextResponse.json({ error: "Nothing to take back", code: "NOTHING_TO_UNDO" }, { status: 409 })
  if (!entry) return nothing()

  // A stop by «the client answered» stamped the reply itself; one the CRM caught earlier stays.
  const ownReply = entry.what === "stopped" && enrollment.repliedAt?.toISOString() === entry.at
  const done = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const back = await tx.sequenceEnrollment.updateMany({
      where: { id: enrollment.id, organizationId: auth.orgId, updatedAt: enrollment.updatedAt },
      data: {
        status: "active",
        currentStep: entry.step,
        nextStepAt: entry.dueAt ? new Date(entry.dueAt) : new Date(),
        completedAt: null,
        stoppedAt: null,
        exitReason: null,
        lastOutcome: null,
        ...(ownReply ? { repliedAt: null } : {}),
        stepLog: readStepLog(enrollment.stepLog).slice(0, -1) as unknown as Prisma.InputJsonValue,
      },
    })
    if (back.count === 0) return false
    if (entry.activityId) await tx.activity.deleteMany({ where: { id: entry.activityId, organizationId: auth.orgId } })
    return true
  })
  if (!done) return nothing()
  return NextResponse.json({ success: true })
})
