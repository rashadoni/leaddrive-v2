/**
 * What «Ayrılmış pul» shows, read from the database (rules: plan.ts). An envelope is a fund with a plan beside it
 * (`fund_plans`): a fund made before this screen has none, and is read by its name. The money there is — is what «Bank»
 * and the panel say there is (accounts-now.ts). Runs inside the tenant scope of the route.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { loadAccountsNow, loadCashNow } from "@/lib/finance/accounts-now"
import { DEAD_E_QAIME_STATUSES, sideOf } from "@/lib/finance/e-qaime-analysis"
import { FROM_MONTH, FROM_PAYMENT, MONTHLY_RULE, PAYMENT_TAKEN_BACK, PERCENT_RULE } from "@/lib/finance/fund-rules"
import { addDays, isoDay, monthlyHabit } from "@/lib/finance/forecast/weeks"
import { cents } from "@/lib/finance/open-items"
import { organizationToday } from "@/lib/finance/today"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { daysTo, envelopeFor, isEnvelopeKind, kindOfName, nextDue, standing, type EnvelopeOf, type PaidOut } from "./plan"
import type { EnvelopeAsk, EnvelopeBoard, EnvelopeCard, EnvelopeHints, EnvelopeMove, EnvelopeView, FreeMoney, MoveHow, Pace } from "./types"

/** The ledger's words for what this screen moves; each has a key of its own (migration 20270418090000_fund_envelopes). */
export const BY_HAND = "hand"
export const OF_BANK_LINE = "bank_line"
export const OF_PAYMENT = "payment"
export const TAKEN_BACK = "taken_back"
const CREDITS = new Set(["deposit", "transfer_in", "auto_allocation"])

