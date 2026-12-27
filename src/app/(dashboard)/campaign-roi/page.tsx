"use client"

import { useEffect, useState, type ReactNode } from "react"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { HelpButton } from "@/components/help/help-button"
import { useEnumLabel, useStageLabel } from "@/lib/status-labels"
import { formatDate } from "@/lib/format-date"
import { DollarSign, TrendingUp, BarChart3, Target, Users, Eye, MousePointer, ChevronDown, ExternalLink } from "lucide-react"
import { cn } from "@/lib/utils"
import { ColorStatCard } from "@/components/color-stat-card"
import { InfoHint } from "@/components/info-hint"
import { PageDescription } from "@/components/page-description"
import { Badge } from "@/components/ui/badge"
import { rateOf, recordedCount, type CampaignAnalyticsRecord } from "@/lib/campaigns/analytics"
import Link from "next/link"
import { formatAmount, formatBucket, formatExtras, leadBucket, type MoneyBucket } from "@/lib/deal-money"
import { CAMPAIGN_BUDGET_CURRENCY, type RoiVerdict } from "@/lib/campaigns/roi"
import { getCurrencySymbol } from "@/lib/currency"
import { CampaignSectionTabs } from "@/components/campaigns/campaign-section-tabs"

interface CampaignDeal {
  id: string
  name: string
  stage: string
  amount: number
  currency: string
}

interface CampaignROI {
  id: string
  name: string
  status: string
  type: string
  budget: number
  totalRecipients: number
  totalSent: number
  totalOpened: number
  totalClicked: number
  sentAt: string | null
  createdAt: string
  launched: boolean
  revenue: MoneyBucket[]
  attributedRevenue: MoneyBucket[]
  cost: Money
  roi: RoiVerdict
  attributedRoi: RoiVerdict
  totalDeals: number
  wonDeals: number
  deals: CampaignDeal[]
}

interface Money {
  currency: string
  value: number
}

interface Summary {
  revenue: MoneyBucket[]
  cost: Money
  roi: RoiVerdict
  attributedRevenue: MoneyBucket[]
  attributedRoi: RoiVerdict
  campaignCount: number
  launchedCount: number
  attributionModel: { name: string; modelType: string } | null
}

const EMPTY_SUMMARY: Summary = {
  revenue: [],
  cost: { currency: CAMPAIGN_BUDGET_CURRENCY, value: 0 },
  roi: { kind: "no-revenue" },
  attributedRevenue: [],
  attributedRoi: { kind: "no-revenue" },
  campaignCount: 0,
  launchedCount: 0,
  attributionModel: null,
}

type Translate = (key: string, values?: Record<string, string | number>) => string

/**
 * Money is shown per currency: the largest leads, the others follow as
 * "+ 300 $ · 2". The fallback is the budget currency so an empty total reads
 * "0 ₼" like the cost next to it, never a DEFAULT_CURRENCY dollar.
 */
function moneyParts(buckets: MoneyBucket[]): { lead: string; extras: string | null } {
  const { primary, extras } = leadBucket(buckets, CAMPAIGN_BUDGET_CURRENCY)
  return { lead: formatBucket(primary), extras: formatExtras(extras) }
}

function costText(cost: Money): string {
  return formatBucket({ ...cost, count: 0 })
}

/** The ROI figure and, when there is none, why — the same wording on every card. */
function roiParts(verdict: RoiVerdict, tr: Translate): { value: string; note?: string; tone: "up" | "down" | "none" } {
  switch (verdict.kind) {
    case "value":
      return { value: `${verdict.percent.toFixed(1)}%`, tone: verdict.percent > 0 ? "up" : verdict.percent < 0 ? "down" : "none" }
    case "no-revenue":
      return { value: "—", note: tr("roiNoRevenue"), tone: "none" }
    case "not-launched":
      return { value: "—", note: tr("roiNotLaunched"), tone: "none" }
    case "no-cost":
      return { value: "—", note: tr("roiNoCost"), tone: "none" }
    case "currency-mismatch":
      return {
        value: "—",
        note: tr("roiCurrencyMismatch", {
          revenue: verdict.revenueCurrencies.map((c) => getCurrencySymbol(c)).join(", "),
          cost: getCurrencySymbol(verdict.costCurrency),
        }),
        tone: "none",
      }
  }
}

