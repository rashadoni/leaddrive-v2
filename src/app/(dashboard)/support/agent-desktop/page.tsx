"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Check,
  Clock3,
  Headphones,
  RefreshCw,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { HelpButton } from "@/components/help/help-button"
import { BIG_BUTTON, PANEL, Picture, TimeLeft, useNow } from "@/components/support/desk/parts"
import { SupportPageShell } from "@/components/support/support-page-shell"
import { formatDateTime } from "@/lib/format-date"
import { deskTime } from "@/lib/ticketing/desk"
import { cn } from "@/lib/utils"

type QueueTicket = {
  id: string
  ticketNumber: string
  subject: string
  priority: string
  status: string
  createdAt: string
  updatedAt: string
  actionableDueAt: string | null
  isOverdue: boolean
}

const timeOf = (ticket: QueueTicket, now: number) => deskTime({ status: ticket.status, createdAt: ticket.createdAt, slaDueAt: ticket.actionableDueAt }, now)

type AgentDesktopData = {
  generatedAt: string
  scope: "assigned_to_current_user"
  period: {
    key: "rolling_30_days"
    days: number
    from: string
    to: string
  }
  queue: {
    total: number
    shown: number
    nextTicket: QueueTicket | null
    tickets: QueueTicket[]
    byPriority: Record<string, number>
  }
  metrics: {
    averageFirstResponseSeconds: number | null
    firstResponseSample: number
    averageResolutionSeconds: number | null
    resolutionSample: number
    resolutionRatePct: number | null
    resolutionRateSample: number
    slaCompliancePct: number | null
    slaObligationSample: number
    csatAverage: number | null
    csatSample: number
  }
  canViewTeamAnalytics: boolean
}

type LoadError = "forbidden" | "failed" | null

function responseError(response: Response): LoadError {
  return response.status === 403 ? "forbidden" : "failed"
}

