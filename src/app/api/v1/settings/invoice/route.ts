import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { unsaidVatRate } from "@/lib/country/profile"
import { prisma } from "@/lib/prisma"
import { withRls, withRlsAuth } from "@/lib/with-rls"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { companySigner } from "@/lib/company-signer"
import { TAX_REGIMES } from "@/lib/setup-helper"
import { LETTER_MAX, unknownPlaces } from "@/lib/invoices/letter"
import { SHEET_COLOR_IDS } from "@/lib/invoices/look"
import {
  COMPANY_MARKS,
  MARK_FILE_FIELD,
  MARK_URL_FIELD,
  markChangeOf,
  markUrlForPage,
  removeCompanyMark,
  writeCompanyMark,
  type CompanyMark,
  type MarkChange,
} from "@/lib/company-marks"

/**
 * «Настройки → Счета». Every field the page sends is named here: until 2026-12-02 the page sent the signer, the
 * stamp, the act signer and the e-mail templates, this schema knew none of them, and `.strict()` turned every
 * «Сохранить» into a 400 — nothing on the page was ever saved. The stamp and the signatures are files
 * (src/lib/company-marks.ts); the settings keep their stored names, which the page never sees.
 */
const text = (max: number) => z.string().max(max).optional()
const letter = z.string().max(LETTER_MAX).optional()
const template = z.object({ greeting: text(2000), body: text(10000), closing: text(2000), note: text(2000) }).strict()
// A picture the page cut the background off is a PNG `data:` URL well under 2 MB; the size is checked on the bytes.
const mark = z.string().max(3_000_000).optional()

const invoiceSettingsSchema = z.object({
  numberPrefix: text(20),
  defaultPaymentTerms: text(50),
  defaultTaxRate: z.number().min(0).max(1).optional(),
  // «Помощник настройки»: the regime the company named. Kept so that the step shows the choice back; what it changes
  // is `defaultTaxRate`, which the helper sends with it (src/lib/setup-helper.ts).
  taxRegime: z.enum(TAX_REGIMES).optional(),
  defaultCurrency: text(10),
  companyName: text(200),
  companyAddress: text(500),
  companyVoen: text(50),
  companyPhone: text(50),
  companyEmail: text(200),
  directorName: text(200),
  directorTitle: text(100),
  signerName: text(200),
  signerTitle: text(200),
  actSignerName: text(200),
  actSignerTitle: text(200),
  bankName: text(200),
  bankCode: text(50),
  bankSwift: text(20),
  bankAccount: text(50),
  bankVoen: text(50),
  bankCorrAccount: text(50),
  footerNote: text(1000),
  termsAndConditions: text(5000),
  // «Maliyyə parametrləri» (docs/mockups/finance-settings): the colour of the sheet, and one text of the letter for every
  // language — "" is «the ready one». `emailTemplates` is how it was kept before; a tab opened then still sends it.
  accentColor: z.enum(SHEET_COLOR_IDS).optional(),
  letters: z.object({ az: letter, ru: letter, en: letter }).strict().optional(),
  emailTemplates: z.object({ az: template.optional(), ru: template.optional(), en: template.optional() }).strict().optional(),
  companyLogoUrl: mark,
  companyStampUrl: mark,
  signerSignatureUrl: mark,
  actSignerSignatureUrl: mark,
}).strict()

type InvoiceSettingsBody = z.infer<typeof invoiceSettingsSchema>
const PAGE_KEYS = Object.keys(invoiceSettingsSchema.shape) as Array<keyof InvoiceSettingsBody>

/** What the page is given: the keys it may send back, the pictures as addresses — never the stored file names. */
function forPage(orgId: string, stored: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of PAGE_KEYS) if (stored[key] !== undefined) out[key] = stored[key]
  // the page shows who signs; an older save may know them only as the director
  const signer = companySigner(stored)
  if (typeof stored.signerName !== "string") out.signerName = signer.name ?? ""
  if (typeof stored.signerTitle !== "string") out.signerTitle = signer.title ?? ""
  for (const kind of COMPANY_MARKS) out[MARK_URL_FIELD[kind]] = markUrlForPage(orgId, stored, kind)
  return out
}

