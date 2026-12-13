/**
 * The signer's own copy (owner 2026-12-01, «Подпись с кодом в WhatsApp»).
 *
 * Until now a person who signed saw «thank you» and nothing else: no file, no
 * message. Now
 *   • the page they signed on offers «download my copy» at once — the text
 *     they signed with the signature sheet as it stands;
 *   • when the last signature lands, everybody on the envelope gets the final
 *     PDF: by WhatsApp where a number is known, by e-mail where an address is.
 *
 * The download is opened by a token of its own. The signing token stops being
 * the right to sign the moment the signature is taken, and it must. The
 * copy token is only the right to read a document its holder has already
 * signed — it is signed with a key derived for this purpose, so a signing link
 * never opens a copy and a copy link never signs. The link that signed can ask
 * for a copy token again (signing-session.ts, the spent mark) — a signer who
 * comes back to the link is not left without the document.
 */
import { createHmac } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { prisma } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { runWithTenant } from "@/lib/rls-context"
import { signedCopyEmail } from "@/lib/contract-lifecycle/notification-text"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { buildContractPdfFile, buildDocumentPdfFile, type PdfFile } from "@/lib/clm/contract-pdf-files"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { issueToken, verifyToken } from "@/lib/esign/token-issuer"
import { sendSignedCopy, signingSender } from "@/lib/esign/whatsapp-delivery"
import { buildCurrentPdf, ensureSignedFile, signFileName, STAMP_SIGNER_SELECT } from "@/lib/sign-docs/files"
import type { StampSigner } from "@/lib/sign-docs/stamp"
import type { WhatsAppConfig } from "@/lib/whatsapp"

/** How long «download my copy» works after signing. */
export const COPY_TOKEN_DAYS = 30

function copySecret(secret: string): string {
  return createHmac("sha256", secret).update("esign-copy:v1").digest("hex")
}

export function issueCopyToken(secret: string, claims: { eid: string; sid: string }, now: Date = new Date()): string {
  const exp = Math.floor(now.getTime() / 1000) + COPY_TOKEN_DAYS * 86_400
  return issueToken({ claims: { ...claims, exp }, secret: copySecret(secret) }).token
}

export function verifyCopyToken(
  secret: string,
  token: string,
  now: Date = new Date(),
): { ok: true; eid: string; sid: string } | { ok: false; reason: "expired" | "invalid" } {
  const verified = verifyToken({ token, secret: copySecret(secret), asOfUnix: Math.floor(now.getTime() / 1000) })
  if (verified.ok) return { ok: true, eid: verified.claims.eid, sid: verified.claims.sid }
  return { ok: false, reason: verified.reason === "expired" ? "expired" : "invalid" }
}

/**
 * The PDF of what an envelope's signers put their names to: the final signed
 * copy once it is completed, the copy in progress while it is still out.
 * Runs in the tenant's scope.
 */
export async function buildEnvelopeCopyPdf(
  orgId: string,
  envelope: { id: string; contractId: string | null; documentId: string | null; signDocumentId?: string | null; status: string },
  opts: { lang?: string | null; tz?: string | null },
): Promise<PdfFile> {
  const completed = envelope.status === "completed"
  if (!completed && envelope.status !== "sent" && envelope.status !== "in_progress") {
    return { ok: false, status: 410, error: "This signing session is no longer active" }
  }
  // A PDF from «İmzalar»: the same file with the signatures in their places — with the signature
  // sheet once everybody has signed (src/lib/sign-docs/files.ts).
  if (envelope.signDocumentId) {
    try {
      const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
      const suffix = organizationLocale(organization?.settings)
      if (completed) {
        const signed = await ensureSignedFile(orgId, envelope.signDocumentId)
        return signed ? { ok: true, bytes: signed.bytes, filename: signFileName(signed.title, suffix) } : { ok: false, status: 404, error: "Not found" }
      }
      const [document, signers] = await Promise.all([
        prisma.signDocument.findFirst({ where: { id: envelope.signDocumentId, organizationId: orgId } }),
        prisma.esignSigner.findMany({ where: { envelopeId: envelope.id, organizationId: orgId }, orderBy: { order: "asc" }, select: STAMP_SIGNER_SELECT }),
      ])
      if (!document) return { ok: false, status: 404, error: "Not found" }
      return { ok: true, bytes: await buildCurrentPdf(document, signers as StampSigner[]), filename: signFileName(document.title, suffix) }
    } catch (error) {
      console.error(`[esign] PDF of envelope ${envelope.id} not built:`, error instanceof Error ? error.message : typeof error)
      return { ok: false, status: 503, error: "The document cannot be read" }
    }
  }
  if (!envelope.contractId) return { ok: false, status: 404, error: "Not found" }
  if (envelope.documentId) {
    return buildDocumentPdfFile(orgId, envelope.contractId, envelope.documentId, {
      ...opts,
      ...(completed ? { signed: true } : { progressEnvelopeId: envelope.id }),
    })
  }
  return buildContractPdfFile(orgId, envelope.contractId, {
    ...opts,
    ...(completed ? { signed: true, envelopeId: envelope.id } : { progressEnvelopeId: envelope.id }),
  })
}

