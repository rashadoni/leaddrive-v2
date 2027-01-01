/**
 * The sales board: what was won in these days against the plan for the same days.
 *
 * The plan is set for a quarter (Settings → Quotas): a month takes a third of it, a week and a day their share of its days, a
 * year its quarters together. A deal is won on the day it came to the winning stage — until 2026-12-29 it was the day of its
 * last edit, so a corrected old deal was won once more, and every period showed the quarter. Another currency than the plan's
 * is not added: there are no rates here.
 *
 * Behind the plan means behind for the days already gone: on the third of the month ten percent is not a failure.
 */
import { workingAs } from "@/lib/role-ids"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { orgStageVocabulary } from "@/lib/deal-stage-vocabulary"
import { board, type BoardPerson, type Scored } from "./score"
import { DEFAULT_STATUS_THRESHOLDS, round1, statusFromAttainment, type LeaderboardBoard, type StatusThresholds, type WaitingAgent } from "./types"
import { localDay, within, type ScoreWindow } from "./window"

export interface QuotaRow { userId: string; year: number; quarter: number; amount: number; currency: string; user: BoardPerson }
export interface WonRow { assignedTo: string | null; currency: string; amount: number }

const quarterDays = (year: number, quarter: number) => (Date.UTC(year, quarter * 3, 1) - Date.UTC(year, quarter * 3 - 3, 1)) / 86_400_000

/** The quarters whose plans a window needs. */
export function planQuarters(window: ScoreWindow): { year: number; quarter: number | null } {
  // The last moment inside: a closed December ends when January begins.
  const [year, month] = localDay(new Date(window.end.getTime() - 1), window.timezone).split("-").map(Number)
  return { year, quarter: window.period === "year" || window.period === "all" ? null : Math.floor((month - 1) / 3) + 1 }
}

export function planFor(quotas: ReadonlyArray<Pick<QuotaRow, "year" | "quarter" | "amount">>, window: ScoreWindow): number {
  const part = { month: () => 1 / 3, week: (row: Pick<QuotaRow, "year" | "quarter">) => 7 / quarterDays(row.year, row.quarter), day: (row: Pick<QuotaRow, "year" | "quarter">) => 1 / quarterDays(row.year, row.quarter) } as Partial<Record<ScoreWindow["period"], (row: Pick<QuotaRow, "year" | "quarter">) => number>>
  return quotas.reduce((sum, row) => sum + row.amount * (part[window.period]?.(row) ?? 1), 0)
}

export function buildSalesBoard(sellers: BoardPerson[], quotas: QuotaRow[], won: WonRow[], window: ScoreWindow, thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS): LeaderboardBoard {
  const people = new Map([...sellers, ...quotas.map((row) => row.user)].map((person) => [person.id, { id: person.id, name: person.name, avatar: person.avatar }]))
  const scored: Scored[] = [], waiting: WaitingAgent[] = []
  for (const person of people.values()) {
    const plans = quotas.filter((row) => row.userId === person.id), currency = plans[0]?.currency
    const plan = Math.round(planFor(plans.filter((row) => row.currency === currency), window))
    if (plan <= 0) { waiting.push({ ...person, reason: "no_plan", count: 0 }); continue }
    const actual = won.filter((row) => row.assignedTo === person.id && row.currency === currency).reduce((sum, row) => sum + row.amount, 0)
    const attainmentPct = round1((actual / plan) * 100)
    scored.push({
      ...person, volume: actual, volumeFormat: "currency", currency, attainmentPct,
      status: attainmentPct >= 100 ? "exceeding" : statusFromAttainment(attainmentPct / Math.max(window.elapsed, 0.01), thresholds),
      parts: [{ key: "plan", done: actual, total: plan, pct: attainmentPct, format: "currency" }],
      metrics: [
        { key: "actualAmount", value: actual, format: "currency" },
        { key: "quotaAmount", value: plan, format: "currency" },
        { key: "attainmentPct", value: attainmentPct, format: "percent" },
      ],
    })
  }
  return board(scored, waiting, thresholds)
}

export async function computeSalesLeaderboard(orgId: string, asked: ScoreWindow, thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS): Promise<LeaderboardBoard> {
  const { year, quarter } = planQuarters(asked), person = { id: true, name: true, avatar: true }
  const [sellers, quotas, { wonStages }] = await Promise.all([
    prisma.user.findMany({ where: { organizationId: orgId, ...workingAs("sales"), isActive: true }, select: person }) as Promise<BoardPerson[]>,
    prisma.salesQuota.findMany({ where: { organizationId: orgId, year, ...(quarter ? { quarter } : {}), amount: { gt: 0 }, user: { isActive: true } }, include: { user: { select: person } }, orderBy: { quarter: "desc" } }) as Promise<QuotaRow[]>,
    orgStageVocabulary(orgId),
  ])
  if (sellers.length + quotas.length === 0) return { agents: [], waiting: [] }
  const groups: Array<{ assignedTo: string | null; currency: string; _sum: { valueAmount: unknown } }> = await prisma.deal.groupBy({
    by: ["assignedTo", "currency"],
    where: { organizationId: orgId, assignedTo: { in: quotas.map((row) => row.userId) }, ...wonWhere(wonStages, asked) },
    _sum: { valueAmount: true },
  })
  return buildSalesBoard(sellers, quotas, groups.map((row) => ({ assignedTo: row.assignedTo, currency: row.currency, amount: decimalToNumber(row._sum.valueAmount) })), asked, thresholds)
}

/** A deal nobody moved stands on its stage since it was made. «All time» is this year's: the plans are a year's. */
export function wonWhere(wonStages: readonly string[], window: ScoreWindow) {
  const days = window.start ? within(window) : { gte: new Date(Date.UTC(planQuarters(window).year, 0, 1)), lt: window.end }
  return { stage: { in: [...wonStages] }, OR: [{ stageChangedAt: days }, { stageChangedAt: null, createdAt: days }] }
}
