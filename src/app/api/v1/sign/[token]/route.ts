/**
 * CLM Slice 2b — Public e-sign portal API.
 *
 * GET  /api/v1/sign/[token]  — Load signing page data (view tracking)
 * POST /api/v1/sign/[token]  — Submit signature
 *
 * SECURITY: These routes are PUBLIC (no session auth). The HMAC token IS
 * the only authentication mechanism. Every handler re-verifies:
 *   1. HMAC signature validity (re-computed + constant-time compare)
 *   2. Token expiry
 *   3. Stored tokenHash matches the sig portion (constant-time compare)
 *   4. Envelope + signer state guards
 *
 * FIX C (Slice 4a integrity): The GET (page load) and POST (completion)
 * both read the BOUND ContractVersion's renderedBody — never the live
 * Contract.renderedBody — so a /amend that ran after send cannot change
 * what the signer is asked to sign, and the canonical ContractVersion minted
 * at completion captures the body that was actually signed.
 *
 * Backward-compat: envelopes without a bound version (legacy, contractVersionId
 * = null) fall back to Contract.renderedBody.
 *
 * NEVER return: tokenHash, other signers' data, org data, signaturePayload
 * from other signers.
 *
 * Every refusal carries a machine `code` the signing page turns into words (2026-12-05):
 * LINK_EXPIRED / LINK_INVALID for the link, ENVELOPE_COMPLETED / _VOIDED / _DECLINED / _EXPIRED for an
 * envelope that is over (src/lib/esign/signing-session.ts), and for the POST NOT_A_SIGNER,
 * ALREADY_SIGNED, ALREADY_DECLINED, NOT_YOUR_TURN. The link that signed keeps reading: its GET
 * carries `copyToken`, the right to download the signer's own copy.
 *
 * The confirmation code (owner 2026-12-01, «Подпись с кодом в WhatsApp»): a
 * signer whose envelope was sent with a number signs only with the six digits
 * sent to that number by POST …/sign/[token]/code. The check, the count of
 * wrong tries and the signature are one transaction on the locked signer row;
 * the database itself refuses `signed` without a confirmed code.
 */
import { createHash } from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { endedEnvelopeCode, signerStateCode, spentTokenHash, verifyAndLoad } from "@/lib/esign/signing-session"
import { signingNoticeRecipients } from "@/lib/esign/notice-recipients"
import { voidOtherContractEnvelopes } from "@/lib/clm/envelope-guards"
import { canEnvelopeTransition, deriveEnvelopeStatus } from "@/lib/esign/state-machine"
import { validateSignaturePayload } from "@/lib/esign/signature-validator"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { createNotification } from "@/lib/notifications"
import { sendContractAlert } from "@/lib/integrations/contract-alerts"
import { runWithRlsBypass } from "@/lib/rls-context"
import { contractEventNotice } from "@/lib/contract-lifecycle/notification-text"
import { recipientLocales } from "@/lib/contract-lifecycle/recipient-locales"
import { getContractSignatureEligibilityError } from "@/lib/clm/signature-eligibility"
import { completeRenewalSource } from "@/lib/clm/contract-renewal"
import { upsertRenewalAlerts } from "@/lib/contract-lifecycle/upsert-renewal-alerts"
import { applySignedAmendment, type AmendmentApplied } from "@/lib/clm/contract-amendment-server"
import type { EnvelopeStatus, SignerStatus } from "@/lib/esign/types"
import { maskSignerPhone } from "@/lib/esign/signer-contact"
import { checkSigningCode, readSigningCode, signingCodeHash, type CodeCheck, type CodeState } from "@/lib/esign/signing-code"
import { issueCopyToken } from "@/lib/esign/copy-token"
import { sendSignedCopies } from "@/lib/esign/signed-copy"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { placesOf, readSignFile } from "@/lib/sign-docs/files"
import { readPlaceValues } from "@/lib/sign-docs/places"
import { deliverToSigner, inviteNextSigner, type InvitedNext } from "@/lib/sign-docs/envelope"
import { notifySignSender } from "@/lib/sign-docs/notify"

class SignConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SignConflictError"
  }
}

