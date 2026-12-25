/**
 * The money of «Hesabatlar» (owner 2026-12-25: «исправь» to the list of what the page counted wrongly).
 *
 * Until that day the «Sales forecast» chart was drawn by a formula — a sine wave over an average, under fixed month
 * names, with its past half labelled «actual»; manats and dollars were one sum; the «monthly» contracts figure was the
 * whole value of every active contract; and the top clients were the first hundred companies the database returned, by
 * the value of all their contracts, drafts and cancelled ones included.
 *
 * - **Won** stands in the month the deal moved to a won stage. A deal that never moved in the CRM has no such day: it is
 *   in the total, not in the chart, and `undatedWon` says how many there are.
 * - **Expected** is each open deal's amount × its own probability, in the month it is due to close. A deal with no date,
 *   or one already past, is not placed anywhere: `unplacedOpen` counts them.
 * - **One currency at a time**: there are no exchange rates.
 */
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { dealStageRule, openDealWhere, reportingZone } from "@/lib/crm-metrics"
import { cents, codeOf, currenciesOf } from "@/lib/finance/open-items"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { zoneDay } from "@/lib/sequence-touch-digest"

export const MONTHS_BACK = 5
export const MONTHS_AHEAD = 5
export const TOP_CLIENTS = 10

export interface WonDeal { amount: number; currency: string | null; wonAt: Date | null }
export interface OpenDeal { amount: number; currency: string | null; probability: number; expectedClose: Date | null }
export interface MonthFigure { month: string; won: number; expected: number }
export interface CurrencyFigures {
  currency: string
  won: { amount: number; count: number; average: number }
  open: { amount: number; count: number }
  months: MonthFigure[]
  undatedWon: number
  unplacedOpen: number
}

/** «2026-12» moved by whole months. */
export function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split("-").map(Number)
  const moved = new Date(Date.UTC(year, number - 1 + by, 1))
  return moved.toISOString().slice(0, 7)
}

export function buildSalesFigures(input: { won: readonly WonDeal[]; open: readonly OpenDeal[]; own: string; now: Date; zone: string }): CurrencyFigures[] {
  const { won, open, own, now, zone } = input
  const today = zoneDay(now, zone).day
  const current = today.slice(0, 7)
  const calendar = Array.from({ length: MONTHS_BACK + 1 + MONTHS_AHEAD }, (_, index) => shiftMonth(current, index - MONTHS_BACK))

  return currenciesOf([...won, ...open], own).map((currency) => {
    const wonHere = won.filter((deal) => codeOf(deal, own) === currency)
    const openHere = open.filter((deal) => codeOf(deal, own) === currency)
    const wonIn = new Map<string, number>()
    const expectedIn = new Map<string, number>()
    let undatedWon = 0
    let unplacedOpen = 0
    for (const deal of wonHere) {
      if (!deal.wonAt) { undatedWon += 1; continue }
      const month = zoneDay(deal.wonAt, zone).day.slice(0, 7)
      wonIn.set(month, (wonIn.get(month) ?? 0) + deal.amount)
    }
    for (const deal of openHere) {
      // A closing date is a day typed into a form, kept as midnight UTC: it is read as that day, in no zone.
      const day = deal.expectedClose?.toISOString().slice(0, 10)
      if (!day || day < today) { unplacedOpen += 1; continue }
      const month = day.slice(0, 7)
      expectedIn.set(month, (expectedIn.get(month) ?? 0) + deal.amount * Math.min(100, Math.max(0, deal.probability)) / 100)
    }
    const total = cents(wonHere.reduce((sum, deal) => sum + deal.amount, 0))
    return {
      currency,
      won: { amount: total, count: wonHere.length, average: wonHere.length ? cents(total / wonHere.length) : 0 },
      open: { amount: cents(openHere.reduce((sum, deal) => sum + deal.amount, 0)), count: openHere.length },
      months: calendar.map((month) => ({ month, won: cents(wonIn.get(month) ?? 0), expected: cents(expectedIn.get(month) ?? 0) })),
      undatedWon,
      unplacedOpen,
    }
  })
}

export interface SalesFigures {
  byCurrency: CurrencyFigures[]
  /** The month that is running, «YYYY-MM», by the organization's calendar. */
  currentMonth: string
  topClients: Array<{ companyId: string; name: string; currency: string; amount: number }>
  activeContracts: { count: number; byCurrency: Array<{ currency: string; amount: number }> }
}

