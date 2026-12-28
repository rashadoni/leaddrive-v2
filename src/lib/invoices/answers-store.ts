/**
 * The answers customers give on the page of an invoice, kept and acted on (rules: answers.ts). Runs inside the tenant scope
 * of whoever calls it; only `tellPassedPromises` walks over the organizations by itself.
 */
import type { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { cents, OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { notifyCustomerAnswer } from "@/lib/finance/telegram-notify"
import { organizationToday } from "@/lib/finance/today"
import {
  ANSWERS_A_DAY, holdsReminders, QUESTIONS_A_DAY, readAnswerInput, REPLY_MAX, standing,
  type AnswerKind, type AnswerProblem, type AnswerState, type InvoiceAnswer, type Standing,
} from "@/lib/invoices/answers"
import { removeAnswerFiles, storeAnswerFile, type AnswerFile } from "@/lib/invoices/answer-files"
import { letterHtml } from "@/lib/invoices/letter"
import { publicLogoPath } from "@/lib/invoices/logo-link"
import { InvoiceMailRefusedError, invoiceMailRoad, mailInvoice } from "@/lib/invoices/mail-out"
import { sheetLanguage, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { whoIsTold } from "@/lib/invoices/who-is-told"
import { appBaseUrl, ensureInvoiceViewToken, invoicePageUrl } from "@/lib/payments/kapitalbank/invoice-checkout"

const SELECT = { id: true, kind: true, state: true, day: true, text: true, fileName: true, reply: true, repliedAt: true, createdAt: true } satisfies Prisma.InvoiceAnswerSelect
type Stored = Prisma.InvoiceAnswerGetPayload<{ select: typeof SELECT }>

export const toAnswer = (row: Stored): InvoiceAnswer => ({
  id: row.id, kind: row.kind as AnswerKind, state: row.state as AnswerState, day: row.day?.toISOString().slice(0, 10) ?? null, text: row.text, file: row.fileName,
  reply: row.reply, repliedAt: row.repliedAt?.toISOString() ?? null, at: row.createdAt.toISOString(),
})

/** Everything the customer said on this invoice, the newest first. */
export async function readAnswers(orgId: string, invoiceId: string): Promise<InvoiceAnswer[]> {
  const rows: Stored[] = await prisma.invoiceAnswer.findMany({ where: { organizationId: orgId, invoiceId }, orderBy: { createdAt: "desc" }, take: 100, select: SELECT })
  return rows.map(toAnswer)
}

/** How things stand on each of these invoices; an invoice nobody has anything to know about is not in the map. */
export async function readStandings(orgId: string, invoiceIds: readonly string[], today: string): Promise<Map<string, Standing>> {
  if (invoiceIds.length === 0) return new Map()
  const rows: (Stored & { invoiceId: string })[] = await prisma.invoiceAnswer.findMany({ where: { organizationId: orgId, invoiceId: { in: [...invoiceIds] }, state: "open" }, select: { ...SELECT, invoiceId: true }, take: 10_000 })
  if (rows.length === 0) return new Map()
  const said = new Map<string, InvoiceAnswer[]>()
  for (const row of rows) said.set(row.invoiceId, [...(said.get(row.invoiceId) ?? []), toAnswer(row)])
  const payments: { invoiceId: string; createdAt: Date }[] = await prisma.invoicePayment.findMany({ where: { organizationId: orgId, invoiceId: { in: [...said.keys()] } }, orderBy: { createdAt: "desc" }, distinct: ["invoiceId"], select: { invoiceId: true, createdAt: true } })
  const paidAt = new Map(payments.map((row) => [row.invoiceId, row.createdAt.toISOString()]))
  const now = new Map<string, Standing>()
  for (const [id, answers] of said) {
    const stands = standing(answers, { today, paidAt: paidAt.get(id) ?? null })
    if (stands) now.set(id, stands)
  }
  return now
}

/** Whether the customer's own word keeps every automatic letter about this invoice back for now. */
export async function customerWordHolds(orgId: string, invoiceId: string, now = new Date()): Promise<boolean> {
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const stands = await readStandings(orgId, [invoiceId], organizationToday(org?.settings, now).today.toISOString().slice(0, 10))
  return holdsReminders(stands.get(invoiceId) ?? null)
}

export type GiveRefusal = AnswerProblem | "NOT_OPEN" | "TOO_MANY"
const QUESTIONABLE = [...OPEN_INVOICE_STATUSES, "paid"]

/** The customer pressed «send» on the page. Nothing of the invoice itself changes. */
export async function giveAnswer(orgId: string, invoiceId: string, asked: { kind?: unknown; day?: unknown; text?: unknown }, file: AnswerFile | null, now = new Date()): Promise<{ ok: true } | { ok: false; code: GiveRefusal }> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const read = readAnswerInput(asked, organizationToday(org?.settings, now).today.toISOString().slice(0, 10))
  if (typeof read === "string") return { ok: false, code: read }

  const kept = file && read.kind === "paid" ? { name: file.name, type: file.mimeType, key: await storeAnswerFile(orgId, file) } : null
  let refused: GiveRefusal | null = null
  try {
    refused = await prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<GiveRefusal | null> => {
      // Two presses, or two people of the customer: one after another, so the limits and «one word at a time» hold.
      await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${invoiceId} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
      const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: { status: true, balanceDue: true } })
      const open = !!invoice && (read.kind === "question" ? QUESTIONABLE.includes(invoice.status) : OPEN_INVOICE_STATUSES.includes(invoice.status) && Number(invoice.balanceDue) > 0)
      if (!open) return "NOT_OPEN"
      const since = new Date(now.getTime() - 86_400_000)
      const recent = await tx.invoiceAnswer.findMany({ where: { organizationId: orgId, invoiceId, createdAt: { gte: since } }, select: { kind: true } })
      if (recent.length >= ANSWERS_A_DAY || (read.kind === "question" && recent.filter((row) => row.kind === "question").length >= QUESTIONS_A_DAY)) return "TOO_MANY"
      if (read.kind !== "question") await tx.invoiceAnswer.updateMany({ where: { organizationId: orgId, invoiceId, state: "open", kind: { in: ["paid", "later"] } }, data: { state: "replaced" } })
      await tx.invoiceAnswer.create({
        data: {
          organizationId: orgId, invoiceId, kind: read.kind, createdAt: now,
          ...(read.kind === "question" ? { text: read.text } : { day: new Date(`${read.day}T00:00:00.000Z`) }),
          ...(kept ? { fileName: kept.name, fileKey: kept.key, fileType: kept.type } : {}),
        },
      })
      return null
    })
  } catch (error) {
    if (kept) await removeAnswerFiles(orgId, [kept.key])
    throw error
  }
  if (refused) {
    if (kept) await removeAnswerFiles(orgId, [kept.key])
    return { ok: false, code: refused }
  }
  await tell(orgId, invoiceId, { said: read.kind, day: read.kind === "question" ? null : read.day, text: read.kind === "question" ? read.text : null, file: kept?.name ?? null })
  return { ok: true }
}