const FUND = {
  id: true, name: true, currency: true, currentBalance: true, targetAmount: true, isActive: true, createdAt: true, updatedAt: true,
  plan: { select: { kind: true, dueOn: true, repeats: true, paidFrom: true } },
  rules: { select: { id: true, triggerType: true, percentage: true, fixedAmount: true, isActive: true }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.FundSelect
type StoredFund = Prisma.FundGetPayload<{ select: typeof FUND }>

const kindOf = (fund: StoredFund) => (isEnvelopeKind(fund.plan?.kind) ? fund.plan.kind : kindOfName(fund.name))
function envelopeOf(fund: StoredFund, today: string, payments: readonly (PaidOut & { at: Date })[]): EnvelopeView {
  const dueOn = fund.plan?.dueOn ? isoDay(fund.plan.dueOn) : null
  const repeats = fund.plan?.repeats ?? false
  const target = decimalToNumber(fund.targetAmount)
  const [kind, goal, from] = [kindOf(fund), target > 0 ? cents(target) : null, repeats ? null : fund.plan?.paidFrom]
  return {
    id: fund.id, name: fund.name, kind, currency: fund.currency.toUpperCase(), sum: cents(decimalToNumber(fund.currentBalance)), goal, dueOn, repeats,
    ...standing({ kind, goal, dueOn, repeats }, from ? payments.filter((one) => one.at >= from) : payments, today),
    // «When an invoice is paid» was offered once without a sum and never ran: it is not a rule.
    rules: fund.rules.filter((rule) => rule.triggerType === PERCENT_RULE || rule.triggerType === MONTHLY_RULE).map((rule) => ({
      id: rule.id, share: rule.triggerType === PERCENT_RULE ? rule.percentage : null, monthly: rule.triggerType === MONTHLY_RULE ? rule.fixedAmount : null, active: rule.isActive,
    })),
  }
}

/** The organization's day and its currency. */
export async function envelopeScene(orgId: string, now: Date): Promise<{ settings: unknown; day: Date; today: string; own: string; dayOf: (at: Date) => string }> {
  const [org, own] = await Promise.all([prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>, resolveOrgDefaultCurrency(orgId)])
  const day = organizationToday(org?.settings, now).today
  return { settings: org?.settings, day, today: isoDay(day), own: own.toUpperCase(), dayOf: (at) => isoDay(organizationToday(org?.settings, at).today) }
}
type Scene = Awaited<ReturnType<typeof envelopeScene>>

/** Two years behind is another purchase. */
const PAID_DAYS = 731
/** What was paid out of each envelope for what it is kept for: as much as the bank sent, on the day it did. */
async function paidOut(orgId: string, funds: readonly StoredFund[], scene: Pick<Scene, "day" | "dayOf">): Promise<Map<string, (PaidOut & { at: Date })[]>> {
  const rows = withoutTakenBack(await prisma.fundTransaction.findMany({
    where: { organizationId: orgId, fundId: { in: funds.map((fund) => fund.id) }, relatedType: { in: [OF_BANK_LINE, OF_PAYMENT, TAKEN_BACK] }, createdAt: { gte: new Date(scene.day.getTime() - PAID_DAYS * 86_400_000) } }, select: MOVE,
  }) as StoredMove[])
  const out = new Map<string, (PaidOut & { at: Date })[]>()
  if (rows.length === 0) return out
  const ids = (type: string, kind?: string) => rows.filter((row) => row.relatedType === type).map((row) => headOf(row.relatedId)).filter((head) => !kind || head.startsWith(`${kind}:`)).map((head) => (kind ? head.split(":")[1] : head))
  const [lines, bills, orders] = await Promise.all([
    prisma.bankStatementLine.findMany({ where: { organizationId: orgId, id: { in: ids(OF_BANK_LINE) } }, select: { id: true, amount: true, bookedAt: true } }),
    prisma.billPayment.findMany({ where: { organizationId: orgId, id: { in: ids(OF_PAYMENT, "bill") } }, select: { id: true, amount: true, paymentDate: true } }),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, id: { in: ids(OF_PAYMENT, "order") } }, select: { id: true, amount: true, executedAt: true } }),
  ]) as [{ id: string; amount: unknown; bookedAt: Date }[], { id: string; amount: unknown; paymentDate: Date }[], { id: string; amount: number; executedAt: Date | null }[]]
  const known = new Map<string, PaidOut>([
    ...lines.map((one): [string, PaidOut] => [one.id, { on: isoDay(one.bookedAt), amount: cents(decimalToNumber(one.amount)) }]),
    ...bills.map((one): [string, PaidOut] => [`bill:${one.id}`, { on: scene.dayOf(one.paymentDate), amount: cents(decimalToNumber(one.amount)) }]),
    ...orders.flatMap((one): [string, PaidOut][] => (one.executedAt ? [[`order:${one.id}`, { on: scene.dayOf(one.executedAt), amount: cents(one.amount) }]] : [])),
  ])
  for (const row of rows) {
    const head = headOf(row.relatedId)
    const payment = known.get(row.relatedType === OF_PAYMENT ? head.split(":").slice(0, 2).join(":") : head)
    out.set(row.fundId, [...(out.get(row.fundId) ?? []), { ...(payment ?? { on: scene.dayOf(row.createdAt), amount: Math.abs(signed(row)) }), at: row.createdAt }])
  }
  return out
}
async function viewsOf(orgId: string, funds: readonly StoredFund[], scene: Pick<Scene, "day" | "dayOf" | "today">): Promise<EnvelopeView[]> {
  const paid = await paidOut(orgId, funds, scene)
  return funds.map((fund) => envelopeOf(fund, scene.today, paid.get(fund.id) ?? []))
}

