/**
 * CLM Slice 2a — Send an e-sign envelope.
 * CLM Slice 7d — provider seam (native only; external sends hard-gated).
 *
 * POST /api/v1/contracts/:id/esign/:envelopeId/send
 *
 * Validates the envelope belongs to the contract + org, checks the state-
 * machine transition (created → sent), issues HMAC tokens per signer,
 * stores tokenHash in the DB, marks signers as "sent", marks the envelope
 * as "sent", appends an envelope_sent audit event, and then gets the link to
 * each signer — by WhatsApp where a number is known, by e-mail where an address
 * is (src/lib/esign/invitation-delivery.ts). All multi-write ops run in a
 * $transaction; delivery is best effort and comes after it.
 *
 * A signer with a number must confirm the signature by a code sent to that
 * number (owner 2026-12-01). That is decided here, once, when the envelope is
 * sent — and only on a host that can deliver a code: `codeRequired` on a
 * signer nobody can send a code to would be a contract nobody can sign.
 *
 * FIX B (Slice 4a integrity): at send time, find-or-mint a ContractVersion
 * whose contentHash matches the contract's current renderedBody. The envelope
 * is pinned to that version (contractVersionId + boundContentHash). The sign
 * flow then reads the BOUND version's body — never the live Contract.renderedBody
 * — so a subsequent /amend cannot change what the signers are asked to sign.
 *
 * Slice 7d provider seam (Codex hardening):
 *   • Accepts an optional `provider` field in the POST body (default "native").
 *   • If provider !== "native" → HARD REJECT with 501 immediately, before
 *     touching any config, envelope, or running the native preflight.
 *     This gate is lifted once the external provider path replicates ALL
 *     native invariants — see PARITY INVARIANTS comment below.
 *   • If provider === "native" (or absent) → the EXISTING hardened native flow
 *     runs byte-for-byte unchanged.
 *
 * PARITY INVARIANTS — a real external provider MUST implement ALL of these
 * before this gate is lifted (see [P3] in memory/deferred_findings.md):
 *   1. Contract lifecycle preflight guard (only approved/live contracts can be signed).
 *   2. created → sent CAS state-machine transition (canEnvelopeTransition).
 *   3. Immutable ContractVersion binding + boundContentHash (FIX B).
 *   4. Signer HMAC token / CAS (or provider-equivalent with same guarantees).
 *   5. Transactional persistence: provider, externalEnvelopeId, providerConfigId,
 *      status='sent', sentAt — all committed atomically.
 *   6. Audit event (envelope_sent) written in the same transaction.
 *   Only after ALL six are replicated may this early-501 guard be removed.
 *
 * Returns the updated envelope + signers + signing links (so the sender
 * can copy them if email delivery isn't configured).
 *
 * Security constraints:
 *   • tokenHash stored in DB; raw token only travels over email / response.
 *   • signaturePayload NEVER returned.
 *   • Cross-tenant guard: contract and envelope both validated against orgId.
 */
import { NextResponse } from "next/server"
import { createHash } from "crypto"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { withRls } from "@/lib/with-rls"
import { findResidualVars } from "@/lib/clm/residual-vars"
import { canEnvelopeTransition } from "@/lib/esign/state-machine"
import { issueToken } from "@/lib/esign/token-issuer"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { getContractSignatureEligibilityError } from "@/lib/clm/signature-eligibility"
import { deliverSigningInvitations } from "@/lib/esign/invitation-delivery"
import { signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import { SIGNER_VIEW_SELECT, signerView, type SignerRow } from "@/lib/esign/signer-view"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { voidOtherContractEnvelopes } from "@/lib/clm/envelope-guards"

// The signing link's host: configuration first, the request only as the last resort
// (src/lib/esign/signing-base-url.ts).
const getBaseUrl = signingBaseUrl

class SendConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SendConflictError"
  }
}

// ─── POST — send envelope ─────────────────────────────────────────────────────

