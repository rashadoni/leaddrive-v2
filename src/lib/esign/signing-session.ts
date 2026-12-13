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
 *
 * A link that has signed or declined stays readable, and only readable (2026-12-05). The signature
 * used to clear `tokenHash`, so the person who had just signed got «Unauthorized» from their own
 * link and the page could say nothing truer than «invalid link». The row now keeps a mark of that
 * very link (`spentTokenHash`): it reads how the envelope stands and fetches the signer's copy, and
 * every write still refuses it by the signer's status. A link replaced by «Напомнить» or
 * «Исправить номер» is not that link and stays dead.
 */
import { createHash, timingSafeEqual } from "crypto"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { verifyToken } from "@/lib/esign/token-issuer"
import { issueCopyToken } from "@/lib/esign/signed-copy"

/** A PDF sent for signature (`sign_documents`): its stored name and hash stay on the server. */
export interface SigningFile {
  id: string
  organizationId: string
  title: string
  fileKey: string
  fileHash: string
  pages: unknown
  places: unknown
  createdBy: string | null
}

/** What a refusal of the link itself says to the signing page (src/app/sign/[token]). */
export type SigningLinkCode =
  | "LINK_EXPIRED"
  | "LINK_INVALID"
  | "ENVELOPE_COMPLETED"
  | "ENVELOPE_VOIDED"
  | "ENVELOPE_DECLINED"
  | "ENVELOPE_EXPIRED"

/** The code of an envelope that is over; null while it can still be signed. */
export function endedEnvelopeCode(status: string): Extract<SigningLinkCode, `ENVELOPE_${string}`> | null {
  if (status === "completed") return "ENVELOPE_COMPLETED"
  if (status === "voided") return "ENVELOPE_VOIDED"
  if (status === "declined") return "ENVELOPE_DECLINED"
  if (status === "expired") return "ENVELOPE_EXPIRED"
  return null
}

/** Why a signer in this state can neither sign nor decline, for the page; null — a state it has no words for. */
export function signerStateCode(status: string): "ALREADY_SIGNED" | "ALREADY_DECLINED" | "ENVELOPE_EXPIRED" | null {
  if (status === "signed") return "ALREADY_SIGNED"
  if (status === "declined") return "ALREADY_DECLINED"
  if (status === "expired") return "ENVELOPE_EXPIRED"
  return null
}

const SPENT_MARK = { signed: "signed:", declined: "declined:" } as const

