"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations, useLocale } from "next-intl"
import { formatDateTime } from "@/lib/format-date"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import {
  Radio, Plus, MessageSquare, ThumbsUp, ThumbsDown, Check, Eye, Ticket, TrendingUp, RefreshCw, Link as LinkIcon, CheckSquare, ShieldCheck, X,
  MoreHorizontal, Activity, ShieldAlert, Target, Tags, Settings2,
  Loader2, ArrowLeft, ArrowRight, ChartNoAxesCombined, LayoutGrid, SearchCheck, ScanSearch, FileText,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { useCountUp } from "@/hooks/use-count-up"
import type { LucideIcon } from "lucide-react"
import { SocialAnalyticsPanel } from "@/components/social/analytics-panel"
import { IncrementalMonitoringReportCard } from "@/components/social/incremental-monitoring-report-card"
import { MonitoringClientOverview } from "@/components/social/monitoring-client-overview"
import { MonitoringSourceWatchlist } from "@/components/social/monitoring-source-watchlist"
import { mentionSurfaceCounts } from "@/lib/social/mention-surface-counts"
import { CoverageInventoryCard } from "@/components/social/coverage-inventory-card"
import { MonitoringScenarioBuilder } from "@/components/social/monitoring-scenario-builder"
import { MonitoringSubjectManager } from "@/components/social/monitoring-subject-manager"
import {
  MonitoringProfileList,
  type MonitoringProfileFindingsTarget,
  type MonitoringProfileWorkspaceItem,
} from "@/components/social/monitoring-profile-list"
import { MediaDiscoveryPanel } from "@/components/social/media-discovery-panel"
import { SocialOnboardingChecklist } from "@/components/social/onboarding-checklist"
import { SocialAgentEditor } from "@/components/social/social-agent-editor"
import { SocialReplyChannelsCard } from "@/components/social/social-reply-channels-card"
import { SocialOutboundQueueCard } from "@/components/social/social-outbound-queue-card"
import { FindingsBoard } from "@/components/social/findings/findings-board"
import { GoogleAlertsNewsSettingsCard } from "@/components/social/google-alerts-news-settings-card"
import { LegalCasePanel } from "@/components/social/legal-case-panel"
import { SocialMonitoringPdfReportBuilder } from "@/components/social/social-monitoring-pdf-report-builder"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { DidYouKnow } from "@/components/did-you-know"
import Link from "next/link"
import { Sparkles, Inbox, AlertTriangle, History, Scale, ToggleLeft, ToggleRight } from "lucide-react"
import { checkPermission, type Role } from "@/lib/permissions"
import { toast } from "sonner"
import {
  applyMonitoringWorkspaceRoute,
  parseMonitoringWorkspaceRoute,
  type MonitoringWorkspaceRoute,
} from "@/lib/social/monitoring-workspace-route"
import { RAW_LOCATION_CHANGE_EVENT } from "@/lib/nav-items"

// Сообщаем сайдбару о каждой raw-записи URL (pushState/replaceState мимо
// роутера Next): его подсветка query-пунктов читает window.location и без
// этого сигнала не узнала бы о внутристраничной навигации.
function dispatchRawLocationChange(): void {
  window.dispatchEvent(new Event(RAW_LOCATION_CHANGE_EVENT))
}

interface Account {
  id: string
  platform: string
  handle: string
  displayName: string | null
  keywords: string[]
  isActive: boolean
  lastPolledAt: string | null
  accessToken?: string | null
}

interface ConnectedPage {
  id: string
  platform: string
  handle: string
  displayName: string | null
  isActive: boolean
  connected: boolean
  connectionSource: "channel_config"
  createdAt: string
  updatedAt: string
}

interface Mention {
  id: string
  platform: string
  sourceType: string
  sourceProvider: string
  contentKind: string
  parentExternalId: string | null
  threadExternalId: string | null
  replyToExternalId: string | null
  depth: number
  parentPostUrl: string | null
  sourceMetadata: Record<string, unknown>
  authorName: string | null
  authorHandle: string | null
  authorAvatar: string | null
  text: string
  url: string | null
  sentiment: string | null
  matchedTerm: string | null
  reach: number
  engagement: number
  status: string
  ticketId: string | null
  leadId: string | null
  taskId: string | null
  whatsappGroupStatus: string
  whatsappGroupDestination: Record<string, unknown>
  whatsappGroupLastError: string | null
  whatsappGroupDeliveredAt: string | null
  publishedAt: string | null
  createdAt: string
  account?: { handle: string; displayName: string | null } | null
  cluster?: { id: string; mentionCount: number; topic: string | null; riskLevel: string } | null
  evidences?: Array<{
    id: string
    sourceTrustTier: string
    confidence: number
    permalink: string | null
    screenshotUrl: string | null
    rawSnippet: string | null
    capturedAt: string
    source: { platform: string; sourceType: string; collectionMode: string } | null
  }>
  aiDrafts?: Array<{ id: string; status: string; sendMode: string; sentAt: string | null; forbiddenReason: string | null; createdAt: string }>
  manualEngagementTasks?: Array<{ id: string; status: string; engagementMode: string; reason: string; draftId: string | null }>
  subjectMatches?: Array<{
    subjectId: string
    status: string
    reason: string
    confidence: number
    matchedAliasIds: string[]
    contextSignals: Record<string, unknown>
    subject: { name: string; aliases: Array<{ id: string; value: string }> } | null
  }>
  relevanceFeedback?: Array<{ subjectId: string; feedbackType: string }>
  mediaObservations?: Array<{
    id: string
    mediaType: string
    sourceUrl: string
    thumbnailUrl: string | null
    status: string
  }>
  /** Сколько находок в этой ветке (под тем же родительским постом) при текущем фильтре. */
  threadCommentTotal?: number | null
}

interface Stats {
  total: number
  byStatus: Record<string, number>
  bySentiment: Record<string, number>
  bySourceType?: Record<string, number>
  withMedia?: number
  replyQueueTotal?: number
  bySurface?: {
    all: number
    posts: number
    comments: number
    media: number
    unknown: number
  }
}

interface SocialReplyChannel {
  platform: string
  liveSupported: boolean
  sendMode: string
  liveEnabled: boolean
  senderAccountId: string | null
  senderAccount: { id: string; handle: string; displayName: string | null; connected: boolean } | null
  liveReady: boolean
}

interface SocialAiReplySettings {
  mode: "positive_auto_dry_run" | "drafts_need_approval" | "off"
  positiveAutoReplyEnabled: boolean
  negativeApprovalRequired: boolean
  approvalRole: string
  sendMode: string
  liveExternalSendEnabled: boolean
  requiresLiveConfirmation: boolean
  brandProtectionOnly?: boolean
  channels?: SocialReplyChannel[]
  features?: { live: boolean; shadow: boolean }
}

type SocialMonitoringView = "monitors" | "scenarios" | "subjects" | "overview" | "sources" | "media" | "mentions" | "reports" | "agent" | "legal" | "settings"
type MentionStream = "owned" | "search" | "all"
type MentionSurfaceFilter = "posts" | "comments" | "media" | "unknown"
type MentionSort = "newest" | "oldest" | "sentiment_negative_first" | "sentiment_positive_first"

const PLATFORMS: Array<{ value: Account["platform"]; label: string }> = [
  { value: "twitter", label: "X" },
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "telegram", label: "Telegram" },
  { value: "vkontakte", label: "VK" },
  { value: "youtube", label: "YouTube" },
  { value: "tiktok", label: "TikTok" },
]
const FILTER_PLATFORMS: Array<{ value: string; label: string }> = [
  ...PLATFORMS,
  { value: "web", label: "Web" },
]
const SENTIMENT_FILTER_VALUES = ["positive", "neutral", "negative", "unknown"] as const
const STATUS_FILTER_VALUES = ["new", "reviewed", "replied", "ignored"] as const
const SURFACE_FILTER_VALUES = ["posts", "comments", "media", "unknown"] as const
const LANGUAGE_FILTER_VALUES = ["az", "ru", "en", "unknown"] as const
// Рынок — Азербайджан, где много русскоговорящих: русскоязычное упоминание бренда
// такой же релевантный сигнал, как азербайджанское, и прятать его по умолчанию нельзя.
// `en` сюда пока НЕ входит осознанно: detectSocialReplyLanguage отдаёт `en` безусловным
// fallback'ом, поэтому в этой корзине сейчас лежат арабский, испанский и азербайджанский
// без диакритики. Добавлять `en` в дефолт можно только после того, как язык начнёт
// определять модель (см. #659), иначе лента снова наберёт чужеязычных тёзок.
const DEFAULT_LANGUAGE_FILTERS = ["az", "ru"]

function parseMultiValueParam(
  params: URLSearchParams,
  key: string,
  allowedValues: readonly string[],
): string[] {
  const allowed = new Set(allowedValues)
  return Array.from(new Set(
    params.getAll(key)
      .flatMap(value => value.split(","))
      .map(value => value.trim().toLowerCase())
      .filter(value => allowed.has(value)),
  ))
}

function setMultiValueParam(
  params: URLSearchParams,
  key: string,
  values: string[],
  options: { defaultValues?: string[]; emptyValue?: string } = {},
) {
  params.delete(key)
  const defaults = options.defaultValues ?? []
  if (values.length === defaults.length && values.every((value, index) => value === defaults[index])) return
  if (values.length === 0) {
    if (options.emptyValue) params.set(key, options.emptyValue)
    return
  }
  params.set(key, values.join(","))
}

