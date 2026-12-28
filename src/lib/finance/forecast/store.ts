/**
 * What «Pul proqnozu» is counted from (rules — weeks.ts), read from the database. Runs in the tenant scope of its caller.
 *
 * A sum stands here once. An invoice a schedule or a contract has already made is that invoice, and the schedule goes on
 * from its next day; the same for «Hər ay» and its bills. A salary or a tax whose payment order is on its way is that
 * order, and the expected one is less by it.
 */
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { activeProtocol, toNumber, type ProtocolRow } from "@/lib/clm/contract-documents"
import { LINE_SELECT, lineRow } from "@/lib/clm/contract-documents-server"
import { BILLED_CONTRACT_STATUSES, contractLastBillingDay } from "@/lib/clm/contract-billing"
import { addMonths, billingMonth, discountsOf, monthDueAt, sectionOf } from "@/lib/clm/payment-schedule"
import { protocolInvoice } from "@/lib/clm/protocol-invoice"
import { cents, chooseCurrency, codeOf, currenciesOf, daysOverdue, openInvoicesWhere } from "@/lib/finance/open-items"
import { loadMovements } from "@/lib/finance/overview-store"
import { OWED_GROUPS } from "@/lib/finance/pay/board"
import { monthlyDay } from "@/lib/finance/pay/monthly"
import { loadPayBoard, type PayReader } from "@/lib/finance/pay/store"
import { organizationToday } from "@/lib/finance/today"
import { calculateInvoiceTotals, getPaymentTermsDays } from "@/lib/invoice-calculations"
import { expectedDay } from "@/lib/invoices/answers"
import { readStandings } from "@/lib/invoices/answers-store"
import { invoiceTerms, scheduleDays } from "@/lib/invoices/recurring-issue"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import {
  addDays, dayAt, expectedBeyond, FORECAST_WEEKS, habitOf, isoDay, monthDays, monthlyHabit, readReserve, weekOf, weeksFrom,
  type ForecastDebt, type ForecastFacts, type ForecastItem, type ForecastSource,
} from "./weeks"

const DAY_MS = 86_400_000
/** The months «usually» is read from. */
export const PAST_MONTHS = 3
const HABIT_DAYS = 365

type Named = { company: { name: string } | null; contact: { fullName: string } | null; recipientName: string | null }
const NAMED = { company: { select: { name: true } }, contact: { select: { fullName: true } }, recipientName: true } as const
const nameOf = (row: Named) => row.company?.name || row.contact?.fullName || row.recipientName || null
const customerKey = (row: { companyId: string | null; contactId: string | null }) => (row.companyId ? `c:${row.companyId}` : row.contactId ? `p:${row.contactId}` : null)

type Dated = ForecastItem & { currency: string }

/** By customer: how many days after the due day the last year's invoices were paid. */
async function loadHabits(orgId: string, today: Date): Promise<Map<string, number>> {
  const paid: { companyId: string | null; contactId: string | null; dueDate: Date; payments: { paymentDate: Date }[] }[] = await prisma.invoice.findMany({
    where: { organizationId: orgId, status: "paid", dueDate: { gte: new Date(today.getTime() - HABIT_DAYS * DAY_MS), lte: today }, payments: { some: {} }, OR: [{ companyId: { not: null } }, { contactId: { not: null } }] },
    select: { companyId: true, contactId: true, dueDate: true, payments: { select: { paymentDate: true }, orderBy: { paymentDate: "desc" }, take: 1 } },
    orderBy: { dueDate: "desc" }, take: 5000,
  })
  const delays = new Map<string, number[]>()
  for (const row of paid) {
    const key = customerKey(row)!
    const late = Math.round((dayAt(isoDay(row.payments[0].paymentDate)).getTime() - dayAt(isoDay(row.dueDate)).getTime()) / DAY_MS)
    delays.set(key, [...(delays.get(key) ?? []), late])
  }
  return new Map([...delays].map(([key, list]) => [key, habitOf(list)]))
}

