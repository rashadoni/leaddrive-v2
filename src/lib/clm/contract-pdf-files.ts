/**
 * The PDF files of a contract and of its documents, for whoever may read them:
 * the CRM's routes (src/app/api/v1/contracts/[id]/pdf, …/documents/[docId]/pdf)
 * and the counterparty's cabinet in the portal (src/app/api/v1/public/portal-documents).
 * Both read the same bytes, so the counterparty's copy is the CRM's copy.
 *
 * Runs inside the caller's tenant scope.
 */
import path from "node:path"
import { readFile } from "node:fs/promises"
import { prisma } from "@/lib/prisma"
import { openTenantFileBytes } from "@/lib/crypto/tenant-file-encryption"
import { runtimePublicUploadDirectory } from "@/lib/runtime-paths"
import { generateContractPdf } from "@/lib/clm/contract-pdf"
import { generateContractDocumentPdf } from "@/lib/clm/contract-document-pdf"
import type { SignatureSheet } from "@/lib/clm/signature-sheet"
import { DOCUMENT_SELECT, LINE_SELECT, STAGE_SELECT, documentFacts, lineRow, loadContractForDocuments, loadInvoiceSettings } from "@/lib/clm/contract-documents-server"
import { documentLayoutOf } from "@/lib/clm/contract-amendment-server"
import { factsToPrint } from "@/lib/clm/document-snapshot"

export type PdfFile = { ok: true; bytes: Uint8Array; filename: string } | { ok: false; status: number; error: string }

export interface PdfOptions {
  lang?: string | null
  tz?: string | null
  /** The signed copy: the signed text with the signature sheet as its last page. */
  signed?: boolean
  /** For a contract: the envelope whose signed version to print; else the canonical one. */
  envelopeId?: string | null
  /**
   * The copy a signer downloads right after signing, while others have not
   * signed yet (owner 2026-12-01): the text that envelope bound, with the
   * sheet as it stands — who has signed, and «not signed» for the rest.
   */
  progressEnvelopeId?: string | null
}

/** What the sheet prints about each signer — one select for every sheet. */
const SHEET_SIGNER_SELECT = {
  order: true,
  fullName: true,
  email: true,
  phone: true,
  role: true,
  status: true,
  signatureMethod: true,
  signaturePayload: true,
  viewedAt: true,
  signedAt: true,
  signedIpAddress: true,
  codeVerifiedAt: true,
  codePhone: true,
} as const

/** 300 000 chars ≈ ~200 A4 pages; real contracts rarely exceed 50. Guards shared memory. */
const PDF_BODY_CHAR_LIMIT = 300_000

export async function buildContractPdfFile(orgId: string, contractId: string, opts: PdfOptions): Promise<PdfFile> {
  const [contract, organization] = await Promise.all([
    prisma.contract.findFirst({ where: { id: contractId, organizationId: orgId }, include: { company: { select: { name: true } }, contact: { select: { fullName: true } } } }),
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, logo: true, branding: true } }),
  ])
  if (!contract) return { ok: false, status: 404, error: "Not found" }
  if (!organization) return { ok: false, status: 500, error: "Org not found" }

  let renderedBody = contract.renderedBody
  let signatureSheet: SignatureSheet | null = null
  if (opts.progressEnvelopeId) {
    const progress = await loadProgressCopy(orgId, contract.id, opts.progressEnvelopeId)
    if (!progress) return { ok: false, status: 404, error: "This envelope has no copy to print" }
    renderedBody = progress.body
    signatureSheet = progress.sheet
  } else if (opts.signed) {
    // Signed at DocuSign: the signed copy is DocuSign's own file, with its certificate — a sheet of ours
    // would describe signatures we did not take.
    const external = await loadExternalSignedCopy(orgId, contract, opts.envelopeId ?? null)
    if (external) return external
    const signed = await loadSignedCopy(orgId, contract.id, opts.envelopeId ?? null)
    if (!signed) return { ok: false, status: 404, error: "This contract has no signed copy" }
    renderedBody = signed.body
    signatureSheet = signed.sheet
  }
  if ((renderedBody ?? "").length > PDF_BODY_CHAR_LIMIT) {
    return { ok: false, status: 413, error: "Contract body too large to render as PDF — use the export/download option instead" }
  }
  const bytes = generateContractPdf({
    contract: { ...contract, renderedBody },
    organization,
    lang: opts.lang,
    timeZone: opts.tz,
    signatureSheet,
  })
  const safeNumber = contract.contractNumber.replace(/[^\w.\-]/g, "_").slice(0, 50)
  return { ok: true, bytes, filename: signatureSheet && !opts.progressEnvelopeId ? `${safeNumber}-signed.pdf` : `${safeNumber}.pdf` }
}

