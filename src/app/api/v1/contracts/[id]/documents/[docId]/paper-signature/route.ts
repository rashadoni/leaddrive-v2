/**
 * «Подписан на бумаге» for a document of the chain — POST /api/v1/contracts/:id/documents/:docId/paper-signature
 * (owner 2026-12-02, mock «Договор после подписи», «Доп. соглашение»: «подпись обеих сторон — электронная или
 * „Подписан на бумаге"»). A protocol, act or amendment signed with a pen, the way most of them are.
 *
 * multipart/form-data: `signedAt` ("YYYY-MM-DD", not in the future) and `file` (the scan: PDF, JPG or PNG,
 * ≤ 10 MB). One transaction, under the contract row's lock:
 *   - an invitation to e-sign this document still out is voided (reason "signed_on_paper"), its links die;
 *   - the document is signed: status, the day on paper, `signedBy` = "paper:<userId>", and its text frozen as
 *     the CRM had it (signedBody + hash) with the facts it names (signedFacts, src/lib/clm/document-snapshot.ts)
 *     — compare-and-set on what was read, so an edit or a second click loses;
 *   - the scan, sealed with the organization's key, is a contract file of purpose "document_copy" naming the
 *     document; it is not deleted;
 *   - a signed amendment acts (src/lib/clm/contract-amendment-server.ts): the next protocol or the last day;
 *   - one audit row.
 * After commit, an amendment of the term reschedules the renewal reminders.
 */
import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { createHash } from "crypto"
import { writeFile, mkdir, unlink } from "fs/promises"
import path from "path"
import crypto from "crypto"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { validateUploadBytes } from "@/lib/upload-security"
import { runtimePublicUploadDirectory } from "@/lib/runtime-paths"
import { sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { EnvelopeVoidConflict, voidOpenEnvelopes } from "@/lib/clm/void-open-envelopes"
import { upsertRenewalAlerts } from "@/lib/contract-lifecycle/upsert-renewal-alerts"
import { DOCUMENT_COPY_PURPOSE, PAPER_SIGNED_BY_PREFIX, parseSignedAt, signedCopyExtension } from "@/lib/clm/paper-signature"
import { documentSigningText, type DocLang } from "@/lib/clm/contract-documents"
import {
  DOCUMENT_SELECT,
  LINE_SELECT,
  STAGE_SELECT,
  documentFacts,
  lineRow,
  loadContractForDocuments,
  loadInvoiceSettings,
} from "@/lib/clm/contract-documents-server"
import { amendmentReadiness, applySignedAmendment, documentLayoutOf } from "@/lib/clm/contract-amendment-server"
import { documentSigningRefusal } from "@/lib/clm/document-pack"
import { documentSnapshot } from "@/lib/clm/document-snapshot"

class Conflict extends Error {}
/** The contract's status does not let this document be signed (document-pack.ts, documentSigningRefusal). */
class Held extends Error {
  constructor(readonly code: "CONTRACT_NOT_SIGNED" | "CONTRACT_CLOSED", readonly contractStatus: string) { super(code) }
}

const refuse = (code: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error: code, code, ...extra }, { status })

type Params = { params: Promise<{ id: string; docId: string }> }