async function loadComing(orgId: string, today: Date, until: string, own: string, habits: ReadonlyMap<string, number>) {
  const items: Dated[] = []
  const debts: (ForecastDebt & { currency: string })[] = []
  const day = isoDay(today)
  type Row = Named & { id: string; invoiceNumber: string; status: string; balanceDue: unknown; currency: string; dueDate: Date | null; issueDate: Date; companyId: string | null; contactId: string | null }
  const invoiceSelect = { id: true, invoiceNumber: true, status: true, balanceDue: true, currency: true, dueDate: true, issueDate: true, companyId: true, contactId: true, ...NAMED } as const
  const [open, drafts, schedules, protocols]: [Row[], Row[], any[], any[]] = await Promise.all([ // eslint-disable-line @typescript-eslint/no-explicit-any
    prisma.invoice.findMany({ where: { ...openInvoicesWhere(orgId), balanceDue: { gt: 0 } }, select: invoiceSelect, take: 10_000 }),
    // Made by a contract or a schedule and waiting to be sent: as good as sent while its day is ahead.
    prisma.invoice.findMany({ where: { organizationId: orgId, status: "draft", balanceDue: { gt: 0 }, dueDate: { gte: today }, OR: [{ contractId: { not: null } }, { recurringInvoiceId: { not: null } }] }, select: invoiceSelect, take: 2_000 }),
    prisma.recurringInvoice.findMany({ where: { organizationId: orgId, isActive: true }, include: { items: { select: { quantity: true, unitPrice: true, discount: true } } }, take: 2_000 }),
    prisma.contractDocument.findMany({
      where: { organizationId: orgId, kind: "price_protocol", status: { not: "cancelled" }, contract: { status: { in: BILLED_CONTRACT_STATUSES } } },
      select: {
        id: true, contractId: true, number: true, status: true, validFrom: true, validTo: true, documentDate: true, signedAt: true, billingDay: true, billedMonth: true, paymentDays: true, currency: true,
        vatRate: true, oneTimeDiscountPct: true, monthlyDiscountPct: true, lines: { orderBy: { position: "asc" }, select: LINE_SELECT },
        contract: { select: { status: true, contractNumber: true, startDate: true, endDate: true, companyId: true, contactId: true, company: { select: { name: true } }, contact: { select: { fullName: true } }, renewedAs: { select: { startDate: true, status: true } } } },
      },
    }),
  ])

  // A day the customer named on the page of the invoice is better than their habit.
  const stands = await readStandings(orgId, open.map((row) => row.id), day)
  for (const row of [...open, ...drafts]) {
    const named = expectedDay(stands.get(row.id) ?? null, day)
    const habit = named ? 0 : habits.get(customerKey(row) ?? "") ?? 0
    const due = isoDay(row.dueDate ?? row.issueDate)
    const on = named ?? addDays(due, habit)
    const amount = cents(decimalToNumber(row.balanceDue))
    const currency = codeOf(row, own)
    if (on < day) debts.push({ id: row.id, who: nameOf(row), number: row.invoiceNumber, amount, days: daysOverdue(due, today), href: `/invoices/${row.id}`, currency })
    else if (on <= until) items.push({ id: `invoice:${row.id}`, on, amount, who: nameOf(row), what: row.invoiceNumber, source: "invoice", basis: "document", href: `/invoices/${row.id}`, currency, ...(habit ? { habit } : {}), ...(named ? { named: true } : {}) })
  }

  const companyIds = [...new Set(schedules.flatMap((rule) => rule.companyId ?? []))]
  const names = new Map((companyIds.length === 0 ? [] : await prisma.company.findMany({ where: { organizationId: orgId, id: { in: companyIds } }, select: { id: true, name: true } })).map((company: { id: string; name: string }) => [company.id, company.name]))
  for (const rule of schedules) {
    const total = calculateInvoiceTotals(rule.items.map((item: { quantity: unknown; unitPrice: unknown; discount: unknown }) => ({ quantity: decimalToNumber(item.quantity), unitPrice: decimalToNumber(item.unitPrice), discount: decimalToNumber(item.discount ?? 0) })), "percentage", 0, rule.taxRate, rule.includeVat).totalAmount
    if (total <= 0) continue
    const terms = invoiceTerms(rule.paymentTerms)
    const habit = habits.get(customerKey(rule) ?? "") ?? 0
    const wait = getPaymentTermsDays(terms.paymentTerms, terms.paymentTermsDays) + habit
    const from = isoDay(rule.nextRunDate ?? rule.startDate)
    let left = rule.maxOccurrences == null ? Infinity : rule.maxOccurrences - rule.totalGenerated
    for (const run of scheduleDays(rule, dayAt(until))) {
      const made = isoDay(run)
      // A day already behind is the finance job's to make: it will be an invoice within hours.
      if (made < from || left <= 0) continue
      left -= 1
      const on = addDays(made, wait)
      if (on >= day && on <= until) items.push({ id: `recurring:${rule.id}:${made}`, on, amount: total, who: (names.get(rule.companyId) as string | undefined) ?? null, what: rule.title, source: "recurring", basis: "repeats", href: "/invoices/recurring", currency: codeOf(rule, own), ...(habit ? { habit } : {}) })
    }
  }

  // The months of a contract still to be invoiced, by the same rules as the job that invoices them (contract-billing.ts).
  const byContract = new Map<string, any[]>() // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const protocol of protocols) byContract.set(protocol.contractId, [...(byContract.get(protocol.contractId) ?? []), protocol])
  for (const list of byContract.values()) {
    const signed = list.filter((protocol) => protocol.status === "signed" && protocol.billingDay)
    if (signed.length === 0) continue
    const holding = activeProtocol(list as ProtocolRow[], today) as { protocol: any; signed: boolean } | null // eslint-disable-line @typescript-eslint/no-explicit-any
    const reference = holding?.signed && holding.protocol.billingDay ? holding.protocol : [...signed].sort((a, b) => b.number - a.number)[0]
    const contract = reference.contract
    const pricesFrom = Math.min(...signed.map((protocol) => (protocol.validFrom ?? protocol.signedAt ?? protocol.documentDate).getTime()))
    const firstDay = new Date(Math.max(pricesFrom, contract.startDate?.getTime() ?? pricesFrom))
    const billed = list.reduce<string | null>((last, protocol) => (protocol.billedMonth && (!last || protocol.billedMonth > last) ? protocol.billedMonth : last), null)
    const lastDay = contractLastBillingDay(contract)
    const habit = habits.get(customerKey(contract) ?? "") ?? 0
    const floors = [billingMonth(firstDay), billingMonth(today), ...(billed ? [addMonths(billed, 1)] : [])]
    for (let month = floors.reduce((a, b) => (a > b ? a : b)); ; month = addMonths(month, 1)) {
      const made = monthDueAt(month, reference.billingDay, firstDay)
      if (isoDay(made) > until || (lastDay && isoDay(made) > isoDay(lastDay))) break
      const held = activeProtocol(list as ProtocolRow[], made) as { protocol: any; signed: boolean } | null // eslint-disable-line @typescript-eslint/no-explicit-any
      if (!held?.signed || !held.protocol.billingDay) continue
      const monthly = held.protocol.lines.map(lineRow).filter((line: ReturnType<typeof lineRow>) => sectionOf(line) === "monthly")
      if (monthly.length === 0) continue
      const total = protocolInvoice(monthly, toNumber(held.protocol.vatRate) ?? 0, discountsOf(held.protocol)).total
      const on = addDays(isoDay(made), held.protocol.paymentDays + habit)
      if (total > 0 && on >= day && on <= until) items.push({
        id: `contract:${held.protocol.contractId}:${month}`, on, amount: total, who: contract.company?.name ?? contract.contact?.fullName ?? null, what: contract.contractNumber, source: "contract", basis: "repeats",
        href: `/contracts/${held.protocol.contractId}`, currency: codeOf(held.protocol, own), ...(habit ? { habit } : {}),
      })
    }
  }
  return { items, debts }
}

