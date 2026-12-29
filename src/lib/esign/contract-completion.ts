/**
 * A contract's envelope with every signature on it: what that does to the contract, and who hears of it.
 *
 * Moved out of the signing route (src/app/api/v1/sign/[token]/route.ts) when contracts began to be signed at
 * DocuSign too (src/lib/esign/docusign/sync.ts): a contract takes effect the same way whoever took the
 * signatures. A new way to sign a contract calls this and does not copy it.
 */
import { createHash } from "crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { voidOtherContractEnvelopes } from "@/lib/clm/envelope-guards"
import { getContractSignatureEligibilityError } from "@/lib/clm/signature-eligibility"
import { completeRenewalSource } from "@/lib/clm/contract-renewal"
import { contractEventNotice } from "@/lib/contract-lifecycle/notification-text"
import { recipientLocales } from "@/lib/contract-lifecycle/recipient-locales"
import { upsertRenewalAlerts } from "@/lib/contract-lifecycle/upsert-renewal-alerts"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { signingNoticeRecipients } from "@/lib/esign/notice-recipients"
import { sendContractAlert } from "@/lib/integrations/contract-alerts"
import { createNotification } from "@/lib/notifications"

/** The contract cannot take this signature as it stands now. */
export class SignConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SignConflictError"
  }
}

/**
 * Inside the caller's transaction, which holds the contract's row and the envelope's: the envelope is
 * completed, the contract signed, its other invitations void, the signed text minted as the canonical
 * version. Throws SignConflictError when the contract may not be signed; P2002 on the version's number is
 * the caller's to retry, with the whole transaction.
 */
export async function completeContractEnvelope(
  tx: Prisma.TransactionClient,
  input: {
    envelope: { id: string; contractVersionId: string | null; boundContentHash: string | null }
    contract: { id: string; organizationId: string }
    /** The text shown to the signer, for an envelope older than bound versions. */
    fallbackBody: string
    /** The signer whose signature was the last; null when the whole envelope came back signed. */
    triggeredBySignerId: string | null
    at: Date
    ipAddress?: string | null
    userAgent?: string | null
  },
): Promise<void> {
  const { envelope, contract, at } = input
  const freshContract = await tx.contract.findFirst({
    where: { id: contract.id, organizationId: contract.organizationId },
    select: { status: true, signedAt: true },
  })
  if (!freshContract) throw new SignConflictError("Contract not found")
  const eligibilityError = getContractSignatureEligibilityError(freshContract)
  if (eligibilityError) throw new SignConflictError(eligibilityError)

  // ── Envelope → completed
  const completedAudit = buildAuditEvent({
    organizationId: contract.organizationId,
    envelopeId: envelope.id,
    signerId: null,
    eventType: "envelope_completed",
    actorType: "system",
    actorId: null,
    metadata: input.triggeredBySignerId ? { triggeredBySignerId: input.triggeredBySignerId } : {},
    at,
  })
  if (!completedAudit.ok) throw new Error("buildAuditEvent envelope_completed failed: " + completedAudit.error)
  await tx.esignEnvelope.update({ where: { id: envelope.id }, data: { status: "completed", completedAt: at } })
  await tx.esignAuditEvent.create({ data: completedAudit.record as never })

  // ── Contract.signedAt + signedBy. First signature activates; re-sign keeps current live status.
  const nextContractStatus = freshContract.status === "approved" ? "active" : freshContract.status
  const contractCas = await tx.contract.updateMany({
    where: {
      id: contract.id,
      organizationId: contract.organizationId,
      status: freshContract.status,
      signedAt: freshContract.signedAt,
    },
    data: { signedAt: at, signedBy: `esign:${envelope.id}`, status: nextContractStatus },
  })
  if (contractCas.count !== 1) throw new SignConflictError("Contract state changed concurrently, retry")
  // A renewal that takes effect: the contract it renews is «Продлён» now
  // (owner 2026-11-26, «Продление»; src/lib/clm/contract-renewal.ts).
  if (nextContractStatus === "active" && freshContract.status === "approved") {
    await completeRenewalSource(tx, { orgId: contract.organizationId, contractId: contract.id })
  }
  // The contract is signed through this envelope: any other invitation to sign it is moot,
  // as after a paper signature (src/lib/clm/envelope-guards.ts). Its links die here.
  await voidOtherContractEnvelopes(tx, {
    orgId: contract.organizationId,
    contractId: contract.id,
    keepEnvelopeId: envelope.id,
    reason: "contract_signed",
    actorUserId: null,
    at,
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null,
  })

  // ── The canonical signed ContractVersion is the BOUND body: what was actually displayed and
  // signed, never a later /amend. An envelope with no bound version (legacy) has the text the
  // signer was shown. Bound versions are immutable; the cross-check is defence in depth.
  let canonicalBody = input.fallbackBody
  let canonicalContentHash = createHash("sha256").update(canonicalBody).digest("hex")
  if (envelope.contractVersionId && envelope.boundContentHash) {
    const boundVersion = await tx.contractVersion.findUnique({
      where: { id: envelope.contractVersionId },
      select: { renderedBody: true, contentHash: true },
    })
    if (boundVersion) {
      if (boundVersion.contentHash !== envelope.boundContentHash) {
        throw new Error(
          `[esign] Bound version integrity violation: envelope=${envelope.id} ` +
            `stored=${envelope.boundContentHash} actual=${boundVersion.contentHash}`,
        )
      }
      canonicalBody = boundVersion.renderedBody ?? canonicalBody
      canonicalContentHash = boundVersion.contentHash
    }
  }

  const maxResult = await tx.$queryRaw<Array<{ max: number | null }>>`
    SELECT MAX("versionNo") as max
    FROM contract_versions
    WHERE "contractId" = ${contract.id}
  `
  const nextVersionNo = Number(maxResult[0]?.max ?? 0) + 1

  // Demote any prior canonical before minting the new one: a partial unique index allows one per
  // contract. Both land or neither does; the old one stays in the history.
  await tx.contractVersion.updateMany({ where: { contractId: contract.id, isCanonicalSigned: true }, data: { isCanonicalSigned: false } })
  await tx.contractVersion.create({
    data: {
      organizationId: contract.organizationId,
      contractId: contract.id,
      versionNo: nextVersionNo,
      renderedBody: canonicalBody || null,
      contentHash: canonicalContentHash,
      source: "signed",
      isCanonicalSigned: true,
      createdBy: `esign:${envelope.id}`,
    },
  })
}

