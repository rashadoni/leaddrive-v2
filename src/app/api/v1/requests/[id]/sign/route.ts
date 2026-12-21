/**
 * «İmzaya göndər»: the approved request becomes a document of «İmzalar» — its sheet as a PDF, the one who
 * asked and the one who decided last already named as signers. Nothing is sent yet: where to sign and
 * «Göndər» are pressed on the document's own page. Pressed again, it opens the same document.
 */
import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { inspectPdf } from "@/lib/sign-docs/pdf-file"
import { removeSignFile, storeSignFile } from "@/lib/sign-docs/files"
import { readDraft } from "@/lib/sign-docs/places"
import { requestPdf } from "@/lib/requests/pdf"
import { requestHeading } from "@/lib/requests/text"
import { loadRequest } from "@/lib/requests/view"
import { requestReader } from "@/lib/requests/server"

export const POST = withRlsAuth("requests", "write", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { orgId, userId } = auth
  if (!checkPermission(auth.role as Role, "signatures", "write", orgRoleAccess(orgId))) return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 })
  const request = await loadRequest(requestReader(auth), (await params).id)
  if (!request) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  if (request.signDocumentId) return NextResponse.json({ success: true, data: { id: request.signDocumentId } })
  if (!request.may.sign) return NextResponse.json({ error: "Only an approved request is sent for signature", code: "NOT_APPROVED" }, { status: 409 })

  let key: string | null = null
  try {
    const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
    const locale = organizationLocale(organization?.settings)
    const bytes = Buffer.from(requestPdf({ request, organizationName: organization?.name ?? "", locale, timeZone: organizationTimezone(organization?.settings) ?? "Asia/Baku" }))
    const inspected = await inspectPdf(bytes)
    if (!inspected.ok) throw new Error(`request sheet: ${inspected.problem}`)
    const signerIds = [...new Set([request.author.id, [...request.steps].reverse().find((step) => step.decidedBy)?.decidedBy?.id])].filter((id): id is string => Boolean(id))
    const people = (await prisma.user.findMany({ where: { organizationId: orgId, id: { in: signerIds } }, select: { id: true, name: true, email: true, phone: true } })) as Array<{ id: string; name: string | null; email: string | null; phone: string | null }>
    const signers = signerIds.flatMap((id) => people.filter((person) => person.id === id)).map((person) => ({ fullName: person.name ?? "", phone: person.phone ?? "", email: person.email ?? "", userId: person.id }))
    const title = requestHeading(locale, request).slice(0, 200)
    const stored = await storeSignFile(orgId, bytes)
    key = stored.key
    const document = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const created = await tx.signDocument.create({
        data: {
          organizationId: orgId, title, fileName: `sorgu-${request.number}.pdf`, fileKey: stored.key, fileHash: stored.hash, fileSize: bytes.length, pages: inspected.pages as unknown as Prisma.InputJsonValue,
          draft: readDraft({ signers }) as unknown as Prisma.InputJsonValue, createdBy: userId,
        },
        select: { id: true },
      })
      // two presses at once: the second finds the place taken, and its document is not kept
      const taken = await tx.approvalRequest.updateMany({ where: { id: request.id, organizationId: orgId, status: "approved", signDocumentId: null }, data: { signDocumentId: created.id } })
      if (taken.count !== 1) throw new AlreadySent()
      await tx.approvalEvent.create({ data: { organizationId: orgId, requestId: request.id, kind: "sign_document", userId, via: "crm" } })
      return created
    })
    key = null
    logAudit(orgId, "create", "sign_document", document.id, title, { newValue: { approvalRequestId: request.id, fileHash: stored.hash }, userId })
    return NextResponse.json({ success: true, data: document }, { status: 201 })
  } catch (error) {
    if (error instanceof AlreadySent) {
      const now = await prisma.approvalRequest.findFirst({ where: { id: request.id, organizationId: orgId }, select: { signDocumentId: true } })
      if (now?.signDocumentId) return NextResponse.json({ success: true, data: { id: now.signDocumentId } })
    }
    console.error("[requests sign]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  } finally {
    if (key) await removeSignFile(orgId, key).catch(() => undefined)
  }
})

class AlreadySent extends Error {}
