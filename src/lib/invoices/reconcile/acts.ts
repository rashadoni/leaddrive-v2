/**
 * What happens to an act of reconciliation: it goes to the customer, they are reminded of it, they answer on its page, and
 * the company settles what does not match (rules: rules.ts, reading: store.ts). Runs inside the tenant scope of the caller.
 *
 * An act is written down before its letter leaves and becomes «sent» only once the letter is taken: one the mail refused is
 * «failed», and nobody is told that the customer has it.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { invoiceSettingsWithPictures } from "@/lib/company-marks"
import { divide, docKey } from "@/lib/finance/bank-statement/split"
import { splitLine } from "@/lib/finance/bank-statement/split-store"
import { notifyActAnswered } from "@/lib/finance/telegram-notify"
import { organizationToday } from "@/lib/finance/today"
import { removeAnswerFiles, storeAnswerFile, type AnswerFile } from "@/lib/invoices/answer-files"
import { publicLogoPath } from "@/lib/invoices/logo-link"
import { InvoiceMailRefusedError, invoiceMailRoad, mailInvoice, type MailRoad } from "@/lib/invoices/mail-out"
import { actPdfFilename, generateActPdf } from "@/lib/invoices/reconcile/act-pdf"
import { customersOf, type Customer } from "@/lib/invoices/reconcile/moves"
import { balanceOn, mayRemind, notGone, outgrown, periodOf, readActAnswer, REPLY_MAX, standingOf, statementOf, type ActAnswerProblem, type AnswerKind, type Move, type Period } from "@/lib/invoices/reconcile/rules"
import { actPageUrl, findTransfer, linesOf, loadCustomer, openInvoicesOf, sceneOf, statementOfAct, type StoredAct } from "@/lib/invoices/reconcile/store"
import { actLetter, actReplyLetter, answerWords } from "@/lib/invoices/reconcile/words"
import { sellerOf, type InvoiceSeller } from "@/lib/invoices/screen-data"
import { sheetLanguage, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { whoIsTold } from "@/lib/invoices/who-is-told"
import { organizationHasModule } from "@/lib/org-module-check"
import { appBaseUrl } from "@/lib/payments/kapitalbank/invoice-checkout"
import { logAudit, prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { runWithRlsBypass } from "@/lib/rls-context"

type Tx = Prisma.TransactionClient
type Scene = Awaited<ReturnType<typeof sceneOf>>
const LIVE = { not: "replaced" }
/** Pressed again within a minute — the same press. */
const SAME_PRESS_MS = 60_000
/** A letter that has been leaving for longer was cut off with the program. */
const LEAVING_MS = 5 * 60_000
export const SEND_MAX = 25

const looksLikeEmail = (value: string | null): value is string => !!value && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value)
const ofAct = (act: Pick<StoredAct, "customerKey" | "currency" | "period">) => ({ customerKey: act.customerKey, currency: act.currency, period: act.period })

