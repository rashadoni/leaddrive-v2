/**
 * POST /api/v1/contract-templates/import-docx — a contract template from the company's own Word contract
 * (owner 2026-12-03, mock «Шаблон из Word» — «Давай»).
 *
 * multipart/form-data, field `file`: a .docx up to 10 MB; field `column` for a contract typed in two columns — «0» the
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
import { wordTemplateDraft, type OurValue } from "@/lib/clm/word-template-draft"

export const runtime = "nodejs"

const MAX_DOCX_BYTES = 10 * 1024 * 1024
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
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
  const file = form.get("file")
  if (!(file instanceof File)) return fail(400, "No file uploaded", "BAD_REQUEST")
  if (!/\.docx$/iu.test(file.name) || (file.type && file.type !== DOCX_MIME)) {
    return fail(400, "Only .docx files are supported", "UNSUPPORTED_FILE")
  }
  if (file.size > MAX_DOCX_BYTES) return fail(413, "File exceeds 10 MB", "FILE_TOO_LARGE")

  const buffer = Buffer.from(await file.arrayBuffer())
  const declared = declaredUncompressedSize(buffer)
  if (declared !== null && declared > MAX_DOCX_UNCOMPRESSED) {
    return fail(413, "The document expands far beyond a contract's size", "DOCX_BOMB_SUSPECTED")
  }

  // Of a contract typed in two columns (two languages side by side), the column the person chose — or both together.
  const asked = form.get("column")
  const column = asked === "0" ? 0 : asked === "1" ? 1 : asked === "whole" ? ("whole" as const) : undefined
  let doc
  try {
    doc = await readWordDocument(buffer, { column })
  } catch {
    return fail(400, "Could not read the .docx — it may be corrupt or password-protected", "PARSE_FAILED")
  }
  const ours = await ourValues(orgId)
  const draft = wordTemplateDraft(doc, { fileName: file.name, ours: ours.values })
  if (draft.clauses.every((c) => !c.body.trim())) return fail(400, "The document has no text", "EMPTY_DOCUMENT")
  if (JSON.stringify(draft).length > 1_000_000) return fail(413, "The document is too long for a template", "BODY_TOO_LARGE")

  // Whether «Наши реквизиты» are written, and whether this person may write them: the page offers «Заполнить» only then.
  const requisites = { filled: ours.filled, editable: checkPermission(auth.role, "settings", "write") }
  return NextResponse.json({ success: true, data: { ...draft, fileName: file.name, requisites } })
})
