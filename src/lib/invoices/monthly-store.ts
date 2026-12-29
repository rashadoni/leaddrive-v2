/**
 * What «Hər ay» shows, read from the database: every schedule of the organization and every contract that bills monthly,
 * with the nearest invoice of each, the last one it made and what comes in the month ahead. The days and the sums are
 * those the finance job will make (schedule.ts, contract-months.ts): the screen counts nothing of its own.
 * Runs inside the tenant scope of the route.
 */
import type { Prisma } from "@prisma/client"
import { BILLED_PROTOCOL_SELECT, billedProtocolsWhere, comingContractMonths, type BilledContract } from "@/lib/clm/contract-months"
import { cents, codeOf, daysOverdue } from "@/lib/finance/open-items"
import { organizationToday } from "@/lib/finance/today"
import { calculateInvoiceTotals, calculateItemTotal, getPaymentTermsDays } from "@/lib/invoice-calculations"
import { groupOf } from "@/lib/invoices/board"
import { byMonth, type LastInvoice, type MonthlyAnswer, type MonthlyCard, type MonthlyRow, type MonthSum, type MonthTile } from "@/lib/invoices/monthly"
import { addDays } from "@/lib/invoices/reminder-plan"
import { comingRuns, invoiceTerms, isoOf, itemsOn, priceMonths, readNextPrices, scheduleDays, totalOf, type PricedItem } from "@/lib/invoices/schedule"
import { sellerOf } from "@/lib/invoices/screen-data"
import { vatPercent } from "@/lib/invoices/vat-rate"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { normalizeTaxRate } from "@/lib/validation/numeric"

const NOT_COUNTED = ["cancelled", "refunded"]
const SCHEDULES_MAX = 2_000
/** How far a contract's nearest month is looked for: one that starts next year is still in the list. */
const CONTRACT_REACH_DAYS = 400
const TILES_BACK = 12
const TILES_AHEAD = 3
/** A schedule may make many invoices in the month of the band: a daily one, thirty-one. */
const RUNS_MAX = 40

const SCHEDULE = { include: { items: { orderBy: { sortOrder: "asc" } } } } satisfies Prisma.RecurringInvoiceDefaultArgs
type Stored = Prisma.RecurringInvoiceGetPayload<typeof SCHEDULE>
const INVOICE = { id: true, invoiceNumber: true, status: true, balanceDue: true, totalAmount: true, paidAmount: true, currency: true, dueDate: true, issueDate: true, paidAt: true, recurringInvoiceId: true, recurringRunAt: true, contractId: true, billingMonth: true } satisfies Prisma.InvoiceSelect
type Made = Prisma.InvoiceGetPayload<{ select: typeof INVOICE }>

interface Scene { orgId: string; today: Date; iso: string; own: string; name: string | null; settings: unknown }
async function scene(orgId: string, now: Date): Promise<Scene> {
  const [org, own] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }) as Promise<{ name: string; settings: unknown } | null>,
    resolveOrgDefaultCurrency(orgId),
  ])
  const { today } = organizationToday(org?.settings, now)
  return { orgId, today, iso: isoOf(today), own, name: org?.name ?? null, settings: org?.settings }
}

const pricedOf = (rule: Stored): PricedItem[] => rule.items.map((item) => ({ id: item.id, quantity: decimalToNumber(item.quantity), unitPrice: decimalToNumber(item.unitPrice), discount: decimalToNumber(item.discount ?? 0) }))
/** What the invoice of a day comes to. */
const amountOn = (rule: Stored, day: string) => totalOf(itemsOn(pricedOf(rule), readNextPrices(rule.nextPrices), day), rule.taxRate, rule.includeVat)

const madeDay = (invoice: Made) => isoOf(invoice.recurringRunAt ?? invoice.issueDate)
function lastOf(invoice: Made | undefined, today: Date): LastInvoice | null {
  if (!invoice) return null
  const late = daysOverdue(invoice.dueDate, today)
  const group = groupOf(invoice.status, decimalToNumber(invoice.balanceDue), late)
  return { id: invoice.id, number: invoice.invoiceNumber, day: madeDay(invoice), group, late: group === "late" ? late : 0 }
}