export const POST = withRlsAuth("contracts", "write", async (req, auth, { params }: Params) => {
  const { orgId, userId } = auth
  const { id: contractId, docId } = await params
  // A person records a paper signature; an API key has nobody to name.
  if (!userId || auth.principalType === "api_key") return refuse("USER_REQUIRED", 403)

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return refuse("FILE_REQUIRED", 400)
  }
  const signedAt = parseSignedAt(form.get("signedAt"))
  if (!signedAt.ok) return refuse(signedAt.code, 400)
  const upload = form.get("file")
  const file = upload instanceof File ? upload : null
  const kind = signedCopyExtension(file)
  if (!kind.ok) return refuse(kind.code, 400)

  const [doc, contract, settings, organization] = await Promise.all([
    prisma.contractDocument.findFirst({
      where: { id: docId, contractId, organizationId: orgId },
      select: { ...DOCUMENT_SELECT, lines: { orderBy: { position: "asc" }, select: LINE_SELECT }, paymentStages: { orderBy: { position: "asc" }, select: STAGE_SELECT } },
    }),
    loadContractForDocuments(orgId, contractId),
    loadInvoiceSettings(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
  ])
  if (!doc || !contract) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (doc.status !== "draft" && doc.status !== "in_signing") return refuse("NOT_DRAFT", 409, { status: doc.status })
  // an act — and a price protocol — is signed once the contract has taken effect, a protocol not under a contract that
  // is over (src/lib/clm/document-pack.ts `documentSigningRefusal`); read again under the lock below
  const held = documentSigningRefusal(doc.kind, contract.status)
  if (held) return refuse(held, 409, { status: contract.status })
  if (doc.kind === "amendment") {
    if (contract.status !== "active" && contract.status !== "renewing") return refuse("CONTRACT_NOT_IN_FORCE", 409, { status: contract.status })
    const problem = await amendmentReadiness(prisma, orgId, contractId, doc)
    if (problem) return refuse(problem, 400)
  } else if (doc.lines.length === 0) {
    return refuse("NO_LINES", 400)
  }

  const bytes = Buffer.from(await file!.arrayBuffer())
  if (validateUploadBytes(kind.mimeType, bytes)) return refuse("FILE_TYPE_NOT_ALLOWED", 400)

  // The text as the CRM has it, in the organization's language — what the paper was printed from.
  const lang: DocLang = organizationLocale(organization?.settings)
  const lines = doc.lines.map(lineRow)
  const facts = documentFacts(doc, contract, settings)
  const body = documentSigningText(facts, lines, doc.currency, lang, await documentLayoutOf(orgId, doc, lines, lang))
  const contentHash = createHash("sha256").update(body).digest("hex")

  const uploadDir = runtimePublicUploadDirectory("contracts")
  await mkdir(uploadDir, { recursive: true })
  const fileName = `${crypto.randomBytes(16).toString("hex")}${kind.ext}`
  const filePath = path.join(uploadDir, fileName)
  await writeFile(filePath, sealTenantFile(orgId, bytes))

  const now = new Date()
  try {
    const saved = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`
      const lockedContract = await tx.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { status: true } })
      const heldNow = documentSigningRefusal(doc.kind, lockedContract?.status ?? contract.status)
      if (heldNow) throw new Held(heldNow, lockedContract?.status ?? contract.status)
      const voidedEnvelopes = await voidOpenEnvelopes(tx, {
        orgId,
        contractId,
        scope: "document",
        documentId: docId,
        reason: "signed_on_paper",
        actorUserId: userId,
        at: now,
        ipAddress: req.headers.get("x-forwarded-for"),
        userAgent: req.headers.get("user-agent"),
      })
      // A draft must be the one read (an edit in between loses); one that was out for signing is a draft again
      // after the void above, and nobody could edit it while it was frozen.
      const signed = await tx.contractDocument.updateMany({
        where: { id: docId, contractId, organizationId: orgId, status: "draft", ...(doc.status === "draft" ? { updatedAt: doc.updatedAt } : {}) },
        // The facts the text was built from stay with it: the signed copy prints them, not later requisites.
        data: { status: "signed", signedAt: signedAt.date, signedBy: `${PAPER_SIGNED_BY_PREFIX}${userId}`, signedBody: body, contentHash, signedFacts: documentSnapshot(facts) },
      })
      if (signed.count !== 1) throw new Conflict("The document changed concurrently")

      const scan = await tx.contractFile.create({
        data: {
          organizationId: orgId,
          contractId,
          documentId: docId,
          fileName,
          originalName: file!.name,
          fileSize: bytes.byteLength,
          mimeType: kind.mimeType,
          uploadedBy: userId,
          purpose: DOCUMENT_COPY_PURPOSE,
        },
        select: { id: true, fileName: true, originalName: true, mimeType: true },
      })
      const amended = doc.kind === "amendment" ? await applySignedAmendment(tx, { orgId, contractId, documentId: docId, signedAt: signedAt.date }) : null

      await logAudit(orgId, "update", "contract_document", docId, `${doc.kind} ${doc.number}`, {
        oldValue: { status: { old: doc.status, new: "signed" } },
        newValue: {
          contractId,
          status: "signed",
          reason: "signed_on_paper",
          signedAt: signedAt.day,
          fileId: scan.id,
          voidedEnvelopes,
          ...(amended?.protocol ? { protocol: amended.protocol.number } : {}),
          ...(amended?.endDate ? { endDate: amended.endDate.toISOString().slice(0, 10) } : {}),
        },
        userId,
      }, tx)
      return { scan, amended }
    })

    if (saved.amended?.endDate) {
      await upsertRenewalAlerts(orgId, contractId, saved.amended.endDate, now).catch((e) => {
        console.error("[contracts/:id/documents/:docId/paper-signature] renewal alerts not rescheduled:", e)
      })
    }
    return NextResponse.json({
      success: true,
      data: {
        status: "signed",
        signedAt: signedAt.day,
        file: saved.scan,
        protocol: saved.amended?.protocol ?? null,
        endDate: saved.amended?.endDate ?? null,
      },
    })
  } catch (e) {
    await unlink(filePath).catch(() => {})
    if (e instanceof Held) return refuse(e.code, 409, { status: e.contractStatus })
    if (e instanceof Conflict || e instanceof EnvelopeVoidConflict) return refuse("CONFLICT", 409)
    console.error("[contracts/:id/documents/:docId/paper-signature POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
