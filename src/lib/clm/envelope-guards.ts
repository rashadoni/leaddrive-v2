/**
 * In-flight e-sign envelope guard (closes the [P2] body-route asymmetry,
 * deferred 2026-06-09).
 *
 * An envelope in `sent | in_progress` was bound to the contract body
 * at send time. Bound envelopes already protect the SIGNED bytes (they pin a
 * frozen ContractVersion), so a body edit can't corrupt a live signature — but
 * editing mid-signing is still confusing (re-sends, "what did they see?") and
 * /amend has always blocked it. This module is the single source of truth for
 * that rule; /amend, PUT /body and POST /import-docx all gate through it.
 *
 * An envelope `created` and not sent holds no text (lifecycle audit 2026-12-05): the text is bound
 * when it is sent, nobody has a link, and there is no screen to void it. It used to count here, so a
 * send that failed half-way — the envelope made, the sending refused — left the contract's text
 * closed to every edit for ever. It no longer holds the text; whichever envelope is sent next closes
 * it (`voidOtherContractEnvelopes`).
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"

/** EsignEnvelope statuses of an envelope not over yet: made, or out for signature. */
export const IN_FLIGHT_ENVELOPE_STATUSES = ["created", "sent", "in_progress"] as const

/** Of those, the ones somebody may be signing: they hold the contract's text. */
export const TEXT_HOLDING_ENVELOPE_STATUSES = ["sent", "in_progress"] as const

/** Count the envelopes out for signature for a contract (org-scoped) — what holds its text from edits. */
export async function countInFlightEnvelopes(orgId: string, contractId: string): Promise<number> {
  return prisma.esignEnvelope.count({
    where: {
      contractId,
      organizationId: orgId,
      status: { in: [...TEXT_HOLDING_ENVELOPE_STATUSES] },
    },
  })
}

/**
 * Voids the contract's OWN other envelopes still out — every one but `keepEnvelopeId` — inside the
 * caller's transaction, which holds the contract's row lock (lifecycle audit 2026-12-05).
 *
 * Nothing closed an envelope that was replaced: sending the contract again left the first invitation
 * signable beside the second, and an envelope created and never sent stayed «created» for ever — there
 * is no screen to void one. Now the envelope being sent supersedes the rest, and the one that made the
 * contract active by signature voids the rest, as a paper signature always did (void-open-envelopes.ts,
 * scope "contract"; that function has no «all but this one»).
 *
 * Document envelopes (a protocol's, an act's) are not the contract's own and are left alone.
 * The signers' links die first and the envelope second — the order the signing page's own writes
 * take the two rows in.
 */
export async function voidOtherContractEnvelopes(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string
    contractId: string
    keepEnvelopeId: string
    reason: string
    /** null — the signer whose signature completed the kept envelope: nobody of the organization. */
    actorUserId: string | null
    at: Date
    ipAddress?: string | null
    userAgent?: string | null
  },
): Promise<number> {
  const others: Array<{ id: string }> = await tx.esignEnvelope.findMany({
    where: {
      organizationId: input.orgId,
      contractId: input.contractId,
      documentId: null,
      id: { not: input.keepEnvelopeId },
      status: { in: [...IN_FLIGHT_ENVELOPE_STATUSES] },
    },
    select: { id: true },
  })
  let voidedCount = 0
  for (const other of others) {
    await tx.esignSigner.updateMany({
      where: { envelopeId: other.id, status: { in: ["pending", "sent", "viewed"] } },
      data: { tokenHash: null },
    })
    // In flight still: a signer who opened the link meanwhile moved it sent → in_progress, and that
    // is voided all the same; one that ended meanwhile is no longer in the way.
    const voided = await tx.esignEnvelope.updateMany({
      where: { id: other.id, status: { in: [...IN_FLIGHT_ENVELOPE_STATUSES] } },
      data: { status: "voided", voidedAt: input.at, voidedBy: input.actorUserId ?? "system", voidReason: input.reason },
    })
    if (voided.count !== 1) continue
    voidedCount++
    const event = buildAuditEvent({
      organizationId: input.orgId,
      envelopeId: other.id,
      signerId: null,
      eventType: "envelope_voided",
      actorType: input.actorUserId ? "user" : "system",
      actorId: input.actorUserId ?? undefined,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      metadata: { reason: input.reason, keptEnvelopeId: input.keepEnvelopeId },
      at: input.at,
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (event.ok) await tx.esignAuditEvent.create({ data: event.record as any })
  }
  return voidedCount
}
