/**
 * Who is on the other end of a signing link: the token checked, and the
 * signer, envelope, contract and the exact text to sign loaded.
 *
 * Moved here unchanged from the signing route (src/app/api/v1/sign/[token])
 * when the confirmation code got a route of its own (owner 2026-12-01): the
 * code is sent to, and the signature taken from, the same verified signer, so
 * both routes read one check instead of two copies of it.
 *
 * Callers run inside `runWithRlsBypass`: the signer is outside the CRM and has
 * no tenant session; the token is what scopes the read.
 */
import { createHash, timingSafeEqual } from "crypto"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { verifyToken } from "@/lib/esign/token-issuer"

/**
 * Verify the raw token AND constant-time compare against the stored tokenHash.
 * Returns the signer + envelope + contract rows on success; 401/403/410
 * NextResponse on any failure.
 *
 * Expiry: returns 410 (Gone — the link expired, not 401/403 which imply wrong
 * creds). Tampered/malformed/missing token → 401 (generic, no info leak).
 * tokenHash mismatch → 401.
 */
export async function verifyAndLoad(rawToken: string): Promise<
  | {
      ok: true
      signer: {
        id: string
        organizationId: string
        envelopeId: string
        fullName: string
        email: string | null
        phone: string | null
        order: number
        role: string
        status: string
        tokenHash: string | null
        codeRequired: boolean
        codeHash: string | null
        codeExpiresAt: Date | null
        codeSentAt: Date | null
        codeAttempts: number
        codeSendCount: number
        codeWindowStartedAt: Date | null
        codeVerifiedAt: Date | null
        viewedAt: Date | null
        signedAt: Date | null
        declinedAt: Date | null
        declineReason: string | null
        signatureMethod: string | null
        createdAt: Date
        updatedAt: Date
      }
      envelope: {
        id: string
        organizationId: string
        contractId: string
        subject: string
        message: string | null
        status: string
        expiresAt: Date | null
        sentAt: Date | null
        completedAt: Date | null
        createdAt: Date
        updatedAt: Date
        signers: Array<{ id: string; role: string; status: string }>
        // Bound version fields (FIX C)
        contractVersionId: string | null
        boundContentHash: string | null
      }
      contract: {
        id: string
        organizationId: string
        title: string
        contractNumber: string
        renderedBody: string | null
        status: string
        createdBy: string | null
      }
      /** The body the signer should see — from the bound version, or live contract (legacy). */
      signingBody: string
      /** The price protocol / acceptance act a document envelope signs; null for the contract's own. */
      document: { id: string; kind: string; number: number } | null
    }
  | NextResponse