// ─── GET — load signing page data ────────────────────────────────────────────

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token: rawToken } = await params
  return runWithRlsBypass(async () => {
  const loaded = await verifyAndLoad(rawToken)
  if (loaded instanceof NextResponse) return loaded

  const { signer, envelope, contract, signingBody, document, file } = loaded

  // An envelope that is over — completed, voided, declined, expired — was answered 410 with its
  // code by verifyAndLoad: there is no signing session to display.
  //
  // Note: terminal signer statuses (signed/declined/expired) are NOT rejected here.
  // A returning signer who already signed should see their terminal state
  // (the response carries status; we just skip view-tracking). Only the view-tracking
  // block below is gated on pending/sent — terminal signers fall through to the
  // load-data return.

  const now = new Date()
  const ip = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? null
  const ua = req.headers.get("user-agent") ?? null

  // On first successful view: CAS-transition signer pending/sent → viewed.
  //
  // SECURITY (Codex residual MED): the update MUST be conditional — scoped to
  // the verified tokenHash + status in (pending, sent) — so a concurrent POST
  // that races to signed/declined cannot be downgraded back to "viewed".
  // updateMany returns count; count===0 means the signer already advanced (race)
  // and is treated as a no-op: we still return the load payload so a returning
  // signer who already signed sees their terminal state.
  if (signer.status === "pending" || signer.status === "sent") {
    try {
      const auditBuild = buildAuditEvent({
        organizationId: signer.organizationId,
        envelopeId: signer.envelopeId,
        signerId: signer.id,
        eventType: "signer_viewed",
        actorType: "signer",
        actorId: signer.id,
        ipAddress: ip,
        userAgent: ua,
        metadata: { method: "GET" },
        at: now,
      })

      if (auditBuild.ok) {
        // Determine new envelope status if needed (sent → in_progress)
        const allSigners = envelope.signers.map((s) =>
          s.id === signer.id ? { ...s, status: "viewed" } : s
        )
        const suggestedEnvelopeStatus = deriveEnvelopeStatus(
          envelope.status as EnvelopeStatus,
          allSigners as Array<{ role: "signer" | "cc" | "copy"; status: SignerStatus }>
        )

        await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
          // CAS: only transition from pending/sent, scoped to the verified tokenHash.
          // If a concurrent POST already moved the signer to signed/declined,
          // count===0 → skip audit + envelope update (no downgrade).
          const casResult = await tx.esignSigner.updateMany({
            where: {
              id: signer.id,
              tokenHash: signer.tokenHash,
              status: { in: ["pending", "sent"] },
            },
            data: { status: "viewed", viewedAt: now },
          })

          if (casResult.count === 1) {
            // Real transition happened — emit audit and conditionally advance envelope.
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await tx.esignAuditEvent.create({ data: auditBuild.record as any })

            if (suggestedEnvelopeStatus) {
              const envTransition = canEnvelopeTransition(
                envelope.status as EnvelopeStatus,
                suggestedEnvelopeStatus
              )
              if (envTransition.ok) {
                // Conditional: only advance envelope when it is STILL "sent".
                // Never downgrade a completed/declined/voided envelope.
                await tx.esignEnvelope.updateMany({
                  where: { id: envelope.id, status: "sent" },
                  data: { status: suggestedEnvelopeStatus },
                })
              }
            }
          }
          // count===0: signer already advanced past pending/sent (race) — no-op.
          // The GET still returns the load data below (terminal state visible to signer).
        })
      }
    } catch {
      // Non-fatal: view tracking failure MUST NOT block the signer seeing the doc
    }
  }

  // Determine whether this signer can sign now (sequential order enforcement).
  // A signer can sign iff they are a "signer" role AND all lower-order "signer"
  // role siblings have already reached status "signed". cc/copy roles don't block
  // and aren't required to sign, so canSignNow is always true for them.
  let canSignNow = true
  if (signer.role === "signer") {
    // The verifyAndLoad envelope.signers only has { id, role, status }.
    // We need to know if any signer with order < signer.order is not yet "signed".
    // Fetch them separately (cheap: small set, same envelope).
    try {
      const earlierUnsigned = await prisma.esignSigner.count({
        where: {
          envelopeId: signer.envelopeId,
          role: "signer",
          order: { lt: signer.order },
          status: { not: "signed" },
        },
      })
      canSignNow = earlierUnsigned === 0
    } catch {
      // Non-fatal: default to true (don't block page on a count failure)
      canSignNow = true
    }
  }

  // A PDF from «İmzalar»: who sends it, its pages, and the places that are this signer's own. The
  // file itself comes from …/sign/[token]/file, with the signatures there are so far.
  let filePart: Record<string, unknown> | null = null
  if (file) {
    const organization = await prisma.organization.findUnique({ where: { id: file.organizationId }, select: { name: true } }).catch(() => null)
    const signerIds = await prisma.esignSigner.findMany({ where: { envelopeId: envelope.id, role: "signer" }, orderBy: { order: "asc" }, select: { id: true } })
    const mine = (signerIds as Array<{ id: string }>).findIndex((s) => s.id === signer.id) + 1
    filePart = {
      title: file.title,
      organizationName: organization?.name ?? "",
      pages: file.pages,
      places: placesOf(file, signerIds.length).filter((place) => place.signer === mine).map(({ signer: _signer, ...place }) => place),
    }
  }

  // Return ONLY safe fields — never tokenHash, other signers' data, or org internals
  // FIX C: renderedBody comes from the bound version (or live contract for legacy)
  return NextResponse.json({
    success: true,
    data: {
      signer: {
        fullName: signer.fullName,
        email: signer.email,
        status: signer.status === "sent" || signer.status === "pending" ? "viewed" : signer.status,
      },
      // The signature is confirmed by a code sent to this number; masked — the
      // page shows it to whoever holds the link.
      code: { required: signer.codeRequired, phoneMasked: signer.codeRequired ? maskSignerPhone(signer.phone) : null },
      envelope: {
        subject: envelope.subject,
        message: envelope.message,
        status: envelope.status,
        expiresAt: envelope.expiresAt,
      },
      contract: {
        // A document envelope's subject names the document (protocol / act) and the contract.
        title: contract && !document ? contract.title : envelope.subject,
        contractNumber: contract?.contractNumber ?? "",
        renderedBody: file ? null : signingBody,
      },
      file: filePart,
      canSignNow,
      // The signer who already signed, while others have not: «download my copy», as the POST gives it.
      ...(signer.status === "signed" && process.env.ESIGN_SECRET
        ? { copyToken: issueCopyToken(process.env.ESIGN_SECRET, { eid: envelope.id, sid: signer.id }, now) }
        : {}),
    },
  })
  })
}

