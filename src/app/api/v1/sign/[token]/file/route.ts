/**
 * GET /api/v1/sign/[token]/file — the PDF a signer is asked to sign
 * («İmzalar», src/lib/sign-docs), with the signatures of those before them.
 *
 * PUBLIC: the signing token is the only key, checked by the same
 * `verifyAndLoad` as the page itself. Only an envelope of an uploaded PDF has
 * a file; a contract's answers 404. The bytes are checked against the hash
 * bound at sending before anything is shown: a file that changed on disk is
 * not displayed as if it were the one that was sent.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { pdfResponseHeaders } from "@/lib/clm/contract-pdf-files"
import { verifyAndLoad } from "@/lib/esign/signing-session"
import { buildCurrentPdf, signFileName, STAMP_SIGNER_SELECT } from "@/lib/sign-docs/files"
import type { StampSigner } from "@/lib/sign-docs/stamp"

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return runWithRlsBypass(async () => {
    const loaded = await verifyAndLoad(token)
    if (loaded instanceof NextResponse) return loaded
    const { envelope, file } = loaded
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 })
    try {
      const signers = await prisma.esignSigner.findMany({ where: { envelopeId: envelope.id }, orderBy: { order: "asc" }, select: STAMP_SIGNER_SELECT })
      const bytes = await buildCurrentPdf(file, signers as StampSigner[])
      return new NextResponse(new Uint8Array(bytes), { headers: pdfResponseHeaders(signFileName(file.title), false) })
    } catch (error) {
      console.error(`[sign file] envelope ${envelope.id}:`, error instanceof Error ? error.message : typeof error)
      return NextResponse.json({ error: "The document cannot be read", code: "FILE_UNAVAILABLE" }, { status: 503 })
    }
  })
}