async function loadGoing(reader: PayReader, today: Date, until: string, own: string, now: Date) {
  const board = await loadPayBoard(reader, {}, now)
  const day = isoDay(today)
  const items: Dated[] = []
  const undated: { amount: number; currency: string }[] = []
  for (const row of board.rows) {
    if (!OWED_GROUPS.includes(row.group) || row.balance <= 0) continue
    // An order says «pay it», not «pay it by»: this week.
    const on = row.kind === "order" ? day : row.dueDate
    if (!on) { undated.push({ amount: row.balance, currency: row.currency }); continue }
    if (on > until) continue
    items.push({ id: `${row.kind}:${row.key}`, on: on < day ? day : on, amount: -row.balance, who: row.party.name, what: row.title, source: row.kind === "order" ? "order" : "bill", basis: row.source === "monthly" ? "repeats" : "document", href: `/finance/pay/${row.key}`, currency: row.currency })
  }
  const rules: { id: string; vendorName: string; title: string; amount: unknown; currency: string; dayOfMonth: number; nextOn: Date }[] = await prisma.monthlyBill.findMany({
    where: { organizationId: reader.orgId, isActive: true }, select: { id: true, vendorName: true, title: true, amount: true, currency: true, dayOfMonth: true, nextOn: true },
  })
  for (const rule of rules) {
    // `nextOn` is the first day no bill was made for yet.
    for (let on = rule.nextOn, step = 1; isoDay(on) <= until; on = monthlyDay(rule.nextOn.getUTCFullYear(), rule.nextOn.getUTCMonth() + step++, rule.dayOfMonth)) {
      items.push({ id: `monthly:${rule.id}:${isoDay(on)}`, on: isoDay(on) < day ? day : isoDay(on), amount: -cents(decimalToNumber(rule.amount)), who: rule.vendorName, what: rule.title, source: "monthly", basis: "repeats", href: "/finance/pay?view=monthly", currency: codeOf(rule, own) })
    }
  }
  return { items, undated, dues: board.dues, accounts: board.accounts }
}