type Company = { id: string; name: string; email: string | null }
interface Prepared { row: Omit<MonthlyRow, "days">; runs: { day: string; amount: number }[] }

function scheduleRow(rule: Stored, at: Scene, company: Company | null, last: Made | undefined): Prepared {
  const runs = comingRuns(rule, RUNS_MAX).map((day) => ({ day: isoOf(day), amount: amountOn(rule, isoOf(day)) }))
  const change = readNextPrices(rule.nextPrices)
  const next = runs[0]?.day ?? null
  const ahead = (rule.skippedDays ?? []).filter((day) => day >= at.iso && (!next || day < next)).sort()
  // A schedule that has made its last invoice has no day to go on from (recurring-issue.ts).
  const state = rule.isActive && next ? "runs" : !rule.isActive && rule.nextRunDate ? "stopped" : "over"
  return {
    runs,
    row: {
      kind: "schedule", id: rule.id, customer: company?.name ?? null, what: rule.title, contract: null, currency: codeOf(rule, at.own),
      amount: runs[0]?.amount ?? totalOf(pricedOf(rule), rule.taxRate, rule.includeVat), frequency: rule.frequency, intervalCount: rule.intervalCount, state, next, sends: rule.autoSend,
      change: change && state !== "over" ? { from: change.from, amount: amountOn(rule, change.from), toldAt: change.told?.at ?? null } : null,
      skipped: state === "runs" ? ahead[0] ?? null : null, last: lastOf(last, at.today), email: rule.recipientEmail?.trim() || company?.email || null,
    },
  }
}

function contractRow(one: BilledContract, at: Scene, last: Made | undefined): Prepared | null {
  const [nearest] = one.months
  if (!nearest) return null
  const { contract } = one
  return {
    runs: one.months.map((month) => ({ day: month.day, amount: month.total })),
    row: {
      kind: "contract", id: one.id, customer: contract.company?.name ?? contract.contact?.fullName ?? null, what: contract.title, contract: contract.contractNumber, currency: codeOf({ currency: nearest.currency }, at.own),
      amount: nearest.total, frequency: "monthly", intervalCount: 1, state: "runs", next: nearest.day, sends: false, change: null, skipped: null, last: lastOf(last, at.today), email: null,
    },
  }
}

