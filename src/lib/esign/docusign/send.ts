/**
 * A contract sent for signature through the organization's DocuSign.
 *
 * Two systems and no common transaction, so in this order:
 *   1. the envelope is claimed here — bound to the version being signed, and to nobody else's sending;
 *   2. DocuSign makes it, under OUR id (`transactionId`): asked twice, it can still be found;
 *   3. it becomes «sent» here, and the contract's earlier invitations are void — only if the contract may
 *      still be signed and its text is still the one in the file. If not, it is withdrawn at DocuSign.
 * A process that dies between 2 and 3 leaves a claimed envelope with no DocuSign id; the minute task finds it
 * by our id and withdraws it (sync.ts), so nobody signs a contract the CRM knows nothing of.
 */
import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { buildContractPdfFile } from "@/lib/clm/contract-pdf-files"
import { voidOtherContractEnvelopes } from "@/lib/clm/envelope-guards"
import { getContractSignatureEligibilityError } from "@/lib/clm/signature-eligibility"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { SignConflictError } from "@/lib/esign/contract-completion"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { DocuSignError, recipientIdOf, type DocuSignApi } from "./client"
import { DOCUSIGN, openDocuSign } from "./config"
import { withSignaturePages, type SignaturePlace } from "./document"
import { docuSignWebhookToken } from "./webhook-token"

export type DocuSignSendCode =
  | "DOCUSIGN_NOT_CONNECTED"
  | "DOCUSIGN_ACCESS"
  | "DOCUSIGN_EMAIL_REQUIRED"
  | "DOCUSIGN_REFUSED"
  | "DOCUSIGN_UNAVAILABLE"
  | "CONTRACT_CHANGED"
  | "CONFLICT"

export type DocuSignSendOutcome = { ok: true; sentAt: Date } | { ok: false; status: number; code: DocuSignSendCode; error: string }

const fail = (status: number, code: DocuSignSendCode, error: string): DocuSignSendOutcome => ({ ok: false, status, code, error })

const DAY = 86_400_000
/** DocuSign reminds the signers itself: after three days, then every three — as our own reminders do. */
const REMIND_DAYS = "3"

interface Recipient {
  fullName: string
  email: string | null
  role: string
  order: number
}

/** What DocuSign is asked to make. The order of `recipients` is the order of the rows by `order`. */
export function envelopeDefinition(input: {
  envelopeId: string
  subject: string
  message: string | null
  expiresAt: Date | null
  fileName: string
  pdf: Buffer
  recipients: Recipient[]
  places: SignaturePlace[]
  webhookUrl: string | null
  now: Date
}): Record<string, unknown> {
  let signing = 0
  const signers: Array<Record<string, unknown>> = []
  const carbonCopies: Array<Record<string, unknown>> = []
  input.recipients.forEach((person, index) => {
    const base = { email: person.email, name: person.fullName.slice(0, 100), recipientId: recipientIdOf(index), routingOrder: String(person.order) }
    if (person.role !== "signer") {
      carbonCopies.push(base)
      return
    }
    const place = input.places[signing++]
    const at = (point: { x: number; y: number }) => ({ documentId: "1", pageNumber: String(place.page), xPosition: String(point.x), yPosition: String(point.y) })
    signers.push({ ...base, tabs: { signHereTabs: [at(place.sign)], dateSignedTabs: [at(place.date)] } })
  })
  const days = input.expiresAt ? Math.max(1, Math.ceil((input.expiresAt.getTime() - input.now.getTime()) / DAY)) : 30
  return {
    status: "sent",
    transactionId: input.envelopeId,
    // Longer is an error there, not a cut.
    emailSubject: input.subject.length > 100 ? `${input.subject.slice(0, 99)}…` : input.subject,
    ...(input.message ? { emailBlurb: input.message } : {}),
    documents: [{ documentId: "1", name: input.fileName, fileExtension: "pdf", documentBase64: input.pdf.toString("base64") }],
    recipients: { signers, ...(carbonCopies.length ? { carbonCopies } : {}) },
    notification: {
      useAccountDefaults: "false",
      reminders: { reminderEnabled: "true", reminderDelay: REMIND_DAYS, reminderFrequency: REMIND_DAYS },
      expirations: { expireEnabled: "true", expireAfter: String(days), expireWarn: "0" },
    },
    ...(input.webhookUrl
      ? {
          eventNotification: {
            url: input.webhookUrl,
            requireAcknowledgment: "true",
            loggingEnabled: "true",
            envelopeEvents: ["Completed", "Declined", "Voided"].map((code) => ({ envelopeEventStatusCode: code })),
            recipientEvents: ["Delivered", "Completed", "Declined", "AutoResponded"].map((code) => ({ recipientEventStatusCode: code })),
            // The address is all we read; no name and no document travels in the call.
            eventData: { version: "restv2.1", includeData: [] },
          },
        }
      : {}),
  }
}

