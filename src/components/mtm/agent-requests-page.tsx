"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Building2, CalendarClock, Clock3, ExternalLink, Inbox, MapPin, Pencil, Route, Search, Stethoscope, UserRound, type LucideIcon } from "lucide-react"
import { MtmPageHeader } from "@/components/mtm/page-header"
import { ContactCreateRequestQueue } from "@/components/mtm/contact-create-request-queue"
import { MtmCustomerRequestQueue } from "@/components/mtm/customer-request-queue"
import { MtmCustomerLocationRequestQueue } from "@/components/mtm/customer-location-request-queue"
import { MtmCustomerHoursRequestQueue } from "@/components/mtm/customer-hours-request-queue"
import { MtmRouteApprovalQueue } from "@/components/mtm/route-approval-queue"
import { ContactChangeRequestCard } from "@/components/mtm/contact-change-request-card"
import { formatDate, formatTime } from "@/lib/format-date"
import { announceMtmRequestsChanged } from "@/lib/mtm/agent-requests-changed"
import type { AgentRequestKind, AgentRequestPage, AgentRequestRow } from "@/lib/mtm/agent-requests"

const KIND_ICONS: Record<AgentRequestKind | "all", LucideIcon> = {
  all: Inbox,
  doctor: Stethoscope,
  workplace: Building2,
  data: Pencil,
  place: MapPin,
  location: MapPin,
  hours: Clock3,
  route: Route,
}
const TILES: Array<AgentRequestKind | "all"> = ["all", "doctor", "workplace", "data", "place", "location", "hours", "route"]
const PERIODS = [7, 30, 90] as const

/**
 * «Sorğular» (owner 2026-12-28, mock `docs/mockups/mtm-requests`): everything
 * agents send for a decision, one list with search and filters, the request
 * opened beside it with the buttons that decide it. Each kind keeps its own
 * card and route — this page only puts them in one place.
 */
