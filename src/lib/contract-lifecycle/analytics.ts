/**
 * CLM Slice 7b — Shared contract analytics computation.
 *
 * `computeContractAnalytics(orgId, opts?)` runs all 11 Prisma queries in
 * parallel and returns the same shape as the GET /api/v1/contract-analytics
 * response object (minus the wrapping NextResponse). The analytics route and
 * the new XLSX export route both call this function — single source of truth,
 * no drift.
 *
 * Currencies are never added together (there are no rates): `summary.byCurrency`, `byType[].values`
 * and `cohorts[].values` carry one figure per currency, and the page and the export show those.
 * `summary.totalValue`, `summary.mrr`, `byType[].totalValue` and `cohorts[].value` are the old
 * all-currency sums, kept for callers that still read them — a screen must not show them.
 *
 * Money / float guard:
 *   Total value sums use Prisma aggregate({ _sum: { valueAmount: true } }) →
 *   Prisma.Decimal → serialised as .toFixed(2) string. MRR is computed in
 *   integer cents per-contract and only divided at the end.
 */

import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { endingSoonWhere } from "@/lib/contract-lifecycle/list-stats"

// Statuses treated as "live" (currently in force or in an active renewal flow).
// `approved` is awaiting signature/activation, so it is not live value.
const LIVE_STATUSES = ["active", "renewing"]

// Statuses considered "final" for renewal-rate denominator
// (used implicitly via renewedCount + expiredCount)

export interface ComputeAnalyticsOptions {
  /** ISO-8601 string — filter createdAt >= from */
  from?: Date
  /** ISO-8601 string — filter createdAt <= to */
  to?: Date
}

/** One currency's live value. */
export interface CurrencyValue {
  currency: string
  count: number
  total: string // decimal string
  mrr: number
}

export interface CurrencyAmount {
  currency: string
  amount: string // decimal string
}

export interface AnalyticsSummary {
  liveCount: number
  /** Live value and monthly revenue per currency, the largest first. */
  byCurrency: CurrencyValue[]
  totalValue: string   // decimal string, e.g. "99999.99"
  mrr: number
  avgCycleTimeDays: number | null
  renewalRate: number | null // 0–100, null when no final-state contracts
  expiringSoon: number
  openDeviations: number
  renewedCount: number
  expiredCount: number
}

export interface ByTypeRow {
  type: string
  count: number
  totalValue: string // decimal string — all currencies added; show `values`
  values: CurrencyAmount[]
}

export interface CohortRow {
  period: string // e.g. "2026-Q3"
  count: number
  value: number // all currencies added; show `values`
  values: CurrencyAmount[]
}

export interface ApprovalFlowRow {
  status: string
  count: number
}

export interface DeviationRiskRow {
  severity: string
  count: number
}

export interface ContractAnalyticsResult {
  summary: AnalyticsSummary
  byType: ByTypeRow[]
  cohorts: CohortRow[]
  approvalFlow: ApprovalFlowRow[]
  deviationRisk: DeviationRiskRow[]
  generatedAt: string // ISO-8601
}

const FUNNEL_ORDER = [
  "draft",
  "pending_approval",
  "approved",
  "active",
  "renewing",
  "renewed",
  "expired",
  "terminated",
  "rejected",
  "cancelled",
]

const SEVERITY_ORDER = ["critical", "warning", "info"]

function currencyOf(currency: string | null | undefined): string {
  return currency || "AZN"
}

function centsText(cents: number): string {
  return (Math.round(cents) / 100).toFixed(2)
}

/** Amounts per currency, the largest first. */
function amountsOf(byCurrency: Map<string, number>): CurrencyAmount[] {
  return [...byCurrency.entries()]
    .filter(([, cents]) => cents !== 0)
    .sort((a, b) => b[1] - a[1])
    .map(([currency, cents]) => ({ currency, amount: centsText(cents) }))
}

