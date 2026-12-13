/**
 * POST /api/v1/signatures/[id]/send — the saved draft goes for signature.
 *
 * Everything is checked again here, whatever the screen allowed: every signer has a name, a number or
 * an address, and a place to sign; the file is still the one that was uploaded. Then the envelope is
 * made in one transaction and the FIRST person gets the link; the rest get theirs in turn
 * (src/lib/sign-docs/envelope.ts). The sender who signs first is told so instead of being written to
 * twice: the screen opens their own signing page.
 *
 * A draft «hərəyə öz nüsxəsi» becomes a copy for each of its people, all of them invited at once
 * (src/lib/sign-docs/batch.ts).
 */
import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { readSignerContact, signerCountryCode } from "@/lib/esign/signer-contact"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import { mayManageSignDocument, visibleSignDocuments } from "@/lib/sign-docs/access"
import { inTurns, sendToEach } from "@/lib/sign-docs/batch"
import { createSignEnvelope, deliverToSigner, SignDocumentConflict, type ReadySigner } from "@/lib/sign-docs/envelope"
import { readSignFile, SignFileError } from "@/lib/sign-docs/files"
import { placedSigners, readDraft, readPlaces, sendProblems } from "@/lib/sign-docs/places"
import { actorOf, readerOf } from "@/lib/sign-docs/server"

type Params = { params: Promise<{ id: string }> }

export const POST = withRlsAuth("signatures", "write", async (req, auth, { params }: Params) => {
  const { id } = await params
  const { orgId, userId } = auth
  const secret = process.env.ESIGN_SECRET
  if (!secret) return NextResponse.json({ error: "E-sign is not configured (missing secret)", code: "NOT_CONFIGURED" }, { status: 500 })
  const reader = readerOf(auth)
  try {
    const [document, organization] = await Promise.all([
      prisma.signDocument.findFirst({
        where: { AND: [{ id }, visibleSignDocuments(reader)] },
        select: { id: true, title: true, createdBy: true, fileKey: true, fileHash: true, pages: true, places: true, draft: true, updatedAt: true },
      }),
      prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
    ])
    if (!document) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (!mayManageSignDocument(reader, document)) return NextResponse.json({ error: "Not yours", code: "NOT_YOURS" }, { status: 403 })

    const draft = readDraft(document.draft)
    const places = readPlaces(document.places, Array.isArray(document.pages) ? document.pages.length : 0, placedSigners(draft)) ?? []
    const [problem] = sendProblems(draft, places)
    if (problem) return NextResponse.json({ error: "The document is not ready to send", ...problem }, { status: 400 })

    const country = signerCountryCode(organizationTimezone(organization?.settings))
    const colleagues = draft.signers.map((s) => s.userId).filter((v): v is string => Boolean(v))
    const known = new Set(
      colleagues.length > 0
        ? ((await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, id: { in: colleagues } }, select: { id: true } })) as Array<{ id: string }>).map((u) => u.id)
        : [],
    )
    const signers: ReadySigner[] = []
    for (const [index, person] of draft.signers.entries()) {
      const contact = readSignerContact(person, country)
      if (!contact.ok) return NextResponse.json({ error: "A signer needs a mobile number or an e-mail", code: "SIGNER_CONTACT", problem: contact.problem, signer: index }, { status: 400 })
      signers.push({ fullName: person.fullName.trim(), phone: contact.phone, email: contact.email, userId: person.userId && known.has(person.userId) ? person.userId : null })
    }
    const copies = []
    for (const [index, person] of (draft.each ? [] : draft.copies).entries()) {
      const contact = readSignerContact(person, country)
      if (!contact.ok) return NextResponse.json({ error: "A copy needs an address", code: "COPY_CONTACT", problem: contact.problem, copy: index }, { status: 400 })
      copies.push({ fullName: person.fullName.trim() || contact.email || contact.phone || "", phone: contact.phone, email: contact.email })
    }
    // The file that goes is the file that was uploaded, read now.
    await readSignFile(orgId, document.fileKey, document.fileHash)

    const sender = signers.some((s) => s.phone) ? await signingSender().catch(() => null) : null
    const now = new Date()
    const expiresAt = new Date(now.getTime() + draft.expiresInDays * 86_400_000)
    const message = draft.message.trim() || null
    const sending = { orgId, documentId: id, updatedAt: document.updatedAt, signers, codeAvailable: signingCodeAvailable(sender), message, expiresAt, secret, actor: actorOf(req, auth), now }
    const letter = { orgId, organizationName: organization?.name ?? "", locale: organizationLocale(organization?.settings), message, expiresAt, baseUrl: signingBaseUrl(req) }
    if (draft.each) {
      const copies = await sendToEach({ ...sending, draft })
      logAudit(orgId, "send_for_signature", "sign_document", id, document.title, { newValue: { each: true, fileHash: document.fileHash, signers: signers.length }, ...(userId ? { userId } : {}) })
      const reached = await inTurns(copies, async ({ document: copy, invited }) => {
        try {
          const delivery = await deliverToSigner({ ...letter, document: copy, signer: invited }, { sender })
          return Boolean(delivery && (delivery.whatsapp === "sent" || delivery.email === "sent"))
        } catch (error) {
          console.error("[signatures send] best-effort delivery failed:", error instanceof Error ? error.name : typeof error)
          return false
        }
      })
      return NextResponse.json({ success: true, data: { batchId: id, total: copies.length, reached: reached.filter(Boolean).length } }, { status: 201 })
    }
    const { envelopeId, invited } = await createSignEnvelope({ ...sending, copies })
    logAudit(orgId, "send_for_signature", "sign_document", id, document.title, { newValue: { envelopeId, fileHash: document.fileHash, signers: signers.length }, ...(userId ? { userId } : {}) })

    const mine = Boolean(userId) && invited.userId === userId
    let delivery: Awaited<ReturnType<typeof deliverToSigner>> = null
    if (!mine) {
      try {
        delivery = await deliverToSigner(
          { ...letter, document: { id, title: document.title }, signer: invited },
          { sender },
        )
      } catch (error) {
        console.error("[signatures send] best-effort delivery failed:", error instanceof Error ? error.name : typeof error)
      }
    }
    return NextResponse.json(
      { success: true, data: { envelopeId, signer: { id: invited.id, fullName: invited.fullName }, mine, signingPath: mine ? `/sign/${invited.token}` : null, signingLink: `${letter.baseUrl}/sign/${invited.token}`, delivery } },
      { status: 201 },
    )
  } catch (error) {
    if (error instanceof SignDocumentConflict) return NextResponse.json({ error: "The document was already sent or has changed", code: error.code }, { status: 409 })
    if (error instanceof SignFileError) return NextResponse.json({ error: "The document cannot be read", code: "FILE_UNAVAILABLE" }, { status: 503 })
    console.error("[signatures/:id/send]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