export async function loadMonthly(orgId: string, now = new Date()): Promise<MonthlyAnswer> {
  const at = await scene(orgId, now)
  const [rules, protocols] = await Promise.all([
    prisma.recurringInvoice.findMany({ where: { organizationId: orgId }, ...SCHEDULE, orderBy: { createdAt: "desc" }, take: SCHEDULES_MAX }) as Promise<Stored[]>,
    prisma.contractDocument.findMany({ where: billedProtocolsWhere(orgId), select: BILLED_PROTOCOL_SELECT }),
  ])
  const contracts = comingContractMonths(protocols, at.today, addDays(at.iso, CONTRACT_REACH_DAYS), TILES_AHEAD)
  const companyIds = [...new Set(rules.flatMap((rule) => rule.companyId ?? []))]
  const [companies, bySchedule, byContract] = await Promise.all([
    companyIds.length === 0 ? [] : prisma.company.findMany({ where: { organizationId: orgId, id: { in: companyIds } }, select: { id: true, name: true, email: true } }) as Promise<Company[]>,
    rules.length === 0 ? [] : prisma.invoice.findMany({ where: { organizationId: orgId, recurringInvoiceId: { in: rules.map((rule) => rule.id) }, status: { notIn: NOT_COUNTED } }, orderBy: [{ recurringRunAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }], distinct: ["recurringInvoiceId"], select: INVOICE }) as Promise<Made[]>,
    contracts.length === 0 ? [] : prisma.invoice.findMany({ where: { organizationId: orgId, contractId: { in: contracts.map((one) => one.id) }, billingMonth: { not: null }, status: { notIn: NOT_COUNTED } }, orderBy: { billingMonth: "desc" }, distinct: ["contractId"], select: INVOICE }) as Promise<Made[]>,
  ])
  const companyOf = new Map(companies.map((company) => [company.id, company]))
  const lastOfRule = new Map(bySchedule.map((invoice) => [invoice.recurringInvoiceId, invoice]))
  const lastOfContract = new Map(byContract.map((invoice) => [invoice.contractId, invoice]))
  const prepared = [
    ...rules.map((rule) => scheduleRow(rule, at, rule.companyId ? companyOf.get(rule.companyId) ?? null : null, lastOfRule.get(rule.id))),
    ...contracts.map((one) => contractRow(one, at, lastOfContract.get(one.id))).filter((one): one is Prepared => !!one),
  ]

  // This month while anything of it is still ahead; an invoice the job has not reached yet is of this month too.
  const present = at.iso.slice(0, 7)
  const month = prepared.flatMap(({ runs }) => runs.map(({ day }) => (day.slice(0, 7) < present ? present : day.slice(0, 7)))).sort()[0] ?? present
  const made: Made[] = month !== present ? [] : await prisma.invoice.findMany({
    where: {
      organizationId: orgId, status: { notIn: NOT_COUNTED },
      OR: [{ recurringInvoiceId: { not: null }, recurringRunAt: { gte: new Date(`${month}-01T00:00:00.000Z`), lt: new Date(`${addDays(`${month}-28`, 7).slice(0, 7)}-01T00:00:00.000Z`) } }, { contractId: { not: null }, billingMonth: month }],
    },
    select: INVOICE, take: 5_000,
  })
  const sums = new Map<string, MonthSum>()
  const put = (currency: string, day: string, amount: number, done: boolean) => {
    const sum = sums.get(currency) ?? { currency, total: 0, count: 0, made: 0, days: [] }
    const one = sum.days.find((row) => row.day === day) ?? sum.days[sum.days.push({ day, amount: 0, count: 0, made: 0 }) - 1]
    one.amount = cents(one.amount + amount); one.count += 1; if (done) one.made += 1
    sum.total = cents(sum.total + amount); sum.count += 1; if (done) sum.made += 1
    sums.set(currency, sum)
  }
  const days = new Map<string, string[]>()
  const mark = (key: string, day: string) => days.set(key, [...(days.get(key) ?? []), day])
  for (const invoice of made) {
    put(codeOf(invoice, at.own), madeDay(invoice), decimalToNumber(invoice.totalAmount), true)
    mark(invoice.recurringInvoiceId ? `schedule:${invoice.recurringInvoiceId}` : `contract:${invoice.contractId}`, madeDay(invoice))
  }
  for (const { row, runs } of prepared) for (const run of runs) {
    if (run.day.slice(0, 7) !== month && !(month === present && run.day < at.iso)) continue
    // A day behind that is not made yet is made within hours: it stands on today.
    const day = run.day < `${month}-01` ? at.iso : run.day
    put(row.currency, day, run.amount, false)
    mark(`${row.kind}:${row.id}`, day)
  }

  const rank = { runs: 0, stopped: 1, over: 2 }
  const rows = prepared.map(({ row }): MonthlyRow => ({ ...row, days: days.get(`${row.kind}:${row.id}`) ?? [] }))
    .sort((a, b) => rank[a.state] - rank[b.state] || (a.next ?? "").localeCompare(b.next ?? "") || (a.customer ?? "").localeCompare(b.customer ?? "", "az"))
  const ahead = rows.filter((row) => row.kind === "schedule" && row.next).map((row) => row.next!).sort()[0] ?? null
  const first = ahead && ahead > at.iso ? ahead : at.iso
  return {
    letter: { company: sellerOf(at.name, at.settings, orgId).name, language: String((at.settings as { language?: unknown } | null)?.language ?? "az") },
    month, today: at.iso, rows, sums: [...sums.values()].sort((a, b) => Number(b.currency === at.own) - Number(a.currency === at.own) || b.total - a.total),
    priceMonths: [0, 1, 2].map((shift) => { const [year, number] = first.split("-").map(Number); return isoOf(new Date(Date.UTC(year, number - 1 + shift, 1))) }),
  }
}

