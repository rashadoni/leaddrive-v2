/**
 * POST /api/v1/signatures/[id]/my-link — a colleague whose turn it is signs from the CRM («İmzala»).
 *
 * They get the same signing page as everybody, by a fresh link of their own: the one sent to their
 * phone stops working, as after any new link. The signature is confirmed by the same code — being
 * signed in to the CRM does not replace it.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { issueToken } from "@/lib/esign/token-issuer"

type Params = { params: Promise<{ id: string }> }

export const POST = withRlsAuth("signatures", "read", async (_req, auth, { params }: Params) => {
  const { id } = await params
  const secret = process.env.ESIGN_SECRET
  if (!secret) return NextResponse.json({ error: "E-sign is not configured (missing secret)", code: "NOT_CONFIGURED" }, { status: 500 })
  if (!auth.userId) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const now = new Date()
  try {
    const signer = await prisma.esignSigner.findFirst({
      where: {
        organizationId: auth.orgId,
        userId: auth.userId,
        role: "signer",
        status: { in: ["sent", "viewed"] },
        envelope: { signDocumentId: id, status: { in: ["sent", "in_progress"] }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      },
      orderBy: { order: "asc" },
      select: { id: true, envelopeId: true, tokenHash: true, envelope: { select: { expiresAt: true } } },
    })
    if (!signer) return NextResponse.json({ error: "Nothing waits for your signature here", code: "NOT_YOUR_TURN" }, { status: 409 })
    const expiresAt: Date | null = signer.envelope.expiresAt
    const exp = Math.floor((expiresAt?.getTime() ?? now.getTime() + 30 * 86_400_000) / 1000)
    const { token, tokenHash } = issueToken({ claims: { eid: signer.envelopeId, sid: signer.id, exp }, secret })
    const cas = await prisma.esignSigner.updateMany({ where: { id: signer.id, tokenHash: signer.tokenHash, status: { in: ["sent", "viewed"] } }, data: { tokenHash } })
    if (cas.count !== 1) return NextResponse.json({ error: "Try again", code: "CONFLICT" }, { status: 409 })
    return NextResponse.json({ success: true, data: { path: `/sign/${token}` } })
  } catch (error) {
    console.error("[signatures/:id/my-link]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