/** After commit: the reminders of a contract that has just taken effect. Never throws. */
export async function scheduleRenewalReminders(orgId: string, contractId: string): Promise<void> {
  const signed = await prisma.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { status: true, endDate: true } }).catch(() => null)
  if (signed?.status !== "active" || !signed.endDate) return
  await upsertRenewalAlerts(orgId, contractId, signed.endDate).catch((error) => {
    console.error("[esign] renewal alerts not scheduled:", error)
  })
}

/**
 * Best effort: the organization hears the envelope is completed — the contract's author while that person
 * works here, otherwise its administrators and managers (signingNoticeRecipients): a contract with no author
 * used to be signed in silence. Never throws.
 */
export async function announceCompleted(
  contract: { id: string; organizationId: string; title: string; contractNumber: string; createdBy: string | null },
  subject: string,
  /** A protocol or act of the chain: the contract's own «signed» alerts are not for it. */
  ofDocument: boolean,
): Promise<void> {
  try {
    const recipients = await signingNoticeRecipients(contract.organizationId, contract.createdBy)
    const localeOf = await recipientLocales(contract.organizationId, recipients)
    await Promise.allSettled(
      recipients.map((recipient) => {
        const notice = ofDocument
          ? contractEventNotice(localeOf(recipient), "document_signed", { contract: contract.title, subject })
          : contractEventNotice(localeOf(recipient), "signed", { contract: contract.title })
        return createNotification({
          organizationId: contract.organizationId,
          userId: recipient,
          type: "success",
          title: notice.title,
          message: notice.message,
          entityType: "contract",
          entityId: contract.id,
          ...(ofDocument ? {} : { kind: "contract.signed" }),
        })
      }),
    )
  } catch {
    // Best-effort: suppress all errors
  }
  // Slack/Teams alert — best-effort, after in-app notification
  if (ofDocument) return
  try {
    await sendContractAlert(contract.organizationId, "contract.signed", { contractNumber: contract.contractNumber, title: contract.title })
  } catch {
    // Best-effort: suppress all errors
  }
}

/** Best effort: a refusal nobody hears of is a contract nobody corrects. Never throws. */
export async function announceDeclined(contractId: string, signerName: string): Promise<void> {
  try {
    const contract = await prisma.contract.findFirst({ where: { id: contractId }, select: { id: true, organizationId: true, title: true, createdBy: true } })
    if (!contract) return
    const recipients = await signingNoticeRecipients(contract.organizationId, contract.createdBy)
    const localeOf = await recipientLocales(contract.organizationId, recipients)
    await Promise.allSettled(
      recipients.map((recipient) => {
        const notice = contractEventNotice(localeOf(recipient), "declined", { contract: contract.title, signer: signerName })
        return createNotification({
          organizationId: contract.organizationId,
          userId: recipient,
          type: "error",
          title: notice.title,
          message: notice.message,
          entityType: "contract",
          entityId: contract.id,
          kind: "contract.declined",
        })
      }),
    )
  } catch {
    // Best-effort: suppress all errors
  }
}