export async function openEnvelopes(orgId: string, scene: Pick<Scene, "day" | "dayOf" | "today">): Promise<EnvelopeView[]> {
  return viewsOf(orgId, await prisma.fund.findMany({ where: { organizationId: orgId, isActive: true }, select: FUND, orderBy: { createdAt: "asc" } }) as StoredFund[], scene)
}
/** The envelopes a payment may be taken from: for «Biz ödəyirik». */
export const envelopesToPayFrom = async (orgId: string, today: string): Promise<EnvelopeOf[]> =>
  (await prisma.fund.findMany({ where: { organizationId: orgId, isActive: true, currentBalance: { gt: 0 } }, select: FUND, orderBy: { createdAt: "asc" } }) as StoredFund[])
    .map((fund) => envelopeOf(fund, today, [])).map(({ id, name, kind, currency, sum, due }) => ({ id, name, kind, currency, sum, due }))

/** What is on the accounts and in the desk, by currency, and how much of it nobody set aside. */
export async function freeMoney(orgId: string, scene: Scene, envelopes: readonly EnvelopeView[]): Promise<FreeMoney[]> {
  const [accounts, desk] = await Promise.all([loadAccountsNow(orgId), loadCashNow(orgId, scene.settings, (at) => organizationToday(scene.settings, at).today)])
  const codes = [...new Set([scene.own, ...accounts.map((one) => one.currency), ...(desk ? [desk.currency] : []), ...envelopes.map((one) => one.currency)])]
  return codes.map((currency) => {
    const mine = accounts.filter((one) => one.currency === currency)
    const known = mine.filter((one) => one.amount !== null)
    const inDesk = desk?.currency === currency ? desk.amount : null
    const cash = known.length === 0 && inDesk === null ? null : cents(known.reduce((sum, one) => sum + one.amount!, 0) + (inDesk ?? 0))
    const setAside = cents(envelopes.filter((one) => one.currency === currency).reduce((sum, one) => sum + one.sum, 0))
    return {
      currency, cash, on: known.map((one) => one.on!).sort()[0] ?? null, unknown: mine.length - known.length, desk: inDesk !== null, setAside,
      free: cash === null ? null : cents(cash - setAside),
    }
  }).filter((one) => one.currency === scene.own || one.cash !== null || one.setAside > 0)
}

/** A company that sold for a week does not know its month yet; one that sold for years pays by its last three. */
const [PACE_MIN_DAYS, PACE_DAYS] = [30, 90]
export async function loadPace(orgId: string, scene: Scene): Promise<Record<string, Pace>> {
  const since = new Date(scene.day.getTime() - (PACE_DAYS - 1) * 86_400_000)
  const paid: { currency: string; _sum: { amount: unknown }; _min: { paymentDate: Date | null } }[] = await prisma.invoicePayment.groupBy({
    by: ["currency"], where: { organizationId: orgId, paymentDate: { gte: since, lt: new Date(scene.day.getTime() + 86_400_000) } }, _sum: { amount: true }, _min: { paymentDate: true },
  })
  return Object.fromEntries(paid.filter((row) => row._min.paymentDate && decimalToNumber(row._sum.amount) > 0).map((row) => {
    const days = Math.min(PACE_DAYS, Math.max(PACE_MIN_DAYS, daysTo(isoDay(row._min.paymentDate!), scene.today) + 1))
    const perDay = decimalToNumber(row._sum.amount) / days
    return [row.currency.toUpperCase(), { perDay, monthly: cents(perDay * 30) }]
  }))
}
const NO_PACE: Pace = { perDay: 0, monthly: 0 }

// ─── What moved ──────────────────────────────────────────────────────────────

type StoredMove = { id: string; fundId: string; type: string; amount: unknown; description: string | null; relatedType: string | null; relatedId: string | null; createdBy: string | null; createdAt: Date }
const MOVE = { id: true, fundId: true, type: true, amount: true, description: true, relatedType: true, relatedId: true, createdBy: true, createdAt: true } as const
const signed = (move: Pick<StoredMove, "type" | "amount">) => (CREDITS.has(move.type) ? 1 : -1) * cents(decimalToNumber(move.amount))
/** `<line or payment>:<how many times it was taken before>` */
export const headOf = (key: string | null) => (key ?? "").split(":").slice(0, -1).join(":")

