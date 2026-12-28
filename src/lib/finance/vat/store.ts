/**
 * Finance → «ƏDV» in the database: collecting a company's months, what a person answers, and marking a month as sent.
 * Every figure comes from `vatMonths` (chain.ts); nothing here adds VAT up. Nothing is sent to e-Taxes: the declaration is
 * sent there by a person, and «sent» here only says that it was.
 *
 * Money from customers comes from the payments of CRM invoices and from the lines of the bank statement that are not
 * a recorded payment — nor one still unanswered in which the bank names a payment already written down by hand: «Bank»
 * and the panel read it as that payment (bank-statement/store.ts `uncheckedMoves`), and until 2026-12-28 this tab asked
 * about it and counted the same money twice. The same sum alone is not enough here: a sale passed over in silence is VAT
 * not declared, so such a line is still asked about. In Azerbaijan a company pays the price to the bank account and the VAT to the deposit account, so
 * money that came through the bank from a company is read as without VAT, money recorded by hand as the whole sum; a
 * person can say otherwise for any receipt.
 */
import { Prisma } from "@prisma/client"
import { featureFlagsToArray } from "@/lib/modules"
import { logAudit, prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { uncheckedMoves } from "@/lib/finance/bank-statement/store"
import type { VatUnsupported } from "@/lib/finance/vat-declaration"
import {
  dueDay, lastDay, monthOf, vatMonths,
  type DeclaredMonth, type InvoiceRow, type InvoiceState, type MonthResult, type PaymentRow, type ReceiptRow,
} from "./chain"
import { VAT_FEATURE, type ReceiptAnswer, type VatQuestion, type VatSaid, type VatView } from "./types"

export type VatRefusal =
  | "VAT_OFF" | "NO_PROFILE" | "COMPANY_UNKNOWN" | "INVOICE_NOT_FOUND" | "LINE_NOT_FOUND" | "PAYMENT_NOT_FOUND" | "RECEIPT_NOT_FOUND"
  | "PAID_OVER_INVOICE" | "DAY_AHEAD" | "MONTH_NOT_OVER" | "MONTH_NOT_READY" | "EARLIER_MONTH_OPEN" | "ALREADY_SENT" | "LATER_MONTH_SENT"
  | "NOT_SENT" | "MONTHS_SENT" | "LINE_TAKEN"

export class VatError extends Error {
  constructor(readonly code: VatRefusal, readonly details: Record<string, unknown> = {}) { super(code) }
}

const cents = (value: Prisma.Decimal | number | string): number =>
  new Prisma.Decimal(value).times(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber()
const decimal = (qepik: number) => new Prisma.Decimal(qepik).div(100)
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`)

const VOID = new Set(["cancelled", "canceled", "cancelledBySystem", "rejected", "deleted", "deactivated", "taxInvoiceCancelled"])
const ACCEPTED = new Set(["approved", "approvedBySystem", "acceptedBySystem", "cancelationRefused", "correctionRefused", "cancelRequested",
  "updateRequested", "taxInvoiceSent", "taxInvoiceCreatedBySystem"])
/** How a bank transfer says it is VAT. */
const SAYS_VAT = /(^|[^\p{L}])(ədv|edv|ə\.?\s?d\.?\s?v|ндс|vat)([^\p{L}]|$)/iu

export async function vatEnabled(orgId: string): Promise<boolean> {
  const org = await runWithRlsBypass(() => prisma.organization.findUnique({ where: { id: orgId }, select: { features: true } }))
  return featureFlagsToArray(org?.features).includes(VAT_FEATURE)
}

type Line = Record<string, string | null>
type ReceiptMeta = { answer: ReceiptAnswer | null; mode: "net" | "gross"; source: "invoice" | "bank"; label: string }

async function profileOf(orgId: string, ownVoen: string | null) {
  const profiles = await prisma.vatProfile.findMany({ where: { organizationId: orgId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })
  const profile = ownVoen ? profiles.find((row: { ownVoen: string }) => row.ownVoen === ownVoen) : profiles[0]
  return { profile: profile ?? null, first: profiles[0] ?? null }
}

async function clock(orgId: string, now: Date) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const zone = organizationTimezone(org?.settings) ?? "Asia/Baku"
  const seen = new Map<number, string>()
  return (at: Date = now) => {
    const key = at.getTime()
    if (!seen.has(key)) seen.set(key, zoneDay(at, zone).day)
    return seen.get(key)!
  }
}

/** Everything the months are worked out from, for one company of the organization. */
async function collect(orgId: string, profile: { ownVoen: string; startMonth: string; openingDebt: Prisma.Decimal }, isFirst: boolean, dayOf: (at?: Date) => string, upTo: string) {
  const { ownVoen, startMonth } = profile
  const since = dateOf(`${startMonth}-01`)
  const until = dateOf(lastDay(upTo))
  const day = (at: Date) => at.toISOString().slice(0, 10)

  const [invoiceRows, paymentRows, answers, sent, bankLines, crmPayments, unchecked] = await Promise.all([
    prisma.eQaimeInvoice.findMany({
      where: { organizationId: orgId, ownVoen },
      select: { id: true, serialNumber: true, direction: true, kind: true, status: true, issuedAt: true, counterpartyVoen: true, counterpartyName: true, vatAmount: true, items: true, sourceSerials: true },
      orderBy: [{ issuedAt: "asc" }, { serialNumber: "asc" }],
    }),
    prisma.vatPayment.findMany({ where: { organizationId: orgId, ownVoen }, orderBy: [{ paidOn: "asc" }, { createdAt: "asc" }] }),
    prisma.vatAnswer.findMany({ where: { organizationId: orgId, ownVoen } }),
    prisma.vatMonthSent.findMany({ where: { organizationId: orgId, ownVoen }, orderBy: { month: "asc" } }),
    // The statement and the invoices do not say which of several companies they are of: they belong to the first one kept here.
    isFirst ? prisma.bankStatementLine.findMany({
      where: { organizationId: orgId, bookedAt: { gte: since, lte: until }, invoicePaymentId: null },
      select: { id: true, direction: true, bookedAt: true, amount: true, currency: true, counterpartyName: true, counterpartyTaxId: true, purpose: true, status: true, category: true, vatPayment: { select: { id: true } }, parts: { select: { amount: true, category: true } } },
      orderBy: [{ bookedAt: "asc" }, { id: "asc" }],
    }) : [],
    prisma.invoicePayment.findMany({
      where: {
        organizationId: orgId,
        invoice: {
          payments: { some: { paymentDate: { gte: new Date(since.getTime() - 86_400_000), lt: new Date(until.getTime() + 2 * 86_400_000) } } },
          ...(isFirst ? { OR: [{ sellerVoen: null }, { sellerVoen: "" }, { sellerVoen: ownVoen }] } : { sellerVoen: ownVoen }),
        },
      },
      select: {
        id: true, amount: true, currency: true, paymentDate: true, invoiceId: true, bankLine: { select: { id: true } }, bankPart: { select: { id: true } },
        invoice: { select: { invoiceNumber: true, totalAmount: true, taxAmount: true, issueDate: true, voen: true, company: { select: { name: true, voen: true } }, contact: { select: { fullName: true } } } },
      },
      orderBy: [{ paymentDate: "asc" }, { createdAt: "asc" }],
    }),
    isFirst ? uncheckedMoves(orgId, { gte: since, lte: until }) : [],
  ])
  /** Lines that bring nothing of their own: a payment counted below, or money moved between the company's own places. */
  const counted = new Set<string>()
  /** Payments written by hand that the bank confirms: they came the way the bank's money comes. */
  const byBank = new Set<string>()
  for (const move of unchecked) {
    if (!move.line || move.direction !== "in") continue
    if (move.books?.transfer) counted.add(move.line.id)
    else if (move.recorded?.kind === "invoicePayment" && move.named) { counted.add(move.line.id); byBank.add(move.recorded.id) }
  }

  type AnswerRow = { refType: string; refId: string; month: string; answer: string }
  const answerOf = new Map((answers as AnswerRow[]).filter((a) => !a.month).map((a) => [`${a.refType}:${a.refId}`, a.answer]))

  const invoices: InvoiceRow[] = (invoiceRows as {
    id: string; serialNumber: string; direction: string; kind: string | null; status: string; issuedAt: Date
    counterpartyVoen: string | null; counterpartyName: string; vatAmount: Prisma.Decimal; items: unknown; sourceSerials: string[]
  }[]).map((row) => {
    const lines = Array.isArray(row.items) ? (row.items as Line[]) : []
    const add = (of: (line: Line) => string | null | undefined, when: (line: Line) => boolean = () => true) =>
      cents(lines.filter(when).reduce((total, line) => total.plus(of(line) || 0), new Prisma.Decimal(0)))
    const isGoods = (line: Line) => (line.productType ? line.productType === "good" : !/xidm[əe]t|услуг|service/i.test(`${line.unit ?? ""}`))
    const said = answerOf.get(`invoice:${row.id}`)
    const state: InvoiceState = VOID.has(row.status) ? "void" : ACCEPTED.has(row.status) || said === "accepted" ? "accepted" : "awaiting"
    return {
      id: row.id, serial: row.serialNumber, direction: row.direction as "inbox" | "outbox", kind: row.kind, state, day: dayOf(row.issuedAt),
      party: row.counterpartyVoen || row.counterpartyName.trim().toLowerCase(), name: row.counterpartyName,
      net18: add((l) => l.vat18), vat: cents(row.vatAmount), goods18: add((l) => l.vat18, isGoods), net0: add((l) => l.vat0),
      netExempt: add((l) => l.vatFree) + add((l) => l.exempt), sources: row.sourceSerials,
    }
  })
  const partyByName = new Map(invoices.map((i) => [i.name.trim().toLowerCase(), i.party]))
  const partyOf = (voen: string | null | undefined, name: string) => voen?.trim() || partyByName.get(name.trim().toLowerCase()) || name.trim().toLowerCase() || null
  /** A customer we wrote an e-qaimə to before the first month: their money may be for that sale. */
  const oldParties = new Set(invoices.filter((i) => i.direction === "outbox" && i.state !== "void" && monthOf(i.day) < startMonth).map((i) => i.party))

  const payments: (PaymentRow & { byHand: boolean; name?: string; taxId?: string | null })[] = (paymentRows as { id: string; invoiceId: string | null; paidOn: Date; amount: Prisma.Decimal }[])
    .map((row) => ({ id: row.id, invoiceId: row.invoiceId, day: day(row.paidOn), vat: cents(row.amount), byHand: true }))
  const receipts: ReceiptRow[] = []
  const said: VatSaid[] = []
  const meta = new Map<string, ReceiptMeta>()

  for (const line of bankLines as {
    id: string; direction: string; bookedAt: Date; amount: Prisma.Decimal; currency: string; counterpartyName: string | null
    counterpartyTaxId: string | null; purpose: string | null; status: string; category: string | null; vatPayment: { id: string } | null; parts: { amount: Prisma.Decimal; category: string | null }[]
  }[]) {
    const answer = answerOf.get(`bank_line:${line.id}`)
    const name = line.counterpartyName ?? ""
    if (line.direction === "out") {
      if (answer === "not_vat") said.push({ id: `bank:${line.id}`, day: day(line.bookedAt), name, amount: cents(line.amount), answer })
      if (line.vatPayment || answer === "not_vat" || line.currency !== "AZN" || !SAYS_VAT.test(line.purpose ?? "")) continue
      payments.push({ id: `bank:${line.id}`, invoiceId: null, day: day(line.bookedAt), vat: cents(line.amount), label: line.purpose ?? "", byHand: false, name, taxId: line.counterpartyTaxId })
      continue
    }
    // A person's own word about the line stands.
    if (!answer && counted.has(line.id)) continue
    if (answer === "not_sale") said.push({ id: `bank:${line.id}`, day: day(line.bookedAt), name, amount: cents(line.amount), answer })
    if (answer === "not_sale" || line.status === "ignored" || line.category === "transfer" || line.category === "refund") {
      if (answer !== "sale_net" && answer !== "sale_gross") continue
    }
    // Of one transfer for several invoices their payments are counted below, and what is to be given back is no sale.
    const amount = cents(line.amount) - line.parts.filter((part) => !part.category || part.category === "surplus").reduce((sum, part) => sum + cents(part.amount), 0)
    if (amount <= 0) continue
    const party = partyOf(line.counterpartyTaxId, name)
    const mode = answer === "sale_net" ? "net" : answer === "sale_gross" ? "gross" : line.counterpartyTaxId ? "net" : "gross"
    const sale = answer === "sale_net" || answer === "sale_gross"
    receipts.push({
      id: `bank:${line.id}`, day: day(line.bookedAt), party, name, amount, old: !!party && oldParties.has(party), foreign: line.currency !== "AZN",
      net: !sale ? null : mode === "net" ? amount : Math.round((amount * 100) / 118),
    })
    meta.set(`bank:${line.id}`, { answer: (answer as ReceiptAnswer) ?? null, mode, source: "bank", label: line.purpose ?? "" })
  }

  const taken = new Map<string, { net: number; paid: number }>()
  for (const row of crmPayments as {
    id: string; amount: Prisma.Decimal; currency: string; paymentDate: Date; invoiceId: string; bankLine: { id: string } | null; bankPart: { id: string } | null
    invoice: { invoiceNumber: string; totalAmount: Prisma.Decimal; taxAmount: Prisma.Decimal; issueDate: Date; voen: string | null; company: { name: string; voen: string | null } | null; contact: { fullName: string } | null }
  }[]) {
    const { invoice } = row
    const total = cents(invoice.totalAmount)
    const vat = cents(invoice.taxAmount)
    const amount = cents(row.amount)
    const voen = invoice.company?.voen || invoice.voen
    const name = invoice.company?.name ?? invoice.contact?.fullName ?? ""
    const answer = answerOf.get(`invoice_payment:${row.id}`) as ReceiptAnswer | undefined
    const on = dayOf(row.paymentDate)
    if (answer === "not_sale") { said.push({ id: `pay:${row.id}`, day: on, name, amount, answer }); continue }
    const mode = answer === "sale_net" ? "net" : answer === "sale_gross" ? "gross" : (row.bankLine || row.bankPart || byBank.has(row.id)) && voen ? "net" : "gross"
    const done = taken.get(row.invoiceId) ?? { net: 0, paid: 0 }
    let net: number | null
    if (vat > 0 && total > 0) {
      // Never more than the invoice's own price: the VAT paid separately and recorded as well adds nothing.
      const left = Math.max(0, total - vat - done.net)
      net = done.paid + amount >= total ? left : Math.min(left, mode === "net" ? amount : Math.round((amount * (total - vat)) / total))
      taken.set(row.invoiceId, { net: done.net + net, paid: done.paid + amount })
    } else net = answer ? (mode === "net" ? amount : Math.round((amount * 100) / 118)) : null
    if (monthOf(on) < startMonth || monthOf(on) > upTo) continue
    const party = partyOf(voen, name)
    receipts.push({
      id: `pay:${row.id}`, day: on, party, name, amount, net, foreign: row.currency !== "AZN",
      old: monthOf(dayOf(invoice.issueDate)) < startMonth || (!!party && oldParties.has(party)),
    })
    meta.set(`pay:${row.id}`, { answer: answer ?? null, mode, source: "invoice", label: invoice.invoiceNumber })
  }

  const later: Record<string, string[]> = {}
  const special: Record<string, VatUnsupported[]> = {}
  for (const a of answers as AnswerRow[]) {
    if (a.refType === "month") special[a.refId] = a.answer === "none" ? [] : (a.answer.split(",") as VatUnsupported[])
    else if (a.month && a.answer === "later") (later[a.month] ??= []).push(a.refId)
  }
  const declared: Record<string, DeclaredMonth> = {}
  for (const row of sent as { month: string; declared: unknown }[]) declared[row.month] = row.declared as DeclaredMonth

  return {
    months: vatMonths({ start: startMonth, openingDebt: cents(profile.openingDebt), invoices, payments, receipts: receipts.sort((a, b) => a.day.localeCompare(b.day)), later, special, declared }, upTo),
    invoices, payments, meta, said, answers: answers as AnswerRow[],
    sent: sent as { month: string; declared: DeclaredMonth; registrationNo: string | null; corrections: number; sentAt: Date }[],
  }
}

type Collected = Awaited<ReturnType<typeof collect>>

/** Which invoice a payment without a number is most likely for: the one it names, else the only one with the same VAT left. */
function likelyInvoice(payment: Collected["payments"][number], month: MonthResult): { id: string; serial: string; name: string; sure: boolean } | null {
  const open = month.purchasesView.filter((p) => p.state !== "void" && p.left > 0)
  const named = open.find((p) => (payment.label ?? "").toUpperCase().includes(p.invoice.serial))
  const same = open.filter((p) => p.left - (p.paidNow - p.offset) === payment.vat && (!payment.taxId || p.invoice.party === payment.taxId))
  const found = named ?? (same.length === 1 ? same[0] : null)
  // «Sure» is only a payment that names its invoice itself; the same sum is a guess a person looks at.
  return found ? { id: found.id, serial: found.invoice.serial, name: found.invoice.name, sure: found === named } : null
}

function questionsOf(data: Collected, month: MonthResult): VatQuestion[] {
  const invoice = new Map(data.invoices.map((i) => [i.id, i]))
  const questions: VatQuestion[] = month.issues.flatMap((issue): VatQuestion[] => {
    if (issue.level !== "question") return []
    if (issue.code === "payment_unlinked") {
      const payment = data.payments.find((p) => p.id === issue.id)!
      return [{ kind: "payment", id: issue.id, day: payment.day, vat: issue.vat, name: payment.name || null, label: payment.label || null, likely: likelyInvoice(payment, month) }]
    }
    if (issue.code === "invoice_awaiting") {
      const row = invoice.get(issue.id)!
      return [{ kind: "awaiting", id: issue.id, serial: row.serial, name: row.name, vat: issue.vat }]
    }
    const receipt = month.receiptsView.find((r) => r.id === issue.id)!
    const about = data.meta.get(issue.id)!
    return [{ kind: "receipt", id: issue.id, day: receipt.day, name: receipt.name || null, amount: receipt.amount, mode: about.mode, label: about.label || null, source: about.source }]
  })
  if (month.specialAsked) questions.push({ kind: "special", id: month.month })
  return questions
}

/** The tab: the company, its months, and one of them in full. */
export async function loadVat(orgId: string, query: { own?: string | null; month?: string | null }, now = new Date()): Promise<VatView> {
  const [{ profile, first }, dayOf, companies] = await Promise.all([
    profileOf(orgId, query.own ?? null),
    clock(orgId, now),
    prisma.eQaimeInvoice.groupBy({ by: ["ownVoen", "ownName"], where: { organizationId: orgId }, _count: { _all: true }, _max: { portalSyncedAt: true } }),
  ])
  const own = (companies as { ownVoen: string; ownName: string; _count: { _all: number }; _max: { portalSyncedAt: Date | null } }[])
    .map((row) => ({ voen: row.ownVoen, name: row.ownName, count: row._count._all, readAt: row._max.portalSyncedAt?.toISOString() ?? null }))
    .sort((a, b) => b.count - a.count)
  const today = dayOf()
  const current = monthOf(today)
  if (!profile) return { today, companies: own, profile: null, months: [], month: null }

  const upTo = profile.startMonth > current ? profile.startMonth : current
  const data = await collect(orgId, profile, profile.id === first?.id, dayOf, upTo)
  const sent = new Map(data.sent.map((row) => [row.month, row]))
  const stateOf = (m: MonthResult): VatView["months"][number]["state"] =>
    sent.has(m.month) ? (m.moved ? "moved" : "sent")
      : m.month >= current ? "running"
        : m.issues.some((i) => i.level === "question") || m.specialAsked ? "questions"
          : m.issues.length > 0 ? "blocked" : "ready"
  const months = data.months.map((m) => ({ month: m.month, sum: m.lines["326"].vat - m.lines["327"].vat, state: stateOf(m), questions: questionsOf(data, m).length }))
  const wanted = data.months.find((m) => m.month === query.month)
    ?? data.months.find((m) => !sent.has(m.month) && m.month < current)
    ?? data.months[data.months.length - 1]
  const row = sent.get(wanted.month)

  return {
    today,
    companies: own,
    profile: { ownVoen: profile.ownVoen, ownName: profile.ownName, startMonth: profile.startMonth, openingDebt: cents(profile.openingDebt), locked: sent.size > 0 },
    months: months.slice(-13),
    month: {
      month: wanted.month,
      state: stateOf(wanted),
      due: dueDay(wanted.month),
      ready: wanted.ready,
      earlierOpen: data.months.find((m) => m.month < wanted.month && !sent.has(m.month))?.month ?? null,
      lines: wanted.lines,
      declared: row ? { lines: row.declared.lines, registrationNo: row.registrationNo, sentAt: row.sentAt.toISOString(), corrections: row.corrections } : null,
      questions: questionsOf(data, wanted),
      blockers: wanted.issues.filter((i) => i.level === "blocker").map((i) => ({
        ...i, serial: "id" in i ? data.invoices.find((invoice) => invoice.id === i.id)?.serial ?? null : null,
      })),
      purchases: wanted.purchasesView.map((p) => ({
        id: p.id, serial: p.invoice.serial, day: p.invoice.day, name: p.invoice.name, vat: p.invoice.vat, before: p.before, offset: p.offset,
        restored: p.restored, left: p.left, state: p.state, later: data.answers.some((a) => a.refId === p.id && a.month === wanted.month),
        payments: data.payments.filter((x) => x.invoiceId === p.id && monthOf(x.day) <= wanted.month).map((x) => ({ id: x.id, day: x.day, vat: x.vat })),
      })),
      receipts: wanted.receiptsView.map((r) => ({
        id: r.id, day: r.day, name: r.name, amount: r.amount, net: r.net, advance: r.advance, foreign: !!r.foreign,
        mode: data.meta.get(r.id)!.mode, source: data.meta.get(r.id)!.source, label: data.meta.get(r.id)!.label,
      })),
      answers: data.answers.filter((a) => a.month === wanted.month || (a.refType === "month" && a.refId === wanted.month))
        .map((a) => ({ refType: a.refType, refId: a.refId, answer: a.answer })),
      said: [
        ...data.said.filter((r) => monthOf(r.day) === wanted.month),
        ...wanted.purchasesView.filter((p) => p.offset > 0 && data.answers.some((a) => a.refType === "invoice" && a.refId === p.id))
          .map((p) => ({ id: p.id, day: p.invoice.day, name: `${p.invoice.serial} · ${p.invoice.name}`, amount: p.offset, answer: "accepted" as const })),
      ],
    },
  }
}

// ─── What a person does ──────────────────────────────────────────────────────

const mustHaveProfile = async (orgId: string, ownVoen: string) => {
  const found = await profileOf(orgId, ownVoen)
  if (!found.profile) throw new VatError("NO_PROFILE")
  return found
}

export async function saveProfile(orgId: string, userId: string | null, input: { ownVoen: string; startMonth: string; openingDebt: number }) {
  const company = await prisma.eQaimeInvoice.findFirst({ where: { organizationId: orgId, ownVoen: input.ownVoen }, select: { ownName: true }, orderBy: { issuedAt: "desc" } })
  if (!company) throw new VatError("COMPANY_UNKNOWN")
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT 1 FROM "organizations" WHERE "id" = ${orgId} FOR NO KEY UPDATE`
    // The months sent were counted from these figures.
    if (await tx.vatMonthSent.count({ where: { organizationId: orgId, ownVoen: input.ownVoen } })) throw new VatError("MONTHS_SENT")
    const data = { ownName: company.ownName, startMonth: input.startMonth, openingDebt: decimal(input.openingDebt) }
    const saved = await tx.vatProfile.upsert({
      where: { organizationId_ownVoen: { organizationId: orgId, ownVoen: input.ownVoen } },
      create: { organizationId: orgId, ownVoen: input.ownVoen, createdBy: userId, ...data },
      update: data,
    })
    await logAudit(orgId, "update", "vat_profile", saved.id, company.ownName, { newValue: { startMonth: input.startMonth, openingDebt: input.openingDebt }, userId: userId ?? undefined }, tx)
  })
}

