/**
 * The server half of letters to the other side of a contract (contract-letters.ts): what a letter reads
 * from the contract and the organisation, and the e-mail that carries it.
 */
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { loadInvoiceSettings } from "@/lib/clm/contract-documents-server"
import { readCompanyMark } from "@/lib/company-marks"
import type { LetterMarks } from "@/lib/clm/contract-letter-pdf"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import {
  LETTER_KINDS,
  LETTER_LANGS,
  letterDay,
  letterNumber,
  type LetterContract,
  type LetterInput,
  type LetterLang,
  type LetterParties,
  type LetterText,
} from "@/lib/clm/contract-letters"
import { noticeDeadline } from "@/lib/clm/contract-auto-renewal"

/** A letter goes only about a contract that is in force: the others have nothing left to refuse or claim. */
export const LETTER_STATUSES = ["active", "renewing"] as const

export async function loadLetterContract(orgId: string, contractId: string) {
  return prisma.contract.findFirst({
    where: { id: contractId, organizationId: orgId },
    select: {
      id: true,
      contractNumber: true,
      title: true,
      status: true,
      endDate: true,
      signedAt: true,
      createdAt: true,
      autoRenew: true,
      autoRenewNoticeDays: true,
      // a notice of termination schedules it — unless a termination is already on record
      terminationDate: true,
      company: { select: { name: true, director: true, email: true } },
      contact: { select: { fullName: true, email: true } },
    },
  })
}

export type LetterContractRow = NonNullable<Awaited<ReturnType<typeof loadLetterContract>>>

export function letterContractOf(row: LetterContractRow): LetterContract {
  return {
    contractNumber: row.contractNumber,
    title: row.title,
    contractDate: row.signedAt ?? row.createdAt,
    endDate: row.endDate,
    autoRenew: row.autoRenew,
    autoRenewNoticeDays: row.autoRenewNoticeDays,
  }
}

const LANGS: readonly string[] = ["az", "ru", "en"]

/**
 * Our side as «Settings → Invoices» names it, the other side as its card does, the letter's default language,
 * and the signer's signature and the stamp a letter by e-mail carries (src/lib/company-marks.ts).
 */
export async function letterSetting(orgId: string, row: LetterContractRow): Promise<{ parties: LetterParties; lang: LetterLang; marks: LetterMarks }> {
  const [settings, org] = await Promise.all([
    loadInvoiceSettings(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
  ])
  const locale = organizationLocale(org?.settings)
  const invoice = (((org?.settings ?? {}) as Record<string, unknown>).invoice ?? {}) as Record<string, unknown>
  const [signature, stamp] = await Promise.all([readCompanyMark(orgId, invoice, "signature"), readCompanyMark(orgId, invoice, "stamp")])
  return {
    marks: { signature, stamp },
    parties: {
      our: { name: settings.ourName, director: settings.ourDirector, title: settings.ourDirectorTitle },
      counterparty: { name: row.company?.name ?? row.contact?.fullName ?? "—", director: row.company?.director ?? null, person: !row.company && Boolean(row.contact) },
    },
    lang: (LANGS.includes(locale) ? locale : "ru") as LetterLang,
  }
}

/** Where the e-mail goes unless the person types another: the company's address, else the contact's. */
export function letterRecipient(row: LetterContractRow): string | null {
  return row.company?.email?.trim() || row.contact?.email?.trim() || null
}

/** What the dialog shows before anything is chosen. */
export function letterSuggestion(
  row: LetterContractRow,
  setting: { parties: LetterParties; lang: LetterLang; marks: LetterMarks },
  nextNumber: number,
  /** May the person upload the stamp (settings write) — the dialog then links to the settings. */
  canChangeMarks = false,
) {
  return {
    inForce: (LETTER_STATUSES as readonly string[]).includes(row.status),
    status: row.status,
    contract: {
      contractNumber: row.contractNumber,
      title: row.title,
      contractDate: (row.signedAt ?? row.createdAt).toISOString(),
      endDate: row.endDate?.toISOString() ?? null,
      autoRenew: row.autoRenew,
      autoRenewNoticeDays: row.autoRenewNoticeDays,
      noticeDeadline: row.autoRenew && row.endDate ? noticeDeadline(row.endDate, row.autoRenewNoticeDays)?.toISOString() ?? null : null,
      // a termination already on record: a notice then schedules nothing more
      terminationDate: row.terminationDate?.toISOString() ?? null,
    },
    parties: setting.parties,
    lang: setting.lang,
    recipient: letterRecipient(row),
    nextNumber,
    /** What a letter by e-mail will carry; a letter for paper carries neither. */
    marks: { signature: Boolean(setting.marks.signature), stamp: Boolean(setting.marks.stamp), canChange: canChangeMarks },
  }
}

/** `XS-2026-0042-B1.pdf` — a file name without the slashes a contract number may have. */
export function letterFileName(contractNumber: string, n: number): string {
  return `${letterNumber(contractNumber, n).replace(/[^\p{L}\p{N}._-]+/gu, "-")}.pdf`
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string)
}

