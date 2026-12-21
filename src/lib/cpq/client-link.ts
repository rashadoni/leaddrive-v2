/**
 * The quote's own link for its customer — the server part (owner 2026-12-06, mock «КП клиенту по ссылке»,
 * «Давай»). The rules of what the customer is told and which answers are taken are pure and live in
 * `client-quote.ts`; this file reads by token, writes the answer, sends the letter and reminds the sender.
 *
 *  - The link is `/q/<Quote.trackingToken>` — the per-quote random token the open-pixel already used.
 *    No login: the token is the right to see this one quote and to answer it.
 *  - Opening the page by somebody who is not signed in to the CRM flips `sent → viewed` once (the sender
 *    is told the first time) and counts the opening.
 *  - «Согласен» is a compare-and-set on the status inside one transaction with the contract draft the
 *    manager's own «Клиент согласился» makes (`accept-quote.ts`): two presses make one contract.
 *  - Sending marks the quote «sent» only when the letter was handed to the mailer; WhatsApp and «only the
 *    link» are sent by the manager themself, so they mark it at once.
 *  - A quote nobody answered for three days reminds whoever sent it, once per sending.
 *
 * Every read by token runs under the RLS bypass (the organization is not known yet) and names the token
 * in its `where`; every write runs in the quote's own tenant context.
 */
import { randomUUID } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { createNotification } from "@/lib/notifications"
import { sendEmail } from "@/lib/email"
import { encryptForTenantBoundOrNull } from "@/lib/crypto/tenant-pii-encryption"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { autoStartDealSequences } from "@/lib/sequence-deal-start"
import { generateQuotePdf } from "@/lib/cpq/quote-pdf"
import { acceptedLineOf, spawnContractFromQuote } from "@/lib/cpq/accept-quote"
import {
  buildClientQuoteView,
  clientQuoteState,
  dayIn,
  LETTER_WORDS,
  QUESTIONS_PER_DAY,
  QUOTE_TOKEN_SHAPE,
  quoteClientPath,
  quoteLetterHtml,
  quoteLetterText,
  quoteSendRefusal,
  sellerOf,
  SILENCE_REMINDER_DAYS,
  whatsappDigits,
  type ClientAnswer,
  type ClientLocale,
  type ClientQuoteQuestion,
  type ClientQuoteState,
  type ClientQuoteView,
  type QuoteSendChannel,
  type QuoteSendRefusal,
} from "@/lib/cpq/client-quote"
import { dealsForQuote, tieQuoteToDeal, updateDealFromQuote, type QuoteDeal } from "@/lib/cpq/deal-from-quote-store"
import { QUOTE_CUSTOMER_INCLUDE, quoteBuyerName, quoteRecipientContactId } from "@/lib/cpq/quote-customer"

export function appBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.NEXT_PUBLIC_APP_URL || "https://app.leaddrivecrm.org").replace(/\/+$/, "")
}
export const quoteClientUrl = (token: string) => `${appBaseUrl()}${quoteClientPath(token)}`

const QUOTE_FOR_CLIENT = {
  lineItems: { orderBy: { sortOrder: "asc" as const } },
  deal: { select: { name: true, contactId: true, companyId: true, company: { select: { name: true } } } },
  ...QUOTE_CUSTOMER_INCLUDE,
  creator: { select: { id: true, name: true, email: true, phone: true } },
  organization: { select: { name: true, logo: true, branding: true, settings: true } },
} satisfies Prisma.QuoteInclude

type QuoteForClient = Prisma.QuoteGetPayload<{ include: typeof QUOTE_FOR_CLIENT }>

/** A language the sender picked in the send panel, if it is one the customer's page speaks. */
export function clientLocaleOf(value: unknown): ClientLocale | null {
  return value === "az" || value === "ru" || value === "en" ? value : null
}

/** The customer's link opens in the language the letter was written in (owner 2026-12-11). */
function linkIn(link: string, locale: ClientLocale): string {
  return `${link}${link.includes("?") ? "&" : "?"}lang=${locale}`
}

function localeOf(settings: unknown): ClientLocale {
  const locale = organizationLocale(settings)
  return locale === "ru" || locale === "en" ? locale : "az"
}

async function readByToken(token: string): Promise<{ quote: QuoteForClient; newerVersionExists: boolean } | null> {
  if (!QUOTE_TOKEN_SHAPE.test(token)) return null
  return runWithRlsBypass(async () => {
    const quote = await prisma.quote.findUnique({ where: { trackingToken: token }, include: QUOTE_FOR_CLIENT })
    if (!quote) return null
    const newer = await prisma.quote.findFirst({
      where: { organizationId: quote.organizationId, quoteNumber: quote.quoteNumber, version: { gt: quote.version } },
      select: { id: true },
    })
    return { quote, newerVersionExists: newer !== null }
  })
}

