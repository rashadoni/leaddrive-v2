/**
 * Recording a termination — one transaction step shared by «Расторгнуть договор» (POST …/terminate) and the letter
 * that gives notice of termination (POST …/letters, kind `termination_notice`; owner 2026-12-07: «пофикси» — the
 * letter said the contract ends on a day, and the card went on as if nothing were said).
 *
 * The caller has planned it (`planTermination`, src/lib/clm/contract-closing.ts) and holds the contract's row lock.
 * Here: the contract gets its day (and «Расторгнут» at once when the day is today or past), the renewal reminders
 * still pending are superseded, an immediate termination voids the e-sign invitations still out, and one audit row
 * says who, when and why. A day still to come stays withdrawable on the card until then, as always.
 */
import type { Prisma } from "@prisma/client"
import { logAudit } from "@/lib/prisma"
import { voidOpenEnvelopes } from "@/lib/clm/void-open-envelopes"
import type { TerminationReason } from "@/lib/clm/contract-closing"

/** The contract changed between the read and the write: another decision, refused. */
export class TerminationConflict extends Error {}

export interface TerminationPlan {
  date: Date
  day: string
  reason: TerminationReason
  note: string | null
  immediate: boolean
}

export async function recordTermination(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string
    contractId: string
    title: string
    /** The status read before the lock: the write happens only if it is still that. */
    fromStatus: string
    plan: TerminationPlan
    userId: string
    now: Date
    /** The signed agreement filed with it (purpose «termination_copy»). */
    agreementFileId?: string | null
    /** The letter that gave notice of it. */
    letter?: { id: string; number: number } | null
    ipAddress?: string | null
    userAgent?: string | null
  },
): Promise<{ status: string }> {
  const { orgId, contractId, plan, userId, now } = input
  const moved = await tx.contract.updateMany({
    where: { id: contractId, organizationId: orgId, status: input.fromStatus, terminationDate: null },
    data: {
      ...(plan.immediate ? { status: "terminated" } : {}),
      terminationDate: plan.date,
      terminationReason: plan.reason,
      closeNote: plan.note,
      closedBy: userId,
      closedAt: now,
    },
  })
  if (moved.count !== 1) throw new TerminationConflict("The contract changed concurrently")

  // An ending contract is renewed no more.
  const superseded = await tx.contractRenewalAlert.updateMany({
    where: { contractId, organizationId: orgId, status: "pending" },
    data: { status: "superseded" },
  })
  const voidedEnvelopes = plan.immediate
    ? await voidOpenEnvelopes(tx, {
      orgId,
      contractId,
      scope: "all",
      reason: "contract_terminated",
      actorUserId: userId,
      at: now,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    })
    : 0

  await logAudit(orgId, "update", "contract", contractId, input.title, {
    oldValue: plan.immediate ? { status: { old: input.fromStatus, new: "terminated" } } : { terminationDate: null },
    newValue: {
      ...(plan.immediate ? { status: "terminated" } : {}),
      reason: plan.immediate ? "terminated" : "termination_scheduled",
      terminationDate: plan.day,
      terminationReason: plan.reason,
      note: plan.note,
      fileId: input.agreementFileId ?? null,
      ...(input.letter ? { letterId: input.letter.id, letterNumber: input.letter.number } : {}),
      supersededRenewalAlerts: superseded.count,
      voidedEnvelopes,
    },
    userId,
  }, tx)
  return { status: plan.immediate ? "terminated" : input.fromStatus }
}
