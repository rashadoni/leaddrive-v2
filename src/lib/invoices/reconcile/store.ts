/**
 * What «Üzləşmə» shows (rules: rules.ts): every customer of the period with what they owe and whether they see the same, and
 * the card of one — their act, their answer and, when it differs, the money that explains it in the bank's statement.
 * Runs inside the tenant scope of the route.
 */
import type { Prisma } from "@prisma/client"
import { partyWords } from "@/lib/finance/bank-statement/match"
import { OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { organizationToday } from "@/lib/finance/today"
import { customersOf, type Customer } from "@/lib/invoices/reconcile/moves"
import { ACT_STATES, balanceOn, firstPeriod, monthEnds, outgrown, periodOf, periodsOf, standingOf, statementOf, type ActStanding, type ActState, type AnswerKind, type Move, type Period, type Statement } from "@/lib/invoices/reconcile/rules"
import { sellerOf, type InvoiceSeller } from "@/lib/invoices/screen-data"
import type { SheetLanguage } from "@/lib/invoices/sheet-words"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { organizationHasModule } from "@/lib/org-module-check"
import { appBaseUrl } from "@/lib/payments/kapitalbank/invoice-checkout"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"

/** Customers drawn by one answer; the search of the screen looks among them. */
const ROWS_MAX = 2_000

export type StoredAct = Prisma.CustomerReconciliationGetPayload<Record<string, never>>
export const actPageUrl = (token: string, language: string): string => `${appBaseUrl()}/portal/act/${encodeURIComponent(token)}?lang=${language}`

export interface ActSeen {
  id: string; sentAt: string | null; email: string | null; openedAt: string | null; remindedAt: string | null
  answeredAt: string | null; answeredBy: string | null
  /** sent | agreed | differs */
  state: string
  answer: { kind: AnswerKind; amount: number; invoice: string | null } | null
  closing: number; theirs: number | null
}
export interface ReconcileRow extends ActStanding {
  key: string; currency: string; customer: string; email: string | null
  /** What they owe on the last day of the period; below zero — the company owes them. */
  closing: number
  /** What they owed on the last day of the act, as the program knows it now: the answer is weighed against this. */
  ours: number
  act: ActSeen | null
  /** The act they have ends on this day, and the period went on without it. */
  outgrown: string | null
  /** The act is made and its letter did not go. */
  unsent: boolean
}
export interface ReconcileAnswer {
  /** The debts of this company are kept in «Бухгалтерия»: its acts are made there. */
  books: boolean
  period: Period; periods: Period[]
  rows: ReconcileRow[]
  counts: Record<ActState, number>
  /** What the customers owe on the last day, each currency apart, the company's own first. */
  debts: { currency: string; total: number }[]
  truncated: boolean
}

export async function sceneOf(orgId: string, now: Date) {
  const [org, own] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }) as Promise<{ name: string; settings: unknown } | null>,
    resolveOrgDefaultCurrency(orgId),
  ])
  return { name: org?.name ?? "", settings: (org?.settings ?? {}) as Record<string, unknown>, own, today: organizationToday(org?.settings, now).today.toISOString().slice(0, 10), language: (org?.settings as { language?: unknown } | null)?.language }
}

const numberOf = (value: unknown) => (value === null || value === undefined ? null : decimalToNumber(value as never))
export const seen = (act: StoredAct): ActSeen => ({
  id: act.id, state: act.state, sentAt: act.sentAt?.toISOString() ?? null, email: act.email, openedAt: act.openedAt?.toISOString() ?? null, remindedAt: act.remindedAt?.toISOString() ?? null,
  answeredAt: act.answeredAt?.toISOString() ?? null, answeredBy: act.answeredBy,
  answer: act.answerKind ? { kind: act.answerKind as AnswerKind, amount: numberOf(act.answerAmount) ?? 0, invoice: act.answerInvoice } : null,
  closing: decimalToNumber(act.closing), theirs: numberOf(act.theirs),
})

function rowOf(customer: Customer, statement: Statement, act: StoredAct | null, today: string): ReconcileRow {
  const facts = act ? seen(act) : null, last = act?.toDay.toISOString().slice(0, 10)
  const ours = last ? balanceOn(customer.moves, last) : statement.closing
  const old = !!last && act?.state !== "made" && outgrown(last, statement, today)
  const stands = standingOf(act && facts ? { state: act.state, closing: facts.closing, theirs: facts.theirs } : null, ours, old)
  return {
    key: customer.key, currency: customer.currency, customer: customer.name, email: customer.email, closing: statement.closing, ours, ...stands,
    outgrown: stands.state === "none" && old ? last! : null,
    act: act?.state === "made" ? null : facts, unsent: act?.state === "made",
  }
}