function stateOf(quote: QuoteForClient, newerVersionExists: boolean, now: Date): { state: ClientQuoteState; today: string } {
  const today = dayIn(now, organizationTimezone(quote.organization.settings))
  return { state: clientQuoteState({ status: quote.status, validUntil: quote.validUntil, newerVersionExists, today }), today }
}

/** Who sent the quote last — they are the customer's manager on the page and the one who is told the answer. */
async function senderOf(quote: { id: string; organizationId: string; createdBy: string | null }): Promise<{ id: string; name: string | null; email: string | null; phone: string | null } | null> {
  const lastSent = await prisma.quoteEvent.findFirst({
    where: { organizationId: quote.organizationId, quoteId: quote.id, kind: "sent", userId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { userId: true },
  })
  const userId = lastSent?.userId ?? quote.createdBy
  if (!userId) return null
  return prisma.user.findFirst({ where: { id: userId, organizationId: quote.organizationId }, select: { id: true, name: true, email: true, phone: true } })
}

// ── What the sender is told ───────────────────────────────────────────────────────────────────────────

const NOTICE: Record<ClientLocale, {
  opened: (number: string) => string
  question: (number: string) => string
  accepted: (number: string) => string
  acceptedBody: (who: string, contract: string) => string
  rejected: (number: string) => string
  rejectedNoReason: string
  silent: (number: string) => string
  silentBody: (days: number) => string
}> = {
  az: {
    opened: (number) => `Müştəri ${number} təklifini açdı`,
    question: (number) => `${number} təklifi üzrə sual`,
    accepted: (number) => `Müştəri ${number} təklifi ilə razılaşdı`,
    acceptedBody: (who, contract) => `${who} · ${contract} nömrəli müqavilə qaralaması yaradıldı`,
    rejected: (number) => `Müştəri ${number} təklifindən imtina etdi`,
    rejectedNoReason: "Səbəb yazılmayıb",
    silent: (number) => `${number} təklifinə cavab yoxdur`,
    silentBody: (days) => `${days} gün əvvəl göndərilib, cavab hələ yoxdur.`,
  },
  ru: {
    opened: (number) => `Клиент открыл КП ${number}`,
    question: (number) => `Вопрос по КП ${number}`,
    accepted: (number) => `Клиент согласился с КП ${number}`,
    acceptedBody: (who, contract) => `${who} · создан черновик договора ${contract}`,
    rejected: (number) => `Клиент отказался от КП ${number}`,
    rejectedNoReason: "Причину не написали",
    silent: (number) => `По КП ${number} нет ответа`,
    silentBody: (days) => `Отправлено ${days} дня назад, ответа пока нет.`,
  },
  en: {
    opened: (number) => `The customer opened quote ${number}`,
    question: (number) => `A question about quote ${number}`,
    accepted: (number) => `The customer accepted quote ${number}`,
    acceptedBody: (who, contract) => `${who} · contract draft ${contract} was created`,
    rejected: (number) => `The customer declined quote ${number}`,
    rejectedNoReason: "No reason was given",
    silent: (number) => `No answer to quote ${number}`,
    silentBody: (days) => `Sent ${days} days ago, no answer yet.`,
  },
}

const short = (value: string, max = 180) => (value.length > max ? `${value.slice(0, max - 1)}…` : value)

async function tellSender(input: {
  organizationId: string
  quoteId: string
  userId: string | null | undefined
  kind: "quote.viewed" | "quote.question" | "quote.accepted" | "quote.rejected" | "quote.silent"
  type: "info" | "success" | "warning"
  title: string
  message: string
  /** Also a letter: for what waits on the sender — the customer's question (2026-12-11). */
  email?: boolean
}): Promise<void> {
  if (!input.userId) return
  await createNotification({
    organizationId: input.organizationId,
    userId: input.userId,
    type: input.type,
    title: input.title,
    message: input.message,
    entityType: "quote",
    entityId: input.quoteId,
    kind: input.kind,
    push: true,
    ...(input.email ? { email: true } : {}),
  }).catch(() => undefined)
}

// ── The customer's page ───────────────────────────────────────────────────────────────────────────────

export type ClientQuoteRead = { state: "invalid" } | { state: "ok"; view: ClientQuoteView }

/**
 * The quote behind a link. `countOpen: false` — the one reading is our own person checking the link: it
 * neither counts nor tells anybody.
 */
export async function loadClientQuote(token: string, options: { countOpen: boolean; now?: Date }): Promise<ClientQuoteRead> {
  const now = options.now ?? new Date()
  const found = await readByToken(token)
  if (!found) return { state: "invalid" }
  const { quote } = found
  const { state, today } = stateOf(quote, found.newerVersionExists, now)
  if (state === "unsent") return { state: "invalid" }
  const orgId = quote.organizationId
  const locale = localeOf(quote.organization.settings)

  const { sender, answer, questions } = await runWithTenant(orgId, async () => {
    const sender = await senderOf(quote)
    const questions = await customerQuestions(orgId, quote.id)
    let answer: ClientQuoteView["answer"] = null
    if (state === "accepted" || state === "rejected") {
      const event = await prisma.quoteEvent.findFirst({
        where: { organizationId: orgId, quoteId: quote.id, kind: state },
        orderBy: { createdAt: "desc" },
        select: { personName: true, personTitle: true, createdAt: true },
      })
      const at = (state === "accepted" ? quote.acceptedAt : quote.rejectedAt) ?? event?.createdAt ?? quote.updatedAt
      answer = { name: event?.personName ?? null, title: event?.personTitle ?? null, at: at.toISOString() }
    }
    if (options.countOpen && state === "open") {
      const first = await prisma.quote.updateMany({
        where: { id: quote.id, organizationId: orgId, status: "sent" },
        data: { status: "viewed", viewedAt: now, viewCount: { increment: 1 }, lastViewedAt: now },
      })
      if (first.count > 0) {
        await prisma.quoteEvent.create({ data: { organizationId: orgId, quoteId: quote.id, kind: "opened", createdAt: now } })
        const customer = quoteBuyerName(quote) ?? ""
        await tellSender({ organizationId: orgId, quoteId: quote.id, userId: sender?.id, kind: "quote.viewed", type: "info", title: NOTICE[locale].opened(quote.quoteNumber), message: customer || quote.quoteNumber })
      } else {
        await prisma.quote.updateMany({
          where: { id: quote.id, organizationId: orgId, status: "viewed" },
          data: { viewCount: { increment: 1 }, lastViewedAt: now },
        })
      }
    }
    return { sender, answer, questions }
  })

  return {
    state: "ok",
    view: buildClientQuoteView({ state, locale, today, quote, organization: quote.organization, manager: sender, answer, questions }),
  }
}

/** The quote's PDF for whoever holds its link — the same document the manager downloads. */
export async function clientQuotePdf(token: string, lang: string | null): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const found = await readByToken(token)
  if (!found || found.quote.status === "draft") return null
  const { quote } = found
  const sender = await runWithTenant(quote.organizationId, () => senderOf(quote))
  const language = lang === "az" || lang === "ru" || lang === "en" ? lang : localeOf(quote.organization.settings)
  const pdf = generateQuotePdf({ lang: language, quote: { ...quote, creator: sender ?? quote.creator }, organization: quote.organization })
  const safeNumber = quote.quoteNumber.replace(/[^\w.\-]/g, "_").slice(0, 50)
  return { pdf, filename: `${safeNumber}${quote.version > 1 ? `-v${quote.version}` : ""}.pdf` }
}