/** What the last three whole months say about the weeks no document speaks for. */
async function loadExpected(orgId: string, today: Date, until: string, currency: string, own: string, known: readonly ForecastItem[]): Promise<ForecastItem[]> {
  const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
  const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - PAST_MONTHS, 1))
  const { received, paid } = await loadMovements(orgId, { gte: from, lte: new Date(today.getTime() + DAY_MS - 1) })
  const mine = <T extends { currency: string | null; on: Date }>(rows: readonly T[]) => rows.filter((row) => codeOf(row, own) === currency)
  const whole = <T extends { on: Date }>(rows: readonly T[]) => rows.filter((row) => row.on < month)
  const [came, went] = [mine(received), mine(paid)]
  const past = [...whole(came), ...whole(went)]
  if (past.length === 0) return []
  // A company that began in November has one whole month behind it, not three.
  const first = past.reduce((day, row) => (row.on < day ? row.on : day), past[0].on)
  const begun = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1))
  const usualWeek = (rows: readonly { amount: number }[]) => (rows.reduce((sum, row) => sum + row.amount, 0) / ((month.getTime() - begun.getTime()) / DAY_MS)) * 7

  const day = isoDay(today)
  const items: ForecastItem[] = []
  // An order without a bill is a salary, a tax or somebody's expense: what it pays is not expected again.
  let ordered = -known.filter((item) => item.source === "order").reduce((sum, item) => sum + item.amount, 0)
  const NAMED_SPENDING: { source: ForecastSource; category: string }[] = [{ source: "salary", category: "bank:salary" }, { source: "tax", category: "bank:tax" }]
  const monthly: { source: ForecastSource; on: string; amount: number; usual: number }[] = []
  for (const { source, category } of NAMED_SPENDING) {
    const rows = went.filter((row) => row.category === category)
    const habit = monthlyHabit(whole(rows).map((row) => ({ on: isoDay(row.on), amount: row.amount })))
    if (!habit) continue
    const thisMonth = cents(rows.filter((row) => row.on >= month).reduce((sum, row) => sum + row.amount, 0))
    for (const on of monthDays(habit.day, isoDay(new Date(month.getTime() - DAY_MS)), until)) {
      // Of this month — what is still to go, today when its day is behind.
      const amount = on.slice(0, 7) === day.slice(0, 7) ? Math.max(0, habit.amount - thisMonth) : habit.amount
      monthly.push({ source, on: on < day ? day : on, amount, usual: habit.amount })
    }
  }
  for (const one of monthly.sort((a, b) => a.on.localeCompare(b.on))) {
    const covered = Math.min(one.amount, ordered)
    ordered -= covered
    const amount = cents(one.amount - covered)
    // A few manats left of a month are the difference of two months, not a payment.
    if (amount >= one.usual * 0.1) items.push({ id: `${one.source}:${one.on}`, on: one.on, amount: -amount, who: null, what: null, source: one.source, basis: "expected", href: null })
  }

  const spans = weeksFrom(day)
  const share = (week: number) => (Math.round((dayAt(spans[week].to).getTime() - dayAt(spans[week].from).getTime()) / DAY_MS) + 1) / 7
  const documented = (side: 1 | -1) => {
    const sums = spans.map(() => 0)
    for (const item of known) {
      if (Math.sign(item.amount) !== side || item.source === "order") continue
      const week = weekOf(item.on, spans)
      if (week >= 0) sums[week] += Math.abs(item.amount)
    }
    return sums
  }
  const named = new Set(NAMED_SPENDING.map((one) => one.category))
  const beyond: [ForecastSource, 1 | -1, number][] = [["sales", 1, usualWeek(whole(came))], ["spending", -1, usualWeek(whole(went).filter((row) => !named.has(row.category ?? "")))]]
  for (const [source, side, usual] of beyond) {
    expectedBeyond(usual, documented(side), share).forEach((amount, week) => {
      if (amount >= 1) items.push({ id: `${source}:${spans[week].from}`, on: spans[week].to, amount: side * amount, who: null, what: null, source, basis: "expected", href: null })
    })
  }
  return items
}