export interface CopyDelivery {
  signerId: string
  whatsapp: "sent" | "failed" | "unavailable" | null
  email: "sent" | "failed" | null
}

/**
 * The final PDF to everybody on a completed envelope — signers and those who
 * only receive a copy. Best effort, after the signature is committed: a copy
 * that did not go never undoes a signature, and the download on the signing
 * page and the card's «signed PDF» remain.
 */
export async function sendSignedCopies(
  orgId: string,
  envelopeId: string,
  deps: { sender?: WhatsAppConfig | null; fetch?: typeof fetch; now?: () => Date } = {},
): Promise<CopyDelivery[]> {
  const now = deps.now ?? (() => new Date())
  return runWithTenant(orgId, async () => {
    const [envelope, organization] = await Promise.all([
      prisma.esignEnvelope.findFirst({
        where: { id: envelopeId, organizationId: orgId, status: "completed" },
        select: {
          id: true,
          contractId: true,
          documentId: true,
          signDocumentId: true,
          status: true,
          subject: true,
          signers: { orderBy: { order: "asc" }, select: { id: true, fullName: true, email: true, phone: true } },
        },
      }),
      prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
    ])
    if (!envelope) return []
    const locale = organizationLocale(organization?.settings)
    const file = await buildEnvelopeCopyPdf(orgId, envelope, { lang: locale, tz: organizationTimezone(organization?.settings) ?? "Asia/Baku" })
    if (!file.ok) {
      console.error("[esign] signed copy not built:", file.error)
      return []
    }

    const signers = envelope.signers as Array<{ id: string; fullName: string; email: string | null; phone: string | null }>
    const sender = deps.sender !== undefined ? deps.sender : signers.some((s) => s.phone) ? await signingSender().catch(() => null) : null
    // One temporary file for every e-mail of this envelope; `sendEmail` takes
    // attachments as files under the system's temporary directory.
    let directory: string | null = null
    const results: CopyDelivery[] = []
    try {
      let attachment: { filename: string; path: string } | null = null
      if (signers.some((s) => s.email)) {
        // `/tmp` by name first: it is the root `sendEmail` accepts attachments from.
        directory = await mkdtemp(path.join("/tmp", "esign-copy-")).catch(() => mkdtemp(path.join(tmpdir(), "esign-copy-")))
        attachment = { filename: file.filename, path: path.join(directory, "copy.pdf") }
        await writeFile(attachment.path, file.bytes, { mode: 0o600 })
      }
      for (const signer of signers) {
        const result: CopyDelivery = { signerId: signer.id, whatsapp: null, email: null }
        if (signer.phone) {
          const delivery = sender
            ? await sendSignedCopy(
                sender,
                { to: signer.phone, document: envelope.subject, pdf: file.bytes, filename: file.filename, language: locale },
                { fetch: deps.fetch },
              ).catch(() => ({ status: "failed" as const, reason: "network" }))
            : { status: "unavailable" as const, reason: "no_sender" }
          result.whatsapp = delivery.status
        }
        if (signer.email && attachment) {
          try {
            const email = signedCopyEmail(locale, { fullName: signer.fullName, subject: envelope.subject, organizationName: organization?.name ?? "" })
            await sendEmail({ to: signer.email, subject: email.subject, html: email.html, organizationId: orgId, transactional: true, attachments: [attachment] })
            result.email = "sent"
          } catch (error) {
            result.email = "failed"
            console.error("[esign] signed copy e-mail failed (non-fatal):", error instanceof Error ? error.name : typeof error)
          }
        }
        if (result.whatsapp === "sent" || result.email === "sent") {
          const audit = buildAuditEvent({
            organizationId: orgId,
            envelopeId: envelope.id,
            signerId: signer.id,
            eventType: "signer_copy_sent",
            actorType: "system",
            actorId: null,
            metadata: { whatsapp: result.whatsapp, email: result.email },
            at: now(),
          })
          if (audit.ok) await prisma.esignAuditEvent.create({ data: audit.record as never }).catch(() => {})
        }
        results.push(result)
      }
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {})
    }
    return results
  })
}