// ── The customer's answer ─────────────────────────────────────────────────────────────────────────────

export type ClientAnswerResult =
  | { ok: true; state: ClientQuoteState }
  | { ok: false; code: "INVALID" | "NOT_OPEN" | "TOO_MANY"; state?: ClientQuoteState }

export async function answerClientQuote(token: string, answer: ClientAnswer, now: Date = new Date()): Promise<ClientAnswerResult> {
  const found = await readByToken(token)
  if (!found) return { ok: false, code: "INVALID" }
  const { quote } = found
  const { state } = stateOf(quote, found.newerVersionExists, now)
  if (state === "unsent") return { ok: false, code: "INVALID" }
  if (state !== "open") return { ok: false, code: "NOT_OPEN", state }
  const orgId = quote.organizationId
  const locale = localeOf(quote.organization.settings)
  const label = `${quote.quoteNumber} v${quote.version}`
  const stillOpen = { id: quote.id, organizationId: orgId, status: { in: ["sent", "viewed"] } }

  return runWithTenant(orgId, async (): Promise<ClientAnswerResult> => {
    const sender = await senderOf(quote)

    if (answer.action === "question") {
      const asked = await prisma.quoteEvent.count({
        where: { organizationId: orgId, quoteId: quote.id, kind: "question", createdAt: { gte: new Date(now.getTime() - 86_400_000) } },
      })
      if (asked >= QUESTIONS_PER_DAY) return { ok: false, code: "TOO_MANY", state }
      await prisma.quoteEvent.create({ data: { organizationId: orgId, quoteId: quote.id, kind: "question", personName: answer.name, body: answer.text, createdAt: now } })
      await tellSender({
        organizationId: orgId,
        quoteId: quote.id,
        userId: sender?.id,
        kind: "quote.question",
        type: "info",
        title: NOTICE[locale].question(quote.quoteNumber),
        message: short(`${answer.name ? `${answer.name}: ` : ""}«${answer.text}»`),
        // The customer waits for an answer: the owner tested it and missed the bell (2026-12-11).
        email: true,
      })
      return { ok: true, state }
    }

    if (answer.action === "reject") {
      const changed = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const flipped = await tx.quote.updateMany({
          where: stillOpen,
          data: {
            status: "rejected",
            rejectedAt: now,
            rejectedReason: answer.reason ? encryptForTenantBoundOrNull(orgId, "quotes", "rejectedReason", answer.reason) : null,
          },
        })
        if (flipped.count === 0) return false
        await tx.quoteEvent.create({ data: { organizationId: orgId, quoteId: quote.id, kind: "rejected", personName: answer.name, createdAt: now } })
        return true
      })
      if (!changed) return { ok: false, code: "NOT_OPEN" }
      logAudit(orgId, "update", "quote", quote.id, label, { oldValue: { status: quote.status }, newValue: { status: "rejected", by: "customer" } })
      await tellSender({
        organizationId: orgId,
        quoteId: quote.id,
        userId: sender?.id,
        kind: "quote.rejected",
        type: "warning",
        title: NOTICE[locale].rejected(quote.quoteNumber),
        message: short(answer.reason ?? NOTICE[locale].rejectedNoReason),
      })
      return { ok: true, state: "rejected" }
    }

    let contract: { id: string; contractNumber: string } | null
    try {
      contract = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const flipped = await tx.quote.updateMany({
          where: stillOpen,
          data: { status: "accepted", acceptedAt: now, ...(quote.viewedAt ? {} : { viewedAt: now }) },
        })
        if (flipped.count === 0) return null
        await tx.quoteEvent.create({
          data: { organizationId: orgId, quoteId: quote.id, kind: "accepted", personName: answer.name, personTitle: answer.title, createdAt: now },
        })
        // The draft belongs to whoever sent the quote: they are the one who finishes the contract.
        return spawnContractFromQuote(tx, {
          orgId,
          quote: { id: quote.id, quoteNumber: quote.quoteNumber, currency: quote.currency, dealId: quote.dealId, companyId: quote.companyId, contactId: quote.contactId, customerName: quote.customerName },
          lines: quote.lineItems.map(acceptedLineOf),
          terms: {
            discountAmount: quote.discountAmount.toString(),
            discountPct: quote.discountPct?.toString() ?? null,
            monthlyDiscountPct: quote.monthlyDiscountPct?.toString() ?? null,
            yearlyDiscountPct: quote.yearlyDiscountPct?.toString() ?? null,
            vatPct: quote.vatPct?.toString() ?? null,
            termMonths: quote.termMonths,
            trialDays: quote.trialDays,
          },
          rolledTotalAmount: quote.totalAmount.toString(),
          userId: sender?.id ?? null,
          now,
        })
      })
    } catch (error) {
      // The second of two presses: `Contract.spawnedFromQuoteId` is unique, the transaction rolled back.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { ok: false, code: "NOT_OPEN", state: "accepted" }
      throw error
    }
    if (!contract) return { ok: false, code: "NOT_OPEN" }
    logAudit(orgId, "update", "quote", quote.id, label, {
      oldValue: { status: quote.status },
      newValue: { status: "accepted", by: "customer", name: answer.name, title: answer.title, contract: contract.contractNumber },
    })
    await updateDealFromQuote({ orgId, userId: sender?.id ?? null, quoteId: quote.id })
    await tellSender({
      organizationId: orgId,
      quoteId: quote.id,
      userId: sender?.id,
      kind: "quote.accepted",
      type: "success",
      title: NOTICE[locale].accepted(quote.quoteNumber),
      message: NOTICE[locale].acceptedBody([answer.name, answer.title].filter(Boolean).join(", "), contract.contractNumber),
    })
    return { ok: true, state: "accepted" }
  })
}