function tileOf(invoice: Made, today: Date): MonthTile {
  const last = lastOf(invoice, today)!
  return {
    day: last.day, state: last.group, amount: decimalToNumber(invoice.totalAmount), late: last.late,
    invoice: { id: invoice.id, number: invoice.invoiceNumber, dueDate: invoice.dueDate ? isoOf(invoice.dueDate) : null, paidAt: invoice.paidAt ? isoOf(invoice.paidAt) : null },
  }
}

/** The last twelve of what was and the nearest three of what will be. */
function tilesOf(invoices: Made[], runs: { day: string; amount: number }[], at: Scene, rule?: Stored): MonthTile[] {
  const past = invoices.map((invoice) => tileOf(invoice, at.today))
  const ahead: MonthTile[] = runs.slice(0, TILES_AHEAD).map((run) => ({ day: run.day, state: "coming", amount: run.amount, late: 0, invoice: null }))
  if (rule) {
    // A month of months, a day of anything else: a schedule whose day was moved is not shown twice in a month.
    const keyOf = (day: string) => (byMonth(rule) ? day.slice(0, 7) : day)
    const known = new Set([...past, ...ahead].map((tile) => keyOf(tile.day)))
    const bare = (day: string, state: MonthTile["state"]): MonthTile => ({ day, state, amount: 0, late: 0, invoice: null })
    const [first, newest] = [past.map((tile) => tile.day).sort()[0], past.map((tile) => tile.day).sort().at(-1)]
    const over = !rule.isActive && !rule.nextRunDate
    for (const day of rule.skippedDays ?? []) {
      if (known.has(keyOf(day)) || (first && day < first && day < at.iso)) continue
      known.add(keyOf(day)); (day < at.iso ? past : ahead).push(bare(day, day < at.iso ? "skipped" : "passes"))
    }
    // The days it stood: they were days of the schedule, and nothing was made.
    if (first) for (const date of scheduleDays({ ...rule, skippedDays: [] }, new Date(at.today.getTime() - 86_400_000))) {
      const day = isoOf(date)
      if (day > first && !(over && day > newest!) && !known.has(keyOf(day)) && !(rule.isActive && rule.nextRunDate && day >= isoOf(rule.nextRunDate))) { known.add(keyOf(day)); past.push(bare(day, "none")) }
    }
  }
  const sorted = (tiles: MonthTile[]) => tiles.sort((a, b) => a.day.localeCompare(b.day))
  return [...sorted(past).slice(-TILES_BACK), ...sorted(ahead).slice(0, TILES_AHEAD)]
}

const receivedOf = (invoices: Made[], tiles: MonthTile[]) => ({
  count: invoices.length,
  amount: cents(invoices.reduce((sum, invoice) => sum + decimalToNumber(invoice.paidAmount), 0)),
  paid: tiles.filter((tile) => tile.state === "paid").length, late: tiles.filter((tile) => tile.state === "late").length,
})