/** What was taken back is as if it had never been: neither of the two rows is told of. */
const withoutTakenBack = (rows: readonly StoredMove[]): StoredMove[] => {
  const back = new Set(rows.filter((row) => row.relatedType === TAKEN_BACK).map((row) => row.relatedId))
  return rows.filter((row) => row.relatedType !== TAKEN_BACK && !back.has(row.id))
}

async function tellMoves(orgId: string, rows: readonly StoredMove[], scene: Scene, readerId: string | null): Promise<EnvelopeMove[]> {
  const of = (type: string, read: (row: StoredMove) => string | null | undefined) => [...new Set(rows.filter((row) => row.relatedType === type).map(read).filter((id): id is string => !!id))]
  const paymentOf = (key: string) => key.slice(key.indexOf(":") + 1)
  const paid = of(OF_PAYMENT, (row) => headOf(row.relatedId))
  const [payments, lines, bills, orders, people] = await Promise.all([
    prisma.invoicePayment.findMany({ where: { organizationId: orgId, id: { in: of(FROM_PAYMENT, (row) => paymentOf(row.relatedId ?? "")) } }, select: { id: true, amount: true, invoice: { select: { invoiceNumber: true, recipientName: true, company: { select: { name: true } }, contact: { select: { fullName: true } } } } } }),
    prisma.bankStatementLine.findMany({ where: { organizationId: orgId, id: { in: of(OF_BANK_LINE, (row) => headOf(row.relatedId)) } }, select: { id: true, counterpartyName: true, category: true, bookedAt: true } }),
    prisma.billPayment.findMany({ where: { organizationId: orgId, id: { in: paid.filter((key) => key.startsWith("bill:")).map((key) => key.slice(5)) } }, select: { id: true, bill: { select: { id: true, vendorName: true, title: true } } } }),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, id: { in: paid.filter((key) => key.startsWith("order:")).map((key) => key.split(":")[1]) } }, select: { id: true, counterpartyName: true, purpose: true } }),
    prisma.user.findMany({ where: { organizationId: orgId, id: { in: of(BY_HAND, (row) => row.createdBy) } }, select: { id: true, name: true, email: true } }),
  ]) as [
    { id: string; amount: unknown; invoice: { invoiceNumber: string; recipientName: string | null; company: { name: string } | null; contact: { fullName: string } | null } }[],
    { id: string; counterpartyName: string | null; category: string | null; bookedAt: Date }[],
    { id: string; bill: { id: string; vendorName: string; title: string } }[],
    { id: string; counterpartyName: string; purpose: string }[],
    { id: string; name: string | null; email: string }[],
  ]
  const how = (row: StoredMove): MoveHow => {
    const amount = Math.abs(signed(row))
    switch (row.relatedType) {
      case FROM_PAYMENT: {
        const payment = payments.find((one) => one.id === paymentOf(row.relatedId ?? ""))
        const sum = payment ? cents(decimalToNumber(payment.amount)) : 0
        // The share as it was then: the rule may take another one now.
        if (payment) return { kind: "share", who: payment.invoice.company?.name ?? payment.invoice.recipientName ?? payment.invoice.contact?.fullName ?? null, sum, percent: sum > 0 ? Math.round((amount / sum) * 1000) / 10 : 0, number: payment.invoice.invoiceNumber }
        break
      }
      case FROM_MONTH: return { kind: "month", month: (row.relatedId ?? "").split(":")[1] ?? "" }
      case PAYMENT_TAKEN_BACK: return { kind: "lost" }
      case BY_HAND: {
        const person = people.find((one) => one.id === row.createdBy)
        return { kind: "hand", by: person ? person.name || person.email : null, mine: !!readerId && row.createdBy === readerId }
      }
      case OF_BANK_LINE: {
        const line = lines.find((one) => one.id === headOf(row.relatedId))
        if (line) return { kind: "bank", who: line.counterpartyName, category: line.category, on: isoDay(line.bookedAt) }
        break
      }
      case OF_PAYMENT: {
        const [kind, id] = headOf(row.relatedId).split(":")
        const bill = kind === "bill" ? bills.find((one) => one.id === id)?.bill : null
        const order = kind === "order" ? orders.find((one) => one.id === id) : null
        if (bill) return { kind: "paid", who: bill.vendorName, what: bill.title, href: `/finance/pay/bill-${bill.id}` }
        if (order) return { kind: "paid", who: order.counterpartyName, what: order.purpose, href: `/finance/pay/order-${order.id}` }
      }
    }
    return { kind: "note", text: row.description }
  }
  return rows.map((row) => ({ id: row.id, envelopeId: row.fundId, on: scene.dayOf(row.createdAt), amount: signed(row), how: how(row) }))
}