// ── Sending (called inside the sender's own tenant context) ──────────────────────────────────────────

const EMAIL_SHAPE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/

export interface QuoteSendForm {
  link: string
  locale: ClientLocale
  seller: string
  /**
   * Who to write to, when the reader may see contacts: the quote's own person, else the deal's contact,
   * else the company's only contact (`quoteRecipientContactId`).
   */
  person: { name: string | null; email: string | null; phone: string | null } | null
  subject: string
  message: string
  whatsappMessage: string
  refusal: QuoteSendRefusal | null
  /** The quote's deal: sending makes it say what the quote says. */
  deal: QuoteDeal | null
  /** No deal yet: the open deals of this customer the sender may tie the quote to. */
  deals: QuoteDeal[]
}

async function quoteToSend(orgId: string, quoteId: string, now: Date) {
  const quote = await prisma.quote.findFirst({ where: { id: quoteId, organizationId: orgId }, include: QUOTE_FOR_CLIENT })
  if (!quote) return null
  const newer = await prisma.quote.findFirst({
    where: { organizationId: orgId, quoteNumber: quote.quoteNumber, version: { gt: quote.version } },
    select: { id: true },
  })
  const today = dayIn(now, organizationTimezone(quote.organization.settings))
  const refusal = quoteSendRefusal({ status: quote.status, validUntil: quote.validUntil, lineCount: quote.lineItems.length, newerVersionExists: newer !== null, today })
  // A quote from before the link existed has no token yet.
  let token = quote.trackingToken
  if (!token) {
    const minted = randomUUID()
    const set = await prisma.quote.updateMany({ where: { id: quote.id, organizationId: orgId, trackingToken: null }, data: { trackingToken: minted } })
    token = set.count > 0 ? minted : (await prisma.quote.findFirst({ where: { id: quote.id, organizationId: orgId }, select: { trackingToken: true } }))?.trackingToken ?? minted
  }
  return { quote, refusal, token }
}