async function tell(orgId: string, invoiceId: string, said: { said: "paid" | "later" | "question" | "passed"; day: string | null; text: string | null; file: string | null }): Promise<void> {
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, organizationId: orgId },
      select: { invoiceNumber: true, balanceDue: true, currency: true, createdBy: true, recipientName: true, company: { select: { name: true } }, contact: { select: { fullName: true } } },
    })
    if (!invoice) return
    await notifyCustomerAnswer({
      ...said, invoiceId, number: invoice.invoiceNumber, customer: invoice.company?.name ?? invoice.contact?.fullName ?? invoice.recipientName ?? "",
      amount: cents(decimalToNumber(invoice.balanceDue)), currency: invoice.currency, userIds: await whoIsTold(orgId, invoice.createdBy),
    }, orgId)
  } catch (error) {
    // What the customer said is kept; the list and the card show it all the same.
    console.error("[invoice-answers] nobody was told", error instanceof Error ? error.name : typeof error)
  }
}

/** «Dəyiş» on the page: the customer takes back «we have paid» or «we will pay». */
export async function withdrawAnswer(orgId: string, invoiceId: string): Promise<boolean> {
  const taken: { count: number } = await prisma.invoiceAnswer.updateMany({ where: { organizationId: orgId, invoiceId, state: "open", kind: { in: ["paid", "later"] } }, data: { state: "withdrawn" } })
  return taken.count > 0
}

const REPLY_LETTER: Record<SheetLanguage, { subject: (number: string, company: string) => string; question: string; hello: string }> = {
  az: { subject: (number, company) => `${number} — ${company} cavab yazıb`, hello: "Salam!", question: "Sualınız" },
  ru: { subject: (number, company) => `${number} — ответ от ${company}`, hello: "Здравствуйте!", question: "Ваш вопрос" },
  en: { subject: (number, company) => `${number} — an answer from ${company}`, hello: "Hello!", question: "Your question" },
}
const looksLikeEmail = (value: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value)

export type ReplyOutcome =
  | { ok: false; code: "NOT_FOUND" | "TEXT" | "ALREADY_ANSWERED" }
  /** `mailedTo` null — the answer stands on the customer's page alone: no address, or the letter was not taken. */
  | { ok: true; mailedTo: string | null; mailFailed: boolean }

