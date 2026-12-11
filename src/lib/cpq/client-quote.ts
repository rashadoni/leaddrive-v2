/**
 * A quote as its customer sees it (owner 2026-12-06, mock «КП клиенту по ссылке» — «Давай»).
 *
 * The quote goes to the customer as a link, `/q/<trackingToken>`: a page without a login where they read
 * the offer in its blocks, download the PDF, ask the manager a question and answer with one button —
 * «Согласен» (who confirms: a name, a position) or «Нам не подходит» (why, if they care to say).
 *
 * Pure: what the page is told, in which state the quote stands for its customer, and whether an answer
 * may be taken — one rule for the public routes, the page and the tests. The server part (reading by
 * token, writing the answer, the letters) is `client-link.ts`.
 *
 * What the customer is never told: the refusal's reason on record, internal ids, other versions' prices,
 * the deal, who else opened the page.
 */
import { blockOf, optionalLineFigures, quoteBlocks, type BlockFigures } from "@/lib/cpq/blocks"
import { quoteBuyerName } from "@/lib/cpq/quote-customer"

export type ClientLocale = "az" | "ru" | "en"
export const CLIENT_LOCALES: readonly ClientLocale[] = ["az", "ru", "en"]

/**
 * open — may be answered; accepted / rejected — answered already; expired — past its last day (or marked
 * so); superseded — a newer version of the same offer exists; unsent — a draft nobody has sent: the link
 * opens nothing.
 */
export type ClientQuoteState = "open" | "accepted" | "rejected" | "expired" | "superseded" | "unsent"

export const QUOTE_TOKEN_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const quoteClientPath = (token: string) => `/q/${token}`

/** «2026-12-20» in the given zone — the calendar day a moment falls on there. */
export function dayIn(moment: Date, timeZone: string | null | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(moment)
  } catch {
    return moment.toISOString().slice(0, 10)
  }
}

/** The quote's last day as the manager picked it: the date field stores that day's midnight UTC. */
export function lastDayOf(validUntil: Date | string | null | undefined): string | null {
  if (!validUntil) return null
  const date = typeof validUntil === "string" ? new Date(validUntil) : validUntil
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10)
}