/** What the send panel opens with: the link, who to write to, and the words in the customer's language. */
export async function quoteSendForm(input: { orgId: string; quoteId: string; mayReadContacts: boolean; dealScope?: Record<string, unknown> | null; locale?: ClientLocale | null; now?: Date }): Promise<QuoteSendForm | null> {
  const found = await quoteToSend(input.orgId, input.quoteId, input.now ?? new Date())
  if (!found) return null
  const { quote, token } = found
  // The language the sender picked; without one, the language the organization writes to customers in.
  const locale = input.locale ?? localeOf(quote.organization.settings)
  const seller = sellerOf(quote.organization).name
  const recipientId = input.mayReadContacts
    ? await quoteRecipientContactId(prisma, { organizationId: input.orgId, contactId: quote.contactId, companyId: quote.companyId, deal: quote.deal })
    : null
  const contact = recipientId
    ? await prisma.contact.findFirst({ where: { id: recipientId, organizationId: input.orgId }, select: { fullName: true, email: true, phone: true } })
    : null
  const firstName = contact?.fullName?.trim().split(/\s+/)[0] || null
  const link = linkIn(quoteClientUrl(token), locale)
  const words = LETTER_WORDS[locale]
  return {
    link,
    locale,
    seller,
    person: contact ? { name: contact.fullName?.trim() || null, email: contact.email?.trim() || null, phone: contact.phone?.trim() || null } : null,
    subject: words.subject(quote.quoteNumber, seller),
    message: words.message(quote.quoteNumber, firstName),
    whatsappMessage: words.whatsapp(quote.quoteNumber, seller, firstName, link),
    refusal: found.refusal,
    deal: input.dealScope && quote.dealId && quote.deal ? { id: quote.dealId, name: quote.deal.name } : null,
    deals: input.dealScope ? await dealsForQuote(input.orgId, quote, input.dealScope) : [],
  }
}

export type QuoteSendResult =
  | { ok: true; link: string; whatsappUrl: string | null; deal: QuoteDeal | null }
  | { ok: false; code: "NOT_FOUND" | QuoteSendRefusal | "DEAL_NOT_FOUND" | "EMAIL_INVALID" | "PHONE_INVALID" | "EMAIL_FAILED"; detail?: string }