// ─── What the CRM asks ───────────────────────────────────────────────────────

/** Older than this nobody remembers what the money was for. */
const ASK_DAYS = 45
/**
 * The bank sent money an envelope was kept for: a tax, a salary, a bill the envelope is named after. Only a line somebody
 * already answered — what it is, the person said — and only of the days since the envelope is there: what left before was
 * never in it. `only` — one line, read again under the press.
 */
async function loadAsks(orgId: string, envelopes: readonly EnvelopeView[], openedOn: ReadonlyMap<string, string>, scene: Scene, only?: string): Promise<EnvelopeAsk[]> {
  if (envelopes.length === 0) return []
  const lines: {
    id: string; bookedAt: Date; amount: unknown; currency: string; counterpartyName: string | null; purpose: string | null; category: string | null; billPaymentId: string | null; paymentOrderId: string | null
    billPayment: { bill: { title: string; vendorName: string; category: string | null } } | null; paymentOrder: { purpose: string; counterpartyName: string } | null
  }[] = await prisma.bankStatementLine.findMany({
    where: {
      organizationId: orgId, status: "done", direction: "out", fundKeptAt: null, bookedAt: { gte: new Date(scene.day.getTime() - ASK_DAYS * 86_400_000) }, OR: [{ category: null }, { category: { not: "transfer" } }], ...(only ? { id: only } : {}),
    },
    select: {
      id: true, bookedAt: true, amount: true, currency: true, counterpartyName: true, purpose: true, category: true, billPaymentId: true, paymentOrderId: true,
      billPayment: { select: { bill: { select: { title: true, vendorName: true, category: true } } } }, paymentOrder: { select: { purpose: true, counterpartyName: true } },
    },
    orderBy: [{ bookedAt: "desc" }, { id: "asc" }], take: 300,
  })
  const found = lines.flatMap((line): (EnvelopeAsk & { paid: string | null })[] => {
    const [on, currency] = [isoDay(line.bookedAt), line.currency.toUpperCase()]
    const bill = line.billPayment?.bill
    const what = bill?.title ?? line.paymentOrder?.purpose ?? null
    const envelope = envelopeFor(
      { who: bill?.vendorName ?? line.counterpartyName, what: what ?? line.purpose, category: line.category ?? bill?.category, currency },
      envelopes.filter((one) => (openedOn.get(one.id) ?? "") <= on),
    )
    if (!envelope) return []
    const sum = cents(decimalToNumber(line.amount))
    return [{
      lineId: line.id, envelopeId: envelope.id, envelope: envelope.name, sum, take: Math.min(sum, envelope.sum), currency, on, who: bill?.vendorName ?? line.counterpartyName, category: line.category, what,
      paid: line.billPaymentId ? `bill:${line.billPaymentId}` : line.paymentOrderId ? `order:${line.paymentOrderId}` : null,
    }]
  })
  if (found.length === 0) return []
  const taken = withoutTakenBack(await prisma.fundTransaction.findMany({
    where: { organizationId: orgId, relatedType: { in: [OF_BANK_LINE, OF_PAYMENT, TAKEN_BACK] }, createdAt: { gte: new Date(scene.day.getTime() - (ASK_DAYS + 1) * 86_400_000) } }, select: MOVE,
  }) as StoredMove[])
  const done = new Set(taken.map((row) => headOf(row.relatedId)))
  // An order carried out names the moment too: `order:<id>:<moment>`.
  const isDone = (key: string) => done.has(key) || [...done].some((one) => one.startsWith(`${key}:`))
  return found.filter((ask) => !done.has(ask.lineId) && !(ask.paid && isDone(ask.paid))).map(({ paid: _paid, ...ask }) => ask)
}