/** Whole days from today to the last day, the last day itself being 0; negative — it has passed. */
export function daysLeft(lastDay: string | null, today: string): number | null {
  if (!lastDay) return null
  return Math.round((Date.parse(`${lastDay}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
}

/** The quote is good through its last day, in the organization's own zone. */
export function clientQuoteState(input: { status: string; validUntil: Date | string | null; newerVersionExists: boolean; today: string }): ClientQuoteState {
  if (input.status === "draft") return "unsent"
  if (input.status === "accepted") return "accepted"
  if (input.status === "rejected") return "rejected"
  if (input.status === "expired") return "expired"
  if (input.newerVersionExists) return "superseded"
  const left = daysLeft(lastDayOf(input.validUntil), input.today)
  if (left !== null && left < 0) return "expired"
  return "open"
}

export interface ClientQuoteLine {
  name: string
  description: string | null
  quantity: number
  unit: string | null
  unitPrice: number
  total: number
  /** An option under the optional block's discount: what it cost before it. `total` is the offered price. */
  fullTotal: number | null
  /** The line carries a discount — its own or its block's: `total` is less than quantity × price. */
  discounted: boolean
  /** The price depends on the quantity and a step past the first was reached: «from 10 — 49 instead of 59». */
  step: { from: number; price: number; firstPrice: number } | null
  /** «By agreement»: no price is written. */
  onRequest: boolean
}

export interface ClientQuoteBlock {
  key: "month" | "year" | "once"
  lines: ClientQuoteLine[]
  gross: number
  discount: number
  discountPct: number | null
  net: number
  vat: number
  total: number
}

/** A question the customer asked on the page, and the manager's answer once there is one (2026-12-11). */
export interface ClientQuoteQuestion {
  id: string
  at: string
  name: string | null
  text: string
  answer: { text: string; at: string; by: string | null } | null
}

export interface ClientQuoteView {
  state: ClientQuoteState
  locale: ClientLocale
  number: string
  version: number
  /** Who the offer is for, as the quote names them. */
  customer: string | null
  currency: string
  sentAt: string | null
  /** «2026-12-20», and how many days are left (0 — today is the last day); null — no last day. */
  lastDay: string | null
  daysLeft: number | null
  note: string | null
  blocks: ClientQuoteBlock[]
  optional: ClientQuoteLine[]
  /** The optional block's discount, percent — only when it lowered some option's price. */
  optionalDiscountPct: number | null
  vatPct: number
  termMonths: number | null
  countedMonths: number
  trialDays: number | null
  hasRecurring: boolean
  /** The value over the counted months, VAT included. */
  total: number
  /** The seller chose to show `total` to the customer; off by default (owner 2026-12-11). */
  showTotal: boolean
  seller: { name: string; voen: string | null; address: string | null; phone: string | null; email: string | null }
  manager: { name: string; email: string | null; phone: string | null } | null
  /** Who answered and when — on an accepted or a refused quote. */
  answer: { name: string | null; title: string | null; at: string } | null
  /** The customer's questions, oldest first, each with the manager's answer when given. */
  questions: ClientQuoteQuestion[]
}

type NumIn = number | string | { toString(): string } | null | undefined
const num = (value: NumIn): number => {
  if (value === null || value === undefined) return 0
  const parsed = typeof value === "number" ? value : Number(value.toString())
  return Number.isFinite(parsed) ? parsed : 0
}
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)

export interface ClientQuoteSourceLine {
  productName: string
  description: string | null
  quantity: NumIn
  unitPrice: NumIn
  lineTotal: NumIn
  unit?: string | null
  billingPeriod?: string | null
  optional?: boolean | null
  priceOnRequest?: boolean | null
  priceTiers?: unknown
}

/** The step of a stepped price the quantity reached, when it is past the first. */
function reachedStep(priceTiers: unknown, quantity: number): ClientQuoteLine["step"] {
  if (!Array.isArray(priceTiers)) return null
  const steps = priceTiers
    .map((tier) => (tier && typeof tier === "object" ? { from: num((tier as { from?: NumIn }).from), price: num((tier as { price?: NumIn }).price) } : null))
    .filter((tier): tier is { from: number; price: number } => tier !== null && tier.from >= 1)
    .sort((a, b) => a.from - b.from)
  if (steps.length < 2) return null
  const reached = [...steps].reverse().find((tier) => tier.from <= quantity)
  if (!reached || reached.from === steps[0].from || reached.price === steps[0].price) return null
  return { from: reached.from, price: reached.price, firstPrice: steps[0].price }
}

/** `optionalPct` — the optional block's discount, for a line that stands in that block. */
function lineOf(line: ClientQuoteSourceLine, optionalPct = 0): ClientQuoteLine {
  const quantity = num(line.quantity)
  const unitPrice = num(line.unitPrice)
  const onRequest = line.priceOnRequest === true
  const offered = optionalLineFigures(line.lineTotal ?? 0, onRequest ? 0 : optionalPct)
  const total = offered.discount > 0 ? offered.net : num(line.lineTotal)
  return {
    name: line.productName,
    description: text(line.description),
    quantity,
    unit: text(line.unit),
    unitPrice,
    total,
    fullTotal: offered.discount > 0 ? offered.gross : null,
    discounted: !onRequest && Math.round(quantity * unitPrice * 100) > Math.round(total * 100),
    step: onRequest ? null : reachedStep(line.priceTiers, quantity),
    onRequest,
  }
}

/** «Наши реквизиты» (settings.invoice) — the fields the quote's PDF prints for the seller. */
export function sellerOf(organization: { name: string; settings?: unknown }): ClientQuoteView["seller"] {
  const settings = organization.settings && typeof organization.settings === "object" && !Array.isArray(organization.settings) ? (organization.settings as Record<string, unknown>) : {}
  const invoice = settings.invoice && typeof settings.invoice === "object" && !Array.isArray(settings.invoice) ? (settings.invoice as Record<string, unknown>) : {}
  return {
    name: text(invoice.companyName) ?? organization.name,
    voen: text(invoice.companyVoen),
    address: text(invoice.companyAddress),
    phone: text(invoice.companyPhone),
    email: text(invoice.companyEmail),
  }
}

export function buildClientQuoteView(input: {
  state: ClientQuoteState
  locale: ClientLocale
  today: string
  quote: {
    quoteNumber: string
    version: number
    currency: string
    customerName: string | null
    validUntil: Date | string | null
    sentAt: Date | string | null
    notes: string | null
    discountAmount: NumIn
    discountPct: NumIn
    monthlyDiscountPct?: NumIn
    yearlyDiscountPct?: NumIn
    optionalDiscountPct?: NumIn
    vatPct?: NumIn
    termMonths?: number | null
    trialDays?: number | null
    showTermTotal?: boolean | null
    lineItems: readonly ClientQuoteSourceLine[]
    deal?: { company?: { name: string | null } | null } | null
    company?: { name: string | null } | null
    contact?: { fullName: string | null } | null
  }
  organization: { name: string; settings?: unknown }
  manager: { name: string | null; email: string | null; phone: string | null } | null
  answer: ClientQuoteView["answer"]
  questions?: ClientQuoteQuestion[]
}): ClientQuoteView {
  const { quote } = input
  const figures = quoteBlocks({
    lines: quote.lineItems.map((line) => ({ billingPeriod: line.billingPeriod, optional: line.optional, priceOnRequest: line.priceOnRequest, lineTotal: line.lineTotal ?? 0 })),
    discounts: {
      once: { amount: quote.discountAmount, pct: quote.discountPct },
      month: { pct: quote.monthlyDiscountPct },
      year: { pct: quote.yearlyDiscountPct },
      optional: { pct: quote.optionalDiscountPct },
    },
    vatPct: quote.vatPct,
    termMonths: quote.termMonths,
  })
  const optional = quote.lineItems
    .filter((line) => blockOf({ billingPeriod: line.billingPeriod, optional: line.optional, priceOnRequest: line.priceOnRequest }) === "optional")
    .map((line) => lineOf(line, figures.optionalDiscountPct))
  const block = (key: "month" | "year" | "once", of: BlockFigures): ClientQuoteBlock => ({
    key,
    lines: quote.lineItems.filter((line) => blockOf({ billingPeriod: line.billingPeriod, optional: line.optional, priceOnRequest: line.priceOnRequest }) === key).map((line) => lineOf(line)),
    gross: of.gross,
    discount: of.discount,
    discountPct: of.discountPct,
    net: of.net,
    vat: of.vat,
    total: of.total,
  })
  const lastDay = lastDayOf(quote.validUntil)
  const sentAt = quote.sentAt ? new Date(quote.sentAt).toISOString() : null
  const managerName = text(input.manager?.name)
  return {
    state: input.state,
    locale: input.locale,
    number: quote.quoteNumber,
    version: quote.version,
    customer: quoteBuyerName(quote),
    currency: quote.currency,
    sentAt,
    lastDay,
    daysLeft: daysLeft(lastDay, input.today),
    note: text(quote.notes),
    blocks: ([["month", figures.month], ["year", figures.year], ["once", figures.once]] as const).map(([key, of]) => block(key, of)).filter((item) => item.lines.length > 0),
    optional,
    optionalDiscountPct: optional.some((line) => line.fullTotal !== null) ? figures.optionalDiscountPct : null,
    vatPct: figures.vatPct,
    termMonths: figures.termMonths,
    countedMonths: figures.countedMonths,
    trialDays: typeof quote.trialDays === "number" && quote.trialDays > 0 ? quote.trialDays : null,
    hasRecurring: figures.hasRecurring,
    total: figures.contractValue,
    showTotal: quote.showTermTotal === true,
    seller: sellerOf(input.organization),
    manager: managerName ? { name: managerName, email: text(input.manager?.email), phone: text(input.manager?.phone) } : null,
    answer: input.answer,
    questions: input.questions ?? [],
  }
}

// ── The customer's answer ─────────────────────────────────────────────────────────────────────────────

export const ANSWER_NAME_MAX = 120
export const ANSWER_TEXT_MAX = 2000
/** Questions one quote takes in a day: the page is public, the manager's bell is not a chat. */
export const QUESTIONS_PER_DAY = 5

export type ClientAnswer =
  | { action: "accept"; name: string; title: string | null }
  | { action: "reject"; reason: string | null; name: string | null }
  | { action: "question"; text: string; name: string | null }

export type ClientAnswerProblem = "ACTION" | "NAME_REQUIRED" | "NAME_LONG" | "TEXT_REQUIRED" | "TEXT_LONG"

const clean = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "")
const cleanText = (value: unknown): string => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim() : "")

/** What the page sent, as an answer — or what is wrong with it. */
export function readClientAnswer(body: unknown): { ok: true; answer: ClientAnswer } | { ok: false; problem: ClientAnswerProblem } {
  const record = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  const name = clean(record.name)
  const title = clean(record.title)
  if (name.length > ANSWER_NAME_MAX || title.length > ANSWER_NAME_MAX) return { ok: false, problem: "NAME_LONG" }
  if (record.action === "accept") {
    // A «yes» is somebody's: two letters at least, and not only punctuation or digits.
    if (name.length < 2 || !/\p{L}/u.test(name)) return { ok: false, problem: "NAME_REQUIRED" }
    return { ok: true, answer: { action: "accept", name, title: title || null } }
  }
  if (record.action === "reject") {
    const reason = cleanText(record.text)
    if (reason.length > ANSWER_TEXT_MAX) return { ok: false, problem: "TEXT_LONG" }
    return { ok: true, answer: { action: "reject", reason: reason || null, name: name || null } }
  }
  if (record.action === "question") {
    const question = cleanText(record.text)
    if (question.length < 3) return { ok: false, problem: "TEXT_REQUIRED" }
    if (question.length > ANSWER_TEXT_MAX) return { ok: false, problem: "TEXT_LONG" }
    return { ok: true, answer: { action: "question", text: question, name: name || null } }
  }
  return { ok: false, problem: "ACTION" }
}

// ── Sending ───────────────────────────────────────────────────────────────────────────────────────────

export type QuoteSendChannel = "email" | "whatsapp" | "link"
export const QUOTE_SEND_CHANNELS: readonly QuoteSendChannel[] = ["email", "whatsapp", "link"]

/** The quote may go to the customer while it is a draft or already on its way; an answered one may not. */
export type QuoteSendRefusal = "QUOTE_ANSWERED" | "QUOTE_EXPIRED" | "QUOTE_EMPTY" | "QUOTE_SUPERSEDED"

export function quoteSendRefusal(input: { status: string; validUntil: Date | string | null; lineCount: number; newerVersionExists: boolean; today: string }): QuoteSendRefusal | null {
  if (input.status === "accepted" || input.status === "rejected") return "QUOTE_ANSWERED"
  if (input.status === "expired") return "QUOTE_EXPIRED"
  if (input.newerVersionExists) return "QUOTE_SUPERSEDED"
  if (input.lineCount === 0) return "QUOTE_EMPTY"
  const left = daysLeft(lastDayOf(input.validUntil), input.today)
  if (left !== null && left < 0) return "QUOTE_EXPIRED"
  return null
}

/** The words of the letter and of the WhatsApp message, in the language the organization writes to customers. */
export const LETTER_WORDS: Record<ClientLocale, {
  subject: (number: string, seller: string) => string
  message: (number: string, person: string | null) => string
  whatsapp: (number: string, seller: string, person: string | null, link: string) => string
  button: string
  fallback: string
  /** The letter that carries the manager's answer to the customer's question (2026-12-11). */
  answerSubject: (number: string, seller: string) => string
  answerMessage: (number: string, question: string, answer: string) => string
  answerWhatsapp: (number: string, answer: string, link: string) => string
}> = {
  az: {
    subject: (number, seller) => `${seller} — ${number} nömrəli kommersiya təklifi`,
    message: (number, person) => `Salam${person ? `, ${person}` : ""}! ${number} nömrəli kommersiya təklifimizi göndərirəm. Aşağıdakı düymə ilə açın — elə oradaca razılaşa və ya sual verə bilərsiniz.`,
    whatsapp: (number, seller, person, link) => `Salam${person ? `, ${person}` : ""}! ${seller} şirkətindən ${number} nömrəli kommersiya təklifi: ${link}`,
    button: "Təklifi aç",
    fallback: "Düymə açılmırsa, bu keçidi brauzerə köçürün:",
    answerSubject: (number, seller) => `${seller} — ${number} təklifi üzrə sualınıza cavab`,
    answerMessage: (number, question, answer) => `Salam! ${number} nömrəli təklif üzrə sualınıza cavab.\n\nSualınız: «${question}»\n\n${answer}`,
    answerWhatsapp: (number, answer, link) => `${number} təklifi üzrə sualınıza cavab: ${answer}\n${link}`,
  },
  ru: {
    subject: (number, seller) => `Коммерческое предложение ${number} от ${seller}`,
    message: (number, person) => `Здравствуйте${person ? `, ${person}` : ""}! Отправляю коммерческое предложение ${number}. Откройте его по кнопке ниже — там же можно согласиться или задать вопрос.`,
    whatsapp: (number, seller, person, link) => `Здравствуйте${person ? `, ${person}` : ""}! Коммерческое предложение ${number} от ${seller}: ${link}`,
    button: "Открыть предложение",
    fallback: "Если кнопка не открывается, скопируйте эту ссылку в браузер:",
    answerSubject: (number, seller) => `${seller} — ответ на ваш вопрос по КП ${number}`,
    answerMessage: (number, question, answer) => `Здравствуйте! Ответ на ваш вопрос по коммерческому предложению ${number}.\n\nВаш вопрос: «${question}»\n\n${answer}`,
    answerWhatsapp: (number, answer, link) => `Ответ на ваш вопрос по КП ${number}: ${answer}\n${link}`,
  },
  en: {
    subject: (number, seller) => `Quote ${number} from ${seller}`,
    message: (number, person) => `Hello${person ? `, ${person}` : ""}! Here is our quote ${number}. Open it with the button below — you can accept it or ask a question right there.`,
    whatsapp: (number, seller, person, link) => `Hello${person ? `, ${person}` : ""}! Quote ${number} from ${seller}: ${link}`,
    button: "Open the quote",
    fallback: "If the button does not open, copy this link into your browser:",
    answerSubject: (number, seller) => `${seller} — the answer to your question about quote ${number}`,
    answerMessage: (number, question, answer) => `Hello! Here is the answer to your question about quote ${number}.\n\nYour question: «${question}»\n\n${answer}`,
    answerWhatsapp: (number, answer, link) => `The answer to your question about quote ${number}: ${answer}\n${link}`,
  },
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

/** The letter: the manager's own words as text, the button, the link in full under it, the seller's name. */
export function quoteLetterHtml(input: { locale: ClientLocale; message: string; link: string; seller: string; manager: string | null }): string {
  const words = LETTER_WORDS[input.locale]
  const link = escapeHtml(input.link)
  return [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1A2332">`,
    `<p style="margin:0 0 20px">${escapeHtml(input.message).replace(/\n/g, "<br>")}</p>`,
    `<p style="margin:0 0 20px"><a href="${link}" style="display:inline-block;padding:12px 22px;border-radius:10px;background:#C2410C;color:#ffffff;font-weight:bold;text-decoration:none">${escapeHtml(words.button)}</a></p>`,
    `<p style="margin:0 0 20px;font-size:13px;color:#5F6B7A">${escapeHtml(words.fallback)}<br><a href="${link}" style="color:#C2410C">${link}</a></p>`,
    `<p style="margin:0;font-size:14px">${[input.manager, input.seller].filter(Boolean).map((part) => escapeHtml(part!)).join("<br>")}</p>`,
    `</div>`,
  ].join("")
}

export function quoteLetterText(input: { locale: ClientLocale; message: string; link: string; seller: string; manager: string | null }): string {
  return [input.message, "", `${LETTER_WORDS[input.locale].button}: ${input.link}`, "", [input.manager, input.seller].filter(Boolean).join("\n")].join("\n")
}

/**
 * A phone as wa.me takes it: digits only, with the country code, 8 to 15 of them. A local «050 123 45 67»
 * is not a number WhatsApp can open from another country's phone — it is refused, and the screen asks
 * for the country code.
 */
export function whatsappDigits(phone: string): string | null {
  const digits = phone.replace(/\D/g, "").replace(/^00/, "")
  return digits.length >= 8 && digits.length <= 15 && !digits.startsWith("0") ? digits : null
}

export const SILENCE_REMINDER_DAYS = 3
