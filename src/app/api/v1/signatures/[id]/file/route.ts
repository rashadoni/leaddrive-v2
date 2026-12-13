/**
 * GET /api/v1/signatures/[id]/file — the PDF of a document this person sees.
 *
 *   (default)     — the finished file once everybody signed, else the document with the signatures
 *                   there are so far;
 *   ?original=1   — the file as it was uploaded;
 *   ?download=1   — as a file to save.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { pdfResponseHeaders } from "@/lib/clm/contract-pdf-files"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { visibleSignDocuments } from "@/lib/sign-docs/access"
import { buildCurrentPdf, ensureSignedFile, readSignFile, signFileName, STAMP_SIGNER_SELECT } from "@/lib/sign-docs/files"
import { readerOf } from "@/lib/sign-docs/server"
import type { StampSigner } from "@/lib/sign-docs/stamp"

type Params = { params: Promise<{ id: string }> }

export const GET = withRlsAuth("signatures", "read", async (req, auth, { params }: Params) => {
  const { id } = await params
  const query = new URL(req.url).searchParams
  const download = query.get("download") === "1"
  try {
    const document = await prisma.signDocument.findFirst({
      where: { AND: [{ id }, visibleSignDocuments(readerOf(auth))] },
      include: { envelopes: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, signers: { orderBy: { order: "asc" }, select: STAMP_SIGNER_SELECT } } } },
    })
    if (!document) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const answer = (bytes: Buffer, name: string) => new NextResponse(new Uint8Array(bytes), { headers: pdfResponseHeaders(name, download) })
    if (query.get("original") === "1") return answer(await readSignFile(auth.orgId, document.fileKey, document.fileHash), signFileName(document.title))
    const envelope = document.envelopes[0]
    if (envelope?.status === "completed") {
      const signed = await ensureSignedFile(auth.orgId, id)
      if (signed) {
        const organization = await prisma.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } })
        return answer(signed.bytes, signFileName(signed.title, organizationLocale(organization?.settings)))
      }
    }
    // A document taken back or refused is prepared anew: what was signed on it before is not shown as if it stood.
    const signers = envelope && ["sent", "in_progress"].includes(envelope.status) ? (envelope.signers as StampSigner[]) : []
    return answer(await buildCurrentPdf(document, signers), signFileName(document.title))
  } catch (error) {
    console.error(`[signatures/:id/file] ${id}:`, error instanceof Error ? error.message : typeof error)
    return NextResponse.json({ error: "The document cannot be read", code: "FILE_UNAVAILABLE" }, { status: 503 })
  }
})