/**
 * Makes the envelope at DocuSign. An account whose plan has no notifications refuses the whole envelope for
 * them: it is asked once more without, and the CRM looks by itself every twenty minutes.
 */
async function makeEnvelope(api: DocuSignApi, definition: Record<string, unknown>, transactionId: string): Promise<{ envelopeId: string; status: string }> {
  try {
    return await api.createEnvelope(definition)
  } catch (error) {
    if (!(error instanceof DocuSignError)) throw error
    if (error.code === "refused" && definition.eventNotification && /connect|eventnotification/i.test(`${error.apiCode ?? ""} ${error.detail}`)) {
      const { eventNotification: _dropped, ...plain } = definition
      return makeEnvelope(api, plain, transactionId)
    }
    // No clear answer: it may be there. Not found — or not known — is the caller's «unavailable».
    if (error.code === "unavailable") {
      const found = await api.findByTransaction(transactionId).catch(() => null)
      if (found) return found
    }
    throw error
  }
}

export async function sendContractByDocuSign(input: {
  orgId: string
  contractId: string
  envelopeId: string
  boundVersion: { id: string; contentHash: string }
  actorUserId: string | null
  baseUrl: string
  ipAddress: string | null
  userAgent: string | null
}): Promise<DocuSignSendOutcome> {
  const { orgId, contractId, envelopeId } = input
  const [envelope, organization] = await Promise.all([
    prisma.esignEnvelope.findFirst({
      where: { id: envelopeId, organizationId: orgId, contractId, documentId: null },
      select: { subject: true, message: true, expiresAt: true, signers: { orderBy: { order: "asc" }, select: { id: true, fullName: true, email: true, role: true, order: true } } },
    }),
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
  ])
  if (!envelope) return fail(404, "CONFLICT", "Envelope not found")
  const people = envelope.signers as Array<Recipient & { id: string }>
  if (people.some((person) => !person.email)) return fail(400, "DOCUSIGN_EMAIL_REQUIRED", "DocuSign writes to an e-mail address: every person on the envelope needs one")

  let docuSign: Awaited<ReturnType<typeof openDocuSign>>
  try {
    docuSign = await openDocuSign(orgId)
  } catch (error) {
    return explain(error, envelopeId)
  }
  if (!docuSign) return fail(409, "DOCUSIGN_NOT_CONNECTED", "DocuSign is not connected")

  const locale = organizationLocale(organization?.settings)
  const file = await buildContractPdfFile(orgId, contractId, { lang: locale })
  if (!file.ok) return fail(file.status === 413 ? 413 : 500, "DOCUSIGN_REFUSED", file.error)
  const signing = people.filter((person) => person.role === "signer")
  const { bytes, places } = await withSignaturePages(file.bytes, { title: envelope.subject, company: organization?.name ?? "", locale, signers: signing.map((person) => person.fullName) })

  // 1. The claim. From here the envelope can be sent by nobody else.
  const claimed = await prisma.esignEnvelope.updateMany({
    where: { id: envelopeId, organizationId: orgId, contractId, status: "created", provider: "native" },
    data: { provider: DOCUSIGN, providerConfigId: docuSign.configId, contractVersionId: input.boundVersion.id, boundContentHash: input.boundVersion.contentHash },
  })
  if (claimed.count !== 1) return fail(409, "CONFLICT", "Envelope state changed concurrently, retry")

  // 2. DocuSign.
  const secret = process.env.ESIGN_SECRET ?? ""
  // Their address has to be https; a developer's own machine is asked nothing and looks by itself.
  const webhookUrl = input.baseUrl.startsWith("https://") && secret ? `${input.baseUrl}/api/v1/webhooks/docusign/${docuSignWebhookToken(secret, envelopeId)}` : null
  let made: { envelopeId: string; status: string }
  try {
    made = await makeEnvelope(
      docuSign.api,
      envelopeDefinition({ envelopeId, subject: envelope.subject, message: envelope.message, expiresAt: envelope.expiresAt, fileName: file.filename, pdf: bytes, recipients: people, places, webhookUrl, now: new Date() }),
      envelopeId,
    )
  } catch (error) {
    // A clear «no» made nothing there; anything else is left open for the minute task to look for.
    if (error instanceof DocuSignError && error.code !== "unavailable") {
      await prisma.esignEnvelope.updateMany({ where: { id: envelopeId, organizationId: orgId }, data: { externalClosedAt: new Date(), externalError: error.apiCode ?? error.code } })
    }
    return explain(error, envelopeId)
  }

  // 3. «Sent» — or taken back.
  const sentAt = new Date()
  try {
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`
      const contract = await tx.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { status: true, signedAt: true, renderedBody: true } })
      if (!contract) throw new SignConflictError("Contract not found")
      const refusal = getContractSignatureEligibilityError(contract)
      if (refusal) throw new SignConflictError(refusal)
      if (createHash("sha256").update(contract.renderedBody ?? "").digest("hex") !== input.boundVersion.contentHash) throw new SignConflictError("The text of the contract changed while it was being sent")
      const moved = await tx.esignEnvelope.updateMany({
        where: { id: envelopeId, organizationId: orgId, status: "created", provider: DOCUSIGN },
        data: { status: "sent", sentAt, externalEnvelopeId: made.envelopeId, externalStatus: made.status, externalCheckedAt: sentAt },
      })
      if (moved.count !== 1) throw new SignConflictError("Envelope state changed concurrently, retry")
      await voidOtherContractEnvelopes(tx, { orgId, contractId, keepEnvelopeId: envelopeId, reason: "superseded", actorUserId: input.actorUserId, at: sentAt, ipAddress: input.ipAddress, userAgent: input.userAgent })
      await tx.esignSigner.updateMany({ where: { envelopeId, organizationId: orgId, status: "pending" }, data: { status: "sent", codeRequired: false } })
      const audit = buildAuditEvent({
        organizationId: orgId,
        envelopeId,
        signerId: null,
        eventType: "envelope_sent",
        actorType: input.actorUserId ? "user" : "system",
        actorId: input.actorUserId ?? undefined,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        metadata: { contractId, signerCount: people.length, provider: DOCUSIGN, externalEnvelopeId: made.envelopeId },
        at: sentAt,
      })
      if (!audit.ok) throw new Error(`buildAuditEvent failed: ${audit.error}`)
      await tx.esignAuditEvent.create({ data: audit.record as never })
    })
    return { ok: true, sentAt }
  } catch (error) {
    // It is out at DocuSign and must not be signed: withdrawn now, or by the minute task, which finds the id here.
    const withdrawn = await docuSign.api.voidEnvelope(made.envelopeId, "Withdrawn by the sender").then(() => true, () => false)
    await prisma.esignEnvelope
      .updateMany({
        where: { id: envelopeId, organizationId: orgId, status: { in: ["created", "voided"] } },
        data: { externalEnvelopeId: made.envelopeId, ...(withdrawn ? { externalStatus: "voided", externalClosedAt: new Date() } : {}) },
      })
      .catch((e: unknown) => console.error("[docusign] envelope to withdraw not written down:", envelopeId, e instanceof Error ? e.name : typeof e))
    if (error instanceof SignConflictError) return fail(409, "CONTRACT_CHANGED", error.message)
    throw error
  }
}

function explain(error: unknown, envelopeId: string): DocuSignSendOutcome {
  if (!(error instanceof DocuSignError)) throw error
  console.error("[docusign] not sent:", envelopeId, error.code, error.apiCode ?? "", error.detail)
  if (error.code === "consent_required" || error.code === "bad_credentials") return fail(409, "DOCUSIGN_ACCESS", "DocuSign does not let the CRM in any more: connect it again")
  if (error.code === "unavailable") return fail(503, "DOCUSIGN_UNAVAILABLE", "DocuSign does not answer")
  return fail(422, "DOCUSIGN_REFUSED", error.detail)
}
