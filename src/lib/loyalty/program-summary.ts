/**
 * «Как идёт программа» — the loyalty dashboard (owner 2026-12-06, mockup
 * «Панель лояльности» — «Давай»: «я смотрю на панель, ничего не понимаю»).
 *
 * One place decides every number the dashboard shows, from the movements the
 * till and the portal already write, so the screen cannot say more than this:
 *
 *   • A VISIT is a day on which the staff credited the card (an `earn` with a
 *     `createdBy` and no `referenceId` — an invoice paid or a deal won is not
 *     the customer at the till). Two purchases on one day are one visit.
 *     A visit is a RETURN when the card had a visit on an earlier day.
 *   • SALES are the purchase amounts the till recorded (`purchaseAmount`, since
 *     2026-12-06), per currency — currencies are never added together.
 *   • A REWARD GIVEN is a claim handed over (`fulfilled`), on the day it was
 *     handed over.
 *   • What deserves a look: a card the staff credited `AWARDS_PER_CARD_PER_DAY`
 *     times in 24 hours, a reward handed over without the customer's code.
 *
 * Pure: the route loads the rows (loadProgramSummary below) and this file
 * counts. Days are the organization's days.
 */
import { AWARDS_PER_CARD_PER_DAY } from "./till-guard"

export type SummaryPeriod = 7 | 30 | 90

export function readSummaryPeriod(value: unknown): SummaryPeriod {
  const n = typeof value === "string" ? Number(value) : value
  return n === 7 || n === 90 ? n : 30
}

const DAY_MS = 86_400_000
/** A card not seen for this long is «давно не приходил». */
export const AWAY_AFTER_DAYS = 30

export interface VisitRow {
  accountId: string
  at: Date
  amount: number | null
  currency: string | null
  createdBy: string | null
}

export interface AccountSummaryRow {
  id: string
  contactId: string
  name: string
  tier: string | null
  points: number
  createdAt: Date
  selfJoinedAt: Date | null
  /** The card's first visit ever, possibly before anything loaded here. */
  firstVisitAt: Date | null
  /** The card's last visit ever. */
  lastVisitAt: Date | null
  /** A wallet button of the card was pressed (Google or Apple). */
  inWallet?: boolean
}

export interface RewardGivenRow {
  at: Date
  pointsSpent: number
  confirmation: string | null
}

export interface SummaryInput {
  now: Date
  days: SummaryPeriod
  timeZone: string
  primaryCurrency: string
  accounts: AccountSummaryRow[]
  /** Staff credits from the start of the PREVIOUS period on. */
  visits: VisitRow[]
  /** Rewards handed over from the start of the previous period on. */
  rewardsGiven: RewardGivenRow[]
  cheapestReward: { name: string; cost: number } | null
  waitingClaims: number
  /** A phone wallet is connected on this server: the card page has its button. */
  walletOffered?: boolean
}

export interface MoneyFigure {
  currency: string
  amount: number
  purchases: number
}

export interface SummaryBucket {
  /** The bucket's first moment. */
  from: string
  /** The bucket's last day is today (inclusive) for the newest bucket. */
  days: number
  firstTime: number
  returning: number
}

export interface ProgramSummary {
  days: SummaryPeriod
  members: { total: number; joined: number; joinedThemselves: number }
  came: { now: number; returning: number; before: number }
  sales: { now: MoneyFigure[]; before: MoneyFigure[]; since: string | null }
  rewards: { now: number; pointsSpent: number; before: number; withoutCode: number }
  todo: {
    canClaim: { count: number; reward: { name: string; cost: number } } | null
    away: number
    waiting: number
    /** Members whose card is in no phone wallet; null while no wallet is connected. */
    notInWallet: number | null
  }
  chart: SummaryBucket[]
  best: Array<{ contactId: string; accountId: string; name: string; tier: string | null; visits: number; spent: MoneyFigure | null }>
  /** Cards the staff credited the most times in the last 24 hours, at or over the limit. */
  busyCards: Array<{ contactId: string; accountId: string; name: string; credits: number; by: string[] }>
}

