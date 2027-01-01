import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"

/** A demo that is on its way, waiting to be opened, or being looked at right now. */
export const LIVE_DEMO_STATUSES = ["ISSUING", "SENT", "OTP_SENT", "OTP_VERIFIED", "ACTIVE", "DELIVERY_FAILED"]

type Tx = Prisma.TransactionClient

/** Close every live demo of these requests: the link stops working and an open one is thrown out. */
async function revokeDemosOf(tx: Tx, requestIds: string[], by: { actor: string; reason: string; trail: string }, now: Date): Promise<number> {
  const live = await tx.demoGrant.findMany({ where: { requestId: { in: requestIds }, status: { in: LIVE_DEMO_STATUSES } }, select: { id: true } })
  if (!live.length) return 0
  await tx.demoGrant.updateMany({
    // The status again: a grant that completed or expired between the read and
    // this write keeps its real ending instead of becoming REVOKED.
    where: { id: { in: live.map((grant) => grant.id) }, status: { in: LIVE_DEMO_STATUSES } },
    data: {
      status: "REVOKED",
      revokedAt: now,
      revokedBy: by.actor,
      revocationReason: by.reason,
      verificationHash: null,
      verificationExpiresAt: null,
      sessionHash: null,
    },
  })
  await tx.demoAccessEvent.createMany({
    data: live.map((grant) => ({ grantId: grant.id, eventType: "REVOKED", metadata: { reason: by.trail, actorId: by.actor } })),
  })
  return live.length
}

/**
 * Refuse a request, or close a demo that was allowed: one path for the owner's page and for Demo
 * Center. False — there is no such request or it is refused already.
 */
export async function refuseDemoRequest(input: { id: string; actor: string; reason: string; now?: Date }): Promise<{ wasWaiting: boolean } | false> {
  const now = input.now ?? new Date()
  return await runWithRlsBypass(() => prisma.$transaction(async (tx: Tx) => {
    const before = await tx.demoRequest.findUnique({ where: { id: input.id }, select: { status: true } })
    const refused = await tx.demoRequest.updateMany({
      where: { id: input.id, status: { not: "REJECTED" } },
      data: { status: "REJECTED", reviewedAt: now, reviewedBy: input.actor, rejectionReason: input.reason },
    })
    if (!refused.count) return false as const
    await revokeDemosOf(tx, [input.id], { actor: input.actor, reason: input.reason, trail: "request_rejected" }, now)
    return { wasWaiting: before?.status !== "FULFILLED" }
  }))
}

/** One open demo per company: allowing a new request closes what the company had open before. A company abroad has no VÖEN and is known by the address. */
export async function closeOtherDemosOfCompany(input: { voen: string | null; emailAbroad?: string | null; exceptRequestId: string; actor: string; now?: Date }): Promise<number> {
  const company = input.voen ? { voen: input.voen } : input.emailAbroad ? { voen: null, email: input.emailAbroad } : null
  if (!company) return 0
  return await runWithRlsBypass(() => prisma.$transaction(async (tx: Tx) => {
    const others = await tx.demoRequest.findMany({ where: { ...company, id: { not: input.exceptRequestId } }, select: { id: true } })
    if (!others.length) return 0
    return await revokeDemosOf(tx, others.map((row) => row.id), { actor: input.actor, reason: "Another request of the same company was allowed", trail: "superseded" }, input.now ?? new Date())
  }))
}