// ─── POST — submit signature ──────────────────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token: rawToken } = await params
  return runWithRlsBypass(async () => {
  const loaded = await verifyAndLoad(rawToken)
  if (loaded instanceof NextResponse) return loaded

  const { signer, envelope, contract, signingBody, document, file } = loaded

  // FIX 3 (MED): CC/copy signers must not produce a signature. Only role="signer"
  // may submit a signature payload. CC/copy can still GET/view the document.
  if (signer.role !== "signer") {
    return NextResponse.json(
      { error: "Only signers may submit a signature", code: "NOT_A_SIGNER" },
      { status: 403 }
    )
  }

  // State guard: signer must be sent or viewed
  const signerSignable: SignerStatus[] = ["sent", "viewed"]
  if (!signerSignable.includes(signer.status as SignerStatus)) {
    const code = signerStateCode(signer.status)
    return NextResponse.json(
      { error: `Cannot sign from status "${signer.status}"`, ...(code ? { code } : {}) },
      { status: 409 }
    )
  }

  // State guard: envelope must be sent or in_progress. One that is over was answered 410 with its
  // code by verifyAndLoad; what is left here is an envelope not sent yet.
  const envelopeSignable: EnvelopeStatus[] = ["sent", "in_progress"]
  if (!envelopeSignable.includes(envelope.status as EnvelopeStatus)) {
    return NextResponse.json(
      { error: `Envelope is not in a signable state (${envelope.status})` },
      { status: 409 }
    )
  }

  // Sequential order enforcement: only role="signer" can be blocked by order.
  // cc/copy roles never block and are never blocked. (role guard above already
  // limits this path to role="signer" — kept explicit for clarity.)
  {
    let earlierUnsigned = 0
    try {
      earlierUnsigned = await prisma.esignSigner.count({
        where: {
          envelopeId: signer.envelopeId,
          role: "signer",
          order: { lt: signer.order },
          status: { not: "signed" },
        },
      })
    } catch {
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
    if (earlierUnsigned > 0) {
      return NextResponse.json(
        { error: "Waiting for earlier signers", code: "NOT_YOUR_TURN" },
        { status: 409 }
      )
    }
  }

  // Parse + validate body
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Request body must be an object" }, { status: 400 })
  }

  const { method, payload, code: typedCode, placeValues: typedPlaces } = body as Record<string, unknown>

  if (typeof method !== "string") {
    return NextResponse.json({ error: "method is required" }, { status: 400 })
  }

  const sigValidation = validateSignaturePayload({ method: method as "drawn" | "typed" | "uploaded", payload })
  if (!sigValidation.ok) {
    return NextResponse.json({ error: sigValidation.errors.join("; ") }, { status: 400 })
  }

  // A PDF: everything asked of this signer is written, and the file is still the one that was sent —
  // read and hashed now, not trusted from the sending.
  let placeValues: Record<string, string> | null = null
  if (file) {
    const signerIds: Array<{ id: string }> = await prisma.esignSigner.findMany({ where: { envelopeId: envelope.id, role: "signer" }, orderBy: { order: "asc" }, select: { id: true } })
    const written = readPlaceValues(typedPlaces, placesOf(file, signerIds.length), signerIds.findIndex((s) => s.id === signer.id) + 1)
    if (!written.ok) {
      return NextResponse.json({ error: "Some fields of the document are empty", code: "PLACES_REQUIRED", places: written.missing }, { status: 400 })
    }
    placeValues = written.values
    try {
      await readSignFile(file.organizationId, file.fileKey, file.fileHash)
    } catch (error) {
      console.error(`[sign POST] file of envelope ${envelope.id}:`, error instanceof Error ? error.message : typeof error)
      return NextResponse.json({ error: "The document cannot be read", code: "FILE_UNAVAILABLE" }, { status: 503 })
    }
  }

  // A signer with a number signs only with the code sent to it. The typed
  // digits are hashed here; whether they are the live code is decided inside
  // the transaction, on the locked row.
  let typedCodeHash: string | null = null
  if (signer.codeRequired) {
    const digits = readSigningCode(typedCode)
    const secret = process.env.ESIGN_SECRET
    if (!digits || !secret) {
      return NextResponse.json({ error: "A confirmation code is required", code: "CODE_REQUIRED" }, { status: 428 })
    }
    typedCodeHash = signingCodeHash(secret, signer.id, digits)
  }

  const now = new Date()
  const ip = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? null
  const ua = req.headers.get("user-agent") ?? null

  // Build signer_signed audit event
  const signerAuditBuild = buildAuditEvent({
    organizationId: signer.organizationId,
    envelopeId: signer.envelopeId,
    signerId: signer.id,
    eventType: "signer_signed",
    actorType: "signer",
    actorId: signer.id,
    ipAddress: ip,
    userAgent: ua,
    metadata: { method, email: signer.email, confirmedBy: signer.codeRequired ? "whatsapp_code" : "link" },
    at: now,
  })
  if (!signerAuditBuild.ok) {
    console.error("[sign POST] buildAuditEvent signer_signed failed:", signerAuditBuild.error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }

  let envelopeCompleted = false
  // A signed amendment (src/lib/clm/contract-amendment-server.ts): what it changed, for after commit.
  let amended: AmendmentApplied | null = null
  // The next person of a document from «İmzalar»: their link, to be sent once this commits.
  let invitedNext: InvitedNext | null = null

  /**
   * FIX 2 (HIGH) + FIX 5 (MED): Full-tx compare-and-swap + bounded retry.
   *
   * The CAS uses updateMany({ where: { id, tokenHash, status: {in:[…]} } }) to
   * atomically assert "nothing raced" — count 0 = already processed → 409.
   * On success, tokenHash is cleared (NULL) so the link is immediately single-use.
   * The ENTIRE completion transaction is wrapped in the retry loop (not just the
   * ContractVersion mint), so a P2002 race on versionNo can't leave the signer
   * row mutated without the version.
   *
   * FIX C (Slice 4a): the canonical ContractVersion minted at completion uses
   * the BOUND version's body (signingBody), not Contract.renderedBody.
   * If the envelope had no bound version, signingBody already fell back to
   * Contract.renderedBody — backward-compat preserved.
   */
  for (let attempt = 0; attempt <= 3; attempt++) {
    try {
      const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // ── The rows this signature decides, locked in the order their other writers take them:
        // the contract (send, paper signature, termination hold it while they void envelopes), the
        // signer, the envelope. Two signers finishing together each read the other as still unsigned
        // and both concluded «not complete» — the envelope stayed in progress with every signature
        // on it (audit 2026-12-05). Now the second reads what the first committed.
        if (contract) {
          await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contract.id} AND "organizationId" = ${contract.organizationId} FOR UPDATE`
        } else if (file) {
          await tx.$queryRaw`SELECT id FROM "sign_documents" WHERE id = ${file.id} AND "organizationId" = ${file.organizationId} FOR UPDATE`
        }
        await tx.$queryRaw`SELECT id FROM "esign_signers" WHERE id = ${signer.id} FOR UPDATE`
        await tx.$queryRaw`SELECT id FROM "esign_envelopes" WHERE id = ${envelope.id} FOR UPDATE`

        // ── The confirmation code, on the locked row ─────────────────────────
        let confirmedPhone: string | null = null
        if (typedCodeHash) {
          // Locked for the check: two submissions cannot both spend one try,
          // and a code cannot be replaced between the check and the signature.
          const locked = await tx.$queryRaw<Array<CodeState & { phone: string | null; tokenHash: string | null }>>`
            SELECT "codeHash", "codeExpiresAt", "codeSentAt", "codeAttempts", "codeSendCount", "codeWindowStartedAt", "phone", "tokenHash"
            FROM "esign_signers" WHERE id = ${signer.id} FOR UPDATE
          `
          const row = locked[0]
          if (!row || row.tokenHash !== signer.tokenHash) return { conflict: true } as const
          const check = checkSigningCode(row, typedCodeHash, now)
          if (!check.ok) {
            if (check.reason === "wrong") {
              await tx.esignSigner.updateMany({ where: { id: signer.id }, data: { codeAttempts: { increment: 1 } } })
              const failed = buildAuditEvent({
                organizationId: signer.organizationId,
                envelopeId: signer.envelopeId,
                signerId: signer.id,
                eventType: "signer_code_failed",
                actorType: "signer",
                actorId: signer.id,
                ipAddress: ip,
                userAgent: ua,
                metadata: { attemptsLeft: check.attemptsLeft },
                at: now,
              })
              if (failed.ok) await tx.esignAuditEvent.create({ data: failed.record as never })
            }
            // Commits the spent try and signs nothing.
            return { conflict: false, completed: false, code: check } as const
          }
          confirmedPhone = row.phone
          const verified = buildAuditEvent({
            organizationId: signer.organizationId,
            envelopeId: signer.envelopeId,
            signerId: signer.id,
            eventType: "signer_code_verified",
            actorType: "signer",
            actorId: signer.id,
            ipAddress: ip,
            userAgent: ua,
            metadata: { channel: "whatsapp", phone: maskSignerPhone(row.phone) },
            at: now,
          })
          if (!verified.ok) throw new Error("buildAuditEvent signer_code_verified failed: " + verified.error)
          await tx.esignAuditEvent.create({ data: verified.record as never })
        }

        // ── Re-read state inside the transaction (FIX 5: fresh on each retry)
        const freshSigner = await tx.esignSigner.findFirst({
          where: { id: signer.id },
          select: { id: true, status: true, tokenHash: true },
        })
        const freshEnvelope = await tx.esignEnvelope.findFirst({
          where: { id: envelope.id },
          select: {
            id: true,
            status: true,
            contractVersionId: true,
            boundContentHash: true,
            signers: { select: { id: true, role: true, status: true } },
          },
        })
        // Voided, declined or completed while this request waited for the locks: nothing is signed.
        if (freshEnvelope && freshEnvelope.status !== "sent" && freshEnvelope.status !== "in_progress") {
          return { conflict: true } as const
        }

        // ── CAS: transition signer (FIX 2 — race/replay backstop)
        // The where clause includes the verified tokenHash + eligible status;
        // count 0 means someone already transitioned us → 409.
        const casResult = await tx.esignSigner.updateMany({
          where: {
            id: signer.id,
            tokenHash: signer.tokenHash, // must match the hash we verified against
            status: { in: ["sent", "viewed"] },
          },
          data: {
            status: "signed",
            signedAt: now,
            signatureMethod: method,
            signaturePayload: sigValidation.payload as unknown as Prisma.InputJsonValue,
            signedIpAddress: ip,
            signedUserAgent: ua,
            ...(placeValues && Object.keys(placeValues).length > 0 ? { placeValues } : {}),
            // FIX 2: the link is single-use — its hash is replaced on the terminal transition, so
            // no write can match it again. The mark left in its place lets this very link read on
            // (the signer's copy, how the envelope stands): signing-session.ts, spentTokenHash.
            tokenHash: signer.tokenHash ? spentTokenHash("signed", signer.tokenHash) : null,
            // The code is spent with the signature it confirmed.
            ...(typedCodeHash
              ? { codeVerifiedAt: now, codeChannel: "whatsapp", codePhone: confirmedPhone, codeHash: null, codeExpiresAt: null }
              : {}),
          },
        })

        if (casResult.count !== 1) {
          // Race: another concurrent request already processed this signer.
          return { conflict: true } as const
        }

        // ── Append signer_signed audit
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await tx.esignAuditEvent.create({ data: signerAuditBuild.record as any })

        // ── Derive new envelope status (using freshEnvelope for accuracy)
        const currentSigners = freshEnvelope?.signers ?? envelope.signers
        const updatedSigners = currentSigners.map((s) =>
          s.id === signer.id ? { ...s, status: "signed" } : s
        )
        const freshEnvelopeStatus = (freshSigner?.status === "signed"
          ? freshEnvelope?.status
          : freshEnvelope?.status) ?? envelope.status
        const effectiveEnvelopeStatus: EnvelopeStatus =
          freshEnvelopeStatus === "sent" ? "in_progress" : (freshEnvelopeStatus as EnvelopeStatus)
        const suggestedEnvelopeStatus = deriveEnvelopeStatus(
          effectiveEnvelopeStatus,
          updatedSigners as Array<{ role: "signer" | "cc" | "copy"; status: SignerStatus }>
        )

        // ── Envelope progression (sent → in_progress if not all signed yet)
        if (freshEnvelopeStatus === "sent" && !suggestedEnvelopeStatus) {
          const toInProgress = canEnvelopeTransition("sent" as EnvelopeStatus, "in_progress")
          if (toInProgress.ok) {
            await tx.esignEnvelope.update({
              where: { id: envelope.id },
              data: { status: "in_progress" },
            })
          }
        }

        if (file) {
          // ── A PDF from «İmzalar»: nothing but the envelope changes. Everybody signed — it is over;
          // otherwise the next person gets their link here, in the same transaction, so a signature
          // can never land and leave nobody to sign next.
          if (suggestedEnvelopeStatus === "completed") {
            const fileCompletedAudit = buildAuditEvent({
              organizationId: signer.organizationId,
              envelopeId: envelope.id,
              signerId: null,
              eventType: "envelope_completed",
              actorType: "system",
              actorId: null,
              metadata: { triggeredBySignerId: signer.id, signDocumentId: file.id },
              at: now,
            })
            if (!fileCompletedAudit.ok) throw new Error("buildAuditEvent envelope_completed failed: " + fileCompletedAudit.error)
            await tx.esignEnvelope.update({ where: { id: envelope.id }, data: { status: "completed", completedAt: now } })
            await tx.esignAuditEvent.create({ data: fileCompletedAudit.record as never })
            return { conflict: false, completed: true } as const
          }
          const next = await inviteNextSigner(tx, {
            orgId: signer.organizationId,
            envelopeId: envelope.id,
            expiresAt: envelope.expiresAt,
            secret: process.env.ESIGN_SECRET ?? "",
            at: now,
          })
          return { conflict: false, completed: false, next } as const
        }
        if (!contract) throw new Error(`envelope ${envelope.id} signs nothing`)

        if (suggestedEnvelopeStatus === "completed" && document) {
          // ── Document envelope: the protocol / act is signed; the contract is
          // not touched — no status change, no signedAt, no version minted.
          // The document must still be the frozen one this envelope was bound to.
          const docCompletedAudit = buildAuditEvent({
            organizationId: signer.organizationId,
            envelopeId: envelope.id,
            signerId: null,
            eventType: "envelope_completed",
            actorType: "system",
            actorId: null,
            metadata: { triggeredBySignerId: signer.id, documentId: document.id },
            at: now,
          })
          if (!docCompletedAudit.ok) {
            throw new Error("buildAuditEvent envelope_completed failed: " + docCompletedAudit.error)
          }
          await tx.esignEnvelope.update({
            where: { id: envelope.id },
            data: { status: "completed", completedAt: now },
          })
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await tx.esignAuditEvent.create({ data: docCompletedAudit.record as any })
          const signedDoc = await tx.contractDocument.updateMany({
            where: { id: document.id, status: "in_signing", contentHash: envelope.boundContentHash ?? "" },
            data: { status: "signed", signedAt: now },
          })
          if (signedDoc.count !== 1) {
            throw new SignConflictError("The document changed while it was being signed")
          }
          // An amendment acts on signing: the next price protocol or the contract's last day.
          const applied =
            document.kind === "amendment"
              ? await applySignedAmendment(tx, { orgId: signer.organizationId, contractId: contract.id, documentId: document.id, signedAt: now })
              : null
          return { conflict: false, completed: true, amendment: applied } as const
        }

        if (suggestedEnvelopeStatus === "completed") {
          const freshContract = await tx.contract.findFirst({
            where: { id: contract.id, organizationId: contract.organizationId },
            select: { status: true, signedAt: true },
          })
          if (!freshContract) {
            throw new SignConflictError("Contract not found")
          }

          const eligibilityError = getContractSignatureEligibilityError(freshContract)
          if (eligibilityError) {
            throw new SignConflictError(eligibilityError)
          }

          // ── Envelope → completed
          const envCompletedAuditBuild = buildAuditEvent({
            organizationId: signer.organizationId,
            envelopeId: envelope.id,
            signerId: null,
            eventType: "envelope_completed",
            actorType: "system",
            actorId: null,
            metadata: { triggeredBySignerId: signer.id },
            at: now,
          })
          if (!envCompletedAuditBuild.ok) {
            throw new Error("buildAuditEvent envelope_completed failed: " + envCompletedAuditBuild.error)
          }

          await tx.esignEnvelope.update({
            where: { id: envelope.id },
            data: { status: "completed", completedAt: now },
          })
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await tx.esignAuditEvent.create({ data: envCompletedAuditBuild.record as any })

          // ── Contract.signedAt + signedBy. First signature activates; re-sign keeps current live status.
          const nextContractStatus = freshContract.status === "approved" ? "active" : freshContract.status
          const contractCas = await tx.contract.updateMany({
            where: {
              id: contract.id,
              organizationId: contract.organizationId,
              status: freshContract.status,
              signedAt: freshContract.signedAt,
            },
            data: {
              signedAt: now,
              signedBy: `esign:${envelope.id}`,
              status: nextContractStatus,
            },
          })
          if (contractCas.count !== 1) {
            throw new SignConflictError("Contract state changed concurrently, retry")
          }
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
            at: now,
            ipAddress: ip,
            userAgent: ua,
          })

          // ── FIX C: Mint canonical signed ContractVersion from the BOUND body.
          //
          // signingBody is resolved in verifyAndLoad from the bound ContractVersion
          // (or falls back to Contract.renderedBody for legacy envelopes without a
          // bound version). This ensures the canonical version captures what was
          // actually displayed and signed — not a subsequent /amend body.
          //
          // Cross-check: if the fresh envelope still has a bound version, confirm
          // it hasn't been tampered (immutable by design — defense-in-depth only).
          const freshContractVersionId = (freshEnvelope as any)?.contractVersionId ?? envelope.contractVersionId
          const freshBoundContentHash = (freshEnvelope as any)?.boundContentHash ?? envelope.boundContentHash

          let canonicalBody = signingBody
          let canonicalContentHash = createHash("sha256").update(canonicalBody).digest("hex")

          if (freshContractVersionId && freshBoundContentHash) {
            // Read the bound version inside the tx to get the authoritative body
            const txBoundVersion = await tx.contractVersion.findUnique({
              where: { id: freshContractVersionId },
              select: { renderedBody: true, contentHash: true },
            })
            if (txBoundVersion) {
              if (txBoundVersion.contentHash !== freshBoundContentHash) {
                // Immutable version mutated — fail safe (should be impossible)
                throw new Error(
                  `[sign POST] Bound version integrity violation: envelope=${envelope.id} ` +
                  `stored=${freshBoundContentHash} actual=${txBoundVersion.contentHash}`
                )
              }
              canonicalBody = txBoundVersion.renderedBody ?? canonicalBody
              canonicalContentHash = txBoundVersion.contentHash
            }
          }

          const maxResult = await tx.$queryRaw<Array<{ max: number | null }>>`
            SELECT MAX("versionNo") as max
            FROM contract_versions
            WHERE "contractId" = ${contract.id}
          `
          const currentMax = maxResult[0]?.max ?? 0
          const nextVersionNo = (typeof currentMax === "number" ? currentMax : Number(currentMax ?? 0)) + 1

          // ── Slice 4a: canonical-swap — demote any prior canonical before minting
          // the new one. Without this, a signed amendment would violate the partial
          // unique index (one isCanonicalSigned=true per contract). The demote and the
          // new mint are inside the same transaction → atomic: either both land or
          // neither does. The old canonical is preserved in version history (just
          // isCanonicalSigned=false now).
          await tx.contractVersion.updateMany({
            where: { contractId: contract.id, isCanonicalSigned: true },
            data: { isCanonicalSigned: false },
          })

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

          return { conflict: false, completed: true } as const
        } else if (suggestedEnvelopeStatus) {
          await tx.esignEnvelope.update({
            where: { id: envelope.id },
            data: { status: suggestedEnvelopeStatus },
          })
        }

        return { conflict: false, completed: false } as const
      })

      if (result.conflict) {
        // Somebody got there first — this signer in another tab, or the sender who withdrew the
        // envelope. The page is told which, from the rows as they now stand.
        const [signerNow, envelopeNow] = await Promise.all([
          prisma.esignSigner.findFirst({ where: { id: signer.id }, select: { status: true } }).catch(() => null),
          prisma.esignEnvelope.findFirst({ where: { id: envelope.id }, select: { status: true } }).catch(() => null),
        ])
        const code =
          (signerNow && signerNow.status !== signer.status ? signerStateCode(signerNow.status) : null) ??
          (envelopeNow ? endedEnvelopeCode(envelopeNow.status) : null)
        return NextResponse.json({ error: "Already processed", ...(code ? { code } : {}) }, { status: 409 })
      }
      if ("code" in result && result.code) {
        const refused = result.code as Exclude<CodeCheck, { ok: true }>
        const codes = { wrong: "CODE_WRONG", expired: "CODE_EXPIRED", locked: "CODE_LOCKED", none: "CODE_NONE" } as const
        return NextResponse.json(
          {
            error: "The confirmation code is not valid",
            code: codes[refused.reason],
            ...(refused.reason === "wrong" ? { attemptsLeft: refused.attemptsLeft } : {}),
          },
          { status: 422 },
        )
      }

      envelopeCompleted = result.completed
      amended = "amendment" in result ? (result.amendment ?? null) : null
      invitedNext = "next" in result ? (result.next ?? null) : null
      break // success — exit retry loop

    } catch (e) {
      if (e instanceof SignConflictError) {
        return NextResponse.json({ error: e.message }, { status: e.message === "Contract not found" ? 404 : 409 })
      }
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && attempt < 3) {
        // Unique constraint on (contractId, versionNo) — retry the entire tx
        continue
      }
      console.error("[sign POST] $transaction failed:", e)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  }

  // A contract that took effect by e-signature gets its renewal reminders, as one signed on paper
  // or created with an end date does — the wizard and templates never scheduled them.
  if (envelopeCompleted && contract && !document) {
    const signed = await prisma.contract.findFirst({
      where: { id: contract.id, organizationId: contract.organizationId },
      select: { status: true, endDate: true },
    }).catch(() => null)
    if (signed?.status === "active" && signed.endDate) {
      await upsertRenewalAlerts(contract.organizationId, contract.id, signed.endDate).catch((err) => {
        console.error("[sign POST] renewal alerts not scheduled:", err)
      })
    }
  }

  // A PDF from «İmzalar»: the next person is written to, or the sender hears that it is done. Waited
  // for — the page shows «signing…» for a second longer, and a restart of the server right after the
  // response cannot leave the next signer without the link nobody else has.
  if (file && invitedNext) {
    const next = invitedNext as InvitedNext
    try {
      const organization = await prisma.organization.findUnique({ where: { id: file.organizationId }, select: { name: true, settings: true } })
      await deliverToSigner({
        orgId: file.organizationId,
        organizationName: organization?.name ?? "",
        locale: organizationLocale(organization?.settings),
        document: { id: file.id, title: envelope.subject },
        message: envelope.message,
        expiresAt: envelope.expiresAt,
        baseUrl: signingBaseUrl(req),
        signer: next,
      })
    } catch (error) {
      console.error("[sign POST] the next signer was not written to:", error instanceof Error ? error.name : typeof error)
    }
  }
  if (file && envelopeCompleted) {
    void notifySignSender(file.organizationId, "completed", { id: file.id, title: file.title, createdBy: file.createdBy })
  }

  // An amendment of the term: the reminders follow the new last day.
  if (contract && amended?.endDate) {
    await upsertRenewalAlerts(contract.organizationId, contract.id, amended.endDate).catch((err) => {
      console.error("[sign POST] renewal alerts not rescheduled:", err)
    })
  }

  // Best-effort: tell the organization the envelope is completed — the contract's author while that
  // person works here, otherwise its administrators and managers (signingNoticeRecipients): a
  // contract with no author used to be signed in silence.
  // NEVER block the public sign response on a notification error.
  if (envelopeCompleted && contract) {
    const subject = envelope.subject
    ;(async () => {
      try {
        const recipients = await signingNoticeRecipients(contract.organizationId, contract.createdBy)
        const localeOf = await recipientLocales(contract.organizationId, recipients)
        await Promise.allSettled(
          recipients.map((recipient) => {
            // A protocol or act fully signed is not the contract signed: the contract's own alerts
            // («contract.signed») are not for a document.
            const notice = document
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
              ...(document ? {} : { kind: "contract.signed" }),
            })
          }),
        )
      } catch {
        // Best-effort: suppress all errors
      }

      // Slack/Teams alert — best-effort, after in-app notification
      if (document) return
      try {
        await sendContractAlert(contract.organizationId, "contract.signed", {
          contractNumber: contract.contractNumber,
          title: contract.title,
        })
      } catch {
        // Best-effort: suppress all errors
      }
    })()
  }

  // Everybody on a completed envelope gets the final PDF. After the response
  // is decided: a copy that does not go never undoes a signature.
  if (envelopeCompleted) {
    void sendSignedCopies(envelope.organizationId, envelope.id).catch((error: unknown) => {
      console.error("[sign POST] signed copies not sent:", error instanceof Error ? error.name : typeof error)
    })
  }

  // «Download my copy»: the signing token died with the signature, so the page
  // gets a token that only reads.
  const copySecret = process.env.ESIGN_SECRET
  const copyToken = copySecret ? issueCopyToken(copySecret, { eid: envelope.id, sid: signer.id }, now) : null

  return NextResponse.json({
    success: true,
    data: {
      signer: {
        fullName: signer.fullName,
        email: signer.email,
        status: "signed",
        signedAt: now,
      },
      envelopeCompleted,
      copyToken,
      // Where the final copy will come once everybody has signed.
      finalCopy: { whatsapp: Boolean(signer.phone), email: Boolean(signer.email) },
    },
  })
  })
}