export function MtmAgentRequestsPage() {
  const t = useTranslations("mtmRequests")
  const locale = useLocale()
  const [status, setStatus] = useState<"open" | "decided">("open")
  const [kind, setKind] = useState<AgentRequestKind | "all">("all")
  const [agentId, setAgentId] = useState("")
  const [query, setQuery] = useState("")
  const [q, setQ] = useState("")
  const [days, setDays] = useState<number>(30)
  const [page, setPage] = useState<AgentRequestPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState<"forbidden" | "error" | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const reads = useRef(0)

  useEffect(() => {
    const timer = setTimeout(() => setQ(query.trim()), 300)
    return () => clearTimeout(timer)
  }, [query])

  const load = useCallback(async () => {
    const read = ++reads.current
    setLoading(true)
    try {
      const params = new URLSearchParams({ status, days: String(days) })
      if (kind !== "all") params.set("kind", kind)
      if (agentId) params.set("agentId", agentId)
      if (q) params.set("q", q)
      const response = await fetch(`/api/v1/mtm/requests?${params}`, { cache: "no-store" })
      const body = await response.json().catch(() => null)
      // Only the latest read is applied: an older answer never overwrites a newer one.
      if (read !== reads.current) return
      if (response.status === 403) {
        setFailed("forbidden")
        setPage(null)
        return
      }
      if (!response.ok || !body?.success) throw new Error("failed")
      setFailed(null)
      setPage(body.data as AgentRequestPage)
    } catch {
      if (read === reads.current) setFailed("error")
    } finally {
      if (read === reads.current) setLoading(false)
    }
  }, [agentId, days, kind, q, status])

  useEffect(() => { void load() }, [load])

  // A doctor's card links to his waiting request: «/mtm/requests?kind=doctor&request=…» opens it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const asked = params.get("kind")
    if (asked && (TILES as string[]).includes(asked)) setKind(asked as AgentRequestKind | "all")
    if (params.get("request")) setPicked(params.get("request"))
  }, [])

  const rows = useMemo(() => page?.rows ?? [], [page])
  const chosen = rows.find((row) => row.id === picked) ?? rows[0] ?? null
  const decided = useCallback(() => {
    announceMtmRequestsChanged()
    setPicked(null)
    void load()
  }, [load])

  const when = (value: string) => `${formatDate(value, locale)} ${formatTime(value, locale)}`
  const title = (row: AgentRequestRow) => row.kind === "route" && !row.subject && row.routeDate ? formatDate(row.routeDate, locale) : row.subject
  const line = (row: AgentRequestRow): string => {
    switch (row.kind) {
      case "doctor": return [row.specialty, row.place].filter(Boolean).join(" · ")
      case "workplace": return row.subkind === "WORKPLACE_END" ? t("workplaceEnd") : [row.from, row.to].filter(Boolean).join(" → ")
      case "data": return t(`subkinds.${row.subkind ?? "CONTACT_UPDATE"}`)
      case "place": return [t.has(`objectTypes.${row.subkind}`) ? t(`objectTypes.${row.subkind}`) : null, row.place].filter(Boolean).join(" · ")
      case "route": return [row.subkind ? t(`subkinds.${row.subkind}`) : null, row.place, row.routeDate ? formatDate(row.routeDate, locale) : null].filter(Boolean).join(" · ")
      default: return row.note ?? ""
    }
  }

  return (
    <div className="space-y-4" data-testid="mtm-agent-requests">
      <MtmPageHeader title={t("title")} description={t("description")} />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8" role="tablist" aria-label={t("kindsLabel")}>
        {TILES.map((tile) => {
          const Icon = KIND_ICONS[tile]
          const count = page?.counts[tile] ?? 0
          const on = kind === tile
          return (
            <button
              key={tile}
              type="button"
              role="tab"
              aria-selected={on}
              data-testid={`mtm-requests-kind-${tile}`}
              onClick={() => { setKind(tile); setPicked(null) }}
              className={`grid gap-0.5 rounded-2xl border-[1.5px] bg-card p-3 text-left transition-colors ${on ? "border-primary ring-4 ring-primary/10" : "border-border hover:border-zinc-300"} ${count === 0 && !on ? "opacity-60" : ""}`}
            >
              <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
              <b className="text-xl font-bold tabular-nums">{count}</b>
              <span className="text-xs leading-tight text-muted-foreground">{t(`kinds.${tile}`)}</span>
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-10 min-w-[16rem] flex-1 items-center gap-2 rounded-xl border border-border bg-card px-3 focus-within:ring-2 focus-within:ring-primary/20">
          <Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("search")}
            aria-label={t("search")}
            data-testid="mtm-requests-search"
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
        </label>
        <select
          value={agentId}
          onChange={(event) => { setAgentId(event.target.value); setPicked(null) }}
          aria-label={t("agent")}
          data-testid="mtm-requests-agent"
          className="h-10 rounded-xl border border-border bg-card px-3 text-sm"
        >
          <option value="">{t("allAgents")}</option>
          {(page?.agents ?? []).map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        </select>
        {status === "decided" ? (
          <select value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label={t("period")} className="h-10 rounded-xl border border-border bg-card px-3 text-sm">
            {PERIODS.map((value) => <option key={value} value={value}>{t("lastDays", { count: value })}</option>)}
          </select>
        ) : null}
        <div className="inline-flex rounded-xl bg-muted p-1" role="tablist" aria-label={t("statusLabel")}>
          {(["open", "decided"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={status === value}
              data-testid={`mtm-requests-status-${value}`}
              onClick={() => { setStatus(value); setPicked(null) }}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${status === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}
            >
              {t(`status.${value}`)}
            </button>
          ))}
        </div>
      </div>

      {failed === "forbidden" ? (
        <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t("forbidden")}</p>
      ) : failed === "error" ? (
        <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t("failed")}</p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
          <div className="grid gap-2" data-testid="mtm-requests-list">
            {loading && !page ? [0, 1, 2].map((item) => <div key={item} className="h-20 animate-pulse rounded-2xl bg-muted/60" />) : null}
            {page && rows.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">{status === "open" ? t("emptyOpen") : t("emptyDecided")}</p>
            ) : null}
            {rows.map((row) => {
              const Icon = KIND_ICONS[row.kind]
              const on = chosen?.id === row.id
              return (
                <button
                  key={`${row.source}:${row.id}`}
                  type="button"
                  onClick={() => setPicked(row.id)}
                  data-testid={`mtm-request-row-${row.id}`}
                  aria-pressed={on}
                  className={`grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border-[1.5px] bg-card p-3 text-left ${on ? "border-primary ring-4 ring-primary/10" : "border-border hover:border-zinc-300"}`}
                >
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-muted"><Icon className="h-5 w-5 text-primary" aria-hidden="true" /></span>
                  <span className="min-w-0">
                    <b className="block truncate text-sm font-semibold">{t(`kindTitle.${row.kind}`)}: {title(row)}</b>
                    {line(row) ? <span className="block truncate text-xs text-muted-foreground">{line(row)}</span> : null}
                    <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><UserRound className="h-3 w-3" aria-hidden="true" />{row.agent.name}</span>
                  </span>
                  <span className="grid justify-items-end gap-1 text-xs text-muted-foreground">
                    <span className="whitespace-nowrap">{when(status === "decided" && row.reviewedAt ? row.reviewedAt : row.submittedAt)}</span>
                    {status === "decided" ? <StatusChip status={row.status} label={t(`decision.${row.status}`)} /> : null}
                  </span>
                </button>
              )
            })}
          </div>

          <aside className="rounded-2xl border border-border bg-card p-4 lg:sticky lg:top-4" data-testid="mtm-request-detail">
            {chosen ? (
              <div className="space-y-3">
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted">{(() => { const Icon = KIND_ICONS[chosen.kind]; return <Icon className="h-5 w-5 text-primary" aria-hidden="true" /> })()}</span>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold">{t(`kindTitle.${chosen.kind}`)}: {title(chosen)}</h2>
                    {line(chosen) ? <p className="text-sm text-muted-foreground">{line(chosen)}</p> : null}
                  </div>
                </div>
                <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{t("agent")}</dt><dd>{chosen.agent.name}</dd>
                  <dt className="text-muted-foreground">{t("sent")}</dt><dd className="flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />{when(chosen.submittedAt)}</dd>
                  {chosen.reviewedAt ? <><dt className="text-muted-foreground">{t("decidedAt")}</dt><dd>{when(chosen.reviewedAt)}</dd></> : null}
                </dl>
                {chosen.working && status === "open" ? (
                  <p className="rounded-xl border border-l-4 border-border border-l-amber-500 bg-card p-3 text-sm text-foreground" data-testid="mtm-request-working">
                    {chosen.working.newPlace ? t("workingPlace", { count: chosen.working.visits }) : chosen.working.existing ? t("workingExisting", { count: chosen.working.visits }) : t("workingNew", { count: chosen.working.visits })}
                  </p>
                ) : null}
                {status === "decided" ? (
                  <div className="space-y-2 rounded-xl bg-muted/50 p-3 text-sm">
                    <StatusChip status={chosen.status} label={t(`decision.${chosen.status}`)} />
                    {chosen.decisionComment ? <p>{chosen.decisionComment}</p> : null}
                  </div>
                ) : (
                  <Decide row={chosen} onDecided={decided} onEdited={() => void load()} />
                )}
                <Links row={chosen} t={t} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("pick")}</p>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}

// A status is the colour of its words and a dot, never a pale pill (MTM calm colours, owner 2026-10-18).
function StatusChip({ status, label }: { status: string; label: string }) {
  const tone = status === "APPROVED" ? "text-emerald-700 dark:text-emerald-300"
    : status === "REJECTED" ? "text-red-700 dark:text-red-300"
      : "text-muted-foreground"
  return <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${tone}`}><span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />{label}</span>
}

/** The kind's own card and buttons — the same decision every queue of the CRM makes. */
function Decide({ row, onDecided, onEdited }: { row: AgentRequestRow; onDecided: () => void; onEdited: () => void }) {
  switch (row.source) {
    case "contact-create": return <ContactCreateRequestQueue key={row.id} only={row.id} onDecided={onDecided} onEdited={onEdited} />
    case "contact-change": return <ContactChangeRequestCard key={`${row.id}:${row.edit?.updatedAt ?? ""}`} row={row} onDecided={onDecided} onEdited={onEdited} />
    case "customer-create": return <MtmCustomerRequestQueue key={row.id} active only={row.id} onChanged={onDecided} onEdited={onEdited} />
    case "customer-location": return <MtmCustomerLocationRequestQueue key={row.id} active only={row.id} onChanged={onDecided} />
    case "customer-hours": return <MtmCustomerHoursRequestQueue key={row.id} only={row.id} onChanged={onDecided} />
    case "route-change": return <MtmRouteApprovalQueue key={row.id} active only={row.id} onChanged={onDecided} />
  }
}

function Links({ row, t }: { row: AgentRequestRow; t: ReturnType<typeof useTranslations> }) {
  const links: Array<{ href: string; label: string }> = []
  if (row.contactId && row.source !== "contact-change") links.push({ href: `/mtm/contacts/${row.contactId}`, label: t("openDoctor") })
  if (row.customerId) links.push({ href: `/mtm/customers/${row.customerId}`, label: t("openPlace") })
  if (row.routeId) links.push({ href: `/mtm/routes?route=${row.routeId}`, label: t("openRoute") })
  if (links.length === 0) return null
  return (
    <div className="flex flex-wrap gap-3 border-t border-border pt-3">
      {links.map((link) => (
        <Link key={link.href} href={link.href} className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />{link.label}
        </Link>
      ))}
    </div>
  )
}