/** The company writes back: to a question, or «the money has not come» to «we have paid». It stands on the page and goes by letter. */
export async function replyToAnswer(orgId: string, userId: string | null, invoiceId: string, answerId: string, words: string, now = new Date()): Promise<ReplyOutcome> {
  const text = words.replace(/\r\n?/g, "\n").trim()
  if (!text || text.length > REPLY_MAX) return { ok: false, code: "TEXT" }
  const answer = await prisma.invoiceAnswer.findFirst({ where: { id: answerId, invoiceId, organizationId: orgId, kind: { in: ["question", "paid"] } }, select: { id: true, kind: true, text: true } })
  if (!answer) return { ok: false, code: "NOT_FOUND" }
  const taken: { count: number } = await prisma.invoiceAnswer.updateMany({ where: { id: answer.id, organizationId: orgId, state: "open" }, data: { state: "answered", reply: text, repliedBy: userId, repliedAt: now } })
  if (taken.count === 0) return { ok: false, code: "ALREADY_ANSWERED" }

  const [invoice, org] = await Promise.all([
    prisma.invoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: { invoiceNumber: true, documentLanguage: true, recipientEmail: true, contactId: true, contact: { select: { email: true } }, company: { select: { email: true } } } }),
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
  ])
  void logAudit(orgId, "update", "invoice", invoiceId, invoice?.invoiceNumber, { newValue: { answered: answer.id, kind: answer.kind }, userId: userId ?? undefined }).catch(() => {})
  const to = [invoice?.recipientEmail, invoice?.contact?.email, invoice?.company?.email].map((value: string | null | undefined) => value?.trim() ?? "").find(looksLikeEmail) ?? null
  if (!invoice || !to) return { ok: true, mailedTo: null, mailFailed: false }
  try {
    const settings = (org?.settings ?? {}) as Record<string, unknown>
    const own = (settings.invoice ?? {}) as Record<string, unknown>
    const road = await invoiceMailRoad(orgId, org?.name, settings)
    const language = sheetLanguage(invoice.documentLanguage), say = REPLY_LETTER[language]
    const token = await ensureInvoiceViewToken(orgId, invoiceId)
    const logo = publicLogoPath(orgId, own)
    const outcome = await mailInvoice(orgId, road, {
      to, contactId: invoice.contactId ?? undefined, subject: say.subject(invoice.invoiceNumber, road.fromName).slice(0, 200),
      html: letterHtml({
        language, company: road.fromName, number: invoice.invoiceNumber, color: own.accentColor, ...(logo ? { logoUrl: `${appBaseUrl()}${logo}` } : {}),
        text: [say.hello, text].join("\n\n"), ...(answer.text ? { message: `${say.question}: «${answer.text}»` } : {}),
        ...(token ? { link: { url: invoicePageUrl(token, language), pays: false } } : {}),
      }),
    })
    return outcome === "sent" ? { ok: true, mailedTo: to, mailFailed: false } : { ok: true, mailedTo: null, mailFailed: true }
  } catch (error) {
    if (!(error instanceof InvoiceMailRefusedError)) console.error("[invoice-answers] the letter failed", error instanceof Error ? error.name : typeof error)
    return { ok: true, mailedTo: null, mailFailed: true }
  }
}

const TELL_FROM = 9, TELL_TO = 18

/** The day a customer promised is behind and the money is not there: whoever made the invoice hears it once, in the morning. */
export async function tellPassedPromises(now: Date): Promise<number> {
  const rows: { id: string; organizationId: string; invoiceId: string; day: Date | null }[] = await prisma.invoiceAnswer.findMany({
    where: { state: "open", kind: "later", toldAt: null, day: { lt: now }, invoice: { status: { in: OPEN_INVOICE_STATUSES }, balanceDue: { gt: 0 } } },
    select: { id: true, organizationId: true, invoiceId: true, day: true }, orderBy: { day: "asc" }, take: 500,
  })
  let told = 0
  for (const orgId of new Set(rows.map((row) => row.organizationId))) {
    const org: { settings: unknown; isActive: boolean } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true, isActive: true } })
    const { today, hour } = organizationToday(org?.settings, now)
    if (!org?.isActive || hour < TELL_FROM || hour >= TELL_TO) continue
    const day = today.toISOString().slice(0, 10)
    const own = rows.filter((row) => row.organizationId === orgId)
    await runWithTenant(orgId, async () => {
      const stands = await readStandings(orgId, own.map((row) => row.invoiceId), day)
      for (const row of own) {
        const now_ = stands.get(row.invoiceId)
        if (!now_?.passed || now_.answer.id !== row.id) continue
        const taken: { count: number } = await prisma.invoiceAnswer.updateMany({ where: { id: row.id, organizationId: orgId, toldAt: null, state: "open" }, data: { toldAt: now } })
        if (taken.count === 0) continue
        told += 1
        await tell(orgId, row.invoiceId, { said: "passed", day: now_.answer.day, text: null, file: null })
      }
    }).catch((error: unknown) => console.error("[invoice-answers] organization failed", error instanceof Error ? error.name : typeof error))
  }
  return told
}