type Money = { currency: string | null; _sum: { valueAmount: unknown } }

export async function loadSalesFigures(orgId: string, now: Date): Promise<SalesFigures> {
  const [rule, own, organization] = await Promise.all([
    dealStageRule(orgId),
    resolveOrgDefaultCurrency(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>,
  ])
  const zone = reportingZone(null, organizationTimezone(organization?.settings))
  const wonWhere = { organizationId: orgId, stage: { in: [...rule.won] } }

  const [won, open, clients, contracts]: [
    Array<{ valueAmount: unknown; currency: string | null; stageChangedAt: Date | null }>,
    Array<{ valueAmount: unknown; currency: string | null; probability: number | null; expectedClose: Date | null }>,
    Array<Money & { companyId: string | null }>,
    Array<Money & { _count: { _all: number } }>,
  ] = await Promise.all([
    prisma.deal.findMany({ where: wonWhere, select: { valueAmount: true, currency: true, stageChangedAt: true } }),
    prisma.deal.findMany({ where: { organizationId: orgId, ...openDealWhere(rule) }, select: { valueAmount: true, currency: true, probability: true, expectedClose: true } }),
    prisma.deal.groupBy({ by: ["companyId", "currency"], where: { ...wonWhere, companyId: { not: null } }, _sum: { valueAmount: true } }),
    // «renewing» is a contract in force whose renewal is being signed (lib/clm).
    prisma.contract.groupBy({ by: ["currency"], where: { organizationId: orgId, status: { in: ["active", "renewing"] } }, _sum: { valueAmount: true }, _count: { _all: true } }),
  ])

  const amount = (value: unknown) => decimalToNumber(value as never)
  const byCurrency = buildSalesFigures({
    won: won.map((deal) => ({ amount: amount(deal.valueAmount), currency: deal.currency, wonAt: deal.stageChangedAt })),
    open: open.map((deal) => ({ amount: amount(deal.valueAmount), currency: deal.currency, probability: deal.probability ?? 0, expectedClose: deal.expectedClose })),
    own, now, zone,
  })

  // The first of each currency: a list that ranked manats against dollars would be ranking nothing.
  const ranked = byCurrency.flatMap(({ currency }) => clients
    .filter((row) => codeOf(row, own) === currency)
    .map((row) => ({ companyId: row.companyId as string, currency, amount: cents(amount(row._sum.valueAmount)) }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, TOP_CLIENTS))
  const companies: Array<{ id: string; name: string }> = ranked.length === 0 ? [] : await prisma.company.findMany({
    where: { organizationId: orgId, id: { in: [...new Set(ranked.map((row) => row.companyId))] } },
    select: { id: true, name: true },
  })
  const nameOf = new Map(companies.map((company) => [company.id, company.name]))

  return {
    byCurrency,
    currentMonth: zoneDay(now, zone).day.slice(0, 7),
    topClients: ranked.map((row) => ({ ...row, name: nameOf.get(row.companyId) ?? "—" })),
    activeContracts: {
      count: contracts.reduce((sum, row) => sum + row._count._all, 0),
      byCurrency: contracts.map((row) => ({ currency: codeOf(row, own), amount: cents(amount(row._sum.valueAmount)) })).sort((a, b) => b.amount - a.amount),
    },
  }
}

export type TaskStage = "todo" | "in_progress" | "done" | "cancelled"
const TASK_STAGE: Record<string, TaskStage> = {
  backlog: "todo", todo: "todo", pending: "todo",
  in_progress: "in_progress", testing: "in_progress", review: "in_progress",
  done: "done", completed: "done", cancelled: "cancelled",
}

/** Both spellings of a finished task are finished; a cancelled one is neither done nor left to do. */
export function taskFigures(rows: ReadonlyArray<{ status: string; count: number }>) {
  const count: Record<TaskStage, number> = { todo: 0, in_progress: 0, done: 0, cancelled: 0 }
  for (const row of rows) count[TASK_STAGE[row.status] ?? "todo"] += row.count
  const counted = count.todo + count.in_progress + count.done
  return {
    byStatus: (Object.keys(count) as TaskStage[]).filter((status) => count[status] > 0).map((status) => ({ status, count: count[status] })),
    completionRate: counted > 0 ? Math.round((count.done / counted) * 100) : 0,
  }
}