// Opens and clicks are written onto the Campaign row for email only
// (src/lib/campaigns/analytics.ts). On SMS, WhatsApp and Telegram their zero
// means «not measured», so this page prints «—» for them and leaves those
// campaigns out of the averages. Until 2026-09-21 an SMS card read
// «Open Rate 0.0%» and pulled the «average» down with sends nobody could open.
function analyticsRecord(c: CampaignROI): CampaignAnalyticsRecord {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    status: c.status,
    totalRecipients: c.totalRecipients,
    totalSent: c.totalSent,
    totalOpened: c.totalOpened,
    totalClicked: c.totalClicked,
    createdAt: c.createdAt,
  }
}

type EngagementCounter = "totalOpened" | "totalClicked"

/** The campaigns' rate for `counter`, over the sends of those that record it; null when none does. */
function percentOf(campaigns: readonly CampaignAnalyticsRecord[], counter: EngagementCounter): number | null {
  return rateOf(campaigns, counter)?.percent ?? null
}

const percentText = (pct: number | null) => (pct === null ? "—" : `${pct.toFixed(1)}%`)

// ─── Funnel Step Component ─────────────────────────────────────
function FunnelStep({ label, value, total, color, testId }: { label: string; value: number | null; total: number; color: string; testId: string }) {
  const pct = value !== null && total > 0 ? (value / total) * 100 : null
  return (
    <div className="flex items-center gap-3" data-testid={testId}>
      <span className="text-xs text-muted-foreground w-24 text-right shrink-0">{label}</span>
      <div className="flex-1 h-6 bg-muted/50 rounded-full overflow-hidden relative">
        {pct !== null && (
          <div
            className={cn("h-full rounded-full transition-all duration-500", color)}
            style={{ width: `${Math.min(Math.max(pct, 1), 100)}%` }}
          />
        )}
        <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold">
          {value === null ? "—" : `${value.toLocaleString()} (${percentText(pct)})`}
        </span>
      </div>
    </div>
  )
}

// ─── Rate vs average ───────────────────────────────────────────
function RateComparison({ testId, icon, label, avgLabel, rate, avg, color }: {
  testId: string
  icon: ReactNode
  label: string
  avgLabel: string
  rate: number | null
  avg: number | null
  color: string
}) {
  return (
    <div className="rounded-lg border border-border p-3" data-testid={testId}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-muted-foreground flex items-center gap-1">
          {icon} {label}
        </span>
        <span className="text-sm font-bold" data-testid={`${testId}-value`}>{percentText(rate)}</span>
      </div>
      <div className="h-2 bg-muted rounded-full overflow-hidden mb-1.5">
        {rate !== null && <div className={cn("h-full rounded-full", color)} style={{ width: `${Math.min(rate, 100)}%` }} />}
      </div>
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>{avgLabel}</span>
        <span data-testid={`${testId}-avg`}>{percentText(avg)}</span>
      </div>
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        {avg !== null && <div className="h-full bg-muted-foreground/30 rounded-full" style={{ width: `${Math.min(avg, 100)}%` }} />}
      </div>
    </div>
  )
}

