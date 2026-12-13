/** POST — the link again to everybody of the sending who has not signed; who was reminded within three hours is left alone. */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { resendSigningLink } from "@/lib/esign/signer-resend"
import { inTurns, loadBatch } from "@/lib/sign-docs/batch"
import { readerOf } from "@/lib/sign-docs/server"

export const POST = withRlsAuth("signatures", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  try {
    const batch = await loadBatch(readerOf(auth), (await params).id, new Date())
    if (!batch) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const waiting = batch.people.filter((person) => person.status === "waiting" && person.signerId).map((person) => person.signerId!)
    const signers = (await prisma.esignSigner.findMany({ where: { organizationId: auth.orgId, id: { in: waiting } }, select: { id: true, envelopeId: true, envelope: { select: { signDocumentId: true } } } })) as Array<{ id: string; envelopeId: string; envelope: { signDocumentId: string } }>
    const answers = await inTurns(signers, async (signer) => (await resendSigningLink(req, { orgId: auth.orgId, userId: auth.userId ?? null }, { signDocumentId: signer.envelope.signDocumentId, envelopeId: signer.envelopeId, signerId: signer.id }, null)).status)
    const reminded = answers.filter((status) => status === 200).length
    if (reminded === 0) {
      return answers.some((status) => status === 429)
        ? NextResponse.json({ error: "Reminders were sent a short while ago", code: "REMINDED_RECENTLY" }, { status: 429 })
        : NextResponse.json({ error: "Nobody is waiting to sign", code: "NOT_OPEN" }, { status: 409 })
    }
    return NextResponse.json({ success: true, data: { reminded, recently: answers.filter((status) => status === 429).length } })
  } catch (error) {
    console.error("[signatures batch remind]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