export async function sendQuoteToClient(input: {
  orgId: string
  userId: string
  quoteId: string
  channel: QuoteSendChannel
  to?: string | null
  subject?: string | null
  message?: string | null
  attachPdf?: boolean
  /** The letter's, the PDF's and the customer page's language; without one, the organization's. */
  locale?: ClientLocale | null
  /** Tie a quote that has no deal to this one — an open deal of the same customer within `dealScope`. */
  dealId?: string | null
  dealScope?: Record<string, unknown> | null
  now?: Date
}): Promise<QuoteSendResult> {
  const now = input.now ?? new Date()
  let found = await quoteToSend(input.orgId, input.quoteId, now)
  if (!found) return { ok: false, code: "NOT_FOUND" }
  if (found.refusal) return { ok: false, code: found.refusal }
  if (input.dealId && !found.quote.dealId) {
    const offered = input.dealScope ? await dealsForQuote(input.orgId, found.quote, input.dealScope) : []
    if (!offered.some((deal) => deal.id === input.dealId)) return { ok: false, code: "DEAL_NOT_FOUND" }
    // Before the letter is written: its PDF and the customer's page name the same buyer.
    await tieQuoteToDeal(input.orgId, found.quote, input.dealId)
    found = await quoteToSend(input.orgId, input.quoteId, now)
    if (!found) return { ok: false, code: "NOT_FOUND" }
  }
  const { quote, token } = found
  const locale = input.locale ?? localeOf(quote.organization.settings)
  const words = LETTER_WORDS[locale]
  const seller = sellerOf(quote.organization).name
  const link = linkIn(quoteClientUrl(token), locale)
  const sender = await prisma.user.findFirst({ where: { id: input.userId, organizationId: input.orgId }, select: { name: true, email: true, phone: true } })
  const typed = input.message?.replace(/\r\n?/g, "\n").trim() || ""

  let recipient: string | null = null
  let whatsappUrl: string | null = null

  if (input.channel === "email") {
    const to = input.to?.trim() ?? ""
    if (!EMAIL_SHAPE.test(to) || to.length > 254) return { ok: false, code: "EMAIL_INVALID" }
    recipient = to
    const message = typed || words.message(quote.quoteNumber, null)
    const letter = { locale, message, link, seller, manager: sender?.name?.trim() || null }
    const folder = input.attachPdf ? await mkdtemp(path.join(tmpdir(), "quote-letter-")) : null
    let result: { success?: boolean; error?: string } = {}
    try {
      const attachments: { filename: string; path: string }[] = []
      if (folder) {
        const pdf = generateQuotePdf({ lang: locale, quote: { ...quote, creator: sender ?? quote.creator }, organization: quote.organization })
        const filename = `${quote.quoteNumber.replace(/[^\w.\-]/g, "_").slice(0, 50)}${quote.version > 1 ? `-v${quote.version}` : ""}.pdf`
        const file = path.join(folder, filename)
        await writeFile(file, pdf, { mode: 0o600 })
        attachments.push({ filename, path: file })
      }
      result = await sendEmail({
        to,
        subject: (input.subject?.replace(/\s+/g, " ").trim() || words.subject(quote.quoteNumber, seller)).slice(0, 200),
        html: quoteLetterHtml(letter),
        text: quoteLetterText(letter),
        ...(sender?.email ? { replyTo: sender.email } : {}),
        organizationId: input.orgId,
        sentBy: input.userId,
        ...(quote.contactId ?? quote.deal?.contactId ? { contactId: (quote.contactId ?? quote.deal?.contactId) as string } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        transactional: true,
      })
    } catch (error) {
      result = { success: false, error: error instanceof Error ? error.message : "send failed" }
    } finally {
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    }
    // Not handed to the mailer — the quote was not sent, and nothing says it was.
    if (result.success !== true) return { ok: false, code: "EMAIL_FAILED", detail: String(result.error ?? "unknown").slice(0, 200) }
  } else if (input.channel === "whatsapp") {
    const digits = whatsappDigits(input.to ?? "")
    if (!digits) return { ok: false, code: "PHONE_INVALID" }
    recipient = `+${digits}`
    // The message is the manager's own, sent from their own WhatsApp — but it is nothing without the link.
    const base = typed || words.whatsapp(quote.quoteNumber, seller, null, link)
    whatsappUrl = `https://wa.me/${digits}?text=${encodeURIComponent(base.includes(link) ? base : `${base}\n${link}`)}`
  }

  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // A draft becomes «sent»; one already on its way stays where it is and counts its silence anew.
    await tx.quote.updateMany({ where: { id: quote.id, organizationId: input.orgId, status: "draft" }, data: { status: "sent" } })
    await tx.quote.updateMany({ where: { id: quote.id, organizationId: input.orgId, status: { in: ["sent", "viewed"] } }, data: { sentAt: now, silenceRemindedAt: null } })
    await tx.quoteEvent.create({
      data: { organizationId: input.orgId, quoteId: quote.id, kind: "sent", channel: input.channel, recipient, userId: input.userId, createdAt: now },
    })
  })
  // The deal says what the customer has just been offered (src/lib/cpq/deal-from-quote.ts).
  const deal = await updateDealFromQuote({ orgId: input.orgId, userId: input.userId, quoteId: quote.id })
  // A sequence that starts when a deal's quote goes to the client (SalesSequence.autoStartOnQuote).
  if (quote.dealId) {
    await autoStartDealSequences({ organizationId: input.orgId, actorUserId: input.userId, dealId: quote.dealId, trigger: { kind: "quote" } })
  }
  logAudit(input.orgId, "send", "quote", quote.id, `${quote.quoteNumber} v${quote.version}`, {
    oldValue: { status: quote.status },
    newValue: { status: quote.status === "draft" ? "sent" : quote.status, channel: input.channel },
    userId: input.userId,
  })
  return { ok: true, link, whatsappUrl, deal }
}

// ── The manager answers the customer's question (owner 2026-12-11: «первый вариант») ────────────────────