export default function AgentDesktopPage() {
  const t = useTranslations("agentDesktop")
  const locale = useLocale()
  const { data: session, status: sessionStatus } = useSession()
  const sessionUserId = session?.user?.id
  const organizationId = session?.user?.organizationId
  const displayName = session?.user?.name || t("agentFallback")

  const [data, setData] = useState<AgentDesktopData | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<LoadError>(null)
  const [isAvailable, setIsAvailable] = useState<boolean | null>(null)
  const [availabilityLoading, setAvailabilityLoading] = useState(true)
  const [availabilitySaving, setAvailabilitySaving] = useState(false)
  const [availabilitySaved, setAvailabilitySaved] = useState(false)
  const [availabilityRetry, setAvailabilityRetry] = useState<"load" | boolean | null>(null)

  const loadDashboard = useCallback(async () => {
    if (!sessionUserId) return
    setLoading(true)
    setLoadError(null)
    try {
      const response = await fetch("/api/v1/support/agent-desktop", {
        headers: organizationId ? { "x-organization-id": String(organizationId) } : undefined,
      })
      if (!response.ok) {
        setLoadError(responseError(response))
        return
      }
      const payload = await response.json()
      if (!payload.success || !payload.data) {
        setLoadError("failed")
        return
      }
      setData(payload.data)
    } catch {
      setLoadError("failed")
    } finally {
      setLoading(false)
    }
  }, [organizationId, sessionUserId])

  const loadAvailability = useCallback(async () => {
    if (!sessionUserId) return
    setAvailabilityLoading(true)
    setAvailabilitySaved(false)
    setAvailabilityRetry(null)
    try {
      const response = await fetch("/api/v1/users/me/availability", {
        headers: organizationId ? { "x-organization-id": String(organizationId) } : undefined,
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok || !payload?.success || typeof payload.data?.isAvailable !== "boolean") {
        setAvailabilityRetry("load")
        return
      }
      setIsAvailable(payload.data.isAvailable)
    } catch {
      setAvailabilityRetry("load")
    } finally {
      setAvailabilityLoading(false)
    }
  }, [organizationId, sessionUserId])

  useEffect(() => {
    if (sessionStatus !== "authenticated" || !sessionUserId) return
    void loadDashboard()
    void loadAvailability()
  }, [loadAvailability, loadDashboard, sessionStatus, sessionUserId])

  const saveAvailability = async (nextValue: boolean) => {
    if (availabilitySaving || availabilityLoading) return
    setAvailabilitySaving(true)
    setAvailabilitySaved(false)
    setAvailabilityRetry(null)
    try {
      const response = await fetch("/api/v1/users/me/availability", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(organizationId ? { "x-organization-id": String(organizationId) } : {}),
        },
        body: JSON.stringify({ isAvailable: nextValue }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok || !payload?.success || payload.data?.isAvailable !== nextValue) {
        setAvailabilityRetry(nextValue)
        toast.error(t("availabilitySaveFailed"))
        return
      }
      setIsAvailable(nextValue)
      setAvailabilitySaved(true)
      toast.success(t("availabilitySaved"))
    } catch {
      setAvailabilityRetry(nextValue)
      toast.error(t("availabilitySaveFailed"))
    } finally {
      setAvailabilitySaving(false)
    }
  }

  const formatDuration = (seconds: number | null) => {
    if (seconds == null) return t("unavailableMetric")
    if (seconds < 60) return t("durationSeconds", { count: seconds })
    const totalMinutes = Math.round(seconds / 60)
    if (totalMinutes < 60) return t("durationMinutes", { count: totalMinutes })
    return t("durationHoursMinutes", {
      hours: Math.floor(totalMinutes / 60),
      minutes: totalMinutes % 60,
    })
  }

  const now = useNow()
  const priorityLabel = (priority: string) => {
    const key = ["critical", "urgent", "high", "medium", "low"].includes(priority) ? priority : "unknown"
    return t(`priority.${key}`)
  }

  const statusLabel = (status: string) => {
    const key = ["new", "open", "in_progress", "waiting", "resolved", "closed", "escalated"].includes(status)
      ? status
      : "unknown"
    return t(`status.${key}`)
  }

  if (sessionStatus === "unauthenticated") {
    return (
      <div data-testid="agent-desktop-permission" className="mx-auto flex min-h-[50vh] max-w-xl items-center px-4 py-8">
        <div className="w-full rounded-lg border bg-card p-5 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
          <h1 className="mt-3 text-base font-semibold">{t("permissionTitle")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("signInDescription")}</p>
        </div>
      </div>
    )
  }

  if (sessionStatus === "loading" || (loading && !data)) {
    return <AgentDesktopSkeleton label={t("loading")} />
  }

  if (loadError && !data) {
    return (
      <div data-testid="agent-desktop-load-error" className="mx-auto flex min-h-[50vh] max-w-xl items-center px-4 py-8">
        <div className="w-full rounded-lg border bg-card p-5 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
          <h1 className="mt-3 text-base font-semibold">
            {loadError === "forbidden" ? t("permissionTitle") : t("loadFailedTitle")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {loadError === "forbidden" ? t("permissionDescription") : t("loadFailedDescription")}
          </p>
          {loadError !== "forbidden" && (
            <Button
              data-testid="agent-desktop-retry-load"
              className="mt-4 min-h-11"
              onClick={() => void loadDashboard()}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {t("retry")}
            </Button>
          )}
        </div>
      </div>
    )
  }

  if (!data) return null

  const nextTicket = data.queue.nextTicket
  const metrics = [
    {
      key: "response",
      picture: "documents/deadline",
      label: t("avgResponse"),
      value: formatDuration(data.metrics.averageFirstResponseSeconds),
      sample: data.metrics.firstResponseSample,
      hint: t("avgResponseHint"),
    },
    {
      key: "resolution",
      picture: "kabinet/clock",
      label: t("avgResolution"),
      value: formatDuration(data.metrics.averageResolutionSeconds),
      sample: data.metrics.resolutionSample,
      hint: t("avgResolutionHint"),
    },
    {
      key: "rate",
      picture: "documents/signed",
      label: t("resolutionRate"),
      value: data.metrics.resolutionRatePct == null
        ? t("unavailableMetric")
        : `${data.metrics.resolutionRatePct}%`,
      sample: data.metrics.resolutionRateSample,
      hint: t("resolutionRateHint"),
    },
    {
      key: "sla",
      picture: "documents/waiting",
      label: t("slaCompliance"),
      value: data.metrics.slaCompliancePct == null
        ? t("unavailableMetric")
        : `${data.metrics.slaCompliancePct}%`,
      sample: data.metrics.slaObligationSample,
      hint: t("slaComplianceHint"),
    },
    {
      key: "csat",
      picture: "documents/thanks",
      label: t("csat"),
      value: data.metrics.csatAverage == null
        ? t("unavailableMetric")
        : t("csatValue", { value: data.metrics.csatAverage }),
      sample: data.metrics.csatSample,
      hint: t("csatHint"),
    },
  ]

  return (
    <SupportPageShell
      data-testid="agent-desktop-workspace"
      title={t("title")}
      description={t("subtitle", { name: displayName })}
      leading={<Headphones className="h-5 w-5" aria-hidden="true" />}
      utilities={<HelpButton slug="agent-desktop" variant="label" />}
      actions={<div className="w-full rounded-lg border bg-card px-3 py-2 sm:max-w-[360px]">
          <div className="flex min-h-11 items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {isAvailable == null
                  ? availabilityLoading ? t("availabilityLoading") : t("availabilityUnknown")
                  : isAvailable ? t("available") : t("unavailable")}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {isAvailable == null
                  ? t("availabilityUnknownHint")
                  : isAvailable ? t("availableHint") : t("unavailableHint")}
              </p>
            </div>
            <div className="flex min-h-11 min-w-11 items-center justify-center">
              <Switch
                data-testid="agent-desktop-availability"
                checked={isAvailable ?? false}
                disabled={isAvailable == null || availabilityLoading || availabilitySaving}
                onCheckedChange={(checked) => void saveAvailability(checked)}
                aria-label={t("availabilityLabel")}
                aria-describedby="availability-status"
                className="h-6 w-11 [&>span]:h-5 [&>span]:w-5 data-[state=checked]:[&>span]:translate-x-5 motion-reduce:transition-none motion-reduce:[&>span]:transition-none"
              />
            </div>
          </div>
          <div id="availability-status" className="text-xs" aria-live="polite">
            {availabilitySaving && <span className="text-muted-foreground">{t("availabilitySaving")}</span>}
            {availabilitySaved && !availabilitySaving && availabilityRetry == null && (
              <span data-testid="agent-desktop-availability-saved" className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                <Check className="h-3.5 w-3.5" aria-hidden="true" />{t("availabilitySaved")}
              </span>
            )}
            {availabilityRetry != null && !availabilitySaving && (
              <span data-testid="agent-desktop-availability-error" className="flex flex-wrap items-center gap-x-2 font-medium text-red-700 dark:text-red-300">
                {availabilityRetry === "load" ? t("availabilityLoadFailed") : t("availabilityUnchanged")}
                <button
                  type="button"
                  data-testid="agent-desktop-retry-availability"
                  className="min-h-11 rounded px-2 font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => availabilityRetry === "load"
                    ? void loadAvailability()
                    : void saveAvailability(availabilityRetry)}
                >
                  {t("retry")}
                </button>
              </span>
            )}
          </div>
        </div>}
    >

      {loadError && (
        <div data-testid="agent-desktop-refresh-error" role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          <span>{t("refreshFailed")}</span>
          <Button data-testid="agent-desktop-retry-refresh" variant="outline" size="sm" className="min-h-11" onClick={() => void loadDashboard()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {t("retry")}
          </Button>
        </div>
      )}

      <section data-testid="agent-desktop-next-case" aria-labelledby="next-ticket-heading" className="grid gap-3 rounded-[22px] bg-orange-50 p-5 sm:p-6 dark:bg-orange-500/10">
        <p className="text-sm font-bold text-orange-800 dark:text-orange-300">{t("nextAction")}</p>
        {nextTicket ? (
          <>
            <h2 id="next-ticket-heading" className="text-xl font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere] sm:text-2xl">{nextTicket.subject}</h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <TimeLeft time={timeOf(nextTicket, now)} />
              <span className="text-sm text-muted-foreground">{nextTicket.ticketNumber} · {priorityLabel(nextTicket.priority)} · {statusLabel(nextTicket.status)}</span>
            </div>
            <div>
              <Button
                asChild
                className="min-h-11 shrink-0"
              >
                <Link href={`/tickets/${nextTicket.id}`} data-crm-accent="" className={BIG_BUTTON}>
                  {t("openNext")}
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </>
        ) : (
          <>
            <h2 id="next-ticket-heading" className="text-xl font-extrabold leading-tight tracking-tight">{t("queueClearTitle")}</h2>
            <p className="text-[15px] text-muted-foreground">{t("queueClearDescription")}</p>
          </>
        )}
      </section>

      <section aria-labelledby="queue-heading" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="queue-heading" className="text-lg font-bold tracking-tight">{t("personalQueue")}</h2>
            <p className="text-xs text-muted-foreground">
              {t("queueCount", { shown: data.queue.shown, total: data.queue.total })}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <Button
              data-testid="agent-desktop-refresh"
              type="button"
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11"
              disabled={loading}
              onClick={() => void loadDashboard()}
              aria-label={t("refresh")}
            >
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
            </Button>
            <Button asChild variant="ghost" size="sm" className="min-h-11">
              <Link href={data.queue.total === 0 ? "/tickets?owner=unassigned" : "/tickets?owner=mine"}>
                {t(data.queue.total === 0 ? "viewUnassigned" : "viewMyQueue")}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>

        {data.queue.tickets.length === 0 ? (
          <div data-testid="agent-desktop-empty-queue" className={cn(PANEL, "py-8 text-center")}>
            <Check className="mx-auto h-5 w-5 text-muted-foreground" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium">{t("noOpenCases")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t("noOpenCasesHint")}</p>
            <Button asChild variant="outline" className="mt-3 min-h-11"><Link href="/tickets?owner=unassigned">{t("viewUnassigned")}<ArrowRight aria-hidden="true" /></Link></Button>
          </div>
        ) : (
          <ul className="grid gap-2.5">
            {data.queue.tickets.map((ticket) => (
              <li key={ticket.id}>
                <Link
                  href={`/tickets/${ticket.id}`}
                  aria-label={t("openTicketNamed", { subject: ticket.subject })}
                  className={cn(PANEL, "flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 transition-shadow hover:ring-2 hover:ring-inset hover:ring-primary/40 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}
                >
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block font-bold leading-tight [overflow-wrap:anywhere]">{ticket.subject}</span>
                    <span className="mt-1 block text-sm text-muted-foreground">{ticket.ticketNumber} · {priorityLabel(ticket.priority)} · {statusLabel(ticket.status)}</span>
                  </span>
                  <TimeLeft time={timeOf(ticket, now)} />
                  <ArrowRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="metrics-heading" className={PANEL}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 id="metrics-heading" className="text-lg font-bold tracking-tight">{t("myPerformance")}</h2>
            <p className="text-sm text-muted-foreground">{t("rollingPeriod", { days: data.period.days })}</p>
          </div>
          <span className="text-xs text-muted-foreground">
            {t("updatedAt", { date: formatDateTime(data.generatedAt, locale) })}
          </span>
        </div>
        <dl className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
          {metrics.map((metric) => (
            <div key={metric.key} className="rounded-2xl bg-muted/50 p-4">
              <Picture name={metric.picture} className="h-9 w-9" />
              <dt className="mt-2 text-sm font-semibold leading-tight">{metric.label}</dt>
              <dd className="mt-1">
                <span className="block text-xl font-extrabold leading-tight tabular-nums">{metric.value}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{t(metric.key === "sla" ? "sampleDeadlines" : "sampleSize", { count: metric.sample })}</span>
                <span className="sr-only">{metric.hint}</span>
              </dd>
            </div>
          ))}
        </dl>
        <details className="mt-3 text-sm text-muted-foreground">
          <summary className="min-h-11 cursor-pointer rounded py-2 font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("howMetricsWork")}
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {metrics.map((metric) => <li key={metric.key}>{metric.hint}</li>)}
          </ul>
        </details>
      </section>

      {data.canViewTeamAnalytics && (
        <aside className="flex flex-col gap-3 rounded-[22px] bg-muted/50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex gap-3">
            <BarChart3 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-medium">{t("teamAnalytics")}</h2>
              <p className="text-xs text-muted-foreground">{t("teamAnalyticsHint")}</p>
            </div>
          </div>
          <Button asChild variant="outline" size="sm" className="min-h-11 shrink-0">
            <Link href="/leaderboard?group=tickets">{t("openTeamAnalytics")}</Link>
          </Button>
        </aside>
      )}
    </SupportPageShell>
  )
}

function AgentDesktopSkeleton({ label }: { label: string }) {
  return (
    <div data-testid="agent-desktop-loading" className="mx-auto max-w-[1120px] space-y-4" aria-busy="true" aria-label={label}>
      <div className="flex items-center justify-between border-b pb-4">
        <div className="space-y-2">
          <div className="h-6 w-48 animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <div className="h-4 w-64 max-w-[70vw] animate-pulse rounded bg-muted motion-reduce:animate-none" />
        </div>
        <Clock3 className="h-5 w-5 animate-pulse text-muted-foreground motion-reduce:animate-none" aria-hidden="true" />
      </div>
      {[96, 260, 148].map((height) => (
        <div key={height} className="animate-pulse rounded-lg border bg-muted/30 motion-reduce:animate-none" style={{ height }} />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  )
}
