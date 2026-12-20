/**
 * POST /api/v1/contract-templates/import-docx — a contract template from the company's own Word contract
 * (owner 2026-12-03, mock «Шаблон из Word» — «Давай»).
 *
 * multipart/form-data, field `file`: a .docx or an old .doc up to 10 MB — or, for a PDF, fields `pdfParagraphs` (a JSON
 * array of the paragraphs the page read from it, src/lib/client/pdf-text.ts) and `fileName` (owner 2026-12-20: .doc and PDF
 * too). A .doc and a PDF are plain text: the answer says so (`plain`), and the page says what was not read. Field `column` for a contract typed in two columns — «0» the
 * left (read when nothing is asked), «1» the right, «whole» both together, row by row. Answers the template page's draft — clauses, the places
 * that can become fields, the parties, what was not carried (src/lib/clm/word-template-draft.ts). NOTHING is
 * saved: the person checks the fields and saves with «Сохранить шаблон», the ordinary POST/PUT of a template, so
 * the same check (`templateProblems`) stands before every template. The file itself is not stored.
 *
 * The same guards as a contract's Word import (../../contracts/[id]/import-docx): extension and type, size, a
 * declared-size check against zip bombs before the archive is opened, 5 imports a minute per person.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { checkPermission } from "@/lib/permissions"
import { checkRateLimit } from "@/lib/rate-limit"
import { declaredUncompressedSize, MAX_DOCX_UNCOMPRESSED } from "@/lib/clm/docx-guard"
import { ourSide } from "@/lib/clm/contract-wizard"
import { readWordDocument } from "@/lib/clm/word-template-read"
import { wordTemplateDraft, type OurValue, type WordDocument } from "@/lib/clm/word-template-draft"
import { plainParagraphsOf, plainWordDocument, type PlainSource } from "@/lib/clm/plain-document"
import { looksLikeWord97, readWord97 } from "@/lib/clm/word97-read"

export const runtime = "nodejs"

const MAX_DOCX_BYTES = 10 * 1024 * 1024
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
const DOC_MIMES = new Set(["application/msword", "application/vnd.ms-word", "application/octet-stream"])
const MAX_FILE_NAME = 200
const IMPORT_RATE = { maxRequests: 5, windowMs: 60_000 }

function fail(status: number, error: string, code: string) {
  return NextResponse.json({ success: false, error, code }, { status })
}

/**
 * Our requisites as «Наши реквизиты» write them: in a filled contract they become our side's fields. `filled` — the
 * company's name or VÖEN is written there (without them the name is only the organization's own in the CRM, and the
 * page says the requisites are empty).
 */
async function ourValues(orgId: string): Promise<{ values: OurValue[]; filled: boolean }> {
  const [organization, accounts] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
    prisma.bankAccount.findMany({
      where: { organizationId: orgId, isActive: true },
      select: { id: true, accountName: true, accountNumber: true, bankName: true, bankCode: true, swiftCode: true, currency: true, corrAccount: true, bankVoen: true },
    }),
  ])
  const settings = (organization?.settings ?? {}) as Record<string, unknown>
  const { party, banks } = ourSide(settings.invoice as Record<string, unknown> | undefined, organization?.name ?? "", accounts)
  const values: OurValue[] = []
  const add = (part: string, value: string | null | undefined) => {
    if (value && value.trim().length >= 3) values.push({ part, value: value.trim() })
  }
  add("name", party.name)
  add("voen", party.voen)
  add("address", party.address)
  add("director", party.director)
  add("email", party.email)
  for (const bank of banks) add("iban", bank.bank.bankAccount)
  const invoice = (settings.invoice ?? {}) as Record<string, unknown>
  const written = (key: string) => typeof invoice[key] === "string" && (invoice[key] as string).trim() !== ""
  return { values, filled: written("companyName") || written("companyVoen") }
}