export async function computeContractAnalytics(
  orgId: string,
  opts: ComputeAnalyticsOptions = {},
): Promise<ContractAnalyticsResult> {
  const { from, to } = opts

  const dateFilter =
    from || to
      ? {
          createdAt: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {}

  // Money is counted over the contracts we are paid by; a contract of buying is in none of its sums.
  const now = new Date()
  const thirtyDaysAhead = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  const [
    liveAgg,
    liveContracts,
    signedCycleSample,
    renewedCount,
    expiredCount,
    expiringSoonCount,
    openDeviationCount,
    byTypeGroups,
    statusGroups,
    deviationRiskGroups,
    cohortRaw,
    liveByCurrency,
  ] = await Promise.all([
    // 1. Total value of live contracts (Prisma _sum → Decimal — safe)
    prisma.contract.aggregate({
      where: { organizationId: orgId, side: "sell", status: { in: LIVE_STATUSES }, ...dateFilter },
      _sum: { valueAmount: true },
      _count: { id: true },
    }),

    // 2. Live contracts with startDate + endDate + valueAmount for MRR calc
    prisma.contract.findMany({
      where: { organizationId: orgId, side: "sell", status: { in: LIVE_STATUSES } },
      select: { startDate: true, endDate: true, valueAmount: true, currency: true },
    }),

    // 3. Signed contracts' (createdAt, signedAt) for avg cycle time
    prisma.contract.findMany({
      where: {
        organizationId: orgId,
        signedAt: { not: null },
        ...dateFilter,
      },
      select: { createdAt: true, signedAt: true },
      take: 500, // cap sample size — avg is stable well before 500
    }),

    // 4. Renewed contracts count (renewal-rate numerator)
    prisma.contract.count({
      where: { organizationId: orgId, status: "renewed", ...dateFilter },
    }),

    // 5. Expired contracts count (renewal-rate denominator complement)
    prisma.contract.count({
      where: { organizationId: orgId, status: "expired", ...dateFilter },
    }),

    // 6. Live contracts expiring within 30 days — not one that renews by itself or is being terminated
    //    (endingSoonWhere, as the list's own «ending soon»)
    prisma.contract.count({
      where: {
        organizationId: orgId,
        ...endingSoonWhere(),
        endDate: { gte: now, lte: thirtyDaysAhead },
      },
    }),

    // 7. Open deviation flags (status = "flagged")
    prisma.contractDeviationFlag.count({
      where: { organizationId: orgId, status: "flagged" },
    }),

    // 8. by-type: count + value for live contracts, per currency
    prisma.contract.groupBy({
      by: ["type", "currency"],
      where: { organizationId: orgId, side: "sell", status: { in: LIVE_STATUSES } },
      _count: { id: true },
      _sum: { valueAmount: true },
      orderBy: { _count: { id: "desc" } },
    }),

    // 9. Approval funnel: count by status
    prisma.contract.groupBy({
      by: ["status"],
      where: { organizationId: orgId, ...dateFilter },
      _count: { id: true },
      orderBy: { _count: { id: "desc" } },
    }),

    // 10. Deviation risk: open flags by severity
    prisma.contractDeviationFlag.groupBy({
      by: ["severity"],
      where: { organizationId: orgId, status: "flagged" },
      _count: { id: true },
    }),

    // 11. Expiry cohorts: contracts expiring in next 12 months
    prisma.contract.findMany({
      where: {
        organizationId: orgId,
        endDate: {
          gte: now,
          lte: new Date(now.getFullYear() + 1, now.getMonth(), now.getDate()),
        },
      },
      select: { endDate: true, valueAmount: true, currency: true },
    }),

    // 12. Live value per currency — the same contracts as (1)
    prisma.contract.groupBy({
      by: ["currency"],
      where: { organizationId: orgId, side: "sell", status: { in: LIVE_STATUSES }, ...dateFilter },
      _sum: { valueAmount: true },
      _count: { id: true },
    }),
  ])

  // ── Summary ──────────────────────────────────────────────────────────────────
  const liveCount = liveAgg._count.id

  const totalValueDecimal = liveAgg._sum.valueAmount
  const totalValueStr =
    totalValueDecimal != null
      ? (totalValueDecimal as unknown as { toFixed(n: number): string }).toFixed(2)
      : "0.00"

  // MRR: per-contract monthly value in integer cents, in total and per currency
  let mrrCents = 0
  const mrrCentsByCurrency = new Map<string, number>()
  for (const c of liveContracts) {
    if (!c.valueAmount) continue
    const amountCents = Math.round(decimalToNumber(c.valueAmount) * 100)
    let months = 1
    if (c.startDate && c.endDate) {
      const ms = c.endDate.getTime() - c.startDate.getTime()
      months = Math.max(1, ms / (30.44 * 24 * 60 * 60 * 1000))
    }
    const monthly = Math.round(amountCents / months)
    mrrCents += monthly
    const currency = currencyOf(c.currency)
    mrrCentsByCurrency.set(currency, (mrrCentsByCurrency.get(currency) ?? 0) + monthly)
  }
  const mrr = Math.round((mrrCents / 100) * 100) / 100

  type CurrencyGroup = { currency: string | null; _count: { id: number }; _sum: { valueAmount: unknown } }
  const byCurrencyMap = new Map<string, { count: number; cents: number }>()
  for (const g of (liveByCurrency ?? []) as CurrencyGroup[]) {
    const currency = currencyOf(g.currency)
    const entry = byCurrencyMap.get(currency) ?? { count: 0, cents: 0 }
    entry.count += g._count.id
    entry.cents += g._sum.valueAmount != null ? Math.round(decimalToNumber(g._sum.valueAmount) * 100) : 0
    byCurrencyMap.set(currency, entry)
  }
  for (const currency of mrrCentsByCurrency.keys()) {
    if (!byCurrencyMap.has(currency)) byCurrencyMap.set(currency, { count: 0, cents: 0 })
  }
  const byCurrency: CurrencyValue[] = [...byCurrencyMap.entries()]
    .map(([currency, v]) => ({
      currency,
      count: v.count,
      total: centsText(v.cents),
      mrr: Math.round(mrrCentsByCurrency.get(currency) ?? 0) / 100,
    }))
    .sort((a, b) => Number(b.total) - Number(a.total) || b.mrr - a.mrr)

  // Avg cycle time in days (createdAt → signedAt)
  // A contract entered in the CRM already signed on paper (signedAt before or on the day it was created) says
  // nothing about how long signing takes: counted as 0 days it pulled the average to «0 дн.» (audit 2026-12-03).
  const signedInCrm = signedCycleSample.filter(
    (c: { createdAt: Date; signedAt: Date | null }) => c.signedAt !== null && c.signedAt.getTime() > c.createdAt.getTime(),
  )
  let avgCycleTimeDays: number | null = null
  if (signedInCrm.length > 0) {
    const totalMs = signedInCrm.reduce(
      (acc: number, c: { createdAt: Date; signedAt: Date | null }) => {
        const ms =
          (c.signedAt?.getTime() ?? c.createdAt.getTime()) - c.createdAt.getTime()
        return acc + Math.max(0, ms)
      },
      0,
    )
    avgCycleTimeDays = Math.round(totalMs / signedInCrm.length / 86_400_000)
  }

  // Renewal rate: renewed / (renewed + expired)
  const denominator = renewedCount + expiredCount
  const renewalRate: number | null =
    denominator > 0 ? Math.round((renewedCount / denominator) * 1000) / 10 : null

  const summary: AnalyticsSummary = {
    liveCount,
    byCurrency,
    totalValue: totalValueStr,
    mrr,
    avgCycleTimeDays,
    renewalRate,
    expiringSoon: expiringSoonCount,
    openDeviations: openDeviationCount,
    renewedCount,
    expiredCount,
  }

  // ── By-type ──────────────────────────────────────────────────────────────────
  type ByTypeGroup = {
    type: string
    currency?: string | null
    _count: { id: number }
    _sum: { valueAmount: unknown }
  }
  const typeMap = new Map<string, { count: number; cents: number; byCurrency: Map<string, number> }>()
  for (const g of byTypeGroups as ByTypeGroup[]) {
    const type = g.type ?? "unknown"
    const entry = typeMap.get(type) ?? { count: 0, cents: 0, byCurrency: new Map<string, number>() }
    const cents = g._sum.valueAmount != null ? Math.round(decimalToNumber(g._sum.valueAmount) * 100) : 0
    entry.count += g._count.id
    entry.cents += cents
    const currency = currencyOf(g.currency)
    entry.byCurrency.set(currency, (entry.byCurrency.get(currency) ?? 0) + cents)
    typeMap.set(type, entry)
  }
  const byType: ByTypeRow[] = [...typeMap.entries()]
    .map(([type, v]) => ({
      type,
      count: v.count,
      totalValue: centsText(v.cents),
      values: amountsOf(v.byCurrency),
    }))
    .sort((a, b) => b.count - a.count)

  // ── Expiry cohorts — bucket by calendar quarter (YYYY-Qn) ───────────────────
  const cohortMap: Record<string, { count: number; valueCents: number; byCurrency: Map<string, number> }> = {}
  for (const c of cohortRaw as Array<{ endDate: Date | null; valueAmount: unknown; currency?: string | null }>) {
    if (!c.endDate) continue
    const d = c.endDate
    const q = Math.floor(d.getMonth() / 3) + 1
    const key = `${d.getFullYear()}-Q${q}`
    if (!cohortMap[key]) cohortMap[key] = { count: 0, valueCents: 0, byCurrency: new Map<string, number>() }
    cohortMap[key].count++
    if (c.valueAmount) {
      const cents = Math.round(decimalToNumber(c.valueAmount) * 100)
      cohortMap[key].valueCents += cents
      const currency = currencyOf(c.currency)
      cohortMap[key].byCurrency.set(currency, (cohortMap[key].byCurrency.get(currency) ?? 0) + cents)
    }
  }
  const cohorts: CohortRow[] = Object.entries(cohortMap)
    .map(([period, v]) => ({
      period,
      count: v.count,
      value: Math.round(v.valueCents) / 100,
      values: amountsOf(v.byCurrency),
    }))
    .sort((a, b) => a.period.localeCompare(b.period))

  // ── Approval funnel — counts by status ──────────────────────────────────────
  const statusCountMap: Record<string, number> = {}
  for (const g of statusGroups) {
    statusCountMap[g.status] = g._count.id
  }
  const approvalFlow: ApprovalFlowRow[] = FUNNEL_ORDER.map((status) => ({
    status,
    count: statusCountMap[status] ?? 0,
  })).filter((s) => s.count > 0)

  // ── Deviation risk — open flags by severity ──────────────────────────────────
  const sevCountMap: Record<string, number> = {}
  for (const g of deviationRiskGroups) {
    sevCountMap[g.severity] = g._count.id
  }
  const deviationRisk: DeviationRiskRow[] = SEVERITY_ORDER.map((severity) => ({
    severity,
    count: sevCountMap[severity] ?? 0,
  }))

  return {
    summary,
    byType,
    cohorts,
    approvalFlow,
    deviationRisk,
    generatedAt: now.toISOString(),
  }
}