/** What the signer's row keeps in place of the link's hash once that link has signed or declined. */
export function spentTokenHash(outcome: keyof typeof SPENT_MARK, tokenHash: string): string {
  return `${SPENT_MARK[outcome]}${tokenHash}`
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8")
  const y = Buffer.from(b, "utf8")
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Is this the signer's link? "live" — it can still act; "spent" — it is the link that signed or
 * declined, and only reads; null — some other link (an older one, or none was ever issued).
 */
export function signerLinkOf(signer: { tokenHash: string | null; status: string }, sigPortion: string): "live" | "spent" | null {
  if (!signer.tokenHash) return null
  if (sameText(signer.tokenHash, sigPortion)) return "live"
  const mark = signer.status === "signed" ? SPENT_MARK.signed : signer.status === "declined" ? SPENT_MARK.declined : null
  return mark && sameText(signer.tokenHash, `${mark}${sigPortion}`) ? "spent" : null
}

const linkInvalid = () => NextResponse.json({ error: "Unauthorized", code: "LINK_INVALID" satisfies SigningLinkCode }, { status: 401 })

/**
 * The token checked against the signer's row: HMAC and expiry first, then the stored hash.
 *
 * A signer whose row holds no hash has no link: the envelope was voided (every unsigned link dies
 * with it), or the signature predates the spent mark. Such a token is still one we issued for this
 * signer, so when the envelope is over the answer says how it ended — 410 with the envelope's code,
 * nothing of the document — instead of «Unauthorized»: the page tells a withdrawn document from a
 * broken link. While the envelope is open, no hash is 401 as before.
 */
export async function verifySigningLink(rawToken: string): Promise<
  | { ok: true; signer: NonNullable<Awaited<ReturnType<typeof prisma.esignSigner.findFirst>>>; envelopeId: string; link: "live" | "spent" }
  | NextResponse
> {
  const esignSecret = process.env.ESIGN_SECRET
  if (!esignSecret) {
    // Misconfigured environment — don't leak any info
    return linkInvalid()
  }

  // HMAC signature + expiry check (pure, no DB)
  const verification = verifyToken({ token: rawToken, secret: esignSecret })
  if (!verification.ok) {
    if (verification.reason === "expired") {
      return NextResponse.json({ error: "This signing link has expired", code: "LINK_EXPIRED" satisfies SigningLinkCode }, { status: 410 })
    }
    // malformed / bad_signature / invalid_payload → generic 401
    return linkInvalid()
  }
  const { claims, tokenHash: sigPortion } = verification

  // The claims.eid + claims.sid are untrusted values from the token payload,
  // but HMAC has already verified they were issued by us.
  try {
    const signer = await prisma.esignSigner.findFirst({ where: { id: claims.sid, envelopeId: claims.eid } })
    // Signer not found — return 401 (generic, no info leak about which)
    if (!signer) return linkInvalid()

    const link = signerLinkOf(signer, sigPortion)
    if (link) return { ok: true, signer, envelopeId: claims.eid, link }

    if (!signer.tokenHash) {
      const envelope = await prisma.esignEnvelope.findFirst({ where: { id: claims.eid }, select: { status: true } })
      const ended = envelope ? endedEnvelopeCode(envelope.status) : null
      if (ended) {
        return NextResponse.json(
          { error: `This signing session is no longer active (envelope ${envelope!.status})`, code: ended },
          { status: 410 },
        )
      }
    }
    return linkInvalid()
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

/**
 * Verify the raw token AND constant-time compare against the stored tokenHash.
 * Returns the signer + envelope + contract rows on success; 401/403/410
 * NextResponse on any failure.
 *
 * Expiry: returns 410 (Gone — the link expired, not 401/403 which imply wrong
 * creds). Tampered/malformed/missing token → 401 (generic, no info leak).
 * tokenHash mismatch → 401. Every refusal carries a `code` (verifySigningLink).
 *
 * `link` is "spent" for the link that already signed or declined: the caller may
 * show how things stand and must not write for it.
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
        /** Null for a document of «İmzalar» (`file`). */
        contractId: string | null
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
      } | null
      /** The uploaded PDF this envelope signs («İmzalar», src/lib/sign-docs); null for a contract's. */
      file: SigningFile | null
      /** The body the signer should see — from the bound version, or live contract (legacy). */
      signingBody: string
      /** The price protocol / acceptance act a document envelope signs; null for the contract's own. */
      document: { id: string; kind: string; number: number } | null
      /** "spent": this link has signed or declined — it reads, it does not act. */
      link: "live" | "spent"
    }
  | NextResponse
> {
  // Steps 1–3: the token, the signer and the stored hash (verifySigningLink)
  const verified = await verifySigningLink(rawToken)
  if (verified instanceof NextResponse) return verified
  const { signer, link } = verified

  let envelope: (Awaited<ReturnType<typeof prisma.esignEnvelope.findFirst>> & {
    signers?: Array<{ id: string; role: string; status: string }>
    contract?: { id: string; organizationId: string; title: string; contractNumber: string; renderedBody: string | null; status: string; createdBy: string | null } | null
    contractVersionId?: string | null
    boundContentHash?: string | null
    documentId?: string | null
    signDocument?: SigningFile | null
    document?: { id: string; kind: string; number: number; status: string; signedBody: string | null; contentHash: string | null } | null
  }) | null

  try {
    // Step 4: Load envelope with all signers + contract + bound-version fields
    envelope = await prisma.esignEnvelope.findFirst({
      where: { id: verified.envelopeId },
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
        // An uploaded PDF («İmzalar»): the envelope has no contract then.
        signDocument: {
          select: { id: true, organizationId: true, title: true, fileKey: true, fileHash: true, pages: true, places: true, createdBy: true },
        },
      },
    }) as typeof envelope

    if (!envelope || (!envelope.contract && !envelope.signDocument)) {
      return linkInvalid()
    }
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }

  // An envelope that is over answers how it ended, before anything of the document is read: a
  // recalled or declined protocol has dropped its frozen text, and that must not read as a 500.
  // The signer who signed a completed one gets the token of their copy with it.
  const ended = endedEnvelopeCode(envelope.status)
  if (ended) {
    const secret = process.env.ESIGN_SECRET
    const copyToken =
      ended === "ENVELOPE_COMPLETED" && signer.status === "signed" && secret
        ? issueCopyToken(secret, { eid: envelope.id, sid: signer.id })
        : null
    return NextResponse.json(
      {
        error: `This signing session is no longer active (envelope ${envelope.status})`,
        code: ended,
        ...(copyToken ? { copyToken } : {}),
      },
      { status: 410 },
    )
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

  if (envelope.signDocument) {
    // ── FILE path: what is signed is the file, not a text. Its hash was bound at send; the bytes
    // themselves are checked against it wherever they are read (src/lib/sign-docs/files.ts).
    if (!envelope.boundContentHash || envelope.signDocument.fileHash !== envelope.boundContentHash) {
      console.error(`[sign] File envelope ${envelope.id} is not bound to its document's file — failing closed`)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
    signingBody = ""
  } else if (envelope.documentId) {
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
    link,
    signer,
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
    } | null,
    file: envelope.signDocument ?? null,
    signingBody,
  }
}