export const POST = withRlsAuth("contracts", "write", async (req: NextRequest, auth) => {
  const { orgId, userId } = auth
  if (auth.role !== "superadmin" && !(await orgHasModule(orgId, "contracts"))) return moduleDisabledResponse("contracts")

  if (!checkRateLimit(`template-docx-import:${orgId}:${userId ?? "anon"}`, IMPORT_RATE)) {
    return fail(429, "Too many imports, try again in a minute", "RATE_LIMITED")
  }
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    return fail(400, "Expected multipart/form-data with a 'file' field", "BAD_REQUEST")
  }

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return fail(400, "Expected multipart/form-data with a 'file' field", "BAD_REQUEST")
  }
  let doc: WordDocument
  let fileName: string
  let plain: PlainSource | null = null
  const pdfField = form.get("pdfParagraphs")
  const file = form.get("file")
  if (typeof pdfField === "string") {
    // A PDF the page read itself: only its paragraphs come, never the file.
    if (pdfField.length > 2_000_000) return fail(413, "The document is too long for a template", "BODY_TOO_LARGE")
    let parsed: unknown
    try {
      parsed = JSON.parse(pdfField)
    } catch {
      return fail(400, "Could not read the PDF's text", "PARSE_FAILED")
    }
    const paragraphs = plainParagraphsOf(parsed)
    if (!paragraphs) return fail(400, "The PDF has no text to build a template from", "EMPTY_DOCUMENT")
    const named = form.get("fileName")
    fileName = (typeof named === "string" && named.trim() ? named.trim() : "contract.pdf").slice(0, MAX_FILE_NAME)
    doc = plainWordDocument(paragraphs)
    plain = "pdf"
  } else {
    if (!(file instanceof File)) return fail(400, "No file uploaded", "BAD_REQUEST")
    const isDocx = /\.docx$/iu.test(file.name) && (!file.type || file.type === DOCX_MIME)
    const isDoc = /\.doc$/iu.test(file.name) && (!file.type || DOC_MIMES.has(file.type))
    if (!isDocx && !isDoc) return fail(400, "Only .docx, .doc and PDF files are supported", "UNSUPPORTED_FILE")
    if (file.size > MAX_DOCX_BYTES) return fail(413, "File exceeds 10 MB", "FILE_TOO_LARGE")
    fileName = file.name.slice(0, MAX_FILE_NAME)
    const buffer = Buffer.from(await file.arrayBuffer())

    if (isDoc) {
      // A .docx renamed .doc is read as what it is.
      if (looksLikeWord97(buffer)) {
        try {
          doc = plainWordDocument(readWord97(buffer))
        } catch {
          return fail(400, "Could not read the .doc — it may be corrupt, password-protected or from Word 95", "PARSE_FAILED")
        }
        plain = "doc"
      } else {
        const read = await readDocx(buffer, form)
        if ("error" in read) return read.error
        doc = read.doc
      }
    } else {
      const read = await readDocx(buffer, form)
      if ("error" in read) return read.error
      doc = read.doc
    }
  }
  const ours = await ourValues(orgId)
  const draft = wordTemplateDraft(doc, { fileName, ours: ours.values })
  if (draft.clauses.every((c) => !c.body.trim())) return fail(400, "The document has no text", "EMPTY_DOCUMENT")
  if (JSON.stringify(draft).length > 1_000_000) return fail(413, "The document is too long for a template", "BODY_TOO_LARGE")

  // Whether «Наши реквизиты» are written, and whether this person may write them: the page offers «Заполнить» only then.
  const requisites = { filled: ours.filled, editable: checkPermission(auth.role, "settings", "write") }
  return NextResponse.json({ success: true, data: { ...draft, fileName, requisites, plain } })
})

/** A .docx: the archive guard, then the reader (two columns as asked). */
async function readDocx(buffer: Buffer, form: FormData): Promise<{ doc: WordDocument } | { error: NextResponse }> {
  const declared = declaredUncompressedSize(buffer)
  if (declared !== null && declared > MAX_DOCX_UNCOMPRESSED) {
    return { error: fail(413, "The document expands far beyond a contract's size", "DOCX_BOMB_SUSPECTED") }
  }
  // Of a contract typed in two columns (two languages side by side), the column the person chose — or both together.
  const asked = form.get("column")
  const column = asked === "0" ? 0 : asked === "1" ? 1 : asked === "whole" ? ("whole" as const) : undefined
  try {
    return { doc: await readWordDocument(buffer, { column }) }
  } catch {
    return { error: fail(400, "Could not read the .docx — it may be corrupt or password-protected", "PARSE_FAILED") }
  }
}