/** The customer's questions on a quote, oldest first, each with its answer — what the customer's page shows. */
async function customerQuestions(orgId: string, quoteId: string): Promise<ClientQuoteQuestion[]> {
  const rows = await prisma.quoteEvent.findMany({
    where: { organizationId: orgId, quoteId, kind: { in: ["question", "answer"] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 100,
    select: { id: true, kind: true, body: true, personName: true, userId: true, answerToId: true, createdAt: true },
  })
  const answers = rows.filter((row: { kind: string }) => row.kind === "answer")
  const userIds = [...new Set(answers.map((row: { userId: string | null }) => row.userId).filter((id: string | null): id is string => !!id))]
  const users = userIds.length > 0 ? await prisma.user.findMany({ where: { id: { in: userIds }, organizationId: orgId }, select: { id: true, name: true } }) : []
  const nameOf = new Map(users.map((user: { id: string; name: string | null }) => [user.id, user.name?.trim() || null]))
  return rows
    .filter((row: { kind: string; body: string | null }) => row.kind === "question" && row.body)
    .map((row: { id: string; body: string | null; personName: string | null; createdAt: Date }) => {
      const reply = answers.find((other: { answerToId: string | null }) => other.answerToId === row.id) as
        | { body: string | null; userId: string | null; createdAt: Date }
        | undefined
      return {
        id: row.id,
        at: row.createdAt.toISOString(),
        name: row.personName,
        text: row.body as string,
        answer: reply?.body ? { text: reply.body, at: reply.createdAt.toISOString(), by: reply.userId ? nameOf.get(reply.userId) ?? null : null } : null,
      }
    })
}

export const QUOTE_ANSWER_MAX = 2000

export type QuoteAnswerResult =
  | { ok: true; link: string; emailedTo: string | null; emailFailed: boolean; whatsappUrl: string | null }
  | { ok: false; code: "NOT_FOUND" | "TEXT_REQUIRED" | "ALREADY_ANSWERED" }

/**
 * The manager's answer to a question the customer asked on the quote's page. It stands under the question
 * on `/q/<token>`, and the customer is told the way the quote last reached them: a letter to the address it
 * was e-mailed to, or — sent by the manager's own WhatsApp — a ready message the manager sends themself.
 * One answer to a question (a unique index); a letter the mailer refused leaves the answer on the page.
 */
export async function answerQuoteQuestion(input: {
  orgId: string
  userId: string
  quoteId: string
  questionId: string
  text: string
  locale?: ClientLocale | null
  now?: Date
}): Promise<QuoteAnswerResult> {
  const now = input.now ?? new Date()
  const text = input.text.replace(/\r\n?/g, "\n").trim()
  if (!text) return { ok: false, code: "TEXT_REQUIRED" }
  const quote = await prisma.quote.findFirst({ where: { id: input.quoteId, organizationId: input.orgId }, include: QUOTE_FOR_CLIENT })
  if (!quote) return { ok: false, code: "NOT_FOUND" }
  const question = await prisma.quoteEvent.findFirst({
    where: { id: input.questionId, organizationId: input.orgId, quoteId: quote.id, kind: "question" },
    select: { id: true, body: true },
  })
  if (!question) return { ok: false, code: "NOT_FOUND" }
  try {
    await prisma.quoteEvent.create({
      data: { organizationId: input.orgId, quoteId: quote.id, kind: "answer", answerToId: question.id, body: text.slice(0, QUOTE_ANSWER_MAX), userId: input.userId, createdAt: now },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { ok: false, code: "ALREADY_ANSWERED" }
    throw error
  }

  const locale = input.locale ?? localeOf(quote.organization.settings)
  const words = LETTER_WORDS[locale]
  const seller = sellerOf(quote.organization).name
  const token = quote.trackingToken
  const link = token ? linkIn(quoteClientUrl(token), locale) : ""
  // The way the quote last reached the customer by name: an address, or a number.
  const reached = await prisma.quoteEvent.findFirst({
    where: { organizationId: input.orgId, quoteId: quote.id, kind: "sent", channel: { in: ["email", "whatsapp"] }, recipient: { not: null } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { channel: true, recipient: true },
  })
  let emailedTo: string | null = null
  let emailFailed = false
  let whatsappUrl: string | null = null
  if (reached?.channel === "email" && reached.recipient && link) {
    const sender = await prisma.user.findFirst({ where: { id: input.userId, organizationId: input.orgId }, select: { name: true, email: true } })
    const letter = { locale, message: words.answerMessage(quote.quoteNumber, question.body ?? "", text), link, seller, manager: sender?.name?.trim() || null }
    const result = await sendEmail({
      to: reached.recipient,
      subject: words.answerSubject(quote.quoteNumber, seller).slice(0, 200),
      html: quoteLetterHtml(letter),
      text: quoteLetterText(letter),
      ...(sender?.email ? { replyTo: sender.email } : {}),
      organizationId: input.orgId,
      sentBy: input.userId,
      ...(quote.contactId ?? quote.deal?.contactId ? { contactId: (quote.contactId ?? quote.deal?.contactId) as string } : {}),
      transactional: true,
    }).catch((error: unknown) => ({ success: false, error: error instanceof Error ? error.message : "send failed" }))
    if (result?.success === true) emailedTo = reached.recipient
    else emailFailed = true
  } else if (reached?.channel === "whatsapp" && reached.recipient && link) {
    const digits = whatsappDigits(reached.recipient)
    if (digits) whatsappUrl = `https://wa.me/${digits}?text=${encodeURIComponent(words.answerWhatsapp(quote.quoteNumber, text, link))}`
  }
  logAudit(input.orgId, "update", "quote", quote.id, `${quote.quoteNumber} v${quote.version}`, {
    newValue: { answered: question.id, emailedTo, emailFailed },
    userId: input.userId,
  })
  return { ok: true, link, emailedTo, emailFailed, whatsappUrl }
}

// ── The quote card's history ──────────────────────────────────────────────────────────────────────────

export interface QuoteHistoryRow {
  id: string
  kind: string
  at: string
  channel: string | null
  recipient: string | null
  /** Our person, by name — for «sent» and for an answer the manager recorded themself. */
  userName: string | null
  personName: string | null
  personTitle: string | null
  body: string | null
  /** On an answer: the question it answers. */
  answerToId: string | null
}

export async function quoteHistory(orgId: string, quoteId: string): Promise<QuoteHistoryRow[]> {
  const events = await prisma.quoteEvent.findMany({ where: { organizationId: orgId, quoteId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 200 })
  const userIds = [...new Set(events.map((event: { userId: string | null }) => event.userId).filter((id: string | null): id is string => !!id))]
  const users = userIds.length > 0 ? await prisma.user.findMany({ where: { id: { in: userIds }, organizationId: orgId }, select: { id: true, name: true } }) : []
  const nameOf = new Map(users.map((user: { id: string; name: string | null }) => [user.id, user.name]))
  return events.map((event: { id: string; kind: string; createdAt: Date; channel: string | null; recipient: string | null; userId: string | null; personName: string | null; personTitle: string | null; body: string | null; answerToId: string | null }) => ({
    id: event.id,
    kind: event.kind,
    at: event.createdAt.toISOString(),
    channel: event.channel,
    recipient: event.recipient,
    userName: event.userId ? nameOf.get(event.userId) ?? null : null,
    personName: event.personName,
    personTitle: event.personTitle,
    body: event.body,
    answerToId: event.answerToId ?? null,
  }))
}

// ── «The customer is silent» ──────────────────────────────────────────────────────────────────────────

/**
 * Quotes sent three days ago and neither answered nor reminded about: whoever sent each is told once.
 * The quote is claimed by a compare-and-set on `silenceRemindedAt` before anybody is told, so two ticks
 * tell nobody twice; sending it again clears the mark. Runs across organizations (a timer tick).
 */
export async function runQuoteSilenceReminders(now: Date = new Date(), limit = 50): Promise<{ reminded: number }> {
  const before = new Date(now.getTime() - SILENCE_REMINDER_DAYS * 86_400_000)
  const due = await runWithRlsBypass(() =>
    prisma.quote.findMany({
      where: { status: { in: ["sent", "viewed"] }, sentAt: { lte: before }, silenceRemindedAt: null },
      orderBy: { sentAt: "asc" },
      take: limit,
      select: { id: true, organizationId: true, quoteNumber: true, createdBy: true, organization: { select: { settings: true } } },
    }),
  )
  let reminded = 0
  for (const quote of due) {
    try {
      const told = await runWithTenant(quote.organizationId, async () => {
        const claimed = await prisma.quote.updateMany({
          where: { id: quote.id, organizationId: quote.organizationId, status: { in: ["sent", "viewed"] }, silenceRemindedAt: null },
          data: { silenceRemindedAt: now },
        })
        if (claimed.count === 0) return false
        // Only a quote that was really sent to somebody has a sender to remind; one marked «sent» by hand
        // reminds its author.
        const sender = await senderOf(quote)
        if (!sender) return false
        const locale = localeOf(quote.organization.settings)
        await prisma.quoteEvent.create({ data: { organizationId: quote.organizationId, quoteId: quote.id, kind: "reminder", createdAt: now } })
        await tellSender({
          organizationId: quote.organizationId,
          quoteId: quote.id,
          userId: sender.id,
          kind: "quote.silent",
          type: "warning",
          title: NOTICE[locale].silent(quote.quoteNumber),
          message: NOTICE[locale].silentBody(SILENCE_REMINDER_DAYS),
        })
        return true
      })
      if (told) reminded += 1
    } catch (error) {
      console.error("[quote-silence] reminder failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return { reminded }
}
