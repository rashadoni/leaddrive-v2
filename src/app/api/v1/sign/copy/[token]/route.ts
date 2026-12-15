/**
 * GET /api/v1/sign/copy/[token] — «download my copy» for a person who has
 * signed (owner 2026-12-01).
 *
 * PUBLIC. The token is not the signing token (that one died with the
 * signature): it is signed with a key derived for copies and only reads
 * (src/lib/esign/signed-copy.ts). It opens the document for its holder's own
 * signer row, and only once that signer has signed — the text they signed,
 * with the signature sheet as it stands, or the final signed copy when
 * everybody has signed.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"
import { verifyCopyToken } from "@/lib/esign/copy-token"
import { buildEnvelopeCopyPdf } from "@/lib/esign/signed-copy"

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const secret = process.env.ESIGN_SECRET
  if (!secret) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const verified = verifyCopyToken(secret, token)
  if (!verified.ok) {
    return verified.reason === "expired"
      ? NextResponse.json({ error: "This link has expired" }, { status: 410 })
      : NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  return runWithRlsBypass(async () => {
    try {
      const signer = await prisma.esignSigner.findFirst({
        where: { id: verified.sid, envelopeId: verified.eid },
        select: {
          status: true,
          organizationId: true,
          envelope: { select: { id: true, contractId: true, documentId: true, signDocumentId: true, status: true, organizationId: true } },
        },
      })
      // A copy belongs to somebody who signed; anything else is not found.
      if (!signer || signer.status !== "signed" || signer.envelope.organizationId !== signer.organizationId) {
        return NextResponse.json({ error: "Not found" }, { status: 404 })
      }
      const organization = await prisma.organization.findUnique({ where: { id: signer.organizationId }, select: { settings: true } })
      const query = req.nextUrl.searchParams
      const file = await buildEnvelopeCopyPdf(signer.organizationId, signer.envelope, {
        lang: query.get("lang") ?? organizationLocale(organization?.settings),
        tz: query.get("tz") ?? organizationTimezone(organization?.settings) ?? "Asia/Baku",
      })
      if (!file.ok) return NextResponse.json({ error: file.error }, { status: file.status })
      return new NextResponse(Buffer.from(file.bytes), { headers: pdfResponseHeaders(file.filename, true) })
    } catch (error) {
      console.error("[sign copy GET]", error instanceof Error ? error.name : typeof error)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  })
}