const RANK = new Map(ACT_STATES.map((state, index) => [state, index]))

export async function loadReconcile(orgId: string, asked: string | null, now = new Date()): Promise<ReconcileAnswer> {
  const scene = await sceneOf(orgId, now)
  const period = (asked ? periodOf(asked, scene.today) : null) ?? firstPeriod(scene.today)
  const periods = periodsOf(scene.today)
  const empty = { counts: { differs: 0, waiting: 0, none: 0, agreed: 0 }, debts: [], rows: [], truncated: false, period, periods }
  if (await organizationHasModule(orgId, "accounting")) return { books: true, ...empty }
  const [{ customers, truncated }, acts] = await Promise.all([
    customersOf(orgId, { own: scene.own, language: scene.language, to: period.to }),
    prisma.customerReconciliation.findMany({ where: { organizationId: orgId, period: period.id, state: { not: "replaced" } } }) as Promise<StoredAct[]>,
  ])
  const actOf = new Map(acts.map((act) => [`${act.customerKey}|${act.currency}`, act]))
  const rows = customers.flatMap((customer): ReconcileRow[] => {
    const statement = statementOf(customer.moves, period.from, period.to)
    const act = actOf.get(`${customer.key}|${customer.currency}`) ?? null
    // Nothing moved and nothing is owed: there is nothing to reconcile.
    return statement.lines.length === 0 && statement.closing === 0 && !act ? [] : [rowOf(customer, statement, act, scene.today)]
  }).sort((a, b) => RANK.get(a.state)! - RANK.get(b.state)! || b.closing - a.closing || a.customer.localeCompare(b.customer, "az"))
  const debts = new Map<string, number>()
  for (const row of rows) if (row.closing > 0) debts.set(row.currency, Math.round(((debts.get(row.currency) ?? 0) + row.closing) * 100) / 100)
  const counts = { ...empty.counts }
  for (const row of rows) counts[row.state] += 1
  return {
    books: false, period, periods, rows: rows.slice(0, ROWS_MAX), counts, truncated: truncated || rows.length > ROWS_MAX,
    debts: [...debts].map(([currency, total]) => ({ currency, total })).sort((a, b) => Number(b.currency === scene.own) - Number(a.currency === scene.own) || b.total - a.total),
  }
}

// ─── One customer ────────────────────────────────────────────────────────────

/** Money that came to the bank and nobody has said what it is: the payment the customer speaks of. */
export interface FoundTransfer { lineId: string; day: string; amount: number; party: string | null; purpose: string | null }
export interface ReconcileCard extends ReconcileRow {
  companyId: string | null; language: SheetLanguage; period: Period
  statement: Statement
  /** The balance at the end of each month of the year of the act; null — the month has not come. */
  months: (number | null)[]
  /** The act as the customer has it, while it is another than the one of now. */
  sent: { closing: number; url: string } | null
  file: string | null
  reply: { text: string; at: string } | null
  found: FoundTransfer | null
  /** The last day the bank's statements cover: up to it a missing payment is really missing. */
  bankUntil: string | null
  /** The invoice a payment would be written on by hand. */
  payOn: string | null
  seller: InvoiceSeller
}

/** The transfer of exactly this sum that waits for a word: of this customer, or the only one there is. */
export async function findTransfer(orgId: string, customer: Pick<Customer, "name" | "voen" | "currency">, amount: number): Promise<FoundTransfer | null> {
  const lines = await prisma.bankStatementLine.findMany({
    where: { organizationId: orgId, direction: "in", status: "new", currency: customer.currency, amount, parts: { none: {} } },
    select: { id: true, bookedAt: true, amount: true, counterpartyName: true, counterpartyTaxId: true, purpose: true }, orderBy: { bookedAt: "desc" }, take: 50,
  }) as { id: string; bookedAt: Date; amount: unknown; counterpartyName: string | null; counterpartyTaxId: string | null; purpose: string | null }[]
  const words = partyWords(customer.name)
  const theirs = lines.filter((line) => (customer.voen && line.counterpartyTaxId ? line.counterpartyTaxId.trim() === customer.voen.trim() : words.length > 0 && words.every((word) => partyWords(`${line.counterpartyName ?? ""} ${line.purpose ?? ""}`).includes(word))))
  // Somebody else's name on the only such sum is somebody else's money.
  const line = theirs[0] ?? (lines.length === 1 && !lines[0].counterpartyName && !lines[0].counterpartyTaxId ? lines[0] : null)
  return line ? { lineId: line.id, day: line.bookedAt.toISOString().slice(0, 10), amount: decimalToNumber(line.amount as never), party: line.counterpartyName, purpose: line.purpose } : null
}

