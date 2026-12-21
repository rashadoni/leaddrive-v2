/**
 * POST /api/v1/contracts/requisites/read — «Реквизиты из файла» (owner 2026-12-04, mock «Проверка, реквизиты, документы»).
 *
 * multipart/form-data:
 *  - `file`: the client's requisites — PDF (≤ 10 MB), Word .docx (≤ 10 MB) or a photo JPEG/PNG/WebP (≤ 5 MB); or
 *  - `text`: the requisites pasted from a letter (≤ 20 000 characters);
 *  - `whose`: `theirs` (a counterparty: the wizard, a counterparty's card) or `ours` («Наши реквизиты»);
 *  - `voen`: the VÖEN the form holds now — the tax register is asked about it (or about the file's own, if none).
 *
 * Answers what the file says, field by field, each with its check (requisites-read.ts), and the register's name,
 * address and director to hold them against. NOTHING is written: the sheet puts the ticked values into the form, and
 * the form's own «Сохранить» (or the contract) saves them, with its own rights and its own journal. The file is not
 * stored.
 *
 * Auth: contracts:write — the same as making a contract; the read is paid from the organization's AI budget.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { checkRateLimit } from "@/lib/rate-limit"
import { aiUnavailableText, isAiUnavailable } from "@/lib/ai/gateway/anthropic"
import { lookupTaxpayer, normaliseVoen, RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"
import { checkRead, MAX_REQUISITES_TEXT } from "@/lib/clm/requisites-read"
import { readRequisites, RequisitesFileError, type RequisitesInput, type RequisitesWhose } from "@/lib/clm/requisites-read-server"

export const runtime = "nodejs"
export const maxDuration = 90

const MAX_FILE_BYTES = 10 * 1024 * 1024
/** Claude takes a picture up to 5 MB. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const READ_RATE = { maxRequests: 6, windowMs: 60_000 }

function fail(status: number, error: string, code: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, error, code, ...extra }, { status })
}

/** What the file is, by its first bytes — not by the name or the type the browser sent. */
type ImageMime = "image/jpeg" | "image/png" | "image/webp" | "image/gif"

function sniff(bytes: Buffer): "pdf" | "docx" | ImageMime | null {
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf"
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png"
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp"
  if (bytes.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif"
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "docx"
  return null
}

async function ourCompany(orgId: string): Promise<{ name: string; voen: string | null }> {
  const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
  const invoice = ((organization?.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  const name = typeof invoice.companyName === "string" && invoice.companyName.trim() ? invoice.companyName.trim() : organization?.name ?? ""
  return { name, voen: normaliseVoen(invoice.companyVoen) }
}

export const POST = withRlsAuth("contracts", "write", async (req: NextRequest, auth) => {
  const { orgId, userId } = auth
  if (auth.role !== "superadmin" && !(await orgHasModule(orgId, "contracts"))) return moduleDisabledResponse("contracts")
  if (!checkRateLimit(`requisites-read:${orgId}:${userId ?? "anon"}`, READ_RATE)) {
    return fail(429, "Too many files, try again in a minute", "RATE_LIMITED")
  }
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    return fail(400, "Expected multipart/form-data with a 'file' or 'text' field", "BAD_REQUEST")
  }
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return fail(400, "Expected multipart/form-data with a 'file' or 'text' field", "BAD_REQUEST")
  }

  let input: RequisitesInput
  const file = form.get("file")
  const text = form.get("text")
  if (file instanceof File) {
    if (file.size > MAX_FILE_BYTES) return fail(413, "File exceeds 10 MB", "FILE_TOO_LARGE")
    const bytes = Buffer.from(await file.arrayBuffer())
    const kind = sniff(bytes)
    if (kind === "pdf") input = { source: "pdf", bytes }
    else if (kind === "docx") {
      // Any zip is not a Word file: the name says .docx, and mammoth refuses the rest.
      if (!/\.docx$/iu.test(file.name)) return fail(400, "PDF, Word (.docx) or a photo", "UNSUPPORTED_FILE")
      input = { source: "docx", bytes }
    } else if (kind) {
      if (bytes.length > MAX_IMAGE_BYTES) return fail(413, "A photo up to 5 MB", "IMAGE_TOO_LARGE")
      input = { source: "image", bytes, mime: kind }
    } else return fail(400, "PDF, Word (.docx) or a photo", "UNSUPPORTED_FILE")
  } else if (typeof text === "string" && text.trim()) {
    if (text.length > MAX_REQUISITES_TEXT) return fail(413, "Text exceeds 20 000 characters", "TEXT_TOO_LONG")
    input = { source: "text", text }
  } else {
    return fail(400, "No file and no text", "NO_INPUT")
  }

  const our = await ourCompany(orgId)
  const whose: RequisitesWhose = form.get("whose") === "ours"
    ? { kind: "ours", name: our.name, voen: our.voen }
    : { kind: "theirs", ourName: our.name, ourVoen: our.voen }
  const formVoen = normaliseVoen(form.get("voen"))

  let read: Awaited<ReturnType<typeof readRequisites>>
  try {
    read = await readRequisites(orgId, input, whose)
  } catch (error) {
    if (isAiUnavailable(error)) return fail(503, aiUnavailableText(error, req.headers.get("accept-language")), "AI_UNAVAILABLE", { reason: error.reason })
    if (error instanceof RequisitesFileError) {
      return error.code === "DOCX_TOO_LARGE" ? fail(413, "The Word file is too large", error.code) : fail(422, "Nothing to read in the file", error.code)
    }
    console.warn("[contracts/requisites/read] failed", error instanceof Error ? error.name : typeof error)
    return fail(502, "The file could not be read", "READ_FAILED")
  }
  const checks = checkRead(read.values, read.sourceText)

  // The register is asked about the company the form is about; for a form without a VÖEN, about the file's.
  const voen = formVoen ?? (checks.voen === "ok" ? read.values.voen ?? null : null)
  let register: { name: string | null; address: string | null; director: string | null } | null = null
  let registerState: "ok" | "notFound" | "unavailable" | "none" = "none"
  if (voen) {
    try {
      const card = await lookupTaxpayer(voen)
      if (card) {
        register = { name: card.name, address: card.legalAddress, director: card.director }
        registerState = "ok"
      } else registerState = "notFound"
    } catch (error) {
      if (!(error instanceof RegistryUnavailableError)) throw error
      registerState = "unavailable"
    }
  }

  return NextResponse.json({ success: true, data: { source: read.source, values: read.values, checks, register, registerState } })
})
