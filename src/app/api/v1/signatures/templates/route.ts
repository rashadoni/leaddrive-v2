/**
 * Templates of «İmzalar» — a PDF with the places already shown.
 *
 * GET  — the organization's templates, for who sends documents.
 * POST {documentId, title, replace?} — a document's file, places and colleagues become a template. One name is one
 *      template: a taken name answers 409 `NAME_TAKEN`, and `replace: true` puts this one in its place.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { isSignAdmin, mayManageSignDocument, visibleSignDocuments } from "@/lib/sign-docs/access"
import { readSignFile, removeSignFile, storeSignFile } from "@/lib/sign-docs/files"
import { placedSigners, readDraft, readPlaces, templateDraft } from "@/lib/sign-docs/places"
import { readerOf } from "@/lib/sign-docs/server"

export const GET = withRlsAuth("signatures", "write", async (_req, auth) => {
  try {
    const rows = (await prisma.signTemplate.findMany({ where: { organizationId: auth.orgId }, orderBy: { title: "asc" }, take: 200, select: { id: true, title: true, pages: true, places: true, draft: true, createdBy: true, updatedAt: true } })) as Array<{ id: string; title: string; pages: unknown; places: unknown; draft: unknown; createdBy: string | null; updatedAt: Date }>
    return NextResponse.json({
      success: true,
      data: {
        templates: rows.map((row) => {
          const draft = readDraft(row.draft)
          return {
            id: row.id, title: row.title, pages: Array.isArray(row.pages) ? row.pages.length : 0, places: Array.isArray(row.places) ? row.places.length : 0,
            each: draft.each, signers: draft.signers.map((signer) => signer.fullName), updatedAt: row.updatedAt, mayDelete: isSignAdmin(auth.role) || row.createdBy === auth.userId,
          }
        }),
      },
    })
  } catch (error) {
    console.error("[signatures/templates GET]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const schema = z.object({ documentId: z.string().min(1).max(64), title: z.string().trim().min(1).max(200), replace: z.boolean().optional() })

export const POST = withRlsAuth("signatures", "write", async (req, auth) => {
  const { orgId, userId } = auth
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message, code: "INVALID" }, { status: 400 })
  const { documentId, title, replace } = parsed.data
  const reader = readerOf(auth)
  let stored: { key: string; hash: string } | null = null
  try {
    const document = await prisma.signDocument.findFirst({ where: { AND: [{ id: documentId }, visibleSignDocuments(reader)] }, select: { createdBy: true, fileName: true, fileKey: true, fileHash: true, fileSize: true, pages: true, places: true, draft: true } })
    if (!document) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (!mayManageSignDocument(reader, document)) return NextResponse.json({ error: "Not yours", code: "NOT_YOURS" }, { status: 403 })
    const draft = readDraft(document.draft)
    const places = readPlaces(document.places, Array.isArray(document.pages) ? document.pages.length : 0, placedSigners(draft)) ?? []
    if (places.length === 0) return NextResponse.json({ error: "Show where to sign first", code: "NO_PLACES" }, { status: 400 })
    const taken = await prisma.signTemplate.findFirst({ where: { organizationId: orgId, title: { equals: title, mode: "insensitive" } }, select: { id: true, fileKey: true, createdBy: true } })
    if (taken && !replace) return NextResponse.json({ error: "A template has this name", code: "NAME_TAKEN", mayReplace: isSignAdmin(auth.role) || taken.createdBy === userId }, { status: 409 })
    if (taken && !isSignAdmin(auth.role) && taken.createdBy !== userId) return NextResponse.json({ error: "Not yours", code: "NOT_YOURS" }, { status: 403 })
    // its own file: the document may be deleted, the template may be replaced
    stored = await storeSignFile(orgId, await readSignFile(orgId, document.fileKey, document.fileHash))
    const data = {
      title, fileName: document.fileName, fileKey: stored.key, fileHash: stored.hash, fileSize: document.fileSize, createdBy: userId ?? null,
      pages: document.pages as Prisma.InputJsonValue, places: places as unknown as Prisma.InputJsonValue, draft: templateDraft(draft) as unknown as Prisma.InputJsonValue,
    }
    const saved = taken
      ? await prisma.signTemplate.update({ where: { id: taken.id }, data, select: { id: true } })
      : await prisma.signTemplate.create({ data: { organizationId: orgId, ...data }, select: { id: true } })
    stored = null
    if (taken) await removeSignFile(orgId, taken.fileKey)
    logAudit(orgId, taken ? "update" : "create", "sign_template", saved.id, title, { newValue: { documentId, places: places.length }, ...(userId ? { userId } : {}) })
    return NextResponse.json({ success: true, data: { id: saved.id } }, { status: taken ? 200 : 201 })
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return NextResponse.json({ error: "A template has this name", code: "NAME_TAKEN", mayReplace: false }, { status: 409 })
    console.error("[signatures/templates POST]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  } finally {
    if (stored) await removeSignFile(orgId, stored.key)
  }
})