/** VAT paid to a supplier: by hand (day and sum), or a line of the bank statement that a person tied to its invoice. */
export async function addPayment(orgId: string, userId: string | null, input: { ownVoen: string; invoiceId: string; day?: string; vat?: number; bankLineId?: string; paymentId?: string }, now = new Date()) {
  await mustHaveProfile(orgId, input.ownVoen)
  const dayOf = await clock(orgId, now)
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // One payment of an invoice at a time: two pressed at once would both fit under what is left.
    const locked = await tx.$queryRaw<{ vatAmount: Prisma.Decimal; serialNumber: string }[]>`
      SELECT "vatAmount", "serialNumber" FROM "e_qaime_invoices"
      WHERE "id" = ${input.invoiceId} AND "organizationId" = ${orgId} AND "ownVoen" = ${input.ownVoen} AND "direction" = 'inbox' FOR UPDATE`
    const invoice = locked[0]
    if (!invoice) throw new VatError("INVOICE_NOT_FOUND")
    let day = input.day ?? ""
    let vat = input.vat ?? 0
    if (input.bankLineId) {
      const line = await tx.bankStatementLine.findFirst({ where: { id: input.bankLineId, organizationId: orgId, direction: "out", currency: "AZN" }, select: { bookedAt: true, amount: true, vatPayment: { select: { id: true } } } })
      if (!line) throw new VatError("LINE_NOT_FOUND")
      if (line.vatPayment) throw new VatError("LINE_TAKEN")
      day = line.bookedAt.toISOString().slice(0, 10)
      vat = cents(line.amount)
    }
    const waiting = input.paymentId ? await tx.vatPayment.findFirst({ where: { id: input.paymentId, organizationId: orgId, ownVoen: input.ownVoen, invoiceId: null } }) : null
    if (input.paymentId && !waiting) throw new VatError("PAYMENT_NOT_FOUND")
    if (waiting) {
      day = waiting.paidOn.toISOString().slice(0, 10)
      vat = cents(waiting.amount)
    }
    if (day > dayOf()) throw new VatError("DAY_AHEAD")
    const paid = await tx.vatPayment.aggregate({ where: { organizationId: orgId, invoiceId: input.invoiceId }, _sum: { amount: true } })
    const left = cents(invoice.vatAmount) - cents(paid._sum.amount ?? 0)
    if (vat > left) throw new VatError("PAID_OVER_INVOICE", { left })
    const created = waiting ? await tx.vatPayment.update({ where: { id: waiting.id }, data: { invoiceId: input.invoiceId } }) : await tx.vatPayment.create({ data: { organizationId: orgId, ownVoen: input.ownVoen, invoiceId: input.invoiceId, bankLineId: input.bankLineId ?? null, paidOn: dateOf(day), amount: decimal(vat), createdBy: userId } })
    await logAudit(orgId, "create", "vat_payment", created.id, invoice.serialNumber, { newValue: { day, vat }, userId: userId ?? undefined }, tx)
    return created.id as string
  })
}