/** The file DocuSign returned for the envelope that signed the contract; null when the CRM's own signature did. */
async function loadExternalSignedCopy(orgId: string, contract: { id: string; signedBy: string | null }, asked: string | null): Promise<PdfFile | null> {
  const envelopeId = asked ?? (contract.signedBy?.startsWith("esign:") ? contract.signedBy.slice("esign:".length) : null)
  if (!envelopeId) return null
  const envelope = await prisma.esignEnvelope.findFirst({
    where: { id: envelopeId, organizationId: orgId, contractId: contract.id, documentId: null, status: "completed" },
    select: { provider: true, externalFileId: true },
  })
  if (!envelope || (envelope.provider ?? "native") === "native") return null
  const file = envelope.externalFileId
    ? await prisma.contractFile.findFirst({ where: { id: envelope.externalFileId, organizationId: orgId, contractId: contract.id }, select: { fileName: true, originalName: true } })
    : null
  if (!file) return { ok: false, status: 409, error: "The signed file has not come from DocuSign yet — try again in a few minutes" }
  try {
    const stored = await readFile(path.join(runtimePublicUploadDirectory("contracts"), path.basename(file.fileName)))
    return { ok: true, bytes: await openTenantFileBytes(orgId, stored), filename: file.originalName }
  } catch (error) {
    console.error(`[esign] DocuSign file of envelope ${envelopeId}:`, error instanceof Error ? error.message : typeof error)
    return { ok: false, status: 503, error: "The signed file cannot be read" }
  }
}

/**
 * An envelope still out for signature: the immutable version it was bound to
 * when it was sent, and its signers as they stand now.
 */
export async function loadProgressCopy(
  orgId: string,
  contractId: string,
  envelopeId: string,
): Promise<{ body: string | null; sheet: SignatureSheet } | null> {
  const envelope = await prisma.esignEnvelope.findFirst({
    where: { id: envelopeId, organizationId: orgId, contractId, documentId: null, status: { in: ["sent", "in_progress"] } },
    select: {
      sentAt: true,
      completedAt: true,
      contractVersionId: true,
      boundContentHash: true,
      signers: { orderBy: { order: "asc" }, select: SHEET_SIGNER_SELECT },
    },
  })
  if (!envelope?.contractVersionId || !envelope.boundContentHash) return null
  const version = await prisma.contractVersion.findFirst({
    where: { id: envelope.contractVersionId, organizationId: orgId, contractId },
    select: { versionNo: true, contentHash: true, renderedBody: true },
  })
  // The bound text must still be the text that was sent: fail closed otherwise.
  if (!version || version.contentHash !== envelope.boundContentHash) return null
  return {
    body: version.renderedBody,
    sheet: {
      sentAt: envelope.sentAt,
      completedAt: envelope.completedAt,
      versionNo: version.versionNo,
      contentHash: version.contentHash,
      signers: envelope.signers,
    },
  }
}

/**
 * The text a completed envelope bound people to, and who signed it. The sign
 * route mints that text as an immutable `signed` version created by
 * `esign:<envelopeId>` in the same transaction that completes the envelope,
 * so the pair is found by that mark — not by the contract's current body.
 */
export async function loadSignedCopy(
  orgId: string,
  contractId: string,
  envelopeId: string | null,
): Promise<{ body: string | null; sheet: SignatureSheet } | null> {
  const version = await prisma.contractVersion.findFirst({
    where: envelopeId
      ? { organizationId: orgId, contractId, source: "signed", createdBy: `esign:${envelopeId}` }
      : { organizationId: orgId, contractId, source: "signed", isCanonicalSigned: true },
    orderBy: { versionNo: "desc" },
    select: { versionNo: true, contentHash: true, renderedBody: true, createdBy: true },
  })
  const signedBy = version?.createdBy?.startsWith("esign:") ? version.createdBy.slice("esign:".length) : null
  if (!version || !signedBy) return null

  const envelope = await prisma.esignEnvelope.findFirst({
    where: { id: signedBy, organizationId: orgId, contractId, status: "completed" },
    select: {
      sentAt: true,
      completedAt: true,
      signers: { orderBy: { order: "asc" }, select: SHEET_SIGNER_SELECT },
    },
  })
  if (!envelope) return null

  return {
    body: version.renderedBody,
    sheet: {
      sentAt: envelope.sentAt,
      completedAt: envelope.completedAt,
      versionNo: version.versionNo,
      contentHash: version.contentHash,
      signers: envelope.signers,
    },
  }
}