const META_ACCOUNT_PLATFORMS = new Set(["facebook", "instagram"])
const OFFICIAL_POLL_PLATFORMS = new Set(["twitter", "facebook", "instagram"])
const RESULT_PAGE_SIZES = [25, 50, 100, 200] as const
type ResultPageSize = (typeof RESULT_PAGE_SIZES)[number] | "all"
type ResultPagination = {
  page: number
  pageSize: ResultPageSize
  total: number
  totalPages: number
}
const DEFAULT_RESULT_PAGINATION: ResultPagination = {
  page: 1,
  pageSize: 25,
  total: 0,
  totalPages: 1,
}
const META_IMPORT_PERMISSION_RE = /Unsupported get request|missing permissions|does not have the capability|\(#3\)|\(#100\)|instagram_manage_messages|pages_messaging/i

function isMetaImportPermissionError(error: string): boolean {
  return META_IMPORT_PERMISSION_RE.test(error)
}

function platformDisplayLabel(platform: string): string {
  return PLATFORMS.find(item => item.value === platform)?.label ?? platform.toUpperCase()
}

type SocialMonitoringNavigationGroup = "work" | "setup" | "tools"

type SocialMonitoringNavigationItem = {
  value: SocialMonitoringView
  label: string
  icon: LucideIcon
  count?: number
  group: SocialMonitoringNavigationGroup
}

function SocialMonitoringNavigation({
  items,
  value,
  onChange,
  disabled = false,
}: {
  items: SocialMonitoringNavigationItem[]
  value: SocialMonitoringView
  onChange: (value: SocialMonitoringView) => void
  disabled?: boolean
}) {
  const t = useTranslations("socialMonitoring")
  const navigationGroups: Array<{ value: SocialMonitoringNavigationGroup; items: SocialMonitoringNavigationItem[] }> = (
    ["work", "setup", "tools"] as const
  ).map(group => ({
    value: group,
    items: items.filter(item => item.group === group),
  })).filter(group => group.items.length > 0)
  const singleGroup = navigationGroups.length === 1

  return (
    <nav aria-label={t("views.navigationLabel")} className="min-w-0">
      <div className={singleGroup ? "grid min-w-0" : "grid min-w-0 gap-3 lg:grid-cols-3"}>
        {navigationGroups.map(group => (
          <div
            key={group.value}
            role="group"
            aria-label={t(`views.groups.${group.value}`)}
            className={[
              "min-w-0 border border-border/70 bg-background/70",
              singleGroup ? "rounded-xl p-2" : "rounded-lg p-2.5",
            ].join(" ")}
          >
            <span className={singleGroup
              ? "sr-only"
              : "px-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/80"}
            >
              {t(`views.groups.${group.value}`)}
            </span>
            <div className={[
              "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-1.5",
              singleGroup ? "" : "mt-2",
            ].join(" ")}>
              {group.items.map(item => {
                const ItemIcon = item.icon
                const active = value === item.value
                return (
                  <button
                    key={item.value}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    disabled={disabled}
                    onClick={() => onChange(item.value)}
                    className={`flex min-h-11 min-w-0 items-center justify-start gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-[color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm ${
                      active
                        ? "crm-choice-selected  shadow-sm"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    <ItemIcon
                      className={`h-3.5 w-3.5 shrink-0 ${active ? "text-primary-foreground" : "text-muted-foreground"}`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 whitespace-normal break-words">{item.label}</span>
                    {typeof item.count === "number" && item.count > 0 && (
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                          active ? "bg-primary-foreground/15 text-primary-foreground" : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </nav>
  )
}

// OAuth-connectable channels shown as one consistent tile grid (replaces the old
// lone "Connect Twitter" button that made every other platform look unavailable).
// Each tile links to that platform's OAuth start route; the count reflects how many
// of the org's accounts on that platform already hold a live token.
const CONNECT_CHANNELS: Array<{ key: string; label: string; bg: string; icon: ReactNode }> = [
  { key: "facebook", label: "Facebook", bg: "#1877f2",
    icon: <svg viewBox="0 0 24 24" fill="currentColor" className="h-[18px] w-[18px]"><path d="M14 9h3l.4-3H14V4.3c0-.9.3-1.5 1.6-1.5H17V.1C16.7.1 15.7 0 14.5 0 12 0 10.3 1.5 10.3 4.2V6H7.5v3h2.8v9H14z"/></svg> },
  { key: "instagram", label: "Instagram", bg: "radial-gradient(120% 120% at 30% 107%, #fdf497 0%, #fd5949 45%, #d6249f 70%, #285AEB 100%)",
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-[18px] w-[18px]"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" stroke="none"/></svg> },
  { key: "tiktok", label: "TikTok", bg: "#10131a",
    icon: <svg viewBox="0 0 24 24" fill="currentColor" className="h-[18px] w-[18px]"><path d="M16 3c.3 2 1.5 3.4 3.5 3.7V9c-1.3 0-2.5-.4-3.5-1v5.8c0 3-2.2 5.2-5 5.2S6 16.8 6 13.9s2.4-5 5.2-4.7v2.4c-1.4-.3-2.7.6-2.7 2.1 0 1.3 1 2.3 2.3 2.3 1.4 0 2.4-1 2.4-2.6V3z"/></svg> },
  { key: "youtube", label: "YouTube", bg: "#ff0033",
    icon: <svg viewBox="0 0 24 24" fill="currentColor" className="h-[18px] w-[18px]"><path d="M23 12s0-3.2-.4-4.7c-.2-.8-.9-1.5-1.7-1.7C19.4 5.2 12 5.2 12 5.2s-7.4 0-8.9.4c-.8.2-1.5.9-1.7 1.7C1 8.8 1 12 1 12s0 3.2.4 4.7c.2.8.9 1.5 1.7 1.7 1.5.4 8.9.4 8.9.4s7.4 0 8.9-.4c.8-.2 1.5-.9 1.7-1.7C23 15.2 23 12 23 12zM9.8 15.3V8.7l5.7 3.3z"/></svg> },
  { key: "twitter", label: "X", bg: "#0f0f14",
    icon: <svg viewBox="0 0 24 24" fill="currentColor" className="h-[18px] w-[18px]"><path d="M17.5 3h3l-6.6 7.5L21.7 21h-5.9l-4.2-5.5L6.5 21H3.4l7-8L2.6 3h6l3.8 5zM16.4 19.2h1.6L7.6 4.7H5.9z"/></svg> },
]

/** Connected in Settings → Channels, not here (see ConnectChannelTiles). */
const META_CHANNEL_KEYS: ReadonlySet<string> = new Set(["facebook", "instagram"])

function ConnectChannelTiles({ accounts, connectedPages, headers }: { accounts: Account[]; connectedPages: ConnectedPage[]; headers: Record<string, string> }) {
  const t = useTranslations("socialMonitoring")
  // Which providers' OAuth is actually configured (tenant app or env) — tiles for
  // the rest render as "needs setup" instead of dead-ending on an error page.
  // null = still loading: only tiles with connected accounts are surely live, so
  // treat unknown-and-unconnected as needs-setup until the answer arrives.
  const [configured, setConfigured] = useState<Record<string, boolean> | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch("/api/v1/social/oauth/providers", { headers })
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (!cancelled && data?.providers) setConfigured(data.providers) })
      .catch(() => {})
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headers["x-organization-id"]])

  // Facebook and Instagram are connected once, in Settings → Channels, for the Inbox and monitoring alike
  // (owner, 2026-10-27: «нужна чтоб один канал был»); their row there says whether the page is collected.
  return (
    <div className="space-y-2.5">
    <div data-testid="monitoring-meta-in-channels" className="flex flex-col gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:flex-row sm:items-center">
      <div className="flex shrink-0 -space-x-1.5" aria-hidden="true">
        {CONNECT_CHANNELS.filter(c => META_CHANNEL_KEYS.has(c.key)).map(c => (
          <span key={c.key} className="flex h-9 w-9 items-center justify-center rounded-lg text-white ring-2 ring-card" style={{ background: c.bg }}>{c.icon}</span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{t("metaInChannelsTitle")}</div>
        <div className="text-[11px] text-muted-foreground">{t("metaInChannelsDesc")}</div>
      </div>
      <Button asChild size="sm" className="h-8 shrink-0">
        <a href="/settings/channels">{t("openChannels")}</a>
      </Button>
    </div>
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      {CONNECT_CHANNELS.filter(c => !META_CHANNEL_KEYS.has(c.key)).map(c => {
        const count = accounts.filter(a => a.platform === c.key && a.isActive && Boolean(a.accessToken)).length
          + connectedPages.filter(page => page.platform === c.key && page.connected).length
        const connected = count > 0
        const isConfigured = connected || (configured ? Boolean(configured[c.key]) : false)
        const inner = (
          <>
            <div className="flex items-center justify-between">
              <span
                className={`flex h-9 w-9 items-center justify-center rounded-lg text-white ring-1 ring-black/5 dark:ring-white/10 ${isConfigured ? "" : "opacity-40 grayscale"}`}
                style={{ background: c.bg }}
                aria-hidden="true"
              >
                {c.icon}
              </span>
              {connected ? (
                <Badge variant="success" className="gap-1 text-[10px]">
                  <Check className="h-3 w-3" /> {t("identityConnected")}
                </Badge>
              ) : isConfigured ? (
                <Badge variant="outline" className="border-orange-300 text-[10px] text-orange-600 dark:border-orange-800 dark:text-orange-400">
                  {t("channelConnect")}
                </Badge>
              ) : (
                <Badge variant="secondary" className="text-[10px] text-muted-foreground">
                  {t("channelNeedsSetup")}
                </Badge>
              )}
            </div>
            <div className="min-w-0">
              <div className={`truncate text-sm font-semibold ${isConfigured ? "" : "text-muted-foreground"}`}>{c.label}</div>
              <div className="text-[11px] text-muted-foreground">
                {connected ? t("channelConnectedCount", { count }) : isConfigured ? t("channelNotConnected") : t("channelNeedsSetupHint")}
              </div>
            </div>
          </>
        )
        const tileClass =
          "group flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3"
        return isConfigured ? (
          <a
            key={c.key}
            href={`/api/v1/social/oauth/${c.key}/start`}
            className={`${tileClass} transition hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-primary dark:hover:border-zinc-600`}
          >
            {inner}
          </a>
        ) : (
          <div key={c.key} className={`${tileClass} cursor-default select-none`} title={t("channelNeedsSetupHint")}>
            {inner}
          </div>
        )
      })}
    </div>
    </div>
  )
}

/**
 * One address, many screens. «Tapıntılar» is a screen of its own (components/social/findings); the rest is still the
 * page below, being replaced screen by screen (docs/module-plans/social-monitoring.md). The page writes its address by
 * itself, past the router, and says so by an event: this reads the address as it is.
 */
export default function SocialMonitoringPage() {
  const routed = useSearchParams().toString()
  const [search, setSearch] = useState(routed)
  useEffect(() => {
    const read = () => setSearch(window.location.search.replace(/^\?/, ""))
    read()
    window.addEventListener("popstate", read)
    window.addEventListener(RAW_LOCATION_CHANGE_EVENT, read)
    return () => {
      window.removeEventListener("popstate", read)
      window.removeEventListener(RAW_LOCATION_CHANGE_EVENT, read)
    }
  }, [routed])
  const view = new URLSearchParams(search).get("view")
  // «Cavablar» was the same records once more, those with a draft of a reply.
  return view === "mentions" || view === "replies" ? <FindingsBoard search={search} /> : <SocialMonitoringScreens />
}

function SocialMonitoringScreens() {
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId
  const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
  const t = useTranslations("socialMonitoring")
  const locale = useLocale()
  useAutoTour("socialMonitoring")
  // The AI reply-generation flags are org-wide AI-automation settings; only users
  // who could change them on /settings/ai-automation (settings:write) get the live
  // toggles here. Everyone else keeps the read-only card + link (unchanged access).
  const canManageAiReply = checkPermission((session?.user?.role as Role) || "viewer", "settings", "write")
  // Юридический стол — отдельный scope `social-legal` (admin-only): менеджеру
  // API ответит 403, поэтому вкладку ему не показываем (сайдбар прячет пункт
  // тем же правилом — NavItem.permissionScope).
  const canAccessLegal = checkPermission((session?.user?.role as Role) || "viewer", "social-legal", "read")

  const [accounts, setAccounts] = useState<Account[]>([])
  const [connectedPages, setConnectedPages] = useState<ConnectedPage[]>([])
  const [mentions, setMentions] = useState<Mention[]>([])
  const mentionsRequestRef = useRef<{ sequence: number; controller: AbortController | null }>({
    sequence: 0,
    controller: null,
  })
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)
  const [activeView, setActiveView] = useState<SocialMonitoringView>("monitors")
  const [workspace, setWorkspace] = useState<MonitoringWorkspaceRoute>({ kind: "directory" })
  const [monitoringRunActive, setMonitoringRunActive] = useState(false)
  const monitoringRunActiveRef = useRef(false)
  const monitoringRunLocationRef = useRef<string | null>(null)
  const handleMonitoringRunActivityChange = useCallback((active: boolean) => {
    if (active && !monitoringRunActiveRef.current) {
      monitoringRunLocationRef.current = (
        window.location.pathname + window.location.search + window.location.hash
      )
    }
    if (!active) monitoringRunLocationRef.current = null
    monitoringRunActiveRef.current = active
    setMonitoringRunActive(active)
  }, [])
  const [sourcesTab, setSourcesTab] = useState<"status" | "pages" | "monitoring">("monitoring")
  const [platformFilters, setPlatformFilters] = useState<string[]>([])
  const [sentimentFilters, setSentimentFilters] = useState<string[]>([])
  const [authorScopeFilter, setAuthorScopeFilter] = useState<"" | "others" | "official">("others")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [mentionStream, setMentionStream] = useState<MentionStream>("search")
  const [mentionQueryFilter, setMentionQueryFilter] = useState<string>("")
  const [mentionSubjectFilter, setMentionSubjectFilter] = useState<{ id: string; name: string } | null>(null)
  const effectiveMentionSubjectFilter = workspace.kind === "brand" && workspace.subjectId
    ? { id: workspace.subjectId, name: workspace.name }
    : mentionSubjectFilter
  const [sourceTypeFilter, setSourceTypeFilter] = useState<string>("")
  const [contentKindFilter, setContentKindFilter] = useState<"" | "ARTICLE">("")
  // First-class Posts|Comments segmentation ("" = all); the granular sourceType
  // select in the advanced disclosure still exists for dm/lead_ad. The two are
  // mutually exclusive — pickSurface/pickSourceType keep them consistent so the
  // server never receives both (surface would silently win and the UI would show
  // a badge-counted granular filter that does nothing).
  const [surfaceFilters, setSurfaceFilters] = useState<MentionSurfaceFilter[]>([])
  const [languageFilters, setLanguageFilters] = useState<string[]>(DEFAULT_LANGUAGE_FILTERS)
  const [aiStatusFilter, setAiStatusFilter] = useState<string>("")
  const [whatsappStatusFilter, setWhatsappStatusFilter] = useState<string>("")
  const [phoneLeadFilter, setPhoneLeadFilter] = useState<string>("")
  const [triageFilter, setTriageFilter] = useState<string>("")
  const [mentionDateRange, setMentionDateRange] = useState<"24h" | "7d" | "30d" | "all">("30d")
  const [mentionDateSort, setMentionDateSort] = useState<MentionSort>("newest")
  // Page size is shared by accepted mentions and the REVIEW queue, while each
  // list keeps its own page. Both APIs apply every filter before skip/take.
  const [resultPageSize, setResultPageSize] = useState<ResultPageSize>(25)
  const [mentionPage, setMentionPage] = useState(1)
  const [, setMentionPagination] = useState<ResultPagination>(DEFAULT_RESULT_PAGINATION)
  const filtersHydratedRef = useRef(false)

  useEffect(() => {
    if (!monitoringRunActive) return
    const protectActiveRun = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    const protectClientNavigation = (event: MouseEvent) => {
      if (
        event.defaultPrevented
        || event.button !== 0
        || event.metaKey
        || event.ctrlKey
        || event.shiftKey
        || event.altKey
      ) return
      const target = event.target instanceof Element ? event.target : null
      const link = target?.closest("a[href]")
      const href = link?.getAttribute("href")
      if (!href || href.startsWith("#")) return
      event.preventDefault()
      event.stopPropagation()
      toast.info(t("workspace.finishRunBeforeLeaving"))
    }
    window.addEventListener("beforeunload", protectActiveRun)
    document.addEventListener("click", protectClientNavigation, true)
    return () => {
      window.removeEventListener("beforeunload", protectActiveRun)
      document.removeEventListener("click", protectClientNavigation, true)
    }
  }, [monitoringRunActive, t])

  // Сигнал router-навигаций (клики по сайдбару): собственные pushState/replaceState
  // страницы НЕ меняют useSearchParams, поэтому зависимость эффекта гидрации от
  // него не зацикливается, но Link на тот же pathname с другим query — ловится.
  const routerSearchParams = useSearchParams()

  useEffect(() => {
    let hydrationFrame = 0
    const hydrateFromLocation = (isInitial = false) => {
      if (monitoringRunActiveRef.current) {
        const lockedLocation = monitoringRunLocationRef.current
        if (lockedLocation) {
          window.history.pushState(window.history.state, "", lockedLocation)
          dispatchRawLocationChange()
          toast.info(t("workspace.finishRunBeforeLeaving"))
        }
        return
      }
      filtersHydratedRef.current = false
      const params = new URLSearchParams(window.location.search)
      const rawView = params.get("view")
      const nextView = rawView && ["monitors", "mentions", "reports", "media", "sources", "scenarios", "overview", "subjects", "legal", "settings", "agent"].includes(rawView)
        ? rawView as SocialMonitoringView
        : "monitors"
      let nextWorkspace = parseMonitoringWorkspaceRoute(params)
      // Клиент просил дашборд первым экраном: голый URL без workspace-параметров
      // открывает обзор всех брендов вместо каталога. Только при первой загрузке —
      // возврат в каталог внутри приложения и навигация «назад» не перенаправляются.
      if (isInitial && nextWorkspace.kind === "directory" && !rawView) {
        nextWorkspace = { kind: "all" }
        // Сразу канонизируем URL: иначе в истории остаётся голый адрес, который
        // Back превратит в каталог, где пользователь никогда не был (эффект
        // синхронизации URL пропускает первый проход из-за filtersHydratedRef).
        const canonicalParams = applyMonitoringWorkspaceRoute(params, nextWorkspace, { view: "overview" })
        const canonicalSearch = canonicalParams.toString()
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname + (canonicalSearch ? `?${canonicalSearch}` : "") + window.location.hash,
        )
        dispatchRawLocationChange()
      }
      setActiveView(
        nextWorkspace.kind === "all" && nextView === "monitors"
          ? "overview"
          : nextWorkspace.kind === "brand"
              && (
                !["monitors", "mentions", "agent"].includes(nextView)
                || (nextView !== "monitors" && !nextWorkspace.subjectId)
              )
            ? "monitors"
          : nextView,
      )
      setPlatformFilters(parseMultiValueParam(params, "platform", FILTER_PLATFORMS.map(item => item.value)))
      setSentimentFilters(parseMultiValueParam(params, "sentiment", SENTIMENT_FILTER_VALUES))
      setStatusFilters(parseMultiValueParam(params, "status", STATUS_FILTER_VALUES))
      setMentionQueryFilter(params.get("q") ?? "")
      setSourceTypeFilter(params.get("sourceType") ?? "")
      setContentKindFilter(params.get("contentKind") === "ARTICLE" ? "ARTICLE" : "")
      const stream = params.get("stream")
      const nextMentionStream = stream === "all" || stream === "owned" || stream === "search" ? stream : "search"
      setMentionStream(nextMentionStream)
      const authorScope = params.get("authorScope")
      const defaultToExternalAuthors = (
        nextWorkspace.kind === "brand"
        && Boolean(nextWorkspace.subjectId)
        && nextView === "mentions"
      ) || nextMentionStream === "search"
      setAuthorScopeFilter(
        authorScope === "others" || authorScope === "official"
          ? authorScope
          : defaultToExternalAuthors
            ? "others"
            : "",
      )
      setSurfaceFilters(parseMultiValueParam(params, "surface", SURFACE_FILTER_VALUES) as MentionSurfaceFilter[])
      const requestedLanguages = parseMultiValueParam(params, "language", LANGUAGE_FILTER_VALUES)
      const requestsAllLanguages = params.getAll("language")
        .flatMap(value => value.split(","))
        .some(value => value.trim().toLowerCase() === "all")
      setLanguageFilters(
        requestsAllLanguages
          ? []
          : requestedLanguages.length > 0
            ? requestedLanguages
            : DEFAULT_LANGUAGE_FILTERS,
      )
      const dateRange = params.get("dateRange")
      setMentionDateRange(dateRange === "24h" || dateRange === "7d" || dateRange === "30d" || dateRange === "all" ? dateRange : "30d")
      const requestedSort = params.get("sort")
      setMentionDateSort(
        requestedSort === "oldest"
          || requestedSort === "sentiment_negative_first"
          || requestedSort === "sentiment_positive_first"
          ? requestedSort
          : "newest",
      )
      const pageSize = params.get("pageSize")
      if (pageSize === "all") setResultPageSize("all")
      else {
        const parsedPageSize = Number.parseInt(pageSize ?? "", 10)
        setResultPageSize(
          RESULT_PAGE_SIZES.includes(parsedPageSize as (typeof RESULT_PAGE_SIZES)[number])
            ? parsedPageSize as (typeof RESULT_PAGE_SIZES)[number]
            : 25,
        )
      }
      const subjectId = params.get("subjectId")
      const subjectName = params.get("subjectName") ?? subjectId ?? ""
      setMentionSubjectFilter(subjectId ? { id: subjectId, name: subjectName } : null)
      setWorkspace(nextWorkspace)
      window.cancelAnimationFrame(hydrationFrame)
      hydrationFrame = window.requestAnimationFrame(() => {
        filtersHydratedRef.current = true
      })
    }

    hydrateFromLocation(true)
    // Обёртка нужна, чтобы PopStateEvent не попал в isInitial.
    const handlePopstate = () => hydrateFromLocation(false)
    window.addEventListener("popstate", handlePopstate)
    return () => {
      window.removeEventListener("popstate", handlePopstate)
      window.cancelAnimationFrame(hydrationFrame)
    }
    // routerSearchParams в зависимостях: сайдбар-ссылки на /social-monitoring?view=…
    // выполняют soft-навигацию Next без popstate — перегидрация нужна и на неё.
  }, [t, routerSearchParams])

  useEffect(() => {
    if (!filtersHydratedRef.current) return
    const url = new URL(window.location.href)
    const setOrDelete = (key: string, value: string) => value ? url.searchParams.set(key, value) : url.searchParams.delete(key)
    setMultiValueParam(url.searchParams, "platform", platformFilters)
    setMultiValueParam(url.searchParams, "sentiment", sentimentFilters)
    setOrDelete("authorScope", authorScopeFilter)
    setMultiValueParam(url.searchParams, "status", statusFilters)
    setOrDelete("stream", mentionStream === "search" ? "" : mentionStream)
    setOrDelete("q", mentionQueryFilter.trim())
    setOrDelete(
      "subjectId",
      workspace.kind === "brand"
        ? workspace.subjectId ?? ""
        : mentionSubjectFilter?.id ?? "",
    )
    setOrDelete(
      "subjectName",
      workspace.kind === "brand"
        ? workspace.name
        : mentionSubjectFilter?.name ?? "",
    )
    setOrDelete("sourceType", sourceTypeFilter)
    setOrDelete("contentKind", contentKindFilter)
    setMultiValueParam(url.searchParams, "surface", surfaceFilters)
    setMultiValueParam(url.searchParams, "language", languageFilters, {
      defaultValues: DEFAULT_LANGUAGE_FILTERS,
      emptyValue: "all",
    })
    setOrDelete("dateRange", mentionDateRange === "30d" ? "" : mentionDateRange)
    setOrDelete("sort", mentionDateSort === "newest" ? "" : mentionDateSort)
    setOrDelete("pageSize", resultPageSize === 25 ? "" : String(resultPageSize))
    const canonicalWorkspaceParams = applyMonitoringWorkspaceRoute(
      url.searchParams,
      workspace,
      { view: activeView },
    )
    url.search = canonicalWorkspaceParams.toString()
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash)
    dispatchRawLocationChange()
  }, [activeView, workspace, platformFilters, sentimentFilters, authorScopeFilter, statusFilters, mentionStream, mentionQueryFilter, mentionSubjectFilter, sourceTypeFilter, contentKindFilter, surfaceFilters, languageFilters, mentionDateRange, mentionDateSort, resultPageSize])

  const [showAddAccount, setShowAddAccount] = useState(false)
  const [newAccPlatform, setNewAccPlatform] = useState("twitter")
  const [newAccHandle, setNewAccHandle] = useState("")
  const [newAccKeywords, setNewAccKeywords] = useState("")
  const [whatsappGroupId, setWhatsappGroupId] = useState("")
  const [whatsappGroupName, setWhatsappGroupName] = useState("")
  const [whatsappChannelConnected, setWhatsappChannelConnected] = useState(true)
  const [savingWhatsappGroup, setSavingWhatsappGroup] = useState(false)
  const [whatsappGroupMsg, setWhatsappGroupMsg] = useState<string | null>(null)
  const [aiReplySettings, setAiReplySettings] = useState<SocialAiReplySettings | null>(null)
  const [togglingAiReply, setTogglingAiReply] = useState<string | null>(null)
  const effectiveSourceTypeFilter = contentKindFilter || sourceTypeFilter

  const loadAccounts = async () => {
    const res = await fetch("/api/v1/social/accounts", { headers })
    const data = await res.json()
    if (data.success) {
      setAccounts(data.data.accounts)
      setConnectedPages(data.data.connectedPages || [])
    }
  }

  const loadMentions = async () => {
    mentionsRequestRef.current.controller?.abort()
    const controller = new AbortController()
    const sequence = mentionsRequestRef.current.sequence + 1
    mentionsRequestRef.current = { sequence, controller }
    // A newly selected server-side filter must never be displayed alongside
    // rows from the previous selection while the request is pending or after
    // it fails. In particular, do not leave Instagram/Facebook cards visible
    // when the user has switched the destination filter to Web.
    setMentions([])
    setStats(null)
    setMentionPagination({
      page: mentionPage,
      pageSize: resultPageSize,
      total: 0,
      totalPages: 1,
    })
    const params = new URLSearchParams()
    if (platformFilters.length > 0) params.set("platform", platformFilters.join(","))
    if (sentimentFilters.length > 0) params.set("sentiment", sentimentFilters.join(","))
    if (authorScopeFilter) params.set("authorScope", authorScopeFilter)
    if (statusFilters.length > 0) params.set("status", statusFilters.join(","))
    if (mentionStream !== "all") params.set("stream", mentionStream)
    if (mentionQueryFilter.trim()) params.set("q", mentionQueryFilter.trim())
    if (effectiveMentionSubjectFilter?.id) params.set("subjectId", effectiveMentionSubjectFilter.id)
    if (effectiveSourceTypeFilter) params.set("sourceType", effectiveSourceTypeFilter)
    if (contentKindFilter) {
      params.delete("sourceType")
      params.set("contentKind", contentKindFilter)
    }
    if (surfaceFilters.length > 0) params.set("surface", surfaceFilters.join(","))
    if (languageFilters.length > 0) params.set("language", languageFilters.join(","))
    if (aiStatusFilter) params.set("aiStatus", aiStatusFilter)
    if (whatsappStatusFilter) params.set("whatsappStatus", whatsappStatusFilter)
    if (phoneLeadFilter) params.set("phoneLead", phoneLeadFilter)
    if (triageFilter) params.set("triage", triageFilter)
    params.set("dateRange", mentionDateRange)
    params.set("sort", mentionDateSort)
    params.set("limit", String(resultPageSize))
    params.set("page", String(mentionPage))
    try {
      const res = await fetch(`/api/v1/social/mentions?${params}`, { headers, signal: controller.signal })
      const data = await res.json()
      if (sequence !== mentionsRequestRef.current.sequence) return
      if (!res.ok || !data.success) {
        setMentions([])
        setStats(null)
        toast.error(data.error || t("mentionLoadFailed"))
        return
      }
      setMentions(data.data.mentions)
      setStats(data.data.stats)
      const pagination = data.data.pagination
      const responsePageSize = pagination?.pageSize === "all"
        ? "all"
        : RESULT_PAGE_SIZES.includes(Number(pagination?.pageSize) as (typeof RESULT_PAGE_SIZES)[number])
          ? Number(pagination.pageSize) as (typeof RESULT_PAGE_SIZES)[number]
          : resultPageSize
      setMentionPagination({
        page: typeof pagination?.page === "number" ? pagination.page : mentionPage,
        pageSize: responsePageSize,
        total: typeof pagination?.total === "number" ? pagination.total : data.data.mentions.length,
        totalPages: typeof pagination?.totalPages === "number" ? pagination.totalPages : 1,
      })
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setMentions([])
      setStats(null)
      toast.error(t("mentionLoadFailed"))
    }
  }

  const loadWhatsappGroupSettings = async () => {
    const res = await fetch("/api/v1/social/whatsapp-group-settings", { headers })
    const data = await res.json()
    if (data.success) {
      setWhatsappChannelConnected(data.data.channelConnected !== false)
      setWhatsappGroupId(data.data.groupId || "")
      setWhatsappGroupName(data.data.groupName || "")
    }
  }

  const loadAiReplySettings = async () => {
    const res = await fetch("/api/v1/social/ai-reply-settings", { headers })
    const data = await res.json()
    if (data.success) setAiReplySettings(data.data)
  }

  // Flip an AI reply-generation feature flag from this card — same org-feature
  // toggle as Settings → AI automation (PATCH /settings/ai-features), then reload
  // the derived mode. Gated by canManageAiReply at the call site.
  const toggleAiReplyFeature = async (feature: string, currentlyEnabled: boolean) => {
    setTogglingAiReply(feature)
    try {
      await fetch("/api/v1/settings/ai-features", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ feature, action: currentlyEnabled ? "remove" : "add" }),
      })
      await loadAiReplySettings()
    } catch {}
    setTogglingAiReply(null)
  }


  useEffect(() => {
    Promise.all([loadAccounts(), loadMentions(), loadWhatsappGroupSettings(), loadAiReplySettings()]).finally(() => setLoading(false))
    loadInboxStatus()
    return () => {
      mentionsRequestRef.current.controller?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId])

  // Keep the reconnect banner truthful: re-check the real inbox-delivery status whenever the tab
  // regains focus (e.g. after finishing the FB/IG OAuth in another tab), so a stale banner can't
  // linger after the subscribe actually succeeded.
  useEffect(() => {
    const recheck = () => { if (document.visibilityState === "visible") loadInboxStatus() }
    window.addEventListener("focus", recheck)
    document.addEventListener("visibilitychange", recheck)
    return () => {
      window.removeEventListener("focus", recheck)
      document.removeEventListener("visibilitychange", recheck)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId])

  useEffect(() => {
    loadMentions()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeView, platformFilters, sentimentFilters, authorScopeFilter, statusFilters, mentionStream, mentionQueryFilter, effectiveMentionSubjectFilter?.id, sourceTypeFilter, contentKindFilter, surfaceFilters, languageFilters, aiStatusFilter, whatsappStatusFilter, phoneLeadFilter, triageFilter, mentionDateRange, mentionDateSort, resultPageSize, mentionPage])

  // Any filter change restarts both independently paginated result sets at page
  // one. The API still searches the complete matching dataset before slicing.
  useEffect(() => {
    setMentionPage(1)
  }, [platformFilters, sentimentFilters, authorScopeFilter, statusFilters, mentionStream, mentionQueryFilter, effectiveMentionSubjectFilter?.id, sourceTypeFilter, contentKindFilter, surfaceFilters, languageFilters, aiStatusFilter, whatsappStatusFilter, phoneLeadFilter, triageFilter, mentionDateRange, mentionDateSort])


  const addAccount = async () => {
    if (!newAccHandle.trim()) return
    const res = await fetch("/api/v1/social/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({
        platform: newAccPlatform,
        handle: newAccHandle.trim(),
        keywords: newAccKeywords.split(",").map(s => s.trim()).filter(Boolean),
      }),
    })
    if (res.ok) {
      setShowAddAccount(false)
      setNewAccHandle("")
      setNewAccKeywords("")
      loadAccounts()
    }
  }

  const removeAccount = async (id: string) => {
    if (!confirm(t("removeHandleConfirm"))) return
    await fetch(`/api/v1/social/accounts/${id}`, { method: "DELETE", headers })
    loadAccounts()
  }

  const saveWhatsappGroupSettings = async () => {
    if (savingWhatsappGroup) return
    setSavingWhatsappGroup(true)
    setWhatsappGroupMsg(null)
    try {
      const res = await fetch("/api/v1/social/whatsapp-group-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          groupId: whatsappGroupId,
          groupName: whatsappGroupName,
        }),
      })
      const data = await res.json()
      if (data.success) {
        setWhatsappGroupId(data.data.groupId || "")
        setWhatsappGroupName(data.data.groupName || "")
        setWhatsappGroupMsg(t("whatsappGroupSaved"))
      } else {
        setWhatsappGroupMsg(data.error || t("whatsappGroupSaveFailed"))
      }
    } finally {
      setSavingWhatsappGroup(false)
      setTimeout(() => setWhatsappGroupMsg(null), 3000)
    }
  }

  const [pollingAll, setPollingAll] = useState(false)
  const pollAll = async () => {
    if (pollingAll || accounts.length === 0) return
    setPollingAll(true)
    try {
      const results = await Promise.all(
        accounts.map(a =>
          fetch(`/api/v1/social/accounts/${a.id}/poll`, { method: "POST", headers })
            .then(r => r.json())
            .then(d => ({ account: a.displayName || a.handle, ingested: d.data?.ingested || 0, error: d.data?.error })),
        ),
      )
      const total = results.reduce((s, r) => s + r.ingested, 0)
      const errors = results.filter(r => r.error)
      const msg = errors.length
        ? t("alertIngestedErrors", {
            count: total,
            errors: errors.map(e => `${e.account}=${e.error}`).join(", "),
          })
        : t("alertIngestedAcross", { count: total, n: results.length })
      alert(msg)
      loadAccounts()
      loadMentions()
    } finally {
      setPollingAll(false)
    }
  }

  const [enablingInbox, setEnablingInbox] = useState(false)
  const [importing, setImporting] = useState(false)
  const [inboxStatus, setInboxStatus] = useState<{ needsReconnect: boolean; wired: number; subscribed: number } | null>(null)

  // Read the FB/IG inbox-delivery status (drives the reconnect banner below).
  const loadInboxStatus = async () => {
    try {
      const res = await fetch("/api/v1/social/enable-inbox", { headers })
      if (res.ok) setInboxStatus(await res.json())
    } catch { /* non-blocking */ }
  }

  // Self-serve: wire this org's connected Facebook/Instagram pages into the omni-channel inbox.
  // The backend (POST /api/v1/social/enable-inbox) creates the ChannelConfig + subscribes the Meta
  // DM webhook for each page — no manual setup, no hardcode, fully tenant-scoped.
  const enableInbox = async () => {
    if (enablingInbox) return
    setEnablingInbox(true)
    try {
      const res = await fetch("/api/v1/social/enable-inbox", { method: "POST", headers })
      const data = await res.json()
      if (data.success) {
        const failed = (data.results || []).filter((r: { subscribed?: boolean }) => r.subscribed === false).length
        alert(failed > 0 ? t("alertInboxPartial", { count: data.wired ?? 0, failed }) : t("alertInboxEnabled", { count: data.wired ?? 0 }))
        loadAccounts()
        loadInboxStatus()
      } else {
        alert(data.error || "Failed")
      }
    } finally {
      setEnablingInbox(false)
    }
  }

  // Self-serve: pull EXISTING FB Messenger + IG Direct conversation history into the inbox. The webhook
  // only captures NEW messages from subscribe time onward; this one-shot import fetches historical
  // threads via the Graph Conversations API and writes the same rows the webhook does.
  const importConversations = async () => {
    if (importing) return
    setImporting(true)
    try {
      const res = await fetch("/api/v1/social/import-conversations", { method: "POST", headers })
      const data = await res.json()
      if (data.ok) {
        const importErrors = Array.isArray(data.errors)
          ? data.errors.filter((error: unknown): error is string => typeof error === "string" && error.trim().length > 0)
          : []
        const conversations = data.totalConversations ?? 0
        const messages = data.totalMessages ?? 0
        if (importErrors.length > 0) {
          const permissionErrors = importErrors.filter(isMetaImportPermissionError).length
          toast.warning(t("alertImportPartial", { conversations, messages, failed: importErrors.length }), {
            description: permissionErrors > 0 ? t("alertImportPermissionsHint") : t("alertImportGenericHint"),
          })
          console.warn("[social-monitoring] import conversations partial", { errors: importErrors, results: data.results })
        } else {
          toast.success(t("alertImported", { conversations, messages }))
        }
        loadInboxStatus()
      } else {
        toast.error(t("alertImportFailed"), { description: data.error || undefined })
      }
    } finally {
      setImporting(false)
    }
  }

  const pollAccount = async (id: string) => {
    const res = await fetch(`/api/v1/social/accounts/${id}/poll`, { method: "POST", headers })
    const data = await res.json()
    if (data.success) {
      alert(t("alertIngested", { count: data.data.ingested }))
      loadAccounts()
      loadMentions()
    } else {
      alert(data.error || data.data?.error || t("alertPollFailed"))
    }
  }


  const [editKeywordsId, setEditKeywordsId] = useState<string | null>(null)
  const [editKeywordsText, setEditKeywordsText] = useState("")
  const [savingKeywords, setSavingKeywords] = useState(false)
  const openKeywordsEditor = (a: Account) => {
    setEditKeywordsId(a.id)
    setEditKeywordsText((a.keywords || []).join(", "))
  }
  const saveKeywords = async () => {
    if (!editKeywordsId) return
    setSavingKeywords(true)
    try {
      const keywords = editKeywordsText.split(",").map(s => s.trim()).filter(Boolean)
      await fetch(`/api/v1/social/accounts/${editKeywordsId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ keywords }),
      })
      setEditKeywordsId(null)
      loadAccounts()
    } finally {
      setSavingKeywords(false)
    }
  }
  const hasTikTokAccount = accounts.some(a => a.platform === "tiktok")
    || connectedPages.some(page => page.platform === "tiktok" && page.connected)
  const youtubeAccounts = accounts.filter(a => a.platform === "youtube")
  const hasYouTubeAccount = youtubeAccounts.length > 0
  const hasActiveYouTubeAccount = youtubeAccounts.some(a => a.isActive && Boolean(a.accessToken))
  const deliveryGuardrails = [
    { key: "whatsappGroup", state: "dryRun", tone: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/25 dark:text-amber-200" },
    { key: "socialAi", state: "dryRun", tone: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/25 dark:text-amber-200" },
    { key: "tiktokDm", state: "liveIfConnected", tone: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/25 dark:text-emerald-200" },
    { key: "tiktokPublic", state: "providerGated", tone: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/25 dark:text-sky-200" },
    { key: "inboxProviders", state: "liveIfConnected", tone: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/25 dark:text-emerald-200" },
  ] as const

  const accountCount = accounts.length + connectedPages.length
  const activeAccountCount = accounts.filter(a => a.isActive).length
    + connectedPages.filter(page => page.isActive).length
  const connectedAccountCount = accounts.filter(a => a.isActive && Boolean(a.accessToken)).length
    + connectedPages.filter(page => page.connected).length
  const connectedMetaAccountCount = accounts.filter(a => META_ACCOUNT_PLATFORMS.has(a.platform) && a.isActive && Boolean(a.accessToken)).length
    + connectedPages.filter(page => META_ACCOUNT_PLATFORMS.has(page.platform) && page.connected).length
  const sourceReadinessCards = [
    {
      key: "activeAccounts",
      label: t("sourceReadiness.activeAccounts"),
      value: activeAccountCount,
      detail: t("sourceReadiness.activeAccountsDetail", { total: accountCount }),
      tone: "border-border bg-muted/30",
    },
    {
      key: "connectedMeta",
      label: t("sourceReadiness.connectedMeta"),
      value: connectedMetaAccountCount,
      detail: t("sourceReadiness.connectedMetaDetail"),
      tone: connectedMetaAccountCount > 0
        ? "border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/25 dark:text-emerald-100"
        : "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/25 dark:text-amber-100",
    },
    {
      key: "keywordRules",
      label: t("sourceReadiness.keywordRules"),
      value: t("sourceReadiness.externalKeywordsValue"),
      detail: t("sourceReadiness.keywordRulesDetail"),
      tone: "border-border bg-muted/30",
    },
    {
      key: "sendPolicy",
      label: t("sourceReadiness.sendPolicy"),
      value: t("sourceReadiness.failClosedValue"),
      detail: t("sourceReadiness.sendPolicyDetail"),
      tone: "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/25 dark:text-amber-100",
    },
  ]
  const surfaceCounts = mentionSurfaceCounts(stats?.bySourceType, stats?.withMedia, stats?.bySurface)
  const newMentionCount = stats?.byStatus.new ?? mentions.filter(mention => mention.status === "new").length
  // Brand-protection-only tenants still need the draft-review queue and agent
  // configuration. Live external sending remains disabled independently.
  const brandProtectionOnly = aiReplySettings?.brandProtectionOnly ?? false
  // Fail closed while tenant capabilities are loading: the independent source
  // registry must not briefly expose direct page/profile creation controls.
  const brandProtectionSourceRegistryLocked = aiReplySettings === null || brandProtectionOnly
  // Dashboard leads the all-brand workspace. Related views stay grouped around
  // daily work, configuration, and specialist tools so operators do not have to
  // parse one flat navigation row.
  const socialMonitoringTabs: SocialMonitoringNavigationItem[] = [
    { value: "overview", label: t("views.overview"), icon: Activity, count: newMentionCount, group: "work" },
    { value: "monitors", label: t("views.monitors"), icon: Radio, group: "work" },
    { value: "mentions", label: t("views.mentions"), icon: SearchCheck, group: "work" },
    { value: "sources", label: t("views.sources"), icon: LinkIcon, count: accountCount, group: "setup" },
    { value: "scenarios", label: t("views.scenarios"), icon: Target, group: "setup" },
    { value: "subjects", label: t("views.subjects"), icon: Tags, group: "setup" },
    { value: "media", label: t("views.media"), icon: ScanSearch, group: "tools" },
    { value: "reports", label: t("views.reports"), icon: FileText, group: "tools" },
    { value: "agent" as const, label: t("views.agent"), icon: Sparkles, group: "tools" as const },
    ...(canAccessLegal
      ? [{ value: "legal" as const, label: t("views.legal"), icon: Scale, group: "tools" as const }]
      : []),
    { value: "settings", label: t("views.settings"), icon: Settings2, group: "tools" },
  ]
  const workspaceNavigationItems = workspace.kind === "brand"
    ? [
        {
          value: "monitors" as const,
          label: t("workspace.brandHome"),
          icon: LayoutGrid,
          group: "work" as const,
        },
        ...(workspace.subjectId
          ? socialMonitoringTabs
              .filter(item => item.value === "mentions" || item.value === "agent")
              // Directory counts are portfolio-wide and would conflict with the
              // selected brand's own finding count in this focused workspace.
              .map(item => ({ ...item, count: undefined }))
          : []),
      ]
    : socialMonitoringTabs.filter(item => item.value !== "monitors")

  const pushWorkspaceLocation = (
    nextWorkspace: MonitoringWorkspaceRoute,
    nextView: SocialMonitoringView,
  ) => {
    const url = new URL(window.location.href)
    url.search = applyMonitoringWorkspaceRoute(
      url.searchParams,
      nextWorkspace,
      { view: nextView },
    ).toString()

    window.history.pushState(
      window.history.state,
      "",
      url.pathname + url.search + url.hash,
    )
    dispatchRawLocationChange()
  }

  const resetWorkspaceMentionFilters = () => {
    setPlatformFilters([])
    setSentimentFilters([])
    setAuthorScopeFilter("")
    setStatusFilters([])
    setMentionStream("all")
    setMentionQueryFilter("")
    setSourceTypeFilter("")
    setContentKindFilter("")
    setSurfaceFilters([])
    setLanguageFilters(DEFAULT_LANGUAGE_FILTERS)
    setAiStatusFilter("")
    setWhatsappStatusFilter("")
    setPhoneLeadFilter("")
    setTriageFilter("")
    setMentionDateRange("30d")
    setMentionDateSort("newest")
    setResultPageSize(25)
    setMentionPage(1)
  }

  const openBrandWorkspace = (profile: MonitoringProfileWorkspaceItem) => {
    if (monitoringRunActive) return
    const nextWorkspace: MonitoringWorkspaceRoute = {
      kind: "brand",
      monitoringId: profile.id,
      ...(profile.subjectId ? { subjectId: profile.subjectId } : {}),
      name: profile.name,
    }
    pushWorkspaceLocation(nextWorkspace, "monitors")
    setWorkspace(nextWorkspace)
    setActiveView("monitors")
    resetWorkspaceMentionFilters()
    setMentionSubjectFilter(
      profile.subjectId
        ? { id: profile.subjectId, name: profile.name }
        : null,
    )
  }

  const openAllBrandsView = (nextView: SocialMonitoringView = "overview") => {
    if (monitoringRunActive) return
    const nextWorkspace: MonitoringWorkspaceRoute = { kind: "all" }
    pushWorkspaceLocation(nextWorkspace, nextView)
    setWorkspace(nextWorkspace)
    setActiveView(nextView)
    resetWorkspaceMentionFilters()
    setMentionSubjectFilter(null)
  }
  const openAllBrandsWorkspace = () => openAllBrandsView("overview")

  const returnToBrandDirectory = () => {
    if (monitoringRunActive) return
    const nextWorkspace: MonitoringWorkspaceRoute = { kind: "directory" }
    pushWorkspaceLocation(nextWorkspace, "monitors")
    setWorkspace(nextWorkspace)
    setActiveView("monitors")
    setMentionSubjectFilter(null)
    setMentionQueryFilter("")
  }

  /** The screen reads what to show from the address, and nothing here has to remember it. */
  const openFindings = (choice: Record<string, string>) => {
    window.history.pushState(null, "", `${window.location.pathname}?${new URLSearchParams({ scope: "all", view: "mentions", ...choice })}`)
    dispatchRawLocationChange()
  }

  const openProfileResults = (
    profile: { id: string; subjectId: string | null; name: string },
    target: MonitoringProfileFindingsTarget = {},
  ) => {
    const params: Record<string, string> = profile.subjectId ? { subjectId: profile.subjectId } : { q: profile.name }
    if (target.status !== "new") params.shelf = "any"
    if (target.platform) params.platform = target.platform
    if (target.sentiment) params.tone = "bad"
    if (target.dateRange) params.days = "1"
    openFindings(params)
  }

  const openWorkspaceView = (nextView: SocialMonitoringView) => {
    if (workspace.kind === "directory" || monitoringRunActive) return
    if (
      workspace.kind === "brand"
      && (
        !["monitors", "mentions", "agent"].includes(nextView)
        || (nextView !== "monitors" && !workspace.subjectId)
      )
    ) return
    pushWorkspaceLocation(workspace, nextView)
    if (workspace.kind === "brand" && workspace.subjectId) {
      setMentionSubjectFilter({ id: workspace.subjectId, name: workspace.name })
    }
    if (workspace.kind === "all") {
      setMentionSubjectFilter(null)
    }
    setActiveView(nextView)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Radio className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("title")}</h1>
              <div className="flex flex-wrap items-center gap-2">
                <TourReplayButton tourId="socialMonitoring" />
                <HelpButton slug="social-monitoring" variant="label" />
              </div>
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">{t("subtitle")}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <>
                <button
                  type="button"
                  disabled={monitoringRunActive}
                  onClick={() => {
                    setSourcesTab("pages")
                    openAllBrandsView("sources")
                  }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <LinkIcon className="h-3 w-3 text-primary" />
                    {t("ownedPageCount", { count: accountCount })}
                </button>
                <button
                  type="button"
                  disabled={monitoringRunActive}
                  onClick={() => {
                    setSourcesTab("pages")
                    openAllBrandsView("sources")
                  }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-emerald-400/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                    {t("connectedIdentityCount", { count: connectedAccountCount })}
                </button>
              </>
              <button
                type="button"
                disabled={monitoringRunActive}
                onClick={() => openAllBrandsView("settings")}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-700 transition-colors hover:border-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300 dark:hover:border-amber-700"
              >
                <ShieldCheck className="h-3 w-3" />
                {t("externalSendsDisabled")}
              </button>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!brandProtectionOnly && (
            <Button
              onClick={() => setShowAddAccount(true)}
              disabled={monitoringRunActive}
              className="shrink-0 gap-1.5"
            >
              <Plus className="h-4 w-4" /> {t("monitorHandle")}
            </Button>
          )}
          {/* Brand-protection tenants would get a single-item menu — show it
              only on Overview there, matching the old header behavior. */}
          {(!brandProtectionOnly || activeView === "overview") && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label={t("moreActions")}
                disabled={monitoringRunActive}
                className="shrink-0"
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[13rem]">
              <DropdownMenuItem onSelect={() => pollAll()} disabled={pollingAll || accounts.length === 0}>
                <RefreshCw className={pollingAll ? "animate-spin" : ""} />
                {pollingAll ? t("polling") : t("refreshAll")}
              </DropdownMenuItem>
              {!brandProtectionOnly && accounts.some(a => a.platform === "facebook" || a.platform === "instagram") && (
                <>
                  <DropdownMenuItem onSelect={() => enableInbox()} disabled={enablingInbox}>
                    <Inbox className={enablingInbox ? "animate-pulse" : ""} />
                    {t("enableInbox")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => importConversations()} disabled={importing}>
                    <History className={importing ? "animate-pulse" : ""} />
                    {t("importConversations")}
                  </DropdownMenuItem>
                </>
              )}
              {!brandProtectionOnly && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href="/settings/ai-automation">
                      <Sparkles className="!text-violet-500 dark:!text-violet-400" />
                      {t("openAiSettings")}
                    </Link>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          )}
        </div>
      </div>

      {workspace.kind !== "directory" && (
        <section className="space-y-3" aria-labelledby="social-monitoring-workspace-title">
          <div className="flex flex-col gap-3 rounded-xl border bg-card p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
            <div className="flex min-w-0 items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={returnToBrandDirectory}
                disabled={monitoringRunActive}
                aria-label={t("workspace.backToBrands")}
                title={t("workspace.backToBrands")}
                className="h-11 w-11 shrink-0"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </Button>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                {workspace.kind === "brand"
                  ? <LayoutGrid className="h-5 w-5" aria-hidden="true" />
                  : <ChartNoAxesCombined className="h-5 w-5" aria-hidden="true" />}
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  {t(workspace.kind === "brand" ? "workspace.brandScope" : "workspace.allScope")}
                </p>
                <h2 id="social-monitoring-workspace-title" className="truncate text-base font-semibold sm:text-lg">
                  {workspace.kind === "brand" ? workspace.name : t("workspace.allBrandsTitle")}
                </h2>
                <p className="mt-0.5 max-w-[70ch] text-xs leading-5 text-muted-foreground">
                  {t(workspace.kind === "brand" ? "workspace.brandHint" : "workspace.allBrandsHint")}
                </p>
              </div>
            </div>
          </div>
          {/* В all-brands воркспейсе панель видов убрана: её пункты перенесены
              в сайдбар-группу «Sosial monitorinq». Внутри бренда компактная
              панель остаётся — она контекстная (дом бренда/находки/ответы/AI). */}
          {workspace.kind === "brand" && (
            <SocialMonitoringNavigation
              items={workspaceNavigationItems}
              value={activeView}
              onChange={openWorkspaceView}
              disabled={monitoringRunActive}
            />
          )}
        </section>
      )}

      {inboxStatus?.needsReconnect && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-700/50 dark:bg-amber-950/30">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/40">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-300" />
          </span>
          <div className="flex-1">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">{t("reconnectTitle")}</p>
            <p className="text-sm text-amber-800 dark:text-amber-300">{t("reconnectText")}</p>
          </div>
          <Button asChild size="sm" className="shrink-0">
            <a href="/api/v1/social/oauth/facebook/start">{t("reconnectButton")}</a>
          </Button>
        </div>
      )}

      {activeView === "legal" && canAccessLegal && <LegalCasePanel headers={headers} />}

      {activeView === "subjects" && <MonitoringSubjectManager accounts={accounts} headers={headers} />}

      {activeView === "media" && <MediaDiscoveryPanel headers={headers} />}

      {activeView === "reports" && <SocialMonitoringPdfReportBuilder orgId={orgId} />}

      {activeView === "monitors" && (
        <MonitoringProfileList
          workspaceMode={workspace.kind === "brand" ? "brand" : "directory"}
          workspaceProfileId={workspace.kind === "brand" ? workspace.monitoringId : null}
          onOpenProfile={openBrandWorkspace}
          onOpenAllBrands={openAllBrandsWorkspace}
          onRunActivityChange={handleMonitoringRunActivityChange}
          onCollectionBlocked={() => {
            setSourcesTab("monitoring")
            openAllBrandsView("sources")
          }}
          onOpenResults={openProfileResults}
        />
      )}

      {activeView === "scenarios" && (
        <MonitoringScenarioBuilder
          accounts={accounts}
          headers={headers}
          onOpenSources={() => {
            setSourcesTab("monitoring")
            openWorkspaceView("sources")
          }}
          onOpenMentions={() => openFindings({})}
          onShowResults={(term) => openFindings({ shelf: "any", q: term })}
          canManagePaidPolicy={session?.user?.role === "admin"}
        />
      )}

      {activeView === "overview" && (
        <SocialOnboardingChecklist
          hasFacebook={accounts.some(a => a.platform === "facebook")}
          hasInstagram={accounts.some(a => a.platform === "instagram")}
        />
      )}

      {activeView === "settings" && (
        <GoogleAlertsNewsSettingsCard />
      )}

      {activeView === "settings" && (
      <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <h2 className="text-sm font-semibold">{t("settingsOverviewTitle")}</h2>
              <Badge variant="warning" className="text-[10px]">{t("externalSendsDisabled")}</Badge>
            </div>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-muted-foreground">{t("settingsOverviewDesc")}</p>
          </div>
          <Button variant="outline" size="sm" asChild className="h-8 shrink-0 gap-1.5 text-xs">
            <Link href="/settings/ai-automation">
              <Sparkles className="h-3.5 w-3.5 text-violet-500" />
              {t("openAiSettings")}
            </Link>
          </Button>
        </div>
        <div className="mt-4 grid gap-2 md:grid-cols-3">
          <div className="rounded-md border border-border px-3 py-2">
            <div className="text-xs font-medium">{t("settingsCards.aiTitle")}</div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {aiReplySettings ? t("settingsCards.aiDesc", { mode: t(`aiReplyModes.${aiReplySettings.mode}`) }) : t("settingsCards.aiDescFallback")}
            </p>
          </div>
          <div className="rounded-md border border-border px-3 py-2">
            <div className="text-xs font-medium">{t("settingsCards.inboxTitle")}</div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {t("settingsCards.inboxDesc", { count: connectedMetaAccountCount })}
            </p>
          </div>
          <div className="rounded-md border border-border px-3 py-2">
            <div className="text-xs font-medium">{t("settingsCards.sendTitle")}</div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("settingsCards.sendDesc")}</p>
          </div>
        </div>
      </div>
      )}

      {activeView === "settings" && (
      <div className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="uppercase text-[10px]">YouTube</Badge>
              <span className="text-sm font-semibold">{t("connectYoutube")}</span>
              <Badge variant={hasActiveYouTubeAccount ? "success" : "warning"} className="text-[10px]">
                {hasActiveYouTubeAccount ? t("tiktokConnected") : t("tiktokNotConnected")}
              </Badge>
            </div>
            <p className="mt-2 max-w-3xl text-xs leading-5 text-muted-foreground">{t("oauthNoteYoutube")}</p>
          </div>
          <Button asChild variant={hasActiveYouTubeAccount ? "outline" : "default"} size="sm" className="h-8 shrink-0 gap-1.5 text-xs">
            <a href="/api/v1/social/oauth/youtube/start">
              <LinkIcon className="h-3.5 w-3.5" />
              {hasYouTubeAccount ? t("reconnectButton") : t("connectYoutube")}
            </a>
          </Button>
        </div>
      </div>
      )}

      {activeView === "settings" && (
      <div className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="uppercase text-[10px]">TikTok</Badge>
          <span className="text-sm font-semibold">{t("tiktokSetupTitle")}</span>
          <Badge variant={hasTikTokAccount ? "success" : "warning"} className="text-[10px]">
            {hasTikTokAccount ? t("tiktokConnected") : t("tiktokNotConnected")}
          </Badge>
          <Badge variant="outline" className="text-[10px]">{t("externalSendsDisabled")}</Badge>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {hasTikTokAccount ? t("tiktokSetupConnectedDesc") : t("tiktokSetupDesc")}
        </p>
        <div className="mt-3 grid gap-2 text-xs text-muted-foreground md:grid-cols-3">
          <span>{t("tiktokSetupOauth")}</span>
          <span>{t("tiktokSetupChatwoot")}</span>
          <span>{t("tiktokSetupNoBackfill")}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {!hasTikTokAccount && (
            <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
              <a href="/api/v1/social/oauth/tiktok/start">
                <LinkIcon className="h-3.5 w-3.5" /> {t("connectTikTok")}
              </a>
            </Button>
          )}
          <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
            <a href="/api/v1/social/oauth/tiktok-business/start">
              <LinkIcon className="h-3.5 w-3.5" /> {t("connectTikTokBusiness")}
            </a>
          </Button>
        </div>
      </div>
      )}

      {activeView === "settings" && (
      <>
      <Link
        data-tour-id="social-ai"
        href="/settings/ai-automation"
        className="group crm-panel flex items-center justify-between px-4 py-3 transition-colors hover:border-foreground/25"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-muted">
            <Sparkles className="h-4 w-4 text-muted-foreground" />
          </div>
          <div>
            <p className="text-sm font-medium">{t("aiAutopilotTitle")}</p>
            <p className="text-xs text-muted-foreground">{t("aiAutopilotDesc")}</p>
          </div>
        </div>
        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-foreground" />
      </Link>

      {aiReplySettings && (
        <div className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-500 dark:text-violet-300" />
            <span className="text-sm font-semibold">{t("aiReplySettingsTitle")}</span>
            <Badge variant={aiReplySettings.mode === "off" ? "outline" : "ai"} className="text-[10px]">
              {t(`aiReplyModes.${aiReplySettings.mode}`)}
            </Badge>
            <Badge variant="outline" className="text-[10px]">{t("aiDryRun")}</Badge>
            <Badge variant="warning" className="text-[10px]">{t("externalSendsDisabled")}</Badge>
          </div>
          {canManageAiReply && (
            <>
              <p className="mt-1 text-xs text-muted-foreground">{t("aiReplyToggleHint")}</p>
              <div className="mt-3 space-y-2">
                {([
                  { key: "ai_auto_social_reply_shadow", enabled: aiReplySettings.features?.shadow ?? false, label: "aiReplyToggleShadow", hint: "aiReplyToggleShadowHint" },
                  { key: "ai_auto_social_reply", enabled: aiReplySettings.features?.live ?? false, label: "aiReplyToggleLive", hint: "aiReplyToggleLiveHint" },
                ] as const).map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => toggleAiReplyFeature(row.key, row.enabled)}
                    disabled={togglingAiReply !== null}
                    className="flex w-full items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-left transition-colors hover:border-violet-300 disabled:opacity-60"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">{t(row.label)}</div>
                      <div className="text-[11px] text-muted-foreground">{t(row.hint)}</div>
                    </div>
                    {togglingAiReply === row.key ? (
                      <Loader2 className="h-6 w-6 shrink-0 animate-spin text-muted-foreground" />
                    ) : row.enabled ? (
                      <ToggleRight className="h-6 w-6 shrink-0 text-primary" />
                    ) : (
                      <ToggleLeft className="h-6 w-6 shrink-0 text-muted-foreground" />
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="mt-3 grid gap-2 text-xs text-muted-foreground md:grid-cols-3">
            <span>{t("positiveAutoReplySetting")}</span>
            <span>{t("negativeApprovalSetting", { role: t(`approvalRoles.${aiReplySettings.approvalRole}`) })}</span>
            <span>{t("liveConfirmationRequired")}</span>
          </div>
        </div>
      )}
      <SocialOutboundQueueCard />
      </>
      )}

      {activeView === "agent" && (
        <div className="space-y-4">
          <div className="crm-panel px-4 py-3">
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-muted">
                <Sparkles className="h-4 w-4 text-muted-foreground" />
              </div>
              <div>
                <span className="text-sm font-semibold">{t("agentTabTitle")}</span>
                <p className="mt-0.5 text-xs text-muted-foreground">{t("agentTabDesc")}</p>
              </div>
            </div>
          </div>
          <SocialAgentEditor />
          <SocialReplyChannelsCard brandProtectionOnly={brandProtectionOnly} />
        </div>
      )}

      {activeView === "settings" && (
      <div className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <span className="text-sm font-semibold">{t("deliveryMatrixTitle")}</span>
          <Badge variant="outline" className="text-[10px]">{t("liveConfirmationRequired")}</Badge>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t("deliveryMatrixDesc")}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
          {deliveryGuardrails.map((row) => (
            <div key={row.key} className="rounded-lg border border-border px-3 py-2 text-xs transition-shadow duration-200 hover:shadow-sm">
              <div className="font-medium text-foreground">{t(`deliveryMatrix.${row.key}`)}</div>
              <div className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium ${row.tone}`}>
                {t(`deliveryStates.${row.state}`)}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{t("deliveryMatrixFootnote")}</p>
      </div>
      )}

      {activeView === "overview" && !stats && loading && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex animate-pulse flex-col gap-3 rounded-xl border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="h-3 w-20 rounded bg-muted" />
                <div className="h-7 w-7 rounded-lg bg-muted" />
              </div>
              <div className="h-6 w-14 rounded bg-muted" />
            </div>
          ))}
        </div>
      )}
      {activeView === "overview" && stats && (
        <div className="stagger-children grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <StatCard icon={TrendingUp} label={t("totalMentions")} value={surfaceCounts.all} color="primary" />
          <StatCard icon={Eye} label={t("newCount")} value={stats.byStatus.new ?? 0} color="blue" />
          <StatCard
            icon={MessageSquare}
            label={t("commentsStat")}
            // Stay consistent with the sibling cards, which reflect the active
            // mention filters: an active non-comment surface/type means 0 comments
            // in scope, not the filter-agnostic total.
            value={
              (surfaceFilters.length > 0 && !surfaceFilters.includes("comments")) || (sourceTypeFilter && sourceTypeFilter !== "comment")
                ? 0
                : stats.bySourceType?.comment ?? 0
            }
            color="purple"
          />
          <StatCard icon={ThumbsUp} label={t("positive")} value={stats.bySentiment.positive ?? 0} color="green" />
          <StatCard icon={ThumbsDown} label={t("negative")} value={stats.bySentiment.negative ?? 0} color="red" />
          <StatCard icon={Ticket} label={t("ticketsCreated")} value={stats.byStatus.converted_to_ticket ?? 0} color="amber" />
        </div>
      )}

      {activeView === "overview" && (
        <>
          <MonitoringClientOverview onOpenProfile={openProfileResults} />
          <IncrementalMonitoringReportCard orgId={orgId} />
          <SocialAnalyticsPanel orgId={orgId} />
        </>
      )}

      {activeView === "sources" && (
      <>
      <div className="min-w-0">
        <div
          role="group"
          aria-label={t("sourcesTabs.label")}
          className="grid min-w-0 gap-1 rounded-xl border border-border bg-muted/40 p-1 sm:grid-cols-3"
        >
          {([
            { key: "status" as const, icon: Activity, count: undefined as number | undefined },
            { key: "pages" as const, icon: MessageSquare, count: accountCount },
            { key: "monitoring" as const, icon: ShieldAlert, count: undefined as number | undefined },
          ]).map(({ key, icon: Icon, count }) => {
            const active = sourcesTab === key
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSourcesTab(key)}
                aria-pressed={active}
                className={`flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? "text-primary" : ""}`} aria-hidden="true" />
                {t(`sourcesTabs.${key}`)}
                {typeof count === "number" && count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                      active ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {sourcesTab === "status" && (
      <section className="animate-fade-in-up rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Radio className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold">{t("sourceOperationsTitle")}</h2>
                <Badge variant="outline" className="text-[10px]">{t("sourceOperationsSafeBadge")}</Badge>
              </div>
              <p className="mt-1 max-w-3xl text-xs leading-5 text-muted-foreground">{t("sourceOperationsDesc")}</p>
            </div>
          </div>
        </div>

        <div className="stagger-children mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {sourceReadinessCards.map(card => (
            <div key={card.key} className={`rounded-xl border px-3 py-2.5 transition-shadow duration-200 hover:shadow-sm ${card.tone}`}>
              <div className="text-[11px] font-medium text-muted-foreground">{card.label}</div>
              <div className="mt-1 text-xl font-bold tabular-nums tracking-tight">{card.value}</div>
              <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{card.detail}</p>
            </div>
          ))}
        </div>

        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          <button
            type="button"
            onClick={() => setSourcesTab("monitoring")}
            className="group rounded-xl border border-border px-3 py-3 text-left transition-all duration-200 hover:border-primary/40 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">1</div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-medium">{t("sourceSteps.monitorTitle")}</div>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-all duration-200 group-hover:translate-x-0.5 group-hover:opacity-100" />
                </div>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("sourceSteps.monitorDesc")}</p>
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setSourcesTab("pages")}
            className="group rounded-xl border border-border px-3 py-3 text-left transition-all duration-200 hover:border-emerald-400/50 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">2</div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-medium">{t("sourceSteps.pagesTitle")}</div>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-all duration-200 group-hover:translate-x-0.5 group-hover:opacity-100" />
                </div>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("sourceSteps.pagesDesc")}</p>
              </div>
            </div>
          </button>
        </div>
      </section>
      )}

      {sourcesTab === "status" && <CoverageInventoryCard orgId={orgId} />}

      {sourcesTab === "pages" && (
      <>
      <div data-tour-id="social-accounts" className="animate-fade-in-up rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
              <MessageSquare className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{t("connectedPagesTitle")}</h3>
                <Badge variant="outline" className="text-[10px]">{t("ownedPageCount", { count: accountCount })}</Badge>
                {connectedAccountCount > 0 && <Badge variant="success" className="text-[10px]">{t("connectedIdentityCount", { count: connectedAccountCount })}</Badge>}
              </div>
              <p className="mt-1 max-w-3xl text-xs leading-5 text-muted-foreground">{t("connectedPagesDesc")}</p>
            </div>
          </div>
          {!brandProtectionOnly && <div className="flex shrink-0 flex-wrap gap-2">
            <Button size="sm" onClick={() => setShowAddAccount(true)} className="h-8 gap-1.5 text-xs">
              <Plus className="h-3.5 w-3.5" />
              {t("monitorHandle")}
            </Button>
            {accounts.some(a => a.platform === "facebook" || a.platform === "instagram") && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" aria-label={t("moreActions")} className="h-8 w-8 p-0">
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[13rem]">
                  <DropdownMenuItem onSelect={() => enableInbox()} disabled={enablingInbox}>
                    <Inbox className={enablingInbox ? "animate-pulse" : ""} />
                    {t("enableInbox")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => importConversations()} disabled={importing}>
                    <History className={importing ? "animate-pulse" : ""} />
                    {t("importConversations")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>}
        </div>

        {!brandProtectionOnly && <div className="mt-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <LinkIcon className="h-3.5 w-3.5 text-primary" />
            <h4 className="text-xs font-semibold">{t("connectChannelTitle")}</h4>
            <span className="text-[11px] text-muted-foreground">{t("connectChannelDesc")}</span>
          </div>
          <ConnectChannelTiles accounts={accounts} connectedPages={connectedPages} headers={headers} />
        </div>}

        {accounts.length === 0 && connectedPages.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-zinc-300 px-4 py-10 text-center dark:border-border">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <MessageSquare className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold">{t("noReplyIdentitiesTitle")}</p>
            <p className="mx-auto mt-1 max-w-xl text-xs leading-5 text-muted-foreground">{t("noReplyIdentitiesDesc")}</p>
            {!brandProtectionOnly && <Button size="sm" onClick={() => setShowAddAccount(true)} className="mt-4 h-8 gap-1.5 text-xs">
              <Plus className="h-3.5 w-3.5" />
              {t("monitorHandle")}
            </Button>}
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            {connectedPages.map(page => {
              const channel = CONNECT_CHANNELS.find(item => item.key === page.platform)
              return (
                <div key={`channel-${page.id}`} className="flex flex-col gap-3 rounded-xl border border-border p-3 lg:flex-row lg:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {channel ? (
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white ring-1 ring-black/5 dark:ring-white/10" style={{ background: channel.bg }} aria-hidden="true">
                        {channel.icon}
                      </span>
                    ) : (
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-sm font-semibold uppercase text-muted-foreground" aria-hidden="true">
                        {platformDisplayLabel(page.platform).charAt(0)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold">{page.displayName || page.handle}</span>
                        <Badge variant="outline" className="uppercase text-[10px]">{platformDisplayLabel(page.platform)}</Badge>
                        <Badge variant={page.connected ? "success" : "warning"} className="text-[10px]">
                          {page.connected ? t("identityConnected") : t("identityInactive")}
                        </Badge>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="truncate">{page.handle}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t("channelConnection")}</span>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
            {accounts.map(a => {
              const connected = a.isActive && Boolean(a.accessToken)
              const canPoll = OFFICIAL_POLL_PLATFORMS.has(a.platform) && connected
              const channel = CONNECT_CHANNELS.find(c => c.key === a.platform)
              return (
                <div
                  key={a.id}
                  className="group flex flex-col gap-3 rounded-xl border border-border p-3 transition-all duration-200 hover:border-primary/30 hover:shadow-sm lg:flex-row lg:items-center"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="relative shrink-0">
                      {channel ? (
                        <span
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-white ring-1 ring-black/5 dark:ring-white/10"
                          style={{ background: channel.bg }}
                          aria-hidden="true"
                        >
                          {channel.icon}
                        </span>
                      ) : (
                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-sm font-semibold uppercase text-muted-foreground" aria-hidden="true">
                          {platformDisplayLabel(a.platform).charAt(0)}
                        </span>
                      )}
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-card ${connected ? "bg-emerald-500" : "bg-amber-500"}`}
                        aria-hidden="true"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold">{a.displayName || a.handle}</span>
                        <Badge variant="outline" className="uppercase text-[10px]">{platformDisplayLabel(a.platform)}</Badge>
                        {!a.isActive && <Badge variant="secondary" className="text-[10px]">{t("identityInactive")}</Badge>}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                        <span className="truncate">{a.handle}</span>
                        <span aria-hidden="true">·</span>
                        <span className={connected ? "font-medium text-emerald-600 dark:text-emerald-400" : "font-medium text-amber-600 dark:text-amber-400"}>
                          {connected ? t("identityConnected") : t("identityManual")}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{a.lastPolledAt ? t("identityLastPolled", { date: formatDateTime(a.lastPolledAt, locale) }) : t("identityNotPolled")}</span>
                      </div>
                    </div>
                  </div>

                  {!brandProtectionOnly && <button
                    type="button"
                    onClick={() => openKeywordsEditor(a)}
                    className="flex min-w-0 shrink-0 flex-wrap items-center gap-1 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:max-w-[18rem]"
                    title={t("identityKeywordsTitle")}
                  >
                    {a.keywords.length > 0 ? (
                      <>
                        {a.keywords.slice(0, 3).map((kw, kwIndex) => (
                          <span key={`${kw}-${kwIndex}`} className="inline-flex max-w-[8rem] truncate rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {kw}
                          </span>
                        ))}
                        {a.keywords.length > 3 && (
                          <span className="inline-flex rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                            +{a.keywords.length - 3}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-dashed border-zinc-300 px-2 py-0.5 text-[10px] font-medium text-muted-foreground dark:border-zinc-600">
                        {t("addKeywords")}
                      </span>
                    )}
                  </button>}
                  {a.platform === "youtube" && !connected && (
                    <Button asChild variant="outline" size="sm" className="h-8 shrink-0 gap-1.5 text-xs">
                      <a href="/api/v1/social/oauth/youtube/start">
                        <LinkIcon className="h-3.5 w-3.5" /> {t("reconnectButton")}
                      </a>
                    </Button>
                  )}

                  {!brandProtectionOnly && <div className="flex shrink-0 flex-wrap items-center gap-1.5 lg:justify-end">
                    {canPoll && (
                      <Button variant="outline" size="sm" onClick={() => pollAccount(a.id)} className="h-8 gap-1.5 text-xs">
                        <RefreshCw className="h-3.5 w-3.5" />
                        {t("pollNow")}
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => openKeywordsEditor(a)} className="h-8 gap-1.5 text-xs">
                      <CheckSquare className="h-3.5 w-3.5" />
                      {t("editKeywords")}
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" aria-label={`${t("moreActions")} — ${a.displayName || a.handle}`} className="h-8 w-8 p-0">
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={() => removeAccount(a.id)}
                          className="text-red-600 focus:bg-red-50 focus:text-red-700 dark:text-red-400 dark:focus:bg-red-950/30 dark:focus:text-red-300 [&_svg]:!text-red-500"
                        >
                          <X />
                          {connected ? t("disconnect") : t("removeManual")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>}
                </div>
              )
            })}
          </div>
        )}
      </div>
      {!brandProtectionOnly && <MonitoringSourceWatchlist orgId={orgId} brandProtectionOnly={brandProtectionOnly} view="owned" />}
      </>
      )}

      {sourcesTab === "monitoring" && (
      <MonitoringSourceWatchlist
        orgId={orgId}
        brandProtectionOnly={brandProtectionSourceRegistryLocked}
        view="external"
        canManagePaidPolicy={session?.user?.role === "admin"}
      />
      )}
      </>
      )}

      {activeView === "settings" && (
      <div className="rounded-xl border border-border bg-card p-4 space-y-3 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
              <MessageSquare className="h-4 w-4" />
            </span>
            {t("whatsappLeadGroupTitle")}
          </h3>
          {!whatsappChannelConnected && <Badge variant="warning" className="text-[10px]">{t("whatsappChannelMissing")}</Badge>}
        </div>
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-1">
            <Label>{t("whatsappGroupId")}</Label>
            <Input
              value={whatsappGroupId}
              onChange={e => setWhatsappGroupId(e.target.value)}
              placeholder="120363000000000000@g.us"
              disabled={!whatsappChannelConnected}
            />
          </div>
          <div className="space-y-1">
            <Label>{t("whatsappGroupName")}</Label>
            <Input
              value={whatsappGroupName}
              onChange={e => setWhatsappGroupName(e.target.value)}
              placeholder={t("whatsappGroupNamePlaceholder")}
              disabled={!whatsappChannelConnected}
            />
          </div>
          <div className="flex items-end">
            <Button
              variant="outline"
              onClick={saveWhatsappGroupSettings}
              disabled={!whatsappChannelConnected || savingWhatsappGroup}
              className="w-full md:w-auto"
            >
              {savingWhatsappGroup ? t("sending") : t("save")}
            </Button>
          </div>
        </div>
        {whatsappGroupMsg && <p className="text-xs text-muted-foreground">{whatsappGroupMsg}</p>}
      </div>
      )}

      {activeView === "settings" && <DidYouKnow page="social-monitoring" />}

      

      <Dialog open={showAddAccount} onOpenChange={setShowAddAccount}>
        <DialogHeader>
          <DialogTitle>{t("dialogTitle")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label>{t("platform")}</Label>
              <Select value={newAccPlatform} onChange={e => setNewAccPlatform(e.target.value)}>
                {PLATFORMS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
              </Select>
            </div>
            {(() => {
              // Public-search platforms: any handle/keyword works.
              // OAuth-gated platforms (Meta/TikTok): can only track owned accounts — require sign-in.
              const OAUTH_PLATFORMS: Record<string, { label: string; start: string | null; note: string }> = {
                // Facebook and Instagram are connected in Settings → Channels — one connection for the Inbox and
                // monitoring (see ConnectChannelTiles).
                facebook: {
                  label: t("openChannels"),
                  start: "/settings/channels",
                  note: t("metaInChannelsNote"),
                },
                instagram: {
                  label: t("openChannels"),
                  start: "/settings/channels",
                  note: t("metaInChannelsNote"),
                },
                tiktok: {
                  label: t("connectTikTok"),
                  start: "/api/v1/social/oauth/tiktok/start",
                  note: t("oauthNoteTiktok"),
                },
                youtube: {
                  label: t("connectYoutube"),
                  start: "/api/v1/social/oauth/youtube/start",
                  note: t("oauthNoteYoutube"),
                },
              }
              const oauth = OAUTH_PLATFORMS[newAccPlatform]
              if (oauth) {
                return (
                  <>
                    <div className="rounded-md bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-800 dark:text-amber-300">
                      {oauth.note}
                    </div>
                    {oauth.start ? (
                      <div className="space-y-2">
                        <Button asChild className="w-full gap-2">
                          <a href={oauth.start}>
                            <LinkIcon className="h-4 w-4" /> {oauth.label}
                          </a>
                        </Button>
                        {newAccPlatform === "tiktok" && (
                          <>
                            <p className="text-xs text-muted-foreground">{t("oauthNoteTikTokBusiness")}</p>
                            <Button asChild variant="outline" className="w-full gap-2">
                              <a href="/api/v1/social/oauth/tiktok-business/start">
                                <LinkIcon className="h-4 w-4" /> {t("connectTikTokBusiness")}
                              </a>
                            </Button>
                          </>
                        )}
                      </div>
                    ) : (
                      <Button disabled className="w-full gap-2">
                        <LinkIcon className="h-4 w-4" /> {oauth.label} {t("comingSoon")}
                      </Button>
                    )}
                  </>
                )
              }
              // Public-search platforms: classic handle input.
              return (
                <>
                  <div className="space-y-1">
                    <Label>{t("handlePage")}</Label>
                    <Input value={newAccHandle} onChange={e => setNewAccHandle(e.target.value)} placeholder={t("handlePlaceholder")} />
                  </div>
                  <div className="space-y-1">
                    <Label>{t("extraKeywords")}</Label>
                    <Input value={newAccKeywords} onChange={e => setNewAccKeywords(e.target.value)} placeholder={t("keywordsPlaceholder")} />
                  </div>
                </>
              )
            })()}
          </div>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setShowAddAccount(false)}>{t("cancel")}</Button>
          {!["facebook", "instagram", "tiktok", "youtube"].includes(newAccPlatform) && (
            <Button onClick={addAccount} disabled={!newAccHandle.trim()}>{t("add")}</Button>
          )}
        </DialogFooter>
      </Dialog>

      <Dialog open={!!editKeywordsId} onOpenChange={open => { if (!open) setEditKeywordsId(null) }}>
        <DialogHeader>
          <DialogTitle>{t("editKeywords")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-2">
            <Label>{t("extraKeywords")}</Label>
            <Textarea
              value={editKeywordsText}
              onChange={e => setEditKeywordsText(e.target.value)}
              rows={4}
              className="w-full font-mono text-sm"
              placeholder={t("keywordsPlaceholder")}
              autoFocus
            />
            <p className="text-xs text-muted-foreground">{t("keywordsHelp")}</p>
          </div>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setEditKeywordsId(null)}>{t("cancel")}</Button>
          <Button onClick={saveKeywords} disabled={savingKeywords}>{savingKeywords ? t("sending") : t("save")}</Button>
        </DialogFooter>
      </Dialog>

      

      
    </div>
  )
}

function StatCard({ icon: Icon, label, value, color }: { icon: LucideIcon; label: string; value: number; color: string }) {
  const display = useCountUp({ end: value, duration: 900 })
  const colorClass: Record<string, string> = {
    primary: "bg-primary/10 text-primary",
    blue: "bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400",
    green: "bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400",
    red: "bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400",
    amber: "bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400",
    purple: "bg-purple-100 text-purple-600 dark:bg-purple-900/30 dark:text-purple-400",
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 shadow-sm transition-all duration-200 hover:shadow-md">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-xs font-medium text-muted-foreground">{label}</p>
        <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${colorClass[color] || colorClass.primary}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <p className="text-2xl font-bold leading-none tracking-tight tabular-nums">{display}</p>
    </div>
  )
}