/** The e-mail a letter goes in: a few words, the letter itself is the attached PDF. */
export function letterEmail(text: LetterText, contract: LetterContract, ourName: string, n: number, lang: LetterLang): { subject: string; html: string } {
  const number = letterNumber(contract.contractNumber, n)
  const cn = escapeHtml(contract.contractNumber)
  const cd = letterDay(contract.contractDate)
  const subject = escapeHtml(text.subject)
  const our = escapeHtml(ourName)
  if (lang === "ru") {
    return {
      subject: `${text.subject} — № ${number}`,
      html: `<p>Здравствуйте!</p><p>Направляем письмо «${subject}» по договору № ${cn} от ${cd}. Письмо — во вложении (PDF).</p><p>С уважением,<br>${our}</p>`,
    }
  }
  if (lang === "en") {
    return {
      subject: `${text.subject} — No. ${number}`,
      html: `<p>Hello,</p><p>Please find attached our letter «${subject}» under agreement No. ${cn} dated ${cd} (PDF).</p><p>Sincerely,<br>${our}</p>`,
    }
  }
  return {
    subject: `${text.subject} — № ${number}`,
    html: `<p>Salam!</p><p>${cd} tarixli ${cn} nömrəli müqavilə üzrə «${subject}» məktubunu göndəririk. Məktub əlavədədir (PDF).</p><p>Hörmətlə,<br>${our}</p>`,
  }
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** What the dialog sends for a preview, and for a letter with `via` and `to` besides. */
export const letterBodySchema = z.object({
  kind: z.enum(LETTER_KINDS),
  letterDate: day.optional(),
  days: z.number().int().nullable().optional(),
  effectiveDate: day.nullable().optional(),
  claimText: z.string().max(10_000).nullable().optional(),
  lang: z.enum(LETTER_LANGS),
  /** How it goes — a letter by e-mail carries the signature and the stamp, one for paper the place for them. */
  via: z.enum(["email", "paper"]).optional(),
})

const DAY_MS = 86_400_000
const asDay = (value: string) => new Date(`${value}T00:00:00.000Z`)
const today = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

/** The person's choice as the words module reads it, or the reason it cannot be one. */
export function letterInputOf(body: z.infer<typeof letterBodySchema>, now: Date): { ok: true; input: LetterInput } | { ok: false; code: string } {
  const letterDate = body.letterDate ? asDay(body.letterDate) : today(now)
  if (Number.isNaN(letterDate.getTime())) return { ok: false, code: "LETTER_DATE_INVALID" }
  // A letter dated a little back (it went on paper yesterday) or ahead, but not another year's.
  const offset = (letterDate.getTime() - today(now).getTime()) / DAY_MS
  if (offset < -365 || offset > 60) return { ok: false, code: "LETTER_DATE_INVALID" }
  const effectiveDate = body.effectiveDate ? asDay(body.effectiveDate) : null
  if (effectiveDate && Number.isNaN(effectiveDate.getTime())) return { ok: false, code: "EFFECTIVE_DATE_INVALID" }
  return { ok: true, input: { kind: body.kind, letterDate, days: body.days ?? null, effectiveDate, claimText: body.claimText ?? null } }
}