/**
 * A price protocol or acceptance act. `visibleStatuses` narrows which
 * documents may be printed at all (the portal never prints a draft).
 */
export async function buildDocumentPdfFile(
  orgId: string,
  contractId: string,
  docId: string,
  opts: PdfOptions & { visibleStatuses?: string[] },
): Promise<PdfFile> {
  const [doc, contract, settings] = await Promise.all([
    prisma.contractDocument.findFirst({
      where: { id: docId, contractId, organizationId: orgId, ...(opts.visibleStatuses ? { status: { in: opts.visibleStatuses } } : {}) },
      select: {
        ...DOCUMENT_SELECT,
        signedFacts: true,
        lines: { orderBy: { position: "asc" }, select: LINE_SELECT },
        paymentStages: { orderBy: { position: "asc" }, select: STAGE_SELECT },
      },
    }),
    loadContractForDocuments(orgId, contractId),
    loadInvoiceSettings(orgId),
  ])
  if (!doc || !contract) return { ok: false, status: 404, error: "Not found" }
  const lang = opts.lang === "ru" || opts.lang === "en" ? opts.lang : "az"
  const docLines = doc.lines.map(lineRow)

  // The signed copy: the sheet of the envelope that signed this document.
  let signatureSheet: SignatureSheet | null = null
  if (opts.progressEnvelopeId) {
    // A signer's copy while the document is still being signed: the frozen
    // text is the document itself, and the sheet shows who has signed so far.
    const envelope = await prisma.esignEnvelope.findFirst({
      where: { id: opts.progressEnvelopeId, organizationId: orgId, contractId, documentId: docId, status: { in: ["sent", "in_progress"] } },
      select: { sentAt: true, completedAt: true, boundContentHash: true, signers: { orderBy: { order: "asc" }, select: SHEET_SIGNER_SELECT } },
    })
    if (!envelope || doc.status !== "in_signing") return { ok: false, status: 404, error: "This document has no copy to print" }
    signatureSheet = { sentAt: envelope.sentAt, completedAt: envelope.completedAt, versionNo: null, contentHash: envelope.boundContentHash ?? "", signers: envelope.signers }
  } else if (opts.signed) {
    const envelope = await prisma.esignEnvelope.findFirst({
      where: { organizationId: orgId, contractId, documentId: docId, status: "completed" },
      orderBy: { completedAt: "desc" },
      select: {
        sentAt: true,
        completedAt: true,
        boundContentHash: true,
        signers: { orderBy: { order: "asc" }, select: SHEET_SIGNER_SELECT },
      },
    })
    if (doc.status !== "signed") return { ok: false, status: 404, error: "This document has no signed copy" }
    // Signed on paper, or a protocol a signed amendment made: no e-signature sheet — the text as signed.
    if (envelope) {
      signatureSheet = { sentAt: envelope.sentAt, completedAt: envelope.completedAt, versionNo: null, contentHash: envelope.boundContentHash ?? "", signers: envelope.signers }
    }
  }
  const bytes = generateContractDocumentPdf({
    // Out for signing or signed: the parties, contract number and date the text was frozen with, not today's
    // requisites (src/lib/clm/document-snapshot.ts). A draft, and a document signed before snapshots, print today's.
    facts: factsToPrint(doc, documentFacts(doc, contract, settings)),
    lines: docLines,
    currency: doc.currency,
    lang,
    signatureSheet,
    timeZone: opts.tz,
    // A protocol in sections and its payment order (src/lib/clm/payment-schedule.ts); an amendment's paragraphs.
    layout: await documentLayoutOf(orgId, doc, docLines, lang),
  })
  const kindName = doc.kind === "price_protocol" ? "protocol" : doc.kind === "amendment" ? "amendment" : "act"
  const base = `${contract.contractNumber}-${kindName}-${doc.number}${signatureSheet && !opts.progressEnvelopeId ? "-signed" : ""}`
    .replace(/[^\w.\-]/g, "_")
    .slice(0, 80)
  return { ok: true, bytes, filename: `${base}.pdf` }
}
