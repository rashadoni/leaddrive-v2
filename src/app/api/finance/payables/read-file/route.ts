/**
 * POST /api/finance/payables/read-file — «Счёт поставщика из файла» (owner 2026-12-21, mock
 * `docs/mockups/menu-setup-davinci` — «Давай»).
 *
 * multipart/form-data, `file`: the supplier's bill — a PDF (≤ 9 MB) or a photo JPEG/PNG/WebP (≤ 5 MB).
 *
 * Answers what the file says, field by field (src/lib/finance/bill-read.ts), which fields it did not give, and the
 * supplier's card when the organization has one with that VÖEN or that very name. NOTHING is written and the file is
 * not stored: the bill's window puts the values into its form, and the form's own «Save» makes the bill.
 *
 * Auth: finance:write — the same as entering a bill; the read is paid from the organization's AI budget.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkRateLimit } from "@/lib/rate-limit"
import { aiUnavailableText, isAiUnavailable } from "@/lib/ai/gateway/anthropic"
import { normaliseVoen } from "@/lib/companies/az-taxpayer-registry"
import { checkPermission } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { billReadGaps } from "@/lib/finance/bill-read"
import { readBillFile, type BillFileInput } from "@/lib/finance/bill-read-server"
import { BILL_FILE_MAX_BYTES } from "@/lib/finance/bills"
import { organizationToday } from "@/lib/finance/today"

export const runtime = "nodejs"
export const maxDuration = 90

/** Claude takes a picture up to 5 MB. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const READ_RATE = { maxRequests: 6, windowMs: 60_000 }

function fail(status: number, code: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error: code, code, ...extra }, { status })
}

/** What the file is, by its first bytes — not by the name or the type the browser sent. */
function sniff(bytes: Buffer): "pdf" | "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf"
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png"
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp"
  return null
}

/** Letters and digits only, lower case: «Nümunə» MMC and "NÜMUNƏ" MMC are one name. */
const nameKey = (name: string) => name.normalize("NFC").toLocaleLowerCase("az").replace(/[^\p{L}\p{N}]+/gu, "")

export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId, role }) => {
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) return fail(400, "NO_FILE")
  if (!checkRateLimit(`bill-read:${orgId}:${userId ?? "anon"}`, READ_RATE)) return fail(429, "RATE_LIMITED")
  // A body the proxy has cut short is no longer a form.
  const file = (await req.formData().catch(() => null))?.get("file")
  if (!(file instanceof File)) return fail(400, "NO_FILE")
  if (file.size <= 0) return fail(400, "FILE_EMPTY")
  if (file.size > BILL_FILE_MAX_BYTES) return fail(413, "FILE_TOO_BIG")
  const bytes = Buffer.from(await file.arrayBuffer())
  const kind = sniff(bytes)
  if (!kind) return fail(400, "FILE_TYPE")
  if (kind !== "pdf" && bytes.length > MAX_IMAGE_BYTES) return fail(413, "IMAGE_TOO_BIG")
  const input: BillFileInput = kind === "pdf" ? { source: "pdf", bytes } : { source: "image", bytes, mime: kind }

  const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
  const invoice = ((organization?.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  const our = {
    name: typeof invoice.companyName === "string" && invoice.companyName.trim() ? invoice.companyName.trim() : organization?.name ?? "",
    voen: normaliseVoen(invoice.companyVoen),
  }
  const today = organizationToday(organization?.settings, new Date()).today.toISOString().slice(0, 10)

  let read: Awaited<ReturnType<typeof readBillFile>>
  try {
    read = await readBillFile(orgId, input, our, today)
  } catch (error) {
    // The refusal in the reader's own words: the screen's language, as its cookie names it.
    if (isAiUnavailable(error)) {
      const locale = (req.cookies.get("NEXT_LOCALE")?.value ?? req.headers.get("accept-language") ?? "").slice(0, 2).toLowerCase()
      return fail(503, "AI_UNAVAILABLE", { error: aiUnavailableText(error, locale), reason: error.reason })
    }
    console.warn("[finance/payables/read-file] failed", error instanceof Error ? error.name : typeof error)
    return fail(502, "READ_FAILED")
  }
  if (Object.keys(read.values).length === 0) return fail(422, "NOTHING_READ")

  // The supplier's own card: by the VÖEN the file names, else by the very same name. One card or none — never a guess
  // between two. A role that does not read companies gets the name only, as the bill's own supplier list does.
  let vendor: { id: string; name: string } | null = null
  const select = { id: true, name: true } as const
  const readsCompanies = checkPermission(role, "companies", "read", orgRoleAccess(orgId))
  if (readsCompanies && read.values.vendorVoen) {
    const cards = await prisma.company.findMany({ where: { organizationId: orgId, voen: read.values.vendorVoen }, select, take: 2 })
    if (cards.length === 1) vendor = cards[0]
  }
  if (readsCompanies && !vendor && read.values.vendorName) {
    const key = nameKey(read.values.vendorName)
    const word = read.values.vendorName.replace(/[«»"“”'’]/g, " ").split(/\s+/).filter((part) => part.length > 2).sort((a, b) => b.length - a.length)[0]
    if (key && word) {
      const cards = await prisma.company.findMany({ where: { organizationId: orgId, name: { contains: word, mode: "insensitive" } }, select, take: 40 })
      const same = cards.filter((card: { name: string }) => nameKey(card.name) === key)
      if (same.length === 1) vendor = same[0]
    }
  }

  return NextResponse.json({ data: { values: read.values, gaps: billReadGaps(read.values, read.unreadable), vendor } })
})