export async function loadForecast(reader: PayReader, asked: string | null, now = new Date()): Promise<ForecastFacts> {
  const { orgId } = reader
  const [org, own] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>,
    resolveOrgDefaultCurrency(orgId),
  ])
  const { today } = organizationToday(org?.settings, now)
  const spans = weeksFrom(isoDay(today), FORECAST_WEEKS)
  const until = spans[spans.length - 1].to
  const habits = await loadHabits(orgId, today)
  const [coming, going] = await Promise.all([loadComing(orgId, today, until, own, habits), loadGoing(reader, today, until, own, now)])
  const currencies = currenciesOf([...going.accounts, ...coming.items, ...coming.debts, ...going.items], own)
  const currency = chooseCurrency(asked, currencies)
  const plain = ({ currency: _, ...item }: Dated): ForecastItem => item
  const known = [...coming.items, ...going.items].filter((item) => item.currency === currency).map(plain)
  const accounts = going.accounts.filter((account) => account.currency === currency)
  const told = accounts.filter((account) => account.amount !== null)
  const undated = going.undated.filter((row) => row.currency === currency)
  const items = [...known, ...(await loadExpected(orgId, today, until, currency, own, known))].sort((a, b) => a.on.localeCompare(b.on) || b.amount - a.amount || a.id.localeCompare(b.id))
  return {
    today: isoDay(today), currency, currencies,
    cash: told.length === 0 ? null : cents(told.reduce((sum, account) => sum + account.amount!, 0)),
    on: told.reduce<string | null>((last, account) => (account.on && (!last || account.on > last) ? account.on : last), null),
    unknown: accounts.filter((account) => account.amount === null).map((account) => account.name),
    items,
    debts: coming.debts.filter((debt) => debt.currency === currency).map(({ currency: _, ...debt }) => debt).sort((a, b) => b.amount - a.amount || b.days - a.days),
    late: { count: going.dues.find((due) => due.currency === currency)?.lateCount ?? 0, amount: going.dues.find((due) => due.currency === currency)?.late ?? 0 },
    undated: { count: undated.length, amount: cents(undated.reduce((sum, row) => sum + row.amount, 0)) },
    reserve: readReserve(org?.settings),
  }
}
