import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { readIncomingFile } from "@/lib/procurement/files"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"
import { PAPER_KINDS, type PaperKind } from "@/lib/procurement/supplier-card/rules"
import { addPaper } from "@/lib/procurement/supplier-card/store"

type Ctx = { params: Promise<{ id: string }> }
/** A paper of the supplier put in by a person of the company: form fields `file`, `kind`, `name`, `validUntil`. */
export const POST = withRlsAuth("procurement", "write", async (req, { orgId, userId }, { params }: Ctx) => {
  const refuse = (code: string, status: number) => NextResponse.json({ error: code, code }, { status })
  const form = await req.formData().catch(() => null)
  if (!form) return refuse("FILE_SIZE", 413)
  const kind = String(form.get("kind") ?? ""), name = String(form.get("name") ?? "").slice(0, 120), validUntil = String(form.get("validUntil") ?? "")
  if (!(PAPER_KINDS as readonly string[]).includes(kind)) return refuse("INVALID", 400)
  if (validUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || Number.isNaN(Date.parse(`${validUntil}T00:00:00Z`)))) return refuse("DAY", 400)
  const file = await readIncomingFile(form.get("file"))
  if (typeof file === "string") return refuse(file, file === "FILE_SIZE" ? 413 : 400)
  try {
    await addPaper(orgId, userId, (await params).id, { kind: kind as PaperKind, name }, file, validUntil || null)
    return NextResponse.json({ success: true }, { status: 201 })
  } catch (error) {
    if (error instanceof InquiryRefusal) return refuse(error.code, error.status)
    throw error
  }
})