export const GET = withRls(async (_req, { orgId }) => {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { settings: true },
    })

    const settings = (org?.settings as Record<string, unknown>) || {}
    const stored = settings.invoice as Record<string, unknown> | undefined
    const invoiceSettings = stored ? forPage(orgId, stored) : {
      numberPrefix: "INV-",
      defaultPaymentTerms: "net30",
      defaultTaxRate: unsaidVatRate(settings),
      // Nothing configured yet: show what new invoices will start in — the
      // organisation's base currency — not the deployment's constant.
      defaultCurrency: await resolveOrgDefaultCurrency(orgId),
      companyName: "",
      companyAddress: "",
      companyVoen: "",
      companyLogoUrl: "",
      companyPhone: "",
      companyEmail: "",
      signerName: "",
      signerTitle: "Direktor",
      bankName: "",
      bankCode: "",
      bankSwift: "",
      bankAccount: "",
      bankVoen: "",
      bankCorrAccount: "",
      footerNote: "",
      termsAndConditions: "",
      companyStampUrl: "",
      signerSignatureUrl: "",
      actSignerSignatureUrl: "",
    }

    return NextResponse.json({ success: true, data: invoiceSettings })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRlsAuth("settings", "write", async (req: NextRequest, authResult) => {
  const orgId = authResult.orgId

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON", code: "INVALID" }, { status: 400 })
  }
  const parsed = invoiceSettingsSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message, code: "INVALID" }, { status: 400 })
  }
  const { companyLogoUrl, companyStampUrl, signerSignatureUrl, actSignerSignatureUrl, letters, ...fields } = parsed.data
  // A place no field of ours fills would reach the customer in its braces.
  const unknown = Object.values(letters ?? {}).flatMap((one) => unknownPlaces(one ?? ""))
  if (unknown.length > 0) return NextResponse.json({ error: "Unknown place in the letter", code: "LETTER_PLACE", place: unknown[0] }, { status: 400 })
  const sent: Record<CompanyMark, unknown> = { stamp: companyStampUrl, signature: signerSignatureUrl, actSignature: actSignerSignatureUrl, logo: companyLogoUrl }
  const changes: MarkChange[] = []
  for (const kind of COMPANY_MARKS) {
    const change = markChangeOf(kind, sent[kind])
    if (typeof change === "string") return NextResponse.json({ error: change, code: change, field: MARK_URL_FIELD[kind] }, { status: 400 })
    changes.push(change)
  }

  // New pictures are on disk before the settings name them; a failed save takes them back.
  const written: Partial<Record<CompanyMark, string>> = {}
  const replaced: Array<{ kind: CompanyMark; file: unknown }> = []
  try {
    for (const change of changes) if (change.action === "replace") written[change.kind] = await writeCompanyMark(orgId, change.kind, change.image)

    const saved = await prisma.$transaction(async (tx: typeof prisma) => {
      // One key, set in place under the row lock: the rest of settings belongs to other screens.
      const rows: Array<{ settings: unknown }> = await tx.$queryRawUnsafe(`SELECT settings FROM organizations WHERE id = $1 FOR UPDATE`, orgId)
      const settings = (rows[0]?.settings ?? {}) as Record<string, unknown>
      const current = (settings.invoice ?? {}) as Record<string, unknown>
      const next: Record<string, unknown> = { ...current, ...fields, ...(letters ? { letters: { ...(current.letters as object | undefined), ...letters } } : {}) }
      for (const change of changes) {
        if (change.action === "keep") continue
        replaced.push({ kind: change.kind, file: current[MARK_FILE_FIELD[change.kind]] })
        // a `data:` URL an older save kept in the JSON goes either way
        delete next[MARK_URL_FIELD[change.kind]]
        if (change.action === "remove") delete next[MARK_FILE_FIELD[change.kind]]
        else next[MARK_FILE_FIELD[change.kind]] = written[change.kind]
      }
      await tx.$executeRawUnsafe(
        `UPDATE organizations SET settings = jsonb_set(COALESCE(settings::jsonb, '{}'::jsonb), '{invoice}', $2::jsonb) WHERE id = $1`,
        orgId, JSON.stringify(next),
      )
      return next
    })

    for (const { kind, file } of replaced) await removeCompanyMark(orgId, kind, file)
    return NextResponse.json({ success: true, data: forPage(orgId, saved) })
  } catch (e) {
    for (const kind of COMPANY_MARKS) if (written[kind]) await removeCompanyMark(orgId, kind, written[kind])
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