export const POST = withRls(async (req, { orgId, session }, { params }: { params: Promise<{ id: string; envelopeId: string }> }) => {
  if (session?.role !== "superadmin" && !(await orgHasModule(orgId, "contracts")))
    return moduleDisabledResponse("contracts")

  const { id: contractId, envelopeId } = await params

  // ── Slice 7d: read optional provider from body (default "native") ─────────
  // Parse body once so the native path can re-use parsed data below.
  let bodyJson: Record<string, unknown> = {}
  try {
    const raw = await req.text()
    if (raw) bodyJson = JSON.parse(raw)
  } catch {
    // Body may be empty (no-op for native); ignore parse errors
  }
  const requestedProvider = (typeof bodyJson.provider === "string" ? bodyJson.provider : "native") || "native"

  // ── Slice 7d (Codex hardening): hard-reject non-native sends EARLY ────────
  //
  // External provider sending is DISABLED until the provider path replicates
  // ALL native invariants (see PARITY INVARIANTS in the file header).
  // This check fires BEFORE any config resolution, envelope DB touch, or
  // native preflight — so no partial non-native send path can execute.
  //
  // The provider seam (EsignProviderConfig CRUD, resolver, UI) is KEPT —
  // operators may still store DocuSign credentials; only SENDING via an
  // external provider is gated off.
  //
  // To lift this gate: implement ALL six PARITY INVARIANTS listed in the
  // file header, then remove this block and wire the resolved provider.
  if (requestedProvider !== "native") {
    return NextResponse.json(
      {
        error:
          "External e-signature providers (e.g. DocuSign) are not yet available for sending — use the native provider.",
        hint: "Omit the `provider` field or set it to \"native\" to use the hardened native e-sign flow.",
      },
      { status: 501 }
    )
  }

  // ── Below: NATIVE PATH — byte-for-byte unchanged from Slice 2a ───────────

  const esignSecret = process.env.ESIGN_SECRET
  if (!esignSecret) {
    console.error("[esign/send] ESIGN_SECRET env var is not set")
    return NextResponse.json({ error: "E-sign is not configured (missing secret)", errorKey: "esignNotConfigured" }, { status: 500 })
  }

  try {
    // ── Load envelope + verify it belongs to this contract + org ──────────────
    const envelope = await prisma.esignEnvelope.findFirst({
      where: { id: envelopeId, contractId, organizationId: orgId },
      include: {
        signers: { orderBy: { order: "asc" } },
        contract: {
          select: {
            id: true,
            title: true,
            status: true,
            signedAt: true,
            renderedBody: true,
          },
        },
      },
    })
    if (!envelope) {
      return NextResponse.json({ error: "Envelope not found" }, { status: 404 })
    }

    const eligibilityError = getContractSignatureEligibilityError({
      status: (envelope as any).contract?.status,
      signedAt: (envelope as any).contract?.signedAt ?? null,
    })
    if (eligibilityError) {
      return NextResponse.json({ error: eligibilityError }, { status: 409 })
    }

    // ── State-machine transition guard: created → sent ────────────────────────
    const transition = canEnvelopeTransition(
      envelope.status as Parameters<typeof canEnvelopeTransition>[0],
      "sent"
    )
    if (!transition.ok) {
      return NextResponse.json({ error: transition.error }, { status: 409 })
    }

    // ── FIX B: find-or-mint the ContractVersion for the current body ──────────
    //
    // The envelope must be pinned at send time to the exact body being sent.
    // Strategy:
    //   1. Compute SHA-256 of the current Contract.renderedBody.
    //   2. Find a ContractVersion for this contract with matching contentHash.
    //   3. If none found, mint a new one (source = "draft", CAS on versionNo).
    // The envelope is then updated with contractVersionId + boundContentHash
    // inside the main $transaction below.
    const currentRenderedBody = (envelope as any).contract?.renderedBody ?? ""

    // Codex HIGH (Step 5): the AUTHORITATIVE residual-variable gate. The submit
    // route checks too, but the body stays editable in pending/approved/renewing
    // states, so a {{var}} can be (re)introduced after submit — this is the last
    // line before the body is bound to an envelope + sent for signature.
    const unresolvedVars = findResidualVars(currentRenderedBody)
    if (unresolvedVars.length > 0) {
      return NextResponse.json(
        {
          error: `Cannot send for signature — the body has unresolved variables: ${unresolvedVars.slice(0, 10).join(", ")}`,
          code: "UNRESOLVED_VARIABLES",
          variables: unresolvedVars,
        },
        { status: 400 },
      )
    }

    const currentContentHash = createHash("sha256").update(currentRenderedBody).digest("hex")

    // Find the latest existing version with matching hash (immutable — safe to reuse)
    let boundVersion = await prisma.contractVersion.findFirst({
      where: { contractId, contentHash: currentContentHash },
      orderBy: { versionNo: "desc" },
      select: { id: true, versionNo: true, contentHash: true },
    })

    if (!boundVersion) {
      // Mint a version pinning the current body. CAS on versionNo (retry ≤3 on P2002).
      for (let attempt = 0; attempt <= 3; attempt++) {
        try {
          const maxResult = await prisma.$queryRaw<Array<{ max: number | null }>>`
            SELECT MAX("versionNo") as max
            FROM contract_versions
            WHERE "contractId" = ${contractId}
          `
          const currentMax = maxResult[0]?.max ?? 0
          const nextVersionNo = (typeof currentMax === "number" ? currentMax : Number(currentMax ?? 0)) + 1

          const userId = session?.userId ?? null
          boundVersion = await prisma.contractVersion.create({
            data: {
              organizationId: orgId,
              contractId,
              versionNo: nextVersionNo,
              renderedBody: currentRenderedBody || null,
              contentHash: currentContentHash,
              source: "draft",
              isCanonicalSigned: false,
              createdBy: userId ?? "esign:send",
            },
            select: { id: true, versionNo: true, contentHash: true },
          })
          break
        } catch (e) {
          if (
            e instanceof Prisma.PrismaClientKnownRequestError &&
            e.code === "P2002" &&
            attempt < 3
          ) {
            continue // unique constraint on (contractId, versionNo) — retry
          }
          throw e
        }
      }
    }

    if (!boundVersion) {
      console.error("[esign/send] Failed to find or mint a ContractVersion for binding")
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }

    // ── Who can be asked for a code ───────────────────────────────────────────
    const signerContacts = envelope.signers as Array<{ id: string; role: string; phone: string | null }>
    const sender = signerContacts.some((signer) => signer.phone) ? await signingSender().catch(() => null) : null
    const codeAvailable = signingCodeAvailable(sender)
    const codeRequiredOf = new Map(
      signerContacts.map((signer) => [signer.id, signer.role === "signer" && Boolean(signer.phone) && codeAvailable]),
    )

    // ── Derive envelope expiry for token exp claim ────────────────────────────
    const expiryUnix = envelope.expiresAt
      ? Math.floor(envelope.expiresAt.getTime() / 1000)
      : Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60 // 30-day fallback

    // ── Issue tokens + capture DB writes ─────────────────────────────────────
    const tokenMap: Map<string, string> = new Map() // signerId → rawToken

    for (const signer of envelope.signers as Array<{ id: string }>) {
      const { token, tokenHash } = issueToken({
        claims: { eid: envelope.id, sid: signer.id, exp: expiryUnix },
        secret: esignSecret,
      })
      tokenMap.set(signer.id, token)
      // tokenHash is stored below inside the $transaction
      tokenMap.set(`${signer.id}:hash`, tokenHash)
    }

    const now = new Date()
    const ipAddress = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? null
    const userAgent = req.headers.get("user-agent") ?? null
    const userId = session?.userId ?? null
    const baseUrl = getBaseUrl(req)

    // ── Build audit event record ──────────────────────────────────────────────
    const auditBuild = buildAuditEvent({
      organizationId: orgId,
      envelopeId: envelope.id,
      signerId: null, // envelope-scoped event
      eventType: "envelope_sent",
      actorType: userId ? "user" : "system",
      actorId: userId ?? undefined,
      ipAddress,
      userAgent,
      metadata: { contractId, signerCount: envelope.signers.length },
      at: now,
    })
    if (!auditBuild.ok) {
      console.error("[esign/send] buildAuditEvent failed:", auditBuild.error)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }

    // ── Atomic $transaction ───────────────────────────────────────────────────
    const [updatedEnvelope, updatedSigners] = await prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`

        const lockedContract = await tx.contract.findFirst({
          where: { id: contractId, organizationId: orgId },
          select: { status: true, signedAt: true },
        })
        if (!lockedContract) {
          throw new SendConflictError("Contract not found")
        }

        const lockedEligibilityError = getContractSignatureEligibilityError(lockedContract)
        if (lockedEligibilityError) {
          throw new SendConflictError(lockedEligibilityError)
        }

        // 1. Mark envelope as "sent" and bind to the version snapshot. The status
        // guard is a CAS so concurrent sends cannot issue two live token batches.
        const envCas = await tx.esignEnvelope.updateMany({
          where: {
            id: envelope.id,
            contractId,
            organizationId: orgId,
            status: "created",
          },
          data: {
            status: "sent",
            sentAt: now,
            // FIX B: pin envelope to the immutable version
            contractVersionId: boundVersion!.id,
            boundContentHash: boundVersion!.contentHash,
          },
        })
        if (envCas.count !== 1) {
          throw new SendConflictError("Envelope state changed concurrently, retry")
        }

        // This envelope is the invitation now: the contract's earlier ones still out — sent and
        // unsigned, or created and forgotten — are voided and their links die. Two live invitations
        // to sign one contract could both be signed, and a forgotten one blocked the text for ever
        // (src/lib/clm/envelope-guards.ts).
        await voidOtherContractEnvelopes(tx, {
          orgId,
          contractId,
          keepEnvelopeId: envelope.id,
          reason: "superseded",
          actorUserId: userId,
          at: now,
          ipAddress,
          userAgent,
        })

        // 2. Update each signer: tokenHash + status "sent". Each signer also
        // uses a status CAS so a partial/manual transition rolls the tx back.
        for (const signer of envelope.signers as Array<{ id: string }>) {
          const signerCas = await tx.esignSigner.updateMany({
            where: {
              id: signer.id,
              envelopeId: envelope.id,
              organizationId: orgId,
              status: "pending",
            },
            data: {
              tokenHash: tokenMap.get(`${signer.id}:hash`) ?? null,
              status: "sent",
              codeRequired: codeRequiredOf.get(signer.id) ?? false,
            },
          })
          if (signerCas.count !== 1) {
            throw new SendConflictError("Signer state changed concurrently, retry")
          }
        }

        // 3. Append audit event
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await tx.esignAuditEvent.create({ data: auditBuild.record as any })

        const env = await tx.esignEnvelope.findUniqueOrThrow({
          where: { id: envelope.id },
        })
        const signerUpdates = await tx.esignSigner.findMany({
          where: { envelopeId: envelope.id, organizationId: orgId },
          orderBy: { order: "asc" },
        })

        return [env, signerUpdates]
      }
    )

    // ── Get the link to each signer ──────────────────────────────────────────
    const sentSigners = updatedSigners as Array<{ id: string; fullName: string; email: string | null; phone: string | null }>
    const signingLinks = sentSigners.map((signer) => ({
      signerId: signer.id,
      fullName: signer.fullName,
      email: signer.email,
      phone: signer.phone,
      signingLink: `${baseUrl}/sign/${tokenMap.get(signer.id)}`,
    }))

    // Best effort: a message that did not go must not fail the response — the
    // links are in it, and what happened to each is on the signer's row.
    let delivery: Awaited<ReturnType<typeof deliverSigningInvitations>> = []
    try {
      const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
      delivery = await deliverSigningInvitations(
        {
          organizationId: orgId,
          organizationName: organization?.name ?? "",
          // A signer is outside the CRM: the invitation speaks the organization's language.
          locale: organizationLocale(organization?.settings),
          subject: envelope.subject,
          message: envelope.message,
          expiresAt: envelope.expiresAt,
          baseUrl,
          kind: "invitation",
          signers: sentSigners.map((signer) => ({ ...signer, token: tokenMap.get(signer.id) ?? "" })),
        },
        { sender },
      )
    } catch (deliveryErr) {
      console.error("[esign/send] Best-effort delivery failed (non-fatal):", deliveryErr instanceof Error ? deliveryErr.name : typeof deliveryErr)
    }
    // Read again for what delivery wrote down; the rows of the transaction
    // stand in if that read fails — the envelope is sent either way.
    let signerRows = updatedSigners as SignerRow[]
    try {
      const fresh = await prisma.esignSigner.findMany({
        where: { envelopeId: envelope.id, organizationId: orgId },
        orderBy: { order: "asc" },
        select: SIGNER_VIEW_SELECT,
      })
      if (Array.isArray(fresh)) signerRows = fresh as SignerRow[]
    } catch {
      // the rows of the transaction stand in
    }

    return NextResponse.json({
      success: true,
      data: {
        envelope: {
          id: updatedEnvelope.id,
          contractId: updatedEnvelope.contractId,
          organizationId: updatedEnvelope.organizationId,
          subject: updatedEnvelope.subject,
          message: updatedEnvelope.message,
          status: updatedEnvelope.status,
          expiresAt: updatedEnvelope.expiresAt,
          sentAt: updatedEnvelope.sentAt,
          completedAt: updatedEnvelope.completedAt,
          contractVersionId: updatedEnvelope.contractVersionId,
          boundContentHash: updatedEnvelope.boundContentHash,
          createdAt: updatedEnvelope.createdAt,
          updatedAt: updatedEnvelope.updatedAt,
        },
        // tokenHash, codeHash and signaturePayload are never in a signer view.
        signers: signerRows.map((row) => signerView(row)),
        delivery,
        signingLinks,
      },
    })
  } catch (e) {
    if (e instanceof SendConflictError) {
      return NextResponse.json({ error: e.message }, { status: e.message === "Contract not found" ? 404 : 409 })
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === "P2025") {
        return NextResponse.json({ error: "Envelope or signer not found" }, { status: 404 })
      }
    }
    console.error("[contracts/:id/esign/:envelopeId/send POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