export async function removePayment(orgId: string, userId: string | null, id: string) {
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const row = await tx.vatPayment.findFirst({ where: { id, organizationId: orgId }, include: { invoice: { select: { serialNumber: true } } } })
    if (!row) throw new VatError("PAYMENT_NOT_FOUND")
    await tx.vatPayment.delete({ where: { id } })
    await logAudit(orgId, "delete", "vat_payment", id, row.invoice?.serialNumber ?? "", { oldValue: { day: row.paidOn.toISOString().slice(0, 10), vat: cents(row.amount) }, userId: userId ?? undefined }, tx)
  })
}

export type AnswerInput =
  | { ownVoen: string; on: "receipt"; id: string; answer: ReceiptAnswer | null }
  | { ownVoen: string; on: "bank_payment"; id: string; answer: "not_vat" | null }
  | { ownVoen: string; on: "invoice"; id: string; answer: "accepted" | null }
  | { ownVoen: string; on: "later"; id: string; month: string; answer: "later" | null }
  | { ownVoen: string; on: "special"; month: string; answer: VatUnsupported[] | null }

/** One answer, or its taking back (`null`). Asked again only when it is taken back. */
export async function saveAnswer(orgId: string, userId: string | null, input: AnswerInput) {
  await mustHaveProfile(orgId, input.ownVoen)
  const bare = "id" in input ? input.id.replace(/^(bank|pay):/, "") : input.month
  const key = {
    organizationId: orgId, ownVoen: input.ownVoen,
    refType: input.on === "special" ? "month" : input.on === "bank_payment" ? "bank_line" : input.on === "receipt" ? (input.id.startsWith("pay:") ? "invoice_payment" : "bank_line") : input.on === "invoice" ? "invoice" : "payment",
    refId: input.on === "later" ? input.id : bare,
    month: input.on === "later" ? input.month : "",
  }
  const exists = input.on === "special" ? true
    : key.refType === "bank_line" || input.on === "later" && input.id.startsWith("bank:") ? await prisma.bankStatementLine.count({ where: { id: bare, organizationId: orgId } })
      : key.refType === "invoice_payment" ? await prisma.invoicePayment.count({ where: { id: bare, organizationId: orgId } })
        : await prisma.eQaimeInvoice.count({ where: { id: bare, organizationId: orgId, ownVoen: input.ownVoen } })
          || await prisma.vatPayment.count({ where: { id: bare, organizationId: orgId } })
  if (!exists) throw new VatError(input.on === "invoice" ? "INVOICE_NOT_FOUND" : "RECEIPT_NOT_FOUND")
  const answer = input.answer === null ? null : Array.isArray(input.answer) ? (input.answer.length ? [...input.answer].sort().join(",") : "none") : input.answer
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    if (answer === null) await tx.vatAnswer.deleteMany({ where: key })
    else await tx.vatAnswer.upsert({
      where: { organizationId_ownVoen_refType_refId_month: key },
      create: { ...key, answer, answeredBy: userId },
      update: { answer, answeredBy: userId, answeredAt: new Date() },
    })
    await logAudit(orgId, "update", "vat_answer", key.refId, key.refType, { newValue: { answer, month: key.month }, userId: userId ?? undefined }, tx)
  })
}

