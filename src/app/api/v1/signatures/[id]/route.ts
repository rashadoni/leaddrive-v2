/**
 * One document of «İmzalar».
 *
 * GET    — how it stands: who signs, who has, what happened (src/lib/sign-docs/server.ts).
 * PATCH  — the draft: title, places, who signs, who gets a copy, the link's days, the card it belongs
 *          to. Only while it is not out and not signed; the file itself never changes.
 * DELETE — a draft that was never sent. What was sent is recalled, not deleted: its trail stays.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { mayManageSignDocument, visibleSignDocuments } from "@/lib/sign-docs/access"
import { removeSignFile } from "@/lib/sign-docs/files"
import { placedSigners, readDraft, readPlaces } from "@/lib/sign-docs/places"
import { loadSignDocument, readerOf, readLinks } from "@/lib/sign-docs/server"
import { documentStatus } from "@/lib/sign-docs/view"

type Params = { params: Promise<{ id: string }> }

export const GET = withRlsAuth("signatures", "read", async (_req, auth, { params }: Params) => {
  const { id } = await params
  try {
    const document = await loadSignDocument(auth, id)
    if (!document) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json({ success: true, data: document })
  } catch (error) {
    console.error("[signatures/:id GET]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const patchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  draft: z.unknown().optional(),
  places: z.unknown().optional(),
  companyId: z.string().max(64).nullish(),
  contactId: z.string().max(64).nullish(),
  dealId: z.string().max(64).nullish(),
})

export const PATCH = withRlsAuth("signatures", "write", async (req, auth, { params }: Params) => {
  const { id } = await params
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message, code: "INVALID" }, { status: 400 })
  const input = parsed.data
  const reader = readerOf(auth)
  try {
    const links = await readLinks(auth.orgId, input)
    if (!links) return NextResponse.json({ error: "Card not found", code: "CARD_NOT_FOUND" }, { status: 400 })
    const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "sign_documents" WHERE id = ${id} AND "organizationId" = ${auth.orgId} FOR UPDATE`
      const document = await tx.signDocument.findFirst({
        where: { AND: [{ id }, visibleSignDocuments(reader)] },
        select: { createdBy: true, pages: true, places: true, draft: true, envelopes: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, expiresAt: true } } },
      })
      if (!document) return { status: 404, code: "NOT_FOUND" } as const
      if (!mayManageSignDocument(reader, document)) return { status: 403, code: "NOT_YOURS" } as const
      const status = documentStatus(document.envelopes[0] ?? null, new Date())
      const onlyLinks = input.title === undefined && input.draft === undefined && input.places === undefined
      // The card a document belongs to may be named at any time: it is not part of what is signed.
      if (!onlyLinks && (status === "waiting" || status === "signed")) return { status: 409, code: "ALREADY_SENT" } as const
      const draft = input.draft === undefined ? readDraft(document.draft) : readDraft(input.draft)
      const pageCount = Array.isArray(document.pages) ? document.pages.length : 0
      const places = readPlaces(input.places === undefined ? document.places : input.places, pageCount, placedSigners(draft))
      if (!places) return { status: 400, code: "PLACES_INVALID" } as const
      const saved = await tx.signDocument.update({
        where: { id },
        data: {
          ...links,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.draft !== undefined ? { draft: draft as unknown as Prisma.InputJsonValue } : {}),
          ...(input.draft !== undefined || input.places !== undefined ? { places: places as unknown as Prisma.InputJsonValue } : {}),
        },
        select: { updatedAt: true },
      })
      return { status: 200, updatedAt: saved.updatedAt } as const
    })
    if (result.status !== 200) return NextResponse.json({ error: "The document was not changed", code: result.code }, { status: result.status })
    return NextResponse.json({ success: true, data: { updatedAt: result.updatedAt } })
  } catch (error) {
    console.error("[signatures/:id PATCH]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRlsAuth("signatures", "write", async (_req, auth, { params }: Params) => {
  const { id } = await params
  const reader = readerOf(auth)
  try {
    const document = await prisma.signDocument.findFirst({ where: { AND: [{ id }, visibleSignDocuments(reader)] }, select: { id: true, title: true, createdBy: true, fileKey: true } })
    if (!document) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (!mayManageSignDocument(reader, document)) return NextResponse.json({ error: "Not yours", code: "NOT_YOURS" }, { status: 403 })
    const removed = await prisma.signDocument.deleteMany({ where: { id, organizationId: auth.orgId, envelopes: { none: {} } } })
    if (removed.count !== 1) return NextResponse.json({ error: "The document was sent", code: "ALREADY_SENT" }, { status: 409 })
    await removeSignFile(auth.orgId, document.fileKey)
    logAudit(auth.orgId, "delete", "sign_document", id, document.title, auth.userId ? { userId: auth.userId } : undefined)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[signatures/:id DELETE]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
