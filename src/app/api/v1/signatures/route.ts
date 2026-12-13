/**
 * «İmzalar» (docs/module-plans/sign-approvals.md, owner 2026-12-13).
 *
 * GET  ?tab=&q=&limit=  — the documents this person sees, the tabs' numbers and the four figures.
 *      ?companyId= / contactId= / dealId= — the documents of one card.
 * POST multipart `file` (several — one document, their pages in the order given) — a PDF becomes a draft: checked that it can be signed, sealed on disk, its
 *      SHA-256 written. Nothing goes to anybody until …/send.
 */
import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { sheetTimeZone } from "@/lib/clm/signature-sheet"
import { inspectPdf, mergePdfs, SIGN_FILE_MAX_BYTES, SIGN_FILES_MAX } from "@/lib/sign-docs/pdf-file"
import { removeSignFile, storeSignFile } from "@/lib/sign-docs/files"
import { cardSignatures, LIST_PAGE, listSignatures, SIGN_TABS, signatureTiles, type SignTab } from "@/lib/sign-docs/list"
import { monthStartIn, readerOf, readLinks, readsContracts } from "@/lib/sign-docs/server"

export const GET = withRlsAuth("signatures", "read", async (req, auth) => {
  const query = new URL(req.url).searchParams
  const now = new Date()
  const reader = readerOf(auth)
  try {
    const card = { companyId: query.get("companyId"), contactId: query.get("contactId"), dealId: query.get("dealId") }
    if (card.companyId || card.contactId || card.dealId) {
      return NextResponse.json({ success: true, data: { rows: await cardSignatures(reader, card, now) } })
    }
    const asked = query.get("tab") as SignTab
    const tab = SIGN_TABS.includes(asked) ? asked : "waiting"
    const contracts = await readsContracts(auth)
    const organization = await prisma.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } })
    const timeZone = sheetTimeZone(organizationTimezone(organization?.settings) ?? "Asia/Baku")
    const [list, tiles] = await Promise.all([
      listSignatures(reader, { tab, q: query.get("q") ?? "", limit: Number.parseInt(query.get("limit") ?? "", 10) || LIST_PAGE, contracts, now }),
      signatureTiles(reader, { contracts, now, monthStart: monthStartIn(timeZone, now) }),
    ])
    return NextResponse.json({ success: true, data: { ...list, tiles } })
  } catch (error) {
    console.error("[signatures GET]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("signatures", "write", async (req, auth) => {
  const { orgId, userId } = auth
  const form = await req.formData().catch(() => null)
  const files = (form?.getAll("file") ?? []).filter((one): one is File => one instanceof File)
  const [file] = files
  if (!form || !file) return NextResponse.json({ error: "No file provided", code: "NO_FILE" }, { status: 400 })
  if (files.length > SIGN_FILES_MAX) return NextResponse.json({ error: "Too many files", code: "TOO_MANY_FILES" }, { status: 400 })
  if (files.reduce((sum, one) => sum + one.size, 0) > SIGN_FILE_MAX_BYTES) return NextResponse.json({ error: "The file is too large", code: "TOO_LARGE" }, { status: 400 })
  const text = (name: string) => {
    const value = form.get(name)
    return typeof value === "string" && value.trim() ? value.trim() : undefined
  }
  try {
    const refuse = (problem: string, name: string) => NextResponse.json({ error: "This file cannot be sent for signature", code: problem, file: name }, { status: 400 })
    const parts: Buffer[] = []
    for (const one of files) {
      const part = Buffer.from(await one.arrayBuffer())
      const read = await inspectPdf(part)
      if (!read.ok) return refuse(read.problem, one.name)
      parts.push(part)
    }
    const bytes = parts.length > 1 ? await mergePdfs(parts) : parts[0]
    const inspected = await inspectPdf(bytes)
    if (!inspected.ok) return refuse(inspected.problem, file.name)
    const links = await readLinks(orgId, { companyId: text("companyId"), contactId: text("contactId"), dealId: text("dealId") })
    if (!links) return NextResponse.json({ error: "Card not found", code: "CARD_NOT_FOUND" }, { status: 400 })
    const fileName = (file.name || "document.pdf").slice(0, 255)
    const title = (text("title") ?? fileName.replace(/\.pdf$/i, "").replace(/_+/g, " ").trim()).slice(0, 200) || "PDF"
    const stored = await storeSignFile(orgId, bytes)
    try {
      const document = await prisma.signDocument.create({
        data: { organizationId: orgId, title, fileName, fileKey: stored.key, fileHash: stored.hash, fileSize: bytes.length, pages: inspected.pages, createdBy: userId ?? null, ...links },
        select: { id: true, title: true },
      })
      logAudit(orgId, "create", "sign_document", document.id, title, { newValue: { fileName, files: files.map((one) => one.name.slice(0, 255)), fileHash: stored.hash }, ...(userId ? { userId } : {}) })
      return NextResponse.json({ success: true, data: document }, { status: 201 })
    } catch (error) {
      await removeSignFile(orgId, stored.key)
      throw error
    }
  } catch (error) {
    console.error("[signatures POST]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