const openOf = (orgId: string, customer: Pick<Customer, "companyId" | "contactId" | "name" | "currency">, own: string): Prisma.InvoiceWhereInput => ({
  organizationId: orgId, status: { in: OPEN_INVOICE_STATUSES }, balanceDue: { gt: 0 }, ...(customer.currency === own ? {} : { currency: customer.currency }),
  ...(customer.companyId ? { companyId: customer.companyId } : customer.contactId ? { companyId: null, contactId: customer.contactId } : { companyId: null, contactId: null, recipientName: customer.name }),
})
/** Their unpaid invoices, the longest awaited first. */
export const openInvoicesOf = (orgId: string, customer: Pick<Customer, "companyId" | "contactId" | "name" | "currency">, own: string) =>
  prisma.invoice.findMany({ where: openOf(orgId, customer, own), select: { id: true, invoiceNumber: true, balanceDue: true, currency: true, dueDate: true }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { issueDate: "asc" }], take: 60 }) as Promise<{ id: string; invoiceNumber: string; balanceDue: Prisma.Decimal; currency: string; dueDate: Date | null }[]>

export interface Asked { key: string; currency: string; period: string | null }

/** One customer and currency with their moves up to the end of a period; null — there is no such customer. */
export async function loadCustomer(orgId: string, asked: Asked, now = new Date()) {
  const scene = await sceneOf(orgId, now)
  const period = (asked.period ? periodOf(asked.period, scene.today) : null) ?? firstPeriod(scene.today)
  const { customers } = await customersOf(orgId, { own: scene.own, language: scene.language, to: period.to, only: asked.key })
  const customer = customers.find((one) => one.key === asked.key && one.currency === asked.currency)
  return customer ? { scene, period, customer, statement: statementOf(customer.moves, period.from, period.to) } : null
}

export async function loadReconcileCard(orgId: string, asked: Asked, now = new Date()): Promise<ReconcileCard | null> {
  if (await organizationHasModule(orgId, "accounting")) return null
  const loaded = await loadCustomer(orgId, asked, now)
  if (!loaded) return null
  const { scene, period, customer, statement } = loaded
  const act = await prisma.customerReconciliation.findFirst({ where: { organizationId: orgId, period: period.id, currency: customer.currency, customerKey: customer.key, state: { not: "replaced" } } }) as StoredAct | null
  const row = rowOf(customer, statement, act, scene.today)
  const missing = row.state === "differs" && act?.answerKind === "payment" ? numberOf(act.answerAmount) : null
  const [found, last, open] = await Promise.all([
    missing ? findTransfer(orgId, customer, missing) : null,
    missing ? prisma.bankStatementLine.findFirst({ where: { organizationId: orgId }, orderBy: { bookedAt: "desc" }, select: { bookedAt: true } }) as Promise<{ bookedAt: Date } | null> : null,
    missing ? openInvoicesOf(orgId, customer, scene.own) : [],
  ])
  return {
    ...row, companyId: customer.companyId, language: customer.language, period, statement, months: monthEnds(customer.moves, period.to),
    sent: act && act.state !== "made" ? { closing: decimalToNumber(act.closing), url: actPageUrl(act.token, act.language) } : null,
    file: act?.fileName ?? null, reply: act?.reply && act.repliedAt ? { text: act.reply, at: act.repliedAt.toISOString() } : null,
    found, bankUntil: last?.bookedAt.toISOString().slice(0, 10) ?? null, payOn: open[0]?.id ?? null, seller: sellerOf(scene.name, scene.settings, orgId),
  }
}

/** The act a notice or a link names: whose it is and of which period. */
export async function actAddress(orgId: string, id: string): Promise<Asked | null> {
  const act = await prisma.customerReconciliation.findFirst({ where: { id, organizationId: orgId }, select: { customerKey: true, currency: true, period: true } })
  return act ? { key: act.customerKey, currency: act.currency, period: act.period } : null
}

export const linesOf = (act: Pick<StoredAct, "lines">): Move[] => (Array.isArray(act.lines) ? (act.lines as unknown as Move[]) : [])
export const statementOfAct = (act: StoredAct): Statement => {
  const [from, to] = [act.fromDay, act.toDay].map((day) => day.toISOString().slice(0, 10))
  // The day before the act begins carries what was owed by then.
  return { ...statementOf(linesOf(act), from, to), opening: decimalToNumber(act.opening), closing: decimalToNumber(act.closing) }
}