/** The questions alone, for «Bank»; `only` — the one just pressed. */
export async function loadAsksNow(orgId: string, only?: string, now = new Date()): Promise<EnvelopeAsk[]> {
  const scene = await envelopeScene(orgId, now)
  const funds: StoredFund[] = await prisma.fund.findMany({ where: { organizationId: orgId, isActive: true }, select: FUND, orderBy: { createdAt: "asc" } })
  return loadAsks(orgId, await viewsOf(orgId, funds, scene), new Map(funds.map((fund) => [fund.id, scene.dayOf(fund.createdAt)])), scene, only)
}

// ─── What the CRM knows of how much ──────────────────────────────────────────

/** The VAT is paid until the 20th of the next month. */
const VAT_DAY = 20
async function loadHints(orgId: string, scene: Scene): Promise<EnvelopeHints> {
  const thisMonth = scene.today.slice(0, 7)
  const first = new Date(`${thisMonth}-01T00:00:00.000Z`)
  const before = isoDay(new Date(first.getTime() - 86_400_000)).slice(0, 7)
  const [invoices, salaries] = await Promise.all([
    prisma.eQaimeInvoice.findMany({ where: { organizationId: orgId, issuedAt: { gte: new Date(`${before}-01T00:00:00.000Z`) }, status: { notIn: DEAD_E_QAIME_STATUSES } }, select: { direction: true, kind: true, issuedAt: true, vatAmount: true }, take: 5_000 }),
    prisma.bankStatementLine.findMany({ where: { organizationId: orgId, status: "done", direction: "out", category: "salary", currency: scene.own, bookedAt: { gte: new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 3, 1)), lt: first } }, select: { bookedAt: true, amount: true } }),
  ]) as [{ direction: string; kind: string | null; issuedAt: Date; vatAmount: unknown }[], { bookedAt: Date; amount: unknown }[]]
  const vatOf = (month: string) => cents(invoices.filter((row) => scene.dayOf(row.issuedAt).startsWith(month)).reduce((sum, row) => {
    const side = sideOf(row)
    return side ? sum + (side.side === "sold" ? 1 : -1) * side.sign * decimalToNumber(row.vatAmount) : sum
  }, 0))
  const next = isoDay(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, VAT_DAY)))
  // Until the 20th the month behind is still to be paid; after it — the one that runs.
  const months: [string, string][] = Number(scene.today.slice(8, 10)) <= VAT_DAY ? [[before, `${thisMonth}-${VAT_DAY}`], [thisMonth, next]] : [[thisMonth, next]]
  const vat = months.map(([month, due]) => ({ sum: vatOf(month), month, due })).find((one) => one.sum >= 1) ?? null
  const habit = monthlyHabit(salaries.map((row) => ({ on: isoDay(row.bookedAt), amount: decimalToNumber(row.amount) })))
  return {
    tax: scene.own === "AZN" ? vat : null,
    salary: habit && { sum: habit.amount, day: habit.day, due: nextDue(`${before}-${String(Math.min(habit.day, 28)).padStart(2, "0")}`, true, addDays(scene.today, 1))! },
  }
}

// ─── The two screens ─────────────────────────────────────────────────────────

const HISTORY = 60