/** The card of a schedule, or of a contract («c-<id>»); null — there is none here. */
export async function loadMonthlyCard(orgId: string, key: string, now = new Date()): Promise<MonthlyCard | null> {
  const at = await scene(orgId, now)
  const language = String((at.settings as { language?: unknown } | null)?.language ?? "az")
  const seller = sellerOf(at.name, at.settings, orgId)
  const invoicesOf = (where: Prisma.InvoiceWhereInput) => prisma.invoice.findMany({ where: { organizationId: orgId, status: { notIn: NOT_COUNTED }, ...where }, orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }], select: INVOICE, take: TILES_BACK }) as Promise<Made[]>

  if (key.startsWith("c-")) {
    const id = key.slice(2)
    const protocols = await prisma.contractDocument.findMany({ where: { ...billedProtocolsWhere(orgId), contractId: id }, select: BILLED_PROTOCOL_SELECT })
    const [one] = comingContractMonths(protocols, at.today, addDays(at.iso, CONTRACT_REACH_DAYS), TILES_AHEAD)
    const invoices = await invoicesOf({ contractId: id, billingMonth: { not: null } })
    const made = one ? contractRow(one, at, invoices[0]) : null
    if (!one || !made) return null
    const [nearest] = one.months
    const tiles = tilesOf(invoices, made.runs, at)
    const lines = nearest.lines.map((line) => { const quantity = line.quantity ?? 1; return { name: line.name, description: line.unit ?? null, quantity, unitPrice: line.unitPrice, discount: 0, total: cents(quantity * line.unitPrice) } })
    return {
      ...made.row, days: [], title: one.contract.title, tiles, received: receivedOf(invoices, tiles), dueDays: nearest.paymentDays, endDate: one.contract.endDate ? isoOf(one.contract.endDate) : null, maxOccurrences: null, totalGenerated: invoices.length,
      companyEmail: null, recipientEmail: null, priceMonths: [], canSkip: false, seller,
      sheet: { language: "az", day: nearest.day, dueDate: addDays(nearest.day, nearest.paymentDays), lines, subtotal: nearest.subtotal, discount: nearest.discount, vat: nearest.vatRate > 0 ? vatPercent(nearest.vatRate) : null, tax: nearest.tax, total: nearest.total, notes: null, terms: null },
    }
  }

  const rule: Stored | null = await prisma.recurringInvoice.findFirst({ where: { id: key, organizationId: orgId }, ...SCHEDULE })
  if (!rule) return null
  const [company, invoices] = await Promise.all([
    rule.companyId ? prisma.company.findFirst({ where: { id: rule.companyId, organizationId: orgId }, select: { id: true, name: true, email: true } }) as Promise<Company | null> : null,
    invoicesOf({ recurringInvoiceId: rule.id }),
  ])
  const { row, runs } = scheduleRow(rule, at, company, invoices[0])
  const tiles = tilesOf(invoices, runs, at, rule)
  const terms = invoiceTerms(rule.paymentTerms)
  const dueDays = getPaymentTermsDays(terms.paymentTerms, terms.paymentTermsDays)
  // A stopped one is drawn as it would go on from today.
  const day = row.next ?? at.iso
  const items = itemsOn(rule.items.map((item) => ({ ...item, quantity: decimalToNumber(item.quantity), unitPrice: decimalToNumber(item.unitPrice), discount: decimalToNumber(item.discount ?? 0) })), readNextPrices(rule.nextPrices), day)
  const totals = calculateInvoiceTotals(items, "percentage", 0, normalizeTaxRate(rule.taxRate || 0), rule.includeVat)
  return {
    ...row, days: [], title: rule.title, tiles, received: receivedOf(invoices, tiles), dueDays, endDate: rule.endDate ? isoOf(rule.endDate) : null, maxOccurrences: rule.maxOccurrences, totalGenerated: rule.totalGenerated,
    companyEmail: company?.email ?? null, recipientEmail: rule.recipientEmail?.trim() || null, priceMonths: priceMonths(comingRuns(rule, TILES_AHEAD)), canSkip: row.state === "runs" && runs.length > 1, seller,
    sheet: {
      language, day, dueDate: addDays(day, dueDays), lines: items.map((item) => ({ name: item.name, description: item.description, quantity: item.quantity, unitPrice: item.unitPrice, discount: item.discount, total: calculateItemTotal(item) })),
      subtotal: totals.subtotal, discount: 0, vat: rule.includeVat ? vatPercent(rule.taxRate) : null, tax: totals.taxAmount, total: totals.totalAmount, notes: rule.notes, terms: rule.termsAndConditions,
    },
  }
}