> {
  const esignSecret = process.env.ESIGN_SECRET
  if (!esignSecret) {
    // Misconfigured environment — don't leak any info
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  // Step 1: HMAC signature + expiry check (pure, no DB)
  const verification = verifyToken({ token: rawToken, secret: esignSecret })
  if (!verification.ok) {
    if (verification.reason === "expired") {
      return NextResponse.json({ error: "This signing link has expired" }, { status: 410 })
    }
    // malformed / bad_signature / invalid_payload → generic 401
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { claims, tokenHash: sigPortion } = verification

  // Step 2: Load signer + envelope + contract from DB
  // The claims.eid + claims.sid are untrusted values from the token payload,
  // but HMAC has already verified they were issued by us.
  let signer: Awaited<ReturnType<typeof prisma.esignSigner.findFirst>>
  let envelope: (Awaited<ReturnType<typeof prisma.esignEnvelope.findFirst>> & {
    signers?: Array<{ id: string; role: string; status: string }>
    contract?: { id: string; organizationId: string; title: string; contractNumber: string; renderedBody: string | null; status: string; createdBy: string | null } | null
    contractVersionId?: string | null
    boundContentHash?: string | null
    documentId?: string | null
    document?: { id: string; kind: string; number: number; status: string; signedBody: string | null; contentHash: string | null } | null
  }) | null

  try {
    signer = await prisma.esignSigner.findFirst({
      where: { id: claims.sid, envelopeId: claims.eid },
    })

    if (!signer) {
      // Signer not found — return 401 (generic, no info leak about which)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // Step 3: Constant-time compare tokenHash
    // The stored tokenHash is the HMAC sig portion.
    if (!signer.tokenHash) {
      // Token never issued / envelope not sent yet
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const storedBuf = Buffer.from(signer.tokenHash, "utf8")
    const claimedBuf = Buffer.from(sigPortion, "utf8")
    if (storedBuf.length !== claimedBuf.length || !timingSafeEqual(storedBuf, claimedBuf)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // Step 4: Load envelope with all signers + contract + bound-version fields
    envelope = await prisma.esignEnvelope.findFirst({
      where: { id: claims.eid },
      include: {
        signers: {
          select: { id: true, role: true, status: true },
        },
        contract: {
          select: {
            id: true,
            organizationId: true,
            title: true,
            contractNumber: true,
            renderedBody: true,
            status: true,
            createdBy: true,
          },
        },
        // A price protocol or acceptance act this envelope signs (contract-documents.ts).
        document: {
          select: { id: true, kind: true, number: true, status: true, signedBody: true, contentHash: true },
        },
      },
    }) as typeof envelope

    if (!envelope || !envelope.contract) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }

  // FIX C (Codex residual): resolve the body the signer should see.
  //
  // BOUND envelope (contractVersionId IS set):
  //   The pinned ContractVersion MUST load and its contentHash MUST match
  //   boundContentHash. If either check fails → FAIL CLOSED (500). We NEVER
  //   fall back to the live Contract.renderedBody for a bound envelope — that
  //   would re-open the integrity hole that /amend-after-send is designed to
  //   prevent (signer could see/sign a body different from the pinned snapshot).
  //
  // UNBOUND envelope (contractVersionId IS NULL):
  //   Legacy / pre-bound-version envelopes. Fall back to Contract.renderedBody
  //   (existing behaviour, preserved for backward-compat).
  let signingBody: string

  if (envelope.documentId) {
    // ── DOCUMENT path: the document's text frozen at send, strict fail-closed ──
    // Never the contract's body: a document envelope signs only the document.
    // The frozen text must be there, hash to its stored contentHash, and that
    // hash must be the one the envelope was bound to at send.
    const doc = envelope.document
    const frozen = doc?.signedBody ?? null
    if (
      !doc ||
      frozen === null ||
      !doc.contentHash ||
      !envelope.boundContentHash ||
      doc.contentHash !== envelope.boundContentHash ||
      createHash("sha256").update(frozen).digest("hex") !== doc.contentHash
    ) {
      console.error(`[sign] Document envelope ${envelope.id} has no intact frozen text — failing closed`)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
    signingBody = frozen
  } else if (envelope.contractVersionId) {
    // ── BOUND path: strict fail-closed ──────────────────────────────────────
    let boundVersion: { renderedBody: string | null; contentHash: string } | null = null
    try {
      boundVersion = await prisma.contractVersion.findUnique({
        where: { id: envelope.contractVersionId },
        select: { renderedBody: true, contentHash: true },
      })
    } catch (err) {
      // DB error while loading bound version — fail closed
      console.error(
        `[sign GET] DB error loading bound version ${envelope.contractVersionId} for envelope ${envelope.id}:`,
        err
      )
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }

    if (!boundVersion) {
      // Bound version referenced by envelope is missing — fail closed.
      // A bound envelope must only ever display/sign its pinned snapshot.
      console.error(
        `[sign GET] Bound version ${envelope.contractVersionId} not found for envelope ${envelope.id} — failing closed`
      )
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }

    // Integrity cross-check: boundContentHash must match (versions are immutable).
    if (
      envelope.boundContentHash &&
      boundVersion.contentHash !== envelope.boundContentHash
    ) {
      // Should be impossible — versions are immutable. Fail safe.
      console.error(
        `[sign GET] Bound version contentHash mismatch for envelope ${envelope.id}: ` +
        `stored=${envelope.boundContentHash} actual=${boundVersion.contentHash}`
      )
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }

    signingBody = boundVersion.renderedBody ?? ""
  } else {
    // ── UNBOUND path: legacy fallback to live renderedBody ───────────────────
    signingBody = (envelope as any).contract?.renderedBody ?? ""
  }

  return {
    ok: true,
    signer: signer!,
    envelope: {
      id: envelope.id,
      organizationId: envelope.organizationId,
      contractId: envelope.contractId,
      subject: envelope.subject,
      message: envelope.message,
      status: envelope.status,
      expiresAt: envelope.expiresAt,
      sentAt: envelope.sentAt,
      completedAt: envelope.completedAt,
      createdAt: envelope.createdAt,
      updatedAt: envelope.updatedAt,
      signers: (envelope as any).signers as Array<{ id: string; role: string; status: string }>,
      contractVersionId: (envelope as any).contractVersionId ?? null,
      boundContentHash: (envelope as any).boundContentHash ?? null,
    },
    document:
      envelope.documentId && envelope.document
        ? { id: envelope.document.id, kind: envelope.document.kind, number: envelope.document.number }
        : null,
    contract: (envelope as any).contract as {
      id: string
      organizationId: string
      title: string
      contractNumber: string
      renderedBody: string | null
      status: string
      createdBy: string | null
    },
    signingBody,
  }
}