export async function loadEnvelopeBoard(orgId: string, readerId: string | null, now = new Date()): Promise<EnvelopeBoard> {
  const scene = await envelopeScene(orgId, now)
  const funds: StoredFund[] = await prisma.fund.findMany({ where: { organizationId: orgId }, select: FUND, orderBy: { createdAt: "asc" } })
  const open = funds.filter((fund) => fund.isActive)
  const envelopes = await viewsOf(orgId, open, scene)
  const [money, pace, asks, moves, hints] = await Promise.all([
    freeMoney(orgId, scene, envelopes), loadPace(orgId, scene), loadAsks(orgId, envelopes, new Map(open.map((fund) => [fund.id, scene.dayOf(fund.createdAt)])), scene),
    prisma.fundTransaction.findMany({ where: { organizationId: orgId, fundId: { in: open.map((fund) => fund.id) } }, select: MOVE, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: HISTORY }) as Promise<StoredMove[]>,
    loadHints(orgId, scene),
  ])
  return {
    today: scene.today, money, envelopes, pace, asks, hints, moves: await tellMoves(orgId, withoutTakenBack(moves), scene, readerId),
    closed: funds.filter((fund) => !fund.isActive).map((fund) => ({ id: fund.id, name: fund.name, kind: kindOf(fund), on: scene.dayOf(fund.updatedAt) })).reverse(),
  }
}

const PAST_MONTHS = 3

export async function loadEnvelopeCard(orgId: string, readerId: string | null, id: string, now = new Date()): Promise<EnvelopeCard | null> {
  const scene = await envelopeScene(orgId, now)
  const fund: StoredFund | null = await prisma.fund.findFirst({ where: { id, organizationId: orgId }, select: FUND })
  if (!fund) return null
  const [year, month] = [scene.day.getUTCFullYear(), scene.day.getUTCMonth()]
  const [all, pace, latest, later, hints] = await Promise.all([
    openEnvelopes(orgId, scene), loadPace(orgId, scene),
    prisma.fundTransaction.findMany({ where: { organizationId: orgId, fundId: id }, select: MOVE, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: HISTORY }) as Promise<StoredMove[]>,
    // Everything since the first column of the chart: what was in it then is what is in it now, less what moved after.
    prisma.fundTransaction.findMany({ where: { organizationId: orgId, fundId: id, createdAt: { gte: new Date(Date.UTC(year, month - PAST_MONTHS, 25)) } }, select: MOVE }) as Promise<StoredMove[]>,
    loadHints(orgId, scene),
  ])
  const envelope = all.find((one) => one.id === id) ?? (await viewsOf(orgId, [fund], scene))[0]
  const openedOn = scene.dayOf(fund.createdAt)
  const [money, asks] = await Promise.all([freeMoney(orgId, scene, all), fund.isActive ? loadAsks(orgId, all, new Map([[id, openedOn]]), scene) : []])
  const moves = await tellMoves(orgId, withoutTakenBack(latest), scene, readerId)
  const ofMonth = withoutTakenBack(later).filter((row) => (row.relatedType === FROM_PAYMENT || row.relatedType === FROM_MONTH) && scene.dayOf(row.createdAt).startsWith(scene.today.slice(0, 7)))
  const ends = Array.from({ length: PAST_MONTHS }, (_, index) => isoDay(new Date(Date.UTC(year, month - PAST_MONTHS + 1 + index, 0)))).filter((on) => on >= openedOn)
  return {
    today: scene.today, envelope, open: fund.isActive, pace: pace[envelope.currency] ?? NO_PACE, asks: asks.filter((ask) => ask.envelopeId === id), hints, moves,
    money: money.find((one) => one.currency === envelope.currency) ?? { currency: envelope.currency, cash: null, on: null, unknown: 0, desk: false, setAside: envelope.sum, free: null },
    thisMonth: { sum: cents(ofMonth.reduce((sum, row) => sum + signed(row), 0)), count: ofMonth.length },
    past: ends.map((on) => ({ on, sum: cents(envelope.sum - later.filter((row) => scene.dayOf(row.createdAt) > on).reduce((sum, row) => sum + signed(row), 0)) })),
  }
}