/** The act as it stands today, in the place of the one before it. Null — somebody else is sending it this very moment. */
async function make(orgId: string, userId: string | null, customer: Customer, period: Period, how: { email: string | null; sent: boolean; again: boolean; today: string }, now: Date): Promise<StoredAct | "SENT_ALREADY" | null> {
  const statement = statementOf(customer.moves, period.from, period.to)
  const key = { organizationId: orgId, customerKey: customer.key, currency: customer.currency, period: period.id }
  try {
    return await prisma.$transaction(async (tx: Tx) => {
      const live = await tx.customerReconciliation.findFirst({ where: { ...key, state: LIVE } }) as StoredAct | null
      if (live) {
        const age = now.getTime() - (live.sentAt ?? live.createdAt).getTime()
        // Its letter is leaving this moment: a second one would reach the customer as well.
        if (live.state === "made" && age < LEAVING_MS) return "SENT_ALREADY" as const
        const old = live.state !== "differs" && outgrown(live.toDay.toISOString().slice(0, 10), statement, how.today)
        if (!notGone(live.state) && ((!how.again && !old) || age < SAME_PRESS_MS)) return "SENT_ALREADY" as const
        // Taken by its state too: an answer that came this second is not replaced.
        const { count } = await tx.customerReconciliation.updateMany({ where: { id: live.id, organizationId: orgId, state: live.state }, data: { state: "replaced" } })
        if (count === 0) return null
      }
      return tx.customerReconciliation.create({
        data: {
          ...key, customerName: customer.name, companyId: customer.companyId, contactId: customer.contactId, fromDay: new Date(`${period.from}T00:00:00.000Z`), toDay: new Date(`${period.to}T00:00:00.000Z`),
          opening: statement.opening, closing: statement.closing, lines: statement.lines as unknown as Prisma.InputJsonValue, language: customer.language, token: randomUUID(),
          state: how.sent ? "sent" : "made", email: how.email, sentAt: how.sent ? now : null, sentBy: userId, createdAt: now,
        },
      })
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null
    throw error
  }
}

interface Post { road: MailRoad; look: { color: unknown; logoUrl?: string }; pictures: Record<string, unknown> }
async function postOf(orgId: string, scene: Scene): Promise<Post> {
  const own = (scene.settings.invoice ?? {}) as Record<string, unknown>, logo = publicLogoPath(orgId, own)
  const [road, pictures] = await Promise.all([invoiceMailRoad(orgId, scene.name, scene.settings), invoiceSettingsWithPictures(orgId, own, false)])
  return { road, pictures, look: { color: own.accentColor, ...(logo ? { logoUrl: `${appBaseUrl()}${logo}` } : {}) } }
}

const pdfOf = (act: StoredAct, { name: orgName, settings }: Scene, pictures: Record<string, unknown>, language = sheetLanguage(act.language)) => Buffer.from(generateActPdf({
  statement: statementOfAct(act), currency: act.currency, language, customer: act.customerName, orgName, settings: pictures,
  agreed: act.state === "agreed" && act.answeredBy && act.answeredAt ? { by: act.answeredBy, at: organizationToday(settings, act.answeredAt).today.toISOString() } : null,
}))

/** «nowhere» — the company has no mail to send from; «refused» — the server did not take this one. */
async function post(orgId: string, scene: Scene, { road, look, pictures }: Post, act: StoredAct, to: string, kind: "act" | "reminder"): Promise<"sent" | "nowhere" | "refused"> {
  const language = sheetLanguage(act.language), day = act.toDay.toISOString().slice(0, 10)
  const letter = actLetter(kind, { company: road.fromName, closing: decimalToNumber(act.closing), to: day, currency: act.currency, url: actPageUrl(act.token, language) }, language, look)
  try {
    return await mailInvoice(orgId, road, { to, contactId: act.contactId ?? undefined, subject: letter.subject.slice(0, 200), html: letter.html, pdf: pdfOf(act, scene, pictures), filename: actPdfFilename(language, day) })
  } catch (error) {
    if (!(error instanceof InvoiceMailRefusedError)) console.error("[reconcile] the letter failed", error instanceof Error ? error.name : typeof error)
    return "refused"
  }
}

export type ActProblem = "NOT_FOUND" | "NO_EMAIL" | "MAIL_NOT_CONNECTED" | "MAIL_FAILED" | "SENT_ALREADY" | "BOOKS"
export interface ActTarget { key: string; currency: string }
export interface SendOutcome { sent: number; failed: { key: string; currency: string; code: ActProblem }[] }

/** The act of the period to each of these customers. `again` — in the place of the one they already have. */
export async function sendActs(orgId: string, userId: string | null, asked: { period: string; targets: readonly ActTarget[]; again?: boolean }, now = new Date()): Promise<SendOutcome> {
  const scene = await sceneOf(orgId, now), period = periodOf(asked.period, scene.today)
  const outcome: SendOutcome = { sent: 0, failed: [] }
  const refuse = (target: ActTarget, code: ActProblem) => { outcome.failed.push({ key: target.key, currency: target.currency, code }) }
  if (!period || await organizationHasModule(orgId, "accounting")) { for (const target of asked.targets) refuse(target, period ? "BOOKS" : "NOT_FOUND"); return outcome }
  const [{ customers }, mail] = await Promise.all([
    customersOf(orgId, { own: scene.own, language: scene.language, to: period.to, ...(asked.targets.length === 1 ? { only: asked.targets[0].key } : {}) }),
    postOf(orgId, scene),
  ])
  for (const target of asked.targets) {
    const customer = customers.find((one) => one.key === target.key && one.currency === target.currency)
    if (!customer) { refuse(target, "NOT_FOUND"); continue }
    if (!looksLikeEmail(customer.email)) { refuse(target, "NO_EMAIL"); continue }
    const act = await make(orgId, userId, customer, period, { email: customer.email, sent: false, again: !!asked.again, today: scene.today }, now)
    if (!act || typeof act === "string") { refuse(target, "SENT_ALREADY"); continue }
    const went = await post(orgId, scene, mail, act, customer.email, "act")
    if (went !== "sent") {
      await prisma.customerReconciliation.updateMany({ where: { id: act.id, organizationId: orgId, state: "made" }, data: { state: "failed" } })
      refuse(target, went === "nowhere" ? "MAIL_NOT_CONNECTED" : "MAIL_FAILED")
      // With no mail of its own the company reaches nobody else either.
      if (went === "nowhere") break
      continue
    }
    await prisma.customerReconciliation.updateMany({ where: { id: act.id, organizationId: orgId, state: "made" }, data: { state: "sent", sentAt: now } })
    outcome.sent += 1
    void logAudit(orgId, "send", "invoice_act", act.id, customer.name, { newValue: { period: period.id, closing: decimalToNumber(act.closing), currency: act.currency }, userId: userId ?? undefined }).catch(() => {})
  }
  return outcome
}

/** The address of the act for a customer without an e-mail, or for WhatsApp: copied, it counts as sent. */
export async function linkOfAct(orgId: string, userId: string | null, asked: ActTarget & { period: string; again?: boolean }, now = new Date()): Promise<{ url: string } | ActProblem> {
  if (await organizationHasModule(orgId, "accounting")) return "BOOKS"
  const loaded = await loadCustomer(orgId, asked, now)
  if (!loaded || loaded.period.id !== asked.period) return "NOT_FOUND"
  const { customer, period } = loaded
  const made = await make(orgId, userId, customer, period, { email: null, sent: true, again: !!asked.again, today: loaded.scene.today }, now)
  const act = made && typeof made !== "string" ? made : await prisma.customerReconciliation.findFirst({ where: { organizationId: orgId, customerKey: customer.key, currency: customer.currency, period: period.id, state: LIVE } }) as StoredAct | null
  return act ? { url: actPageUrl(act.token, act.language) } : "NOT_FOUND"
}

export async function remindActs(orgId: string, ids: readonly string[], now = new Date()): Promise<{ sent: number; failed: number; code: "MAIL_NOT_CONNECTED" | null }> {
  const scene = await sceneOf(orgId, now)
  const acts = await prisma.customerReconciliation.findMany({ where: { id: { in: [...ids] }, organizationId: orgId, state: "sent", email: { not: null } } }) as StoredAct[]
  const mail = await postOf(orgId, scene), outcome = { sent: 0, failed: 0, code: null as "MAIL_NOT_CONNECTED" | null }
  for (const act of acts) {
    if (!mayRemind(act, now)) continue
    // Taken before the letter leaves: two people pressing at once write once.
    const { count } = await prisma.customerReconciliation.updateMany({ where: { id: act.id, organizationId: orgId, state: "sent", remindedAt: act.remindedAt }, data: { remindedAt: now } })
    if (count === 0) continue
    const went = await post(orgId, scene, mail, act, act.email!, "reminder")
    if (went === "sent") { outcome.sent += 1; continue }
    outcome.failed += 1
    await prisma.customerReconciliation.updateMany({ where: { id: act.id, organizationId: orgId, remindedAt: now }, data: { remindedAt: act.remindedAt } })
    if (went === "nowhere") { outcome.code = "MAIL_NOT_CONNECTED"; break }
  }
  return outcome
}

// ─── The customer's page ─────────────────────────────────────────────────────

/** The act a link opens. A newer one of the same period took its place — the link of the older letter shows the newer. */
export async function findAct(token: string): Promise<{ orgId: string; id: string } | null> {
  if (!/^[0-9a-f-]{36}$/.test(token)) return null
  return runWithRlsBypass(async () => {
    const act = await prisma.customerReconciliation.findUnique({ where: { token } }) as StoredAct | null
    if (!act) return null
    if (act.state !== "replaced") return { orgId: act.organizationId, id: act.id }
    const live = await prisma.customerReconciliation.findFirst({ where: { organizationId: act.organizationId, ...ofAct(act), state: LIVE }, select: { id: true } })
    return live ? { orgId: act.organizationId, id: live.id } : null
  })
}

export interface PublicAct {
  seller: InvoiceSeller
  customer: string; currency: string
  from: string; to: string; opening: number; closing: number; lines: Move[]
  state: "open" | "agreed" | "differs"
  answeredBy: string | null; answeredAt: string | null
  answer: { kind: AnswerKind; amount: number; invoice: string | null; file: string | null } | null
  reply: { text: string; at: string } | null
}

/** `opened` — it is the customer who looks, not somebody of the CRM. */
export async function publicActView(orgId: string, id: string, opened: boolean, now = new Date()): Promise<PublicAct | null> {
  if (opened) await prisma.customerReconciliation.updateMany({ where: { id, organizationId: orgId, openedAt: null }, data: { openedAt: now } }).catch((error: unknown) => console.error("[reconcile] the opening was not kept", error instanceof Error ? error.name : typeof error))
  const [act, org] = await Promise.all([
    prisma.customerReconciliation.findFirst({ where: { id, organizationId: orgId } }) as Promise<StoredAct | null>,
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
  ])
  if (!act) return null
  const settings = (org?.settings ?? {}) as Record<string, unknown>, statement = statementOfAct(act)
  return {
    seller: { ...sellerOf(org?.name, settings, orgId), logo: publicLogoPath(orgId, (settings.invoice ?? {}) as Record<string, unknown>) },
    customer: act.customerName, currency: act.currency, from: statement.from, to: statement.to, opening: statement.opening, closing: statement.closing, lines: statement.lines,
    state: act.state === "agreed" || act.state === "differs" ? act.state : "open",
    answeredBy: act.answeredBy, answeredAt: act.answeredAt?.toISOString() ?? null,
    answer: act.answerKind ? { kind: act.answerKind as AnswerKind, amount: act.answerAmount === null ? 0 : decimalToNumber(act.answerAmount), invoice: act.answerInvoice, file: act.fileName } : null,
    reply: act.reply && act.repliedAt ? { text: act.reply, at: act.repliedAt.toISOString() } : null,
  }
}

export type GiveActRefusal = ActAnswerProblem | "NOT_OPEN"

/** The customer pressed «everything is right» or said what does not match. Once: a new act asks again. */
export async function answerAct(orgId: string, id: string, asked: Parameters<typeof readActAnswer>[0], file: AnswerFile | null, now = new Date()): Promise<{ ok: true } | { ok: false; code: GiveActRefusal }> {
  const act = await prisma.customerReconciliation.findFirst({ where: { id, organizationId: orgId } }) as StoredAct | null
  if (!act || (act.state !== "sent" && !notGone(act.state))) return { ok: false, code: "NOT_OPEN" }
  const read = readActAnswer(asked, { closing: decimalToNumber(act.closing), lines: linesOf(act) })
  if (typeof read === "string") return { ok: false, code: read }
  const kept = file && read.kind === "payment" ? { fileName: file.name, fileType: file.mimeType, fileKey: await storeAnswerFile(orgId, file) } : null
  let taken = 0
  try {
    const said = read.kind === "yes" ? { state: "agreed" } : { state: "differs", answerKind: read.kind, answerAmount: read.amount, answerInvoice: read.invoice, theirs: read.theirs, ...(kept ?? {}) }
    taken = (await prisma.customerReconciliation.updateMany({ where: { id, organizationId: orgId, state: act.state }, data: { ...said, answeredAt: now, answeredBy: read.name, sentAt: act.sentAt ?? now } }) as { count: number }).count
  } finally {
    if (kept && taken === 0) await removeAnswerFiles(orgId, [kept.fileKey])
  }
  if (taken === 0) return { ok: false, code: "NOT_OPEN" }
  try {
    await notifyActAnswered({
      id, customer: act.customerName, by: read.name, agreed: read.kind === "yes", closing: decimalToNumber(act.closing), theirs: read.kind === "yes" ? null : read.theirs, currency: act.currency,
      file: kept?.fileName ?? null, userIds: await whoIsTold(orgId, act.sentBy),
    }, orgId)
  } catch (error) {
    // The answer is kept; the list shows it first all the same.
    console.error("[reconcile] nobody was told", error instanceof Error ? error.name : typeof error)
  }
  return { ok: true }
}

/** The file of the act: as the customer has it. */
export async function actPdf(orgId: string, id: string, language?: SheetLanguage): Promise<{ bytes: Buffer; name: string } | null> {
  const [act, scene] = await Promise.all([prisma.customerReconciliation.findFirst({ where: { id, organizationId: orgId } }) as Promise<StoredAct | null>, sceneOf(orgId, new Date())])
  if (!act) return null
  const own = language ?? sheetLanguage(act.language)
  const pictures = await invoiceSettingsWithPictures(orgId, (scene.settings.invoice ?? {}) as Record<string, unknown>, false)
  return { bytes: pdfOf(act, scene, pictures, own), name: actPdfFilename(own, act.toDay.toISOString().slice(0, 10)) }
}

/** The same for an act that has not been sent: the figures of now. */
export async function currentPdf(orgId: string, asked: ActTarget & { period: string | null }, now = new Date()): Promise<{ bytes: Buffer; name: string } | null> {
  const loaded = await loadCustomer(orgId, asked, now)
  if (!loaded) return null
  const { customer, period, statement, scene } = loaded
  const settings = await invoiceSettingsWithPictures(orgId, (scene.settings.invoice ?? {}) as Record<string, unknown>, false)
  return { bytes: Buffer.from(generateActPdf({ statement, currency: customer.currency, language: customer.language, customer: customer.name, orgName: scene.name, settings })), name: actPdfFilename(customer.language, period.to) }
}

// ─── What does not match ─────────────────────────────────────────────────────

export type ReplyActOutcome = { ok: false; code: "NOT_FOUND" | "TEXT" } | { ok: true; mailedTo: string | null; mailFailed: boolean }

/** The company writes back: it stands on the customer's page and goes by letter to where the act went. */
export async function replyToAct(orgId: string, userId: string | null, id: string, words: string, now = new Date()): Promise<ReplyActOutcome> {
  const text = words.replace(/\r\n?/g, "\n").trim()
  if (!text || text.length > REPLY_MAX) return { ok: false, code: "TEXT" }
  const act = await prisma.customerReconciliation.findFirst({ where: { id, organizationId: orgId, state: "differs" } }) as StoredAct | null
  if (!act) return { ok: false, code: "NOT_FOUND" }
  await prisma.customerReconciliation.updateMany({ where: { id, organizationId: orgId }, data: { reply: text, repliedAt: now, repliedBy: userId } })
  void logAudit(orgId, "update", "invoice_act", id, act.customerName, { newValue: { replied: true }, userId: userId ?? undefined }).catch(() => {})
  if (!looksLikeEmail(act.email)) return { ok: true, mailedTo: null, mailFailed: false }
  const { road, look } = await postOf(orgId, await sceneOf(orgId, now)), language = sheetLanguage(act.language)
  const said = act.answerKind ? answerWords({ kind: act.answerKind, amount: act.answerAmount === null ? 0 : decimalToNumber(act.answerAmount), invoice: act.answerInvoice }, act.currency, language) : null
  const letter = actReplyLetter({ company: road.fromName, text, said, url: actPageUrl(act.token, language) }, language, look)
  try {
    const went = await mailInvoice(orgId, road, { to: act.email, contactId: act.contactId ?? undefined, subject: letter.subject.slice(0, 200), html: letter.html })
    return went === "sent" ? { ok: true, mailedTo: act.email, mailFailed: false } : { ok: true, mailedTo: null, mailFailed: true }
  } catch (error) {
    if (!(error instanceof InvoiceMailRefusedError)) console.error("[reconcile] the answer was not mailed", error instanceof Error ? error.name : typeof error)
    return { ok: true, mailedTo: null, mailFailed: true }
  }
}

export type SettleOutcome = { ok: false; code: "NOT_FOUND" | "MOVED" } | { ok: true; now: number; settled: boolean }

/**
 * The transfer the customer speaks of is written on their invoices, the longest awaited first; what is left over is their
 * advance. The Bank's own path does it (`splitLine`), so it can be taken back there like any other line.
 */
export async function settleWithTransfer(orgId: string, userId: string | null, id: string, lineId: string, now = new Date()): Promise<SettleOutcome> {
  const act = await prisma.customerReconciliation.findFirst({ where: { id, organizationId: orgId, state: "differs", answerKind: "payment" } }) as StoredAct | null
  const amount = act?.answerAmount == null ? 0 : decimalToNumber(act.answerAmount)
  if (!act || amount <= 0) return { ok: false, code: "NOT_FOUND" }
  const asked = { key: act.customerKey, currency: act.currency, period: act.period }
  const loaded = await loadCustomer(orgId, asked, now)
  if (!loaded) return { ok: false, code: "NOT_FOUND" }
  // The transfer is looked for again: what the person saw may have been answered in the Bank meanwhile.
  const found = await findTransfer(orgId, loaded.customer, amount)
  if (!found || found.lineId !== lineId) return { ok: false, code: "MOVED" }
  const open = await openInvoicesOf(orgId, loaded.customer, loaded.scene.own)
  // Divided by the Bank's own rule: what is proposed here is what it will find under the lock.
  const { shares, rest } = divide(found.amount, open.map((row) => ({ kind: "invoice" as const, id: row.id, number: row.invoiceNumber, party: null, amount: decimalToNumber(row.balanceDue), currency: act.currency, day: null, due: row.dueDate?.toISOString().slice(0, 10) ?? null })))
  const parts = open.flatMap((row) => { const share = shares.find((one) => one.key === docKey({ kind: "invoice", id: row.id })); return share && share.amount > 0 ? [{ kind: "invoice" as const, id: row.id, amount: share.amount }] : [] })
  await splitLine(orgId, userId, lineId, { parts, rest: rest > 0 ? "advance" : null })
  const after = await loadCustomer(orgId, asked, now)
  const balance = after ? balanceOn(after.customer.moves, act.toDay.toISOString().slice(0, 10)) : 0
  return { ok: true, now: balance, settled: standingOf({ state: "differs", closing: decimalToNumber(act.closing), theirs: act.theirs === null ? null : decimalToNumber(act.theirs) }, balance).settled }
}