/** The declaration of a month was sent on e-Taxes — or a corrected one, when the month has changed since. */
export async function markSent(orgId: string, userId: string | null, input: { ownVoen: string; month: string; registrationNo?: string | null }, now = new Date()) {
  const { profile, first } = await mustHaveProfile(orgId, input.ownVoen)
  const dayOf = await clock(orgId, now)
  const current = monthOf(dayOf())
  if (input.month >= current) throw new VatError("MONTH_NOT_OVER")
  if (input.month < profile.startMonth) throw new VatError("MONTH_NOT_READY")
  const data = await collect(orgId, profile, profile.id === first?.id, dayOf, input.month)
  const month = data.months[data.months.length - 1]
  const already = data.sent.find((row) => row.month === input.month)
  if (already && !month.moved) throw new VatError("ALREADY_SENT")
  const open = data.months.find((m) => m.month < input.month && !data.sent.some((row) => row.month === m.month))
  if (open) throw new VatError("EARLIER_MONTH_OPEN", { month: open.month })
  if (!month.ready) throw new VatError("MONTH_NOT_READY")
  const declared = { lines: month.lines, states: month.states } as unknown as Prisma.InputJsonValue
  const number = input.registrationNo?.trim() || null
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    if (already) {
      await tx.vatMonthSent.update({
        where: { organizationId_ownVoen_month: { organizationId: orgId, ownVoen: input.ownVoen, month: input.month } },
        data: { declared, registrationNo: number, sentBy: userId, sentAt: now, corrections: { increment: 1 } },
      })
    } else {
      const made = await tx.vatMonthSent.createMany({ data: [{ organizationId: orgId, ownVoen: input.ownVoen, month: input.month, declared, registrationNo: number, sentBy: userId, sentAt: now }], skipDuplicates: true })
      if (made.count === 0) throw new VatError("ALREADY_SENT")
    }
    await logAudit(orgId, already ? "update" : "create", "vat_month", input.month, input.ownVoen, { newValue: { pay: month.lines["326"].vat, refund: month.lines["327"].vat, registrationNo: number }, userId: userId ?? undefined }, tx)
  })
}

/** «Sent» was pressed by mistake: only the last month sent, so that no later one stands on it. */
export async function takeBackSent(orgId: string, userId: string | null, input: { ownVoen: string; month: string }) {
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    if (await tx.vatMonthSent.count({ where: { organizationId: orgId, ownVoen: input.ownVoen, month: { gt: input.month } } })) throw new VatError("LATER_MONTH_SENT")
    const gone = await tx.vatMonthSent.deleteMany({ where: { organizationId: orgId, ownVoen: input.ownVoen, month: input.month } })
    if (gone.count === 0) throw new VatError("NOT_SENT")
    await logAudit(orgId, "delete", "vat_month", input.month, input.ownVoen, { userId: userId ?? undefined }, tx)
  })
}
