/** POST — the sender takes back every copy not signed yet; what is signed stays signed. */
import { NextResponse } from "next/server"
import { logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { loadBatch } from "@/lib/sign-docs/batch"
import { recallSignDocument, SignDocumentConflict } from "@/lib/sign-docs/envelope"
import { actorOf, readerOf } from "@/lib/sign-docs/server"

export const POST = withRlsAuth("signatures", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const now = new Date()
  try {
    const batch = await loadBatch(readerOf(auth), id, now)
    if (!batch) return NextResponse.json({ error: "Not found" }, { status: 404 })
    let recalled = 0
    for (const person of batch.people.filter((one) => one.status === "waiting")) {
      try {
        await recallSignDocument({ orgId: auth.orgId, documentId: person.documentId, actor: actorOf(req, auth), now })
        recalled += 1
      } catch (error) {
        // signed while we were on the way to it: it stays signed
        if (!(error instanceof SignDocumentConflict)) throw error
      }
    }
    if (recalled === 0) return NextResponse.json({ error: "Nothing is out for signature", code: "NOT_OPEN" }, { status: 409 })
    logAudit(auth.orgId, "recall_signature", "sign_document", id, batch.title, { newValue: { each: true, recalled }, ...(auth.userId ? { userId: auth.userId } : {}) })
    return NextResponse.json({ success: true, data: { recalled } })
  } catch (error) {
    console.error("[signatures batch recall]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
