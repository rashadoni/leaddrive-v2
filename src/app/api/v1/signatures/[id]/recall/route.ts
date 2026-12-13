/** POST /api/v1/signatures/[id]/recall — the sender takes the document back: every link dies, it can be prepared again. */
import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { mayManageSignDocument, visibleSignDocuments } from "@/lib/sign-docs/access"
import { recallSignDocument, SignDocumentConflict } from "@/lib/sign-docs/envelope"
import { actorOf, readerOf } from "@/lib/sign-docs/server"

type Params = { params: Promise<{ id: string }> }

export const POST = withRlsAuth("signatures", "write", async (req, auth, { params }: Params) => {
  const { id } = await params
  const reader = readerOf(auth)
  try {
    const document = await prisma.signDocument.findFirst({ where: { AND: [{ id }, visibleSignDocuments(reader)] }, select: { title: true, createdBy: true } })
    if (!document) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (!mayManageSignDocument(reader, document)) return NextResponse.json({ error: "Not yours", code: "NOT_YOURS" }, { status: 403 })
    await recallSignDocument({ orgId: auth.orgId, documentId: id, actor: actorOf(req, auth), now: new Date() })
    logAudit(auth.orgId, "recall_signature", "sign_document", id, document.title, auth.userId ? { userId: auth.userId } : undefined)
    return NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof SignDocumentConflict) return NextResponse.json({ error: "The document is not out for signature", code: error.code }, { status: 409 })
    console.error("[signatures/:id/recall]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