function dayKey(at: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
  } catch {
    return at.toISOString().slice(0, 10)
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function money(rows: VisitRow[]): MoneyFigure[] {
  const byCurrency = new Map<string, MoneyFigure>()
  for (const row of rows) {
    if (row.amount === null || !row.currency) continue
    const figure = byCurrency.get(row.currency) ?? { currency: row.currency, amount: 0, purchases: 0 }
    figure.amount = round2(figure.amount + row.amount)
    figure.purchases += 1
    byCurrency.set(row.currency, figure)
  }
  return [...byCurrency.values()].sort((a, b) => b.amount - a.amount)
}

/** The chart's buckets: days for a week, weeks for a month and for three months. */
export function bucketsFor(days: SummaryPeriod): { size: number; count: number } {
  if (days === 7) return { size: 1, count: 7 }
  if (days === 30) return { size: 7, count: 5 }
  return { size: 7, count: 13 }
}

export function buildProgramSummary(input: SummaryInput): ProgramSummary {
  const { now, days, timeZone } = input
  const start = new Date(now.getTime() - days * DAY_MS)
  const previousStart = new Date(start.getTime() - days * DAY_MS)
  const accounts = new Map(input.accounts.map((account) => [account.id, account]))

  // One visit per card and day; the day's first credit stands for it.
  const visitDays = new Map<string, { accountId: string; at: Date; day: string }>()
  for (const row of [...input.visits].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const day = dayKey(row.at, timeZone)
    const key = `${row.accountId}|${day}`
    if (!visitDays.has(key)) visitDays.set(key, { accountId: row.accountId, at: row.at, day })
  }
  const firstVisitDay = new Map<string, string>()
  for (const account of input.accounts) {
    if (account.firstVisitAt) firstVisitDay.set(account.id, dayKey(account.firstVisitAt, timeZone))
  }
  const isReturn = (visit: { accountId: string; day: string }) => {
    const first = firstVisitDay.get(visit.accountId)
    return first !== undefined && first < visit.day
  }

  const inPeriod = [...visitDays.values()].filter((visit) => visit.at >= start && visit.at <= now)
  const inPrevious = [...visitDays.values()].filter((visit) => visit.at >= previousStart && visit.at < start)
  const cameNow = new Set(inPeriod.map((visit) => visit.accountId))
  const cameBefore = new Set(inPrevious.map((visit) => visit.accountId))
  const returning = new Set(inPeriod.filter(isReturn).map((visit) => visit.accountId))

  // The chart.
  const { size, count } = bucketsFor(days)
  const chartEnd = now.getTime()
  const chart: SummaryBucket[] = []
  for (let index = count - 1; index >= 0; index--) {
    const to = chartEnd - index * size * DAY_MS
    const from = to - size * DAY_MS
    const visits = inPeriod.filter((visit) => visit.at.getTime() > from && visit.at.getTime() <= to)
    const firstTime = new Set<string>()
    const again = new Set<string>()
    for (const visit of visits) (isReturn(visit) ? again : firstTime).add(visit.accountId)
    for (const id of again) firstTime.delete(id)
    chart.push({ from: new Date(from).toISOString(), days: size, firstTime: firstTime.size, returning: again.size })
  }

  // Sales.
  const salesNow = money(input.visits.filter((row) => row.at >= start && row.at <= now))
  const salesBefore = money(input.visits.filter((row) => row.at >= previousStart && row.at < start))
  const firstAmount = input.visits.filter((row) => row.amount !== null).sort((a, b) => a.at.getTime() - b.at.getTime())[0]

  // Rewards.
  const rewardsNow = input.rewardsGiven.filter((row) => row.at >= start && row.at <= now)
  const rewardsBefore = input.rewardsGiven.filter((row) => row.at >= previousStart && row.at < start)

  // What to do now.
  const cheapest = input.cheapestReward
  const canClaim = cheapest ? input.accounts.filter((account) => account.points >= cheapest.cost).length : 0
  const awayBefore = now.getTime() - AWAY_AFTER_DAYS * DAY_MS
  const away = input.accounts.filter((account) => account.lastVisitAt && account.lastVisitAt.getTime() < awayBefore).length

  // The best customers: most visit days in the period, then most spent.
  const perAccount = new Map<string, { visits: number; spent: number }>()
  for (const visit of inPeriod) {
    const entry = perAccount.get(visit.accountId) ?? { visits: 0, spent: 0 }
    entry.visits += 1
    perAccount.set(visit.accountId, entry)
  }
  for (const row of input.visits) {
    if (row.at < start || row.at > now || row.amount === null || row.currency !== input.primaryCurrency) continue
    const entry = perAccount.get(row.accountId)
    if (entry) entry.spent = round2(entry.spent + row.amount)
  }
  const best = [...perAccount.entries()]
    .filter(([id]) => accounts.has(id))
    .sort((a, b) => b[1].visits - a[1].visits || b[1].spent - a[1].spent)
    .slice(0, 5)
    .map(([id, entry]) => {
      const account = accounts.get(id)!
      return {
        contactId: account.contactId,
        accountId: id,
        name: account.name,
        tier: account.tier,
        visits: entry.visits,
        spent: entry.spent > 0 ? { currency: input.primaryCurrency, amount: entry.spent, purchases: 0 } : null,
      }
    })

  // Cards the staff credited at the limit in the last 24 hours.
  const dayAgo = now.getTime() - DAY_MS
  const credits = new Map<string, { count: number; by: Set<string> }>()
  for (const row of input.visits) {
    if (row.at.getTime() <= dayAgo || row.at > now) continue
    const entry = credits.get(row.accountId) ?? { count: 0, by: new Set<string>() }
    entry.count += 1
    if (row.createdBy) entry.by.add(row.createdBy)
    credits.set(row.accountId, entry)
  }
  const busyCards = [...credits.entries()]
    .filter(([id, entry]) => entry.count >= AWARDS_PER_CARD_PER_DAY && accounts.has(id))
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 5)
    .map(([id, entry]) => ({ contactId: accounts.get(id)!.contactId, accountId: id, name: accounts.get(id)!.name, credits: entry.count, by: [...entry.by] }))

  return {
    days,
    members: {
      total: input.accounts.length,
      joined: input.accounts.filter((account) => account.createdAt >= start && account.createdAt <= now).length,
      joinedThemselves: input.accounts.filter((account) => account.selfJoinedAt && account.selfJoinedAt >= start && account.selfJoinedAt <= now).length,
    },
    came: { now: cameNow.size, returning: returning.size, before: cameBefore.size },
    sales: { now: salesNow, before: salesBefore, since: firstAmount ? firstAmount.at.toISOString() : null },
    rewards: {
      now: rewardsNow.length,
      pointsSpent: rewardsNow.reduce((sum, row) => sum + row.pointsSpent, 0),
      before: rewardsBefore.length,
      withoutCode: rewardsNow.filter((row) => row.confirmation === "admin").length,
    },
    todo: {
      canClaim: cheapest && canClaim > 0 ? { count: canClaim, reward: cheapest } : null,
      away,
      waiting: input.waitingClaims,
      notInWallet: input.walletOffered ? input.accounts.filter((account) => !account.inWallet).length : null,
    },
    chart,
    best,
    busyCards,
  }
}