// ─── Expandable Campaign Card ──────────────────────────────────
function CampaignCard({
  campaign,
  avgOpenRate,
  avgClickRate,
  attributionModelName,
}: {
  campaign: CampaignROI
  avgOpenRate: number | null
  avgClickRate: number | null
  attributionModelName: string | null
}) {
  const t = useTranslations("campaigns")
  const tr = useTranslations("campaignRoi")
  const tc = useTranslations("common")
  const statusLabel = useEnumLabel("campaigns", "status", ["draft", "scheduled", "sending", "sent", "cancelled", "ab_testing", "paused"])
  const typeLabel = useEnumLabel("campaigns", "type", ["email", "sms", "whatsapp", "telegram"])
  const stageLabel = useStageLabel()
  const locale = useLocale()
  const [expanded, setExpanded] = useState(false)

  const revenue = moneyParts(campaign.revenue)
  const attributed = moneyParts(campaign.attributedRevenue)
  const roi = roiParts(campaign.roi, tr)
  const attributedRoi = roiParts(campaign.attributedRoi, tr)
  const hasRevenue = campaign.revenue.some((b) => b.value > 0)
  const hasAttributed = campaign.attributedRevenue.some((b) => b.value > 0)

  const record = analyticsRecord(campaign)
  const opened = recordedCount(record, "totalOpened")
  const clicked = recordedCount(record, "totalClicked")
  const openRate = percentOf([record], "totalOpened")
  const clickRate = percentOf([record], "totalClicked")
  const engagementNotRecorded = campaign.totalSent > 0 && (opened === null || clicked === null)

  const stageColors: Record<string, string> = {
    WON: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400",
    LOST: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400",
    NEGOTIATION: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400",
    PROPOSAL: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400",
  }

  return (
    <div className="border border-border rounded-lg bg-card overflow-hidden transition-shadow hover:shadow-sm">
      {/* Header — clickable */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full p-4 flex items-start justify-between text-left"
      >
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold">{campaign.name}</h3>
            <Badge variant="outline" className="text-[10px]">{typeLabel(campaign.type)}</Badge>
            <Badge
              variant="secondary"
              className={cn(
                "text-[10px]",
                campaign.status === "sent" && "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
                campaign.status === "draft" && "bg-muted text-muted-foreground",
              )}
            >
              {statusLabel(campaign.status)}
            </Badge>
          </div>
          <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground">
            <span>
              {tc("revenue")}: <strong className={cn("text-foreground", hasRevenue && "text-green-600")}>{revenue.lead}</strong>
              {revenue.extras && <span className="ml-1 text-xs">{revenue.extras}</span>}
            </span>
            {attributionModelName && (
              <span title={tr("attributedHint")}>
                {tr("attributed")}: <strong className={cn("text-foreground", hasAttributed && "text-emerald-600")}>{attributed.lead}</strong>
                {attributed.extras && <span className="ml-1 text-xs">{attributed.extras}</span>}
              </span>
            )}
            <span>
              {tc("cost")}: <strong className="text-foreground">{campaign.launched ? costText(campaign.cost) : "—"}</strong>
              {!campaign.launched && (campaign.budget || 0) > 0 && (
                <span className="ml-1 text-xs">({costText({ currency: campaign.cost.currency, value: campaign.budget })}, {tr("notSent")})</span>
              )}
            </span>
            <span>{tr("deals")}: <strong className="text-foreground">{campaign.totalDeals}</strong></span>
            <span>{tr("wonDeals")}: <strong className={cn("text-foreground", campaign.wonDeals > 0 && "text-green-600")}>{campaign.wonDeals}</strong></span>
            <span>{tr("leads")}: <strong className="text-foreground">{campaign.totalRecipients}</strong></span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex flex-col items-end">
            <div
              data-testid="campaign-roi-value"
              className={cn(
                "text-lg font-bold",
                roi.tone === "up" ? "text-green-600" : roi.tone === "down" ? "text-red-500" : "text-muted-foreground"
              )}
            >
              {roi.note ? "—" : `${roi.value} ROI`}
            </div>
            {roi.note && <div className="text-[11px] text-muted-foreground text-right max-w-[16rem]">{roi.note}</div>}
            {attributionModelName && campaign.attributedRoi.kind === "value" && (
              <div className="text-[11px] text-muted-foreground" title={tr("attributedHint")}>
                {tr("attributed")}: {attributedRoi.value}
              </div>
            )}
          </div>
          <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", expanded && "rotate-180")} />
        </div>
      </button>

      {/* Expanded section */}
      {expanded && (
        <div className="border-t px-4 pb-4 pt-3 space-y-5 bg-muted/10">
          {/* Conversion Funnel */}
          <div>
            <h4 className="text-sm font-semibold mb-3 flex items-center gap-1.5">
              <Target className="h-3.5 w-3.5 text-primary" />
              {tr("conversionFunnel")}
            </h4>
            <div className="space-y-2">
              <FunnelStep testId="funnel-recipients" label={tr("recipients")} value={campaign.totalRecipients} total={campaign.totalRecipients} color="bg-slate-400" />
              <FunnelStep testId="funnel-sent" label={t("sent")} value={campaign.totalSent} total={campaign.totalRecipients} color="bg-blue-500" />
              <FunnelStep testId="funnel-opened" label={tr("opened")} value={opened} total={campaign.totalRecipients} color="bg-indigo-500" />
              <FunnelStep testId="funnel-clicked" label={tr("clicked")} value={clicked} total={campaign.totalRecipients} color="bg-violet-500" />
              <FunnelStep testId="funnel-deals" label={tr("deals")} value={campaign.totalDeals} total={campaign.totalRecipients} color="bg-amber-500" />
              <FunnelStep testId="funnel-won" label={tr("wonDeals")} value={campaign.wonDeals} total={campaign.totalRecipients} color="bg-green-500" />
            </div>
          </div>

          {/* Rate comparison */}
          <div className="grid grid-cols-2 gap-4">
            <RateComparison
              testId="rate-open"
              icon={<Eye className="h-3 w-3" />}
              label={t("openRate")}
              avgLabel={tr("avgAllCampaigns")}
              rate={openRate}
              avg={avgOpenRate}
              color="bg-blue-500"
            />
            <RateComparison
              testId="rate-click"
              icon={<MousePointer className="h-3 w-3" />}
              label={t("clickRate")}
              avgLabel={tr("avgAllCampaigns")}
              rate={clickRate}
              avg={avgClickRate}
              color="bg-violet-500"
            />
          </div>
          {engagementNotRecorded && (
            <p className="text-xs text-muted-foreground -mt-3">{t("detailEngagementEmailOnly")}</p>
          )}

          {/* Timeline */}
          <div className="flex items-center gap-6 text-sm">
            <div>
              <span className="text-xs text-muted-foreground">{tc("createdAt")}:</span>
              <span className="ml-1.5 font-medium">{campaign.createdAt ? formatDate(campaign.createdAt, locale, { day: "2-digit", month: "short", year: "numeric" }) : "—"}</span>
            </div>
            {campaign.sentAt && (
              <div>
                <span className="text-xs text-muted-foreground">{tr("sentAt")}:</span>
                <span className="ml-1.5 font-medium">{formatDate(campaign.sentAt, locale, { day: "2-digit", month: "short", year: "numeric" })}</span>
              </div>
            )}
          </div>

          {/* Deals table */}
          {campaign.deals.length > 0 && (
            <div>
              <h4 className="text-sm font-semibold mb-2 flex items-center gap-1.5">
                <DollarSign className="h-3.5 w-3.5 text-primary" />
                {tr("linkedDeals")} ({campaign.deals.length})
              </h4>
              <div className="rounded-lg border border-border overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/50 text-xs text-muted-foreground">
                      <th className="text-left px-3 py-2 font-medium">{tc("name")}</th>
                      <th className="text-left px-3 py-2 font-medium">{tc("stage")}</th>
                      <th className="text-right px-3 py-2 font-medium">{tc("amount")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {campaign.deals.map(deal => (
                      <tr key={deal.id} className="border-t hover:bg-muted/30">
                        <td className="px-3 py-2">
                          <Link href={`/deals/${deal.id}`} className="text-primary hover:underline inline-flex items-center gap-1">
                            {deal.name}
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                        </td>
                        <td className="px-3 py-2">
                          <Badge className={cn("text-[10px]", stageColors[deal.stage] || "bg-muted text-foreground")}>
                            {stageLabel(deal.stage)}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right font-medium">
                          {formatAmount(deal.amount, deal.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {campaign.deals.length === 0 && (
            <div className="text-center py-3 text-sm text-muted-foreground border border-border rounded-lg bg-muted/20">
              {tr("noLinkedDeals")}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Main Page ─────────────────────────────────────────────────
export default function CampaignROIPage() {
  const t = useTranslations("campaigns")
  const tr = useTranslations("campaignRoi")
  const tc = useTranslations("common")
  const tTabs = useTranslations("campaignTabs")
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId
  const [campaigns, setCampaigns] = useState<CampaignROI[]>([])
  const [summary, setSummary] = useState<Summary>(EMPTY_SUMMARY)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetch("/api/v1/campaign-roi", {
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
      .then(r => r.json())
      .then(j => {
        if (j.success) {
          setCampaigns(j.data.campaigns || [])
          setSummary({ ...EMPTY_SUMMARY, ...j.data.summary })
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [session?.user?.id, session?.user?.organizationId])

  const totalSent = campaigns.reduce((s, c) => s + c.totalSent, 0)
  const records = campaigns.map(analyticsRecord)
  // Averaged only over the campaigns that record the step — an SMS send is
  // not an unopened email.
  const avgOpenRate = percentOf(records, "totalOpened")
  const avgClickRate = percentOf(records, "totalClicked")

  const totalRevenue = moneyParts(summary.revenue)
  const totalRoi = roiParts(summary.roi, tr)
  const totalAttributed = moneyParts(summary.attributedRevenue)
  const totalAttributedRoi = roiParts(summary.attributedRoi, tr)

  if (loading) {
    return (
      <div className="space-y-6">
        <CampaignSectionTabs />
        <h1 className="text-2xl font-bold tracking-tight">{tTabs("resultsTitle")}</h1>
        <div className="animate-pulse"><div className="h-96 bg-muted rounded-lg" /></div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <CampaignSectionTabs />
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="p-2.5 bg-primary/10 rounded-lg">
          <BarChart3 className="h-6 w-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">{tTabs("resultsTitle")} <HelpButton slug="campaign-roi" variant="label" /></h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          {/* The attribution models left the menu (mockup «Маркетинг», 2026-12-05): their door is here, next to what they count. */}
          <Link href="/attribution/models" className="text-sm font-semibold text-primary hover:underline">{tTabs("attributionLink")}</Link>
        </div>
      </div>

      <PageDescription text={tr("pageDescription")} />

      {/* Stats cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <ColorStatCard label={tc("revenue")} value={totalRevenue.lead} subValue={totalRevenue.extras ?? undefined} icon={<DollarSign className="h-4 w-4" />} hint={tr("hintTotalRevenue")} />
        <ColorStatCard
          label={tc("cost")}
          value={costText(summary.cost)}
          subValue={tr("costBasis", { launched: summary.launchedCount, total: summary.campaignCount })}
          icon={<TrendingUp className="h-4 w-4" />}
          hint={tr("hintTotalCost")}
        />
        <ColorStatCard label="ROI" value={totalRoi.value} subValue={totalRoi.note} icon={<BarChart3 className="h-4 w-4" />} hint={tr("hintRoi")} />
        <ColorStatCard label={t("title")} value={summary.campaignCount} icon={<Target className="h-4 w-4" />} />
      </div>

      {/* C9 #10 — multi-touch attribution overlay (only when a model exists) */}
      {summary.attributionModel && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/50 dark:bg-emerald-900/10 px-4 py-3 text-sm flex items-center gap-2 flex-wrap">
          <TrendingUp className="h-4 w-4 text-emerald-600 shrink-0" />
          <span className="text-muted-foreground">
            {tr("attributedSummary", {
              model: summary.attributionModel.name,
              revenue: totalAttributed.extras ? `${totalAttributed.lead} ${totalAttributed.extras}` : totalAttributed.lead,
              roi: totalAttributedRoi.note ? `— (${totalAttributedRoi.note})` : totalAttributedRoi.value,
            })}
          </span>
        </div>
      )}

      {/* Summary bar */}
      <div className="border border-border rounded-lg p-4 bg-muted/30 flex items-center gap-8 text-sm">
        <div className="flex items-center gap-1.5">
          <Users className="h-4 w-4 text-muted-foreground" />
          <span className="text-muted-foreground">{t("sent")}:</span>
          <span className="font-bold text-primary">
            {campaigns.reduce((s, c) => s + c.totalRecipients, 0) > 0
              ? Math.round(totalSent / campaigns.reduce((s, c) => s + c.totalRecipients, 0) * 100)
              : 0}%
          </span>
          <InfoHint text={tr("hintSendRate")} size={12} />
        </div>
        <div className="flex items-center gap-1.5">
          <Eye className="h-4 w-4 text-muted-foreground" />
          <span className="text-muted-foreground">{t("openRate")}:</span>
          <span className="font-bold text-primary" data-testid="summary-open-rate">{percentText(avgOpenRate)}</span>
          <InfoHint text={tr("hintOpenRate")} size={12} />
        </div>
        <div className="flex items-center gap-1.5">
          <MousePointer className="h-4 w-4 text-muted-foreground" />
          <span className="text-muted-foreground">{t("clickRate")}:</span>
          <span className="font-bold text-primary" data-testid="summary-click-rate">{percentText(avgClickRate)}</span>
          <InfoHint text={tr("hintClickRate")} size={12} />
        </div>
      </div>

      {/* Campaign list */}
      <div className="space-y-3">
        {campaigns.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            {tr("noCampaigns")}
          </div>
        ) : (
          campaigns.map(campaign => (
            <CampaignCard
              key={campaign.id}
              campaign={campaign}
              avgOpenRate={avgOpenRate}
              avgClickRate={avgClickRate}
              attributionModelName={summary.attributionModel?.name ?? null}
            />
          ))
        )}
      </div>
    </div>
  )
}
