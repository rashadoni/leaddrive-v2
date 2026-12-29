"use client"

import { Hint, HintValue } from "@/components/hint"
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { medianVisitDurationMinutes } from "@/lib/mtm/visit-duration-median"
import { nextWiderPeriod } from "@/lib/mtm/empty-period-fallback"
import { VISIT_PAGE_SIZE, mergeFirstPageRefresh, visitsRemainingInPeriod } from "@/lib/mtm/visit-history-pages"
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  CheckSquare,
  ChevronRight,
  Clock,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Timer,
  Trash2,
  UserRound,
  XCircle,
} from "lucide-react"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { MtmVisitForm } from "@/components/mtm/visit-form"
import { MtmFilterBar, MtmFilterPick, MtmFilterSearch, MtmFilterSelect, MtmResultLine } from "@/components/mtm/filter-bar"
import { MtmPageHeader } from "@/components/mtm/page-header"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatDateTime } from "@/lib/format-date"
import {
  isOwnVisitExecution,
  isVisitGoneResponse,
  selectActiveVisitId,
  visitApiErrorKey,
  visitPlaceSummary,
  visitStatusKey,
  visitStillOpenFromResponse,
} from "@/lib/mtm/visit-review"
import { VisitReviewPanel, visitStatusClasses, type ReviewedVisitFacts } from "./visit-review-panel"
import { VisitPlaceBadge } from "@/components/mtm/visit-place-badge"
import { JointVisitMark } from "@/components/mtm/visit-evaluation-views"
import { VisitWorkspace } from "./visit-workspace"
import { RemindAgentButton, useLeftOpenSince, useMinuteClock, useOpenForText } from "./visit-left-open"
import { isMtmVisitLeftOpen, MTM_VISIT_LONG_OPEN_DEFAULT_MINUTES } from "@/lib/mtm/visit-left-open"
import { MtmWord } from "@/components/mtm/button-word"

type MtmVisitRow = {
  id: string
  canMutate?: boolean
  /** The agent said his manager was on this visit with him. */
  joint?: boolean
  agentId?: string | null
  customerId?: string | null
  status: "CHECKED_IN" | "CHECKED_OUT" | "CANCELLED" | string
  checkInAt: string
  checkOutAt?: string | null
  duration?: number | null
  checkInLat?: number | null
  checkInLng?: number | null
  checkOutLat?: number | null
  checkOutLng?: number | null
  checkInCustomerLat?: number | null
  checkInCustomerLng?: number | null
  checkInGeofenceRadius?: number | null
  /** «Клиент здесь»: the request this visit was checked in on the strength of. */
  locationRequest?: { id: string; status: string } | null
  notes?: string | null
  agent?: { id: string; name: string | null } | null
  /** The doctor the visit was to; the customer is where he works. */
  contact?: { id: string; displayName: string | null; specialtyName?: string | null; pendingRequestId?: string | null; deletedAt?: string | null } | null
  customer?: {
    id: string
    name: string | null
    address?: string | null
    city?: string | null
    latitude?: number | null
    longitude?: number | null
    geofenceRadius?: number | null
  } | null
}

type ActiveVisitRow = {
  id: string
  agentId?: string | null
  checkInAt: string
  agent?: { id: string; name: string | null } | null
  customer?: { id: string; name: string | null; address?: string | null } | null
  contact?: { id: string; displayName: string | null; specialtyName?: string | null; pendingRequestId?: string | null; deletedAt?: string | null } | null
}

type VisitViewer = { agentId: string | null; role: string }

type HistoryRange = "today" | "7d" | "30d" | "all"
/** Narrowest to widest, exactly as the control offers them. */
const HISTORY_RANGE_ORDER: readonly HistoryRange[] = ["today", "7d", "30d", "all"]

/** The control's own wording, so the notice names periods exactly as the chips do. */
function rangeLabelKey(range: HistoryRange): string {
  return range === "today" ? "rangeToday" : range === "7d" ? "range7Days" : range === "30d" ? "range30Days" : "rangeAll"
}

type VisitMeta = {
  total: number | null
  totalExact: boolean
  sourceTruncated: boolean
  candidateLimit: number | null
  timezone: string
  geofenceRadius: number | null
}

const HISTORY_RANGES = [
  { value: "today", label: "rangeToday" },
  { value: "7d", label: "range7Days" },
  { value: "30d", label: "range30Days" },
  { value: "all", label: "rangeAll" },
] as const

const VISIT_FILTER_LABELS = {
  CHECKED_IN: "filterCheckedIn",
  CHECKED_OUT: "filterCheckedOut",
} as const

/** Background refresh cadence while the tab is visible (audit 2026-09-14, item 3). */
const LIVE_REFRESH_MS = 30_000

/** Open visits listed above the history; the rest are one filter away. */
const TEAM_ACTIVE_PREVIEW_LIMIT = 8

function operationalWeekReturnHref(value: string | null): string | null {
  return value === "/mtm" || value?.startsWith("/mtm?") ? value : null
}

/**
 * The words beside a visit's place verdict when the visit leaned on a «Клиент
 * здесь» request: waiting — «адрес на проверке», and what became of it after.
 * Nothing for a visit that leaned on none.
 */
function locationRequestMark(status: string | null | undefined): { key: "locationRequestWaiting" | "locationRequestAccepted" | "locationRequestDeclined" | "locationRequestWithdrawn"; waiting: boolean } | null {
  if (status === "SUBMITTED") return { key: "locationRequestWaiting", waiting: true }
  if (status === "APPROVED") return { key: "locationRequestAccepted", waiting: false }
  if (status === "REJECTED") return { key: "locationRequestDeclined", waiting: false }
  if (status === "CANCELLED") return { key: "locationRequestWithdrawn", waiting: false }
  return null
}

/** The history's request: the period, whose visits, which page. */
function visitListQuery(range: HistoryRange, agentId: string, page?: number): string {
  const params = new URLSearchParams({ limit: String(VISIT_PAGE_SIZE), range })
  if (agentId) params.set("agentId", agentId)
  if (page) params.set("page", String(page))
  return params.toString()
}

export default function MtmVisitsPage() {
  const { data: session } = useSession()
  const locale = useLocale()
  const router = useRouter()
  const searchParams = useSearchParams()
  const t = useTranslations("mtmVisitsPage")
  const tFilters = useTranslations("mtmFilters")
  const tf = useTranslations("mtmForms")
  const tw = useTranslations("mtmVisitWorkspace")
  const [visits, setVisits] = useState<MtmVisitRow[]>([])
  const [meta, setMeta] = useState<VisitMeta>({
    total: null,
    totalExact: false,
    sourceTruncated: false,
    candidateLimit: null,
    timezone: "UTC",
    geofenceRadius: null,
  })
  const [activeVisits, setActiveVisits] = useState<ActiveVisitRow[]>([])
  // The tenant's long-open line (autoCheckoutMinutes): past it a visit is «не закрыт агентом», not «идёт».
  const [longOpenMinutes, setLongOpenMinutes] = useState(MTM_VISIT_LONG_OPEN_DEFAULT_MINUTES)
  const now = useMinuteClock()
  const openForText = useOpenForText()
  const [viewer, setViewer] = useState<VisitViewer | null>(null)
  const [activeVisitId, setActiveVisitId] = useState<string | null>(null)
  const [focusedVisitUnavailable, setFocusedVisitUnavailable] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshTick, setRefreshTick] = useState(0)
  const [formOpen, setFormOpen] = useState(false)
  const [editData, setEditData] = useState<MtmVisitRow | undefined>(undefined)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteItem, setDeleteItem] = useState<MtmVisitRow | null>(null)
  const [search, setSearch] = useState("")
  // Whose visits: the server's filter, so the whole period is searched and not
  // only the rows loaded (owner 2026-12-08: «нет фильтра искать визиты по
  // сотруднику»). It lives in the address — «Визиты сотрудника» from the KPI
  // screen links here with ?agentId=.
  const agentFilter = searchParams.get("agentId") ?? ""
  const [agentOptions, setAgentOptions] = useState<Array<{ value: string; label: string }>>([])
  const [activeFilter, setActiveFilter] = useState("all")
  const [sortBy, setSortBy] = useState("date_desc")
  const [historyRange, setHistoryRange] = useState<HistoryRange>("today")
  // Audit 2026-09-24: «вся история» stopped at the latest 200 visits.
  const [visitsPage, setVisitsPage] = useState(1)
  const [lastPageFull, setLastPageFull] = useState(false)
  const [visitsLoadingMore, setVisitsLoadingMore] = useState(false)
  // Audit 2026-09-21: the page opened on «Сегодня» and showed a full set of
  // controls around nothing while a week of visits sat one click away.
  const [rangeChosenByUser, setRangeChosenByUser] = useState(false)
  const [widenedFrom, setWidenedFrom] = useState<HistoryRange | null>(null)

  /**
   * If today is empty, show the nearest period that is not — once, and say
   * so. A screen that answers «ничего нет» while a week of visits sits one
   * click away makes the reader do the search.
   */
  useEffect(() => {
    const wider = nextWiderPeriod({
      order: HISTORY_RANGE_ORDER,
      current: historyRange,
      rows: visits.length,
      userChose: rangeChosenByUser,
      alreadyWidened: widenedFrom !== null,
      loading,
    })
    if (!wider) return
    setWidenedFrom(historyRange)
    setHistoryRange(wider)
  }, [historyRange, visits.length, rangeChosenByUser, widenedFrom, loading])
  const orgId = session?.user?.organizationId
  const focusedVisitId = searchParams.get("visitId")
  const returnHref = operationalWeekReturnHref(searchParams.get("returnTo"))
  const visitRequestRef = useRef<{ id: number; identity: string; controller: AbortController | null; pending: boolean }>({
    id: 0,
    identity: "",
    controller: null,
    pending: false,
  })
  const activeVisitRequestRef = useRef<{ id: number; identity: string; controller: AbortController | null }>({
    id: 0,
    identity: "",
    controller: null,
  })
  const [activeResolved, setActiveResolved] = useState(false)
  const activeVisitIdRef = useRef<string | null>(null)
  const activeVisitsRef = useRef<ActiveVisitRow[]>([])
  const visitsRef = useRef<MtmVisitRow[]>([])
  const focusedVisitIdRef = useRef<string | null>(focusedVisitId)
  const focusSelectedRef = useRef<string | null>(null)
  const lastRefreshAtRef = useRef(0)
  const viewerKey = String(session?.user?.id ?? session?.user?.email ?? "")
  // The list does not depend on which visit is open: opening a row must not reload 200 rows.
  const listIdentityKey = `${String(orgId ?? "")}:${viewerKey}:${historyRange}:${agentFilter}`
  const activeIdentityKey = `${String(orgId ?? "")}:${viewerKey}`

  useEffect(() => {
    activeVisitIdRef.current = activeVisitId
  }, [activeVisitId])
  // The people a reader may filter by: his field scope, from the roster — not
  // whoever happens to be in the visits loaded so far. An agent sees only his
  // own visits and gets no such filter.
  const agentPickerShown = viewer != null && viewer.role !== "AGENT"
  useEffect(() => {
    if (!agentPickerShown) return
    const controller = new AbortController()
    const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
    fetch("/api/v1/mtm/agents?limit=200", { headers, signal: controller.signal })
      .then((response) => response.json())
      .then((result) => {
        if (controller.signal.aborted || !Array.isArray(result?.data?.agents)) return
        const options = (result.data.agents as Array<{ id?: string; name?: string | null }>)
          .filter((agent): agent is { id: string; name?: string | null } => typeof agent.id === "string")
          .map((agent) => ({ value: agent.id, label: agent.name?.trim() || "—" }))
          .sort((left, right) => left.label.localeCompare(right.label, locale))
        setAgentOptions(options)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [agentPickerShown, locale, orgId])
  const chooseAgent = useCallback((agentId: string) => {
    const params = new URLSearchParams(searchParams.toString())
    if (agentId) params.set("agentId", agentId)
    else params.delete("agentId")
    const query = params.toString()
    router.replace(query ? `/mtm/visits?${query}` : "/mtm/visits", { scroll: false })
  }, [router, searchParams])
  useEffect(() => {
    activeVisitsRef.current = activeVisits
  }, [activeVisits])
  useEffect(() => {
    visitsRef.current = visits
  }, [visits])
  useEffect(() => {
    focusedVisitIdRef.current = focusedVisitId
  }, [focusedVisitId])

  /**
   * `silent` is the background refresh: it keeps open dialogs, shows no
   * loading state and no error toast, and never replaces a user-triggered
   * load that is still in flight.
   */
  const fetchVisits = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent === true
    if (silent && visitRequestRef.current.pending) return
    visitRequestRef.current.controller?.abort()
    const requestId = visitRequestRef.current.id + 1
    const controller = new AbortController()
    visitRequestRef.current = { id: requestId, identity: listIdentityKey, controller, pending: true }
    const isCurrentRequest = () => (
      !controller.signal.aborted
      && visitRequestRef.current.id === requestId
      && visitRequestRef.current.identity === listIdentityKey
      && visitRequestRef.current.controller === controller
    )

    if (!silent) {
      setEditData(undefined)
      setFormOpen(false)
      setDeleteItem(null)
      setDeleteOpen(false)
      setLoading(true)
    }

    try {
      const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
      const res = await fetch(`/api/v1/mtm/visits?${visitListQuery(historyRange, agentFilter)}`, { headers, signal: controller.signal })
      const result = await res.json().catch(() => null)
      if (!isCurrentRequest()) return
      if (!res.ok || !result?.success) {
        // A failed list says nothing about the focused visit; keep what is on screen.
        if (!silent) toast.error(t("loadFailed"))
        return
      }

      const listed: MtmVisitRow[] = result.data.visits || []
      const firstPageFull = listed.length >= VISIT_PAGE_SIZE
      setVisits((current) => {
        // A background refresh keeps what «Показать ещё» brought below the first page.
        const rows = silent ? mergeFirstPageRefresh(current, listed) : listed
        // A focused visit outside this period stays pinned on top instead of vanishing.
        const focusedId = focusedVisitIdRef.current
        const pinned = focusedId && !rows.some((visit) => visit.id === focusedId)
          ? current.find((visit) => visit.id === focusedId)
          : undefined
        return pinned ? [pinned, ...rows] : rows
      })
      if (!silent) {
        setVisitsPage(1)
        setLastPageFull(firstPageFull)
      }
      setMeta({
        total: typeof result.data.total === "number" ? result.data.total : null,
        totalExact: result.data.totalExact === true,
        sourceTruncated: result.data.sourceTruncated === true,
        candidateLimit: typeof result.data.candidateLimit === "number" ? result.data.candidateLimit : null,
        timezone: typeof result.data.timezone === "string" ? result.data.timezone : "UTC",
        geofenceRadius: typeof result.data.geofenceRadius === "number" ? result.data.geofenceRadius : null,
      })
    } catch (error) {
      if (!isCurrentRequest() || (error as { name?: string })?.name === "AbortError") return
      if (!silent) toast.error(t("loadFailed"))
    } finally {
      if (visitRequestRef.current.controller === controller) visitRequestRef.current.pending = false
      if (isCurrentRequest() && !silent) setLoading(false)
    }
  }, [agentFilter, historyRange, listIdentityKey, orgId, t])

  async function loadMoreVisits() {
    const requestId = visitRequestRef.current.id
    const nextPage = visitsPage + 1
    setVisitsLoadingMore(true)
    try {
      const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
      const res = await fetch(`/api/v1/mtm/visits?${visitListQuery(historyRange, agentFilter, nextPage)}`, { headers })
      const result = await res.json().catch(() => null)
      // A reload in between started the list over; this page belongs to the old one.
      if (visitRequestRef.current.id !== requestId) return
      if (!res.ok || !result?.success) {
        toast.error(t("loadMoreFailed"))
        return
      }
      const more: MtmVisitRow[] = result.data.visits || []
      setVisits((current) => {
        const known = new Set(current.map((visit) => visit.id))
        return [...current, ...more.filter((visit) => !known.has(visit.id))]
      })
      setVisitsPage(nextPage)
      setLastPageFull(more.length >= VISIT_PAGE_SIZE)
      if (typeof result.data.total === "number") setMeta((current) => ({ ...current, total: result.data.total }))
    } catch {
      if (visitRequestRef.current.id === requestId) toast.error(t("loadMoreFailed"))
    } finally {
      setVisitsLoadingMore(false)
    }
  }

  /**
   * The focused row, once per opened visit. Skipped when the list already
   * holds it — the review panel keeps its status current from then on.
   * Only 403/404 mark it unavailable; a transient failure keeps the review.
   */
  const fetchFocusedVisit = useCallback(async (visitId: string, signal: AbortSignal) => {
    if (visitsRef.current.some((visit) => visit.id === visitId)) return
    try {
      const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
      const response = await fetch(`/api/v1/mtm/visits/${encodeURIComponent(visitId)}`, { headers, signal })
      const body = await response.json().catch(() => null)
      if (signal.aborted) return
      if (isVisitGoneResponse(response.status)) {
        setFocusedVisitUnavailable(true)
        setVisits((rows) => rows.filter((visit) => visit.id !== visitId))
        return
      }
      if (!response.ok || !body?.success || body.data?.id !== visitId) return
      const focusedVisit = body.data as MtmVisitRow
      setVisits((rows) => rows.some((visit) => visit.id === visitId)
        ? rows.map((visit) => visit.id === visitId ? focusedVisit : visit)
        : [focusedVisit, ...rows])
    } catch {
      // Transient: the review panel shows its own retry state.
    }
  }, [orgId])

  /** Resolves with the ids that left the open-visit list, so the caller can decide whether the history needs a reload. */
  const fetchActiveVisits = useCallback(async (): Promise<string[]> => {
    activeVisitRequestRef.current.controller?.abort()
    const requestId = activeVisitRequestRef.current.id + 1
    const controller = new AbortController()
    activeVisitRequestRef.current = { id: requestId, identity: activeIdentityKey, controller }
    const previousActiveVisitId = activeVisitIdRef.current
    const previousRows = activeVisitsRef.current
    const isCurrentRequest = () => (
      !controller.signal.aborted
      && activeVisitRequestRef.current.id === requestId
      && activeVisitRequestRef.current.identity === activeIdentityKey
      && activeVisitRequestRef.current.controller === controller
    )

    try {
      const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
      const res = await fetch("/api/v1/mtm/visits/active", { headers, signal: controller.signal })
      const body = await res.json().catch(() => null)
      if (!isCurrentRequest() || !res.ok || !body?.success) return []
      const nextViewer: VisitViewer | null = body.data.viewer ?? null
      if (typeof body.data.longOpenMinutes === "number" && body.data.longOpenMinutes > 0) setLongOpenMinutes(body.data.longOpenMinutes)
      const isOwn = (visit: ActiveVisitRow) => isOwnVisitExecution(nextViewer, { agentId: visit.agentId, status: "CHECKED_IN" })
      let next: ActiveVisitRow[] = body.data.visits ?? []

      // Missing from the capped list is not proof the visit ended. Ask for
      // that one visit before closing the workspace the agent is typing in.
      const previousRow = previousActiveVisitId ? previousRows.find((visit) => visit.id === previousActiveVisitId) : undefined
      if (previousRow && isOwn(previousRow) && !next.some((visit) => visit.id === previousRow.id)) {
        let stillOpen = true
        try {
          const response = await fetch(`/api/v1/mtm/visits/${encodeURIComponent(previousRow.id)}`, { headers, signal: controller.signal })
          stillOpen = visitStillOpenFromResponse(response.status, await response.json().catch(() => null))
        } catch {
          stillOpen = true
        }
        if (!isCurrentRequest()) return []
        if (stillOpen) next = [previousRow, ...next]
      }

      const nextActiveVisitId = selectActiveVisitId({
        ownOpenVisitIds: next.filter(isOwn).map((visit) => visit.id),
        currentId: previousActiveVisitId,
        focusedId: focusedVisitIdRef.current,
      })
      setActiveVisits(next)
      setViewer(nextViewer)
      activeVisitIdRef.current = nextActiveVisitId
      setActiveVisitId(nextActiveVisitId)
      const nextIds = new Set(next.map((visit) => visit.id))
      return previousRows.filter((visit) => !nextIds.has(visit.id)).map((visit) => visit.id)
    } catch (error) {
      if (!isCurrentRequest() || (error as { name?: string })?.name === "AbortError") return []
      // History remains available when the active-visit endpoint is temporarily unavailable.
      return []
    } finally {
      // Resolved either way: without an answer the viewer is treated as an office user.
      if (isCurrentRequest()) setActiveResolved(true)
    }
  }, [activeIdentityKey, orgId])

  useEffect(() => {
    void fetchVisits()
    return () => visitRequestRef.current.controller?.abort()
  }, [fetchVisits])

  useEffect(() => {
    void fetchActiveVisits()
    return () => activeVisitRequestRef.current.controller?.abort()
  }, [fetchActiveVisits])

  useEffect(() => {
    setFocusedVisitUnavailable(false)
    if (!focusedVisitId) return
    const controller = new AbortController()
    void fetchFocusedVisit(focusedVisitId, controller.signal)
    return () => controller.abort()
  }, [fetchFocusedVisit, focusedVisitId])

  // Opening one of the viewer's own open visits selects its workspace — once
  // per opened visit, so a refresh never overrides a later manual switch.
  useEffect(() => {
    if (!focusedVisitId || focusSelectedRef.current === focusedVisitId) return
    const own = activeVisits.some((visit) => visit.id === focusedVisitId && isOwnVisitExecution(viewer, { agentId: visit.agentId, status: "CHECKED_IN" }))
    if (!own) return
    focusSelectedRef.current = focusedVisitId
    activeVisitIdRef.current = focusedVisitId
    setActiveVisitId(focusedVisitId)
  }, [activeVisits, focusedVisitId, viewer])

  // Live refresh: a visit that finishes in the field must not stay "in
  // progress" on this screen until someone reloads it. A background tick is
  // cheap on purpose: open visits and the focused review every time; the
  // history list only for today, or when an open visit it shows has ended.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return
      const now = Date.now()
      if (now - lastRefreshAtRef.current < 2_000) return
      lastRefreshAtRef.current = now
      const listIsLive = historyRange === "today"
      if (listIsLive) void fetchVisits({ silent: true })
      void fetchActiveVisits().then((departedIds) => {
        if (listIsLive || departedIds.length === 0) return
        const shownOpen = visitsRef.current.some((visit) => visit.status === "CHECKED_IN" && departedIds.includes(visit.id))
        if (shownOpen) void fetchVisits({ silent: true })
      })
      setRefreshTick((tick) => tick + 1)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh()
    }
    const interval = window.setInterval(refresh, LIVE_REFRESH_MS)
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [fetchActiveVisits, fetchVisits, historyRange])

  /** The review already fetched the visit; the history row follows it without a request of its own. */
  const applyReviewedVisit = useCallback((facts: ReviewedVisitFacts) => {
    setVisits((rows) => {
      const row = rows.find((visit) => visit.id === facts.id)
      if (!row) return rows
      const changed = row.status !== facts.status
        || (row.checkOutAt ?? null) !== facts.checkOutAt
        || (row.duration ?? null) !== facts.duration
        || (row.checkOutLat ?? null) !== facts.checkOutLat
        || (row.checkOutLng ?? null) !== facts.checkOutLng
      return changed ? rows.map((visit) => visit.id === facts.id ? { ...visit, ...facts } : visit) : rows
    })
  }, [])

  const visitHref = useCallback((visitId: string | null) => {
    const params = new URLSearchParams(searchParams.toString())
    if (visitId) params.set("visitId", visitId)
    else params.delete("visitId")
    const query = params.toString()
    return query ? `/mtm/visits?${query}` : "/mtm/visits"
  }, [searchParams])

  const filtered = visits.filter((visit) => {
    if (activeFilter !== "all" && visit.status !== activeFilter) return false
    if (!search) return true
    const query = search.toLowerCase()
    return Boolean(
      visit.agent?.name?.toLowerCase().includes(query)
      || visit.customer?.name?.toLowerCase().includes(query)
      || visit.contact?.displayName?.toLowerCase().includes(query)
      || visit.customer?.address?.toLowerCase().includes(query),
    )
  }).sort((left, right) => {
    if (sortBy === "date_asc") return new Date(left.checkInAt).getTime() - new Date(right.checkInAt).getTime()
    if (sortBy === "duration") return (right.duration || 0) - (left.duration || 0)
    return new Date(right.checkInAt).getTime() - new Date(left.checkInAt).getTime()
  })

  const statusCounts: Record<string, number> = {}
  for (const visit of visits) statusCounts[visit.status] = (statusCounts[visit.status] || 0) + 1
  const focusedVisit = focusedVisitId ? visits.find((visit) => visit.id === focusedVisitId) || null : null
  const medianDuration = medianVisitDurationMinutes(visits)
  const confirmedGps = visits.filter((visit) => visitPlaceSummary(visit, meta.geofenceRadius).verdict === "at_point").length
  const displayedTotal = meta.totalExact && meta.total != null ? meta.total : visits.length
  const visitsRemaining = visitsRemainingInPeriod({
    total: meta.total,
    totalExact: meta.totalExact,
    candidateLimit: meta.candidateLimit,
    pagesRead: visitsPage,
    lastPageFull,
  })
  // The counts beside it are over the visits shown; the period's total goes
  // only where they are the whole period.
  const listIsPartial = visitsRemaining > 0 || meta.sourceTruncated
  const ownActiveVisits = activeVisits.filter((visit) => isOwnVisitExecution(viewer, { agentId: visit.agentId, status: "CHECKED_IN" }))
  const openTeamVisits = activeVisits.filter((visit) => !ownActiveVisits.includes(visit))
  // Owner, 2026-10-15: a visit opened three days before stood here as «идёт
  // сейчас». It is listed apart, as what it is: left open by the agent.
  const leftOpenVisits = openTeamVisits.filter((visit) => isMtmVisitLeftOpen({ checkInAt: visit.checkInAt }, now, longOpenMinutes))
  const teamActiveVisits = openTeamVisits.filter((visit) => !leftOpenVisits.includes(visit))
  const focusedOwnExecution = Boolean(focusedVisitId && ownActiveVisits.some((visit) => visit.id === focusedVisitId))
  // Until the viewer is known, an agent's own ?visitId must not flash the office review.
  const focusPending = Boolean(focusedVisitId && !activeResolved && !focusedVisitUnavailable)
  const showReview = Boolean(focusedVisitId && activeResolved && !focusedOwnExecution && !focusedVisitUnavailable)
  const otherLeftOpenVisits = showReview && focusedVisitId ? leftOpenVisits.filter((visit) => visit.id !== focusedVisitId) : leftOpenVisits
  // The three-step guide teaches how to execute a visit; office users review.
  const subtitle = !activeResolved ? t("subtitleNeutral") : viewer?.role === "AGENT" ? t("subtitleAgent") : t("subtitle")

  function refreshAll() {
    void fetchVisits()
    void fetchActiveVisits()
    setRefreshTick((tick) => tick + 1)
  }

  async function confirmDelete() {
    if (!deleteItem) return
    const res = await fetch(`/api/v1/mtm/visits/${deleteItem.id}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    if (!res.ok) {
      const key = visitApiErrorKey(res.status, await res.json().catch(() => null))
      throw new Error(key ? tw(`errors.${key}` as never) : t("deleteFailed"))
    }
    void fetchVisits()
    void fetchActiveVisits()
  }

  function openEdit(visit: MtmVisitRow) {
    setEditData(visit)
    setFormOpen(true)
  }

  function requestDelete(visit: MtmVisitRow) {
    setDeleteItem(visit)
    setDeleteOpen(true)
  }

  function openVisit(visitId: string) {
    router.push(visitHref(visitId))
  }

  function statusBadge(visit: { status: string; checkInAt?: string | null; checkOutAt?: string | null }) {
    // The same visit says the same thing in the history as in its card (2026-10-15).
    if (visit.checkInAt && isMtmVisitLeftOpen({ status: visit.status, checkInAt: visit.checkInAt, checkOutAt: visit.checkOutAt ?? null }, now, longOpenMinutes)) {
      return (
        <span data-testid="mtm-visit-row-left-open" className="inline-flex min-h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          {t("statusLeftOpen")}
        </span>
      )
    }
    const Icon = visit.status === "CHECKED_IN"
      ? Clock
      : visit.status === "CHECKED_OUT"
        ? CheckCircle2
        : visit.status === "CANCELLED"
          ? XCircle
          : AlertTriangle
    return (
      <span className={`inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold ${visitStatusClasses(visit.status)}`}>
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        {t(visitStatusKey(visit.status))}
      </span>
    )
  }

  /**
   * Check-in AND check-out against the customer's own geofence — the same
   * verdict and words as the route detail and the GPS history.
   */
  function gpsBadge(visit: MtmVisitRow) {
    const request = locationRequestMark(visit.locationRequest?.status)
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <VisitPlaceBadge place={visitPlaceSummary(visit, meta.geofenceRadius)} />
        {/* Why a visit «вне зоны» was accepted: its agent had reported the pin as wrong, from that very place. */}
        {request ? (
          <Hint text={t("hint.locationRequest")}><span
            tabIndex={0}
            data-testid="mtm-visit-location-request"
            className={request.waiting
              ? "inline-flex rounded-full px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300"
              : "inline-flex rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"}
          >
            {t(request.key)}
          </span></Hint>
        ) : null}
      </span>
    )
  }

  function visitActions(visit: MtmVisitRow, showEditLabel: boolean) {
    if (visit.canMutate !== true) return null
    return (
      <div className="flex items-center justify-end gap-1">
        <Button
          variant="ghost"
          size={showEditLabel ? "sm" : "icon"}
          className="min-h-11 min-w-11"
          onClick={() => openEdit(visit)}
          aria-label={t("edit")}
        >
          <Pencil className="h-4 w-4" aria-hidden="true" />
          {showEditLabel ? <span className="ml-2">{t("editShort")}</span> : null}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="min-h-11 gap-1.5" aria-label={t("moreActions")}>
              <MoreHorizontal className="h-5 w-5" aria-hidden="true" /><MtmWord word="more" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => requestDelete(visit)}>
              <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
              {t("delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    )
  }

  function formattedDate(value: string | null | undefined): string {
    if (!value) return "—"
    return formatDateTime(value, locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: meta.timezone,
    }) || "—"
  }

  // Never while an own workspace is open: this early return would unmount it.
  if (loading && visits.length === 0 && activeVisits.length === 0) {
    return (
      <div className="space-y-6">
        <MtmPageHeader title={t("title")} description={subtitle} help="mtm-visits" />
        <div className="animate-pulse space-y-4 motion-reduce:animate-none">
          <div className="h-24 rounded-2xl bg-muted" />
          <div className="h-80 rounded-2xl bg-muted" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-8" data-testid="mtm-visits-guided-history">
      <MtmPageHeader
        title={t("title")}
        description={subtitle}
        help="mtm-visits"
        actions={<>
          {returnHref ? (
            <Button asChild variant="outline" className="min-h-11">
              <Link href={returnHref}>
                <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("returnToOperationalWeek")}
              </Link>
            </Button>
          ) : null}
          <Hint text={t("hint.add")}>
            <Button className="min-h-11" onClick={() => { setEditData(undefined); setFormOpen(true) }}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              {t("add")}
            </Button>
          </Hint>
        </>}
      />

      {focusedVisitUnavailable && focusedVisitId ? (
        <div role="status" className="rounded-xl border border-l-4 border-border border-l-amber-500 bg-card text-foreground dark:border-l-amber-500 px-4 py-3 text-sm">
          {t("focusedUnavailable")}
        </div>
      ) : null}

      {focusPending ? (
        <div role="status" aria-label={t("loading")} className="h-40 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" data-testid="mtm-visit-focus-pending" />
      ) : null}

      {showReview && focusedVisitId ? (
        <div className="grid gap-3">
          <VisitReviewPanel
            key={focusedVisitId}
            visitId={focusedVisitId}
            refreshToken={refreshTick}
            closeHref={visitHref(null)}
            onVisitLoaded={applyReviewedVisit}
            longOpenMinutes={longOpenMinutes}
            orgId={orgId ? String(orgId) : undefined}
          />
          <AdvisorRecordWidget entityType="mtm_visit" entityId={focusedVisitId} orgId={orgId ? String(orgId) : undefined} title={t("advisorRisk")} collapsed />
        </div>
      ) : null}

      {ownActiveVisits.length > 0 && activeVisitId ? (
        <section className="rounded-2xl border border-border bg-card shadow-sm" aria-labelledby="active-visit-title">
          <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-blue-500 ring-4 ring-blue-100 dark:ring-blue-950" aria-hidden="true" />
                <h2 id="active-visit-title" className="font-semibold text-foreground">{t("activeVisitTitle")}</h2>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{t("activeVisitHint")}</p>
            </div>
            {ownActiveVisits.length > 1 ? (
              <label className="grid gap-1 text-sm font-medium">
                <span>{t("activeVisits", { count: ownActiveVisits.length })}</span>
                <select
                  value={activeVisitId}
                  onChange={(event) => setActiveVisitId(event.target.value)}
                  className="min-h-11 min-w-64 rounded-lg border border-input bg-background px-3 text-sm"
                >
                  {ownActiveVisits.map((visit) => (
                    <option key={visit.id} value={visit.id}>
                      {visit.customer?.name || t("unknownCustomer")} — {visit.agent?.name || t("unknownAgent")}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          {/* key: switching visits must not carry one visit's form state into another. */}
          <VisitWorkspace
            key={activeVisitId}
            visitId={activeVisitId}
            onCompleted={refreshAll}
            canReschedule={viewer?.role === "ADMIN" || viewer?.role === "MANAGER" || viewer?.role === "SUPERVISOR"}
          />
        </section>
      ) : null}

      {teamActiveVisits.length > 0 ? (
        <section className="rounded-2xl border border-border bg-card shadow-sm" aria-labelledby="team-active-visits-title">
          <div className="border-b border-border p-4 sm:p-5">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-500 ring-4 ring-blue-100 dark:ring-blue-950" aria-hidden="true" />
              <h2 id="team-active-visits-title" className="font-semibold text-foreground">{t("teamActiveTitle", { count: teamActiveVisits.length })}</h2>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{t("teamActiveHint")}</p>
          </div>
          <ul className="divide-y divide-border">
            {teamActiveVisits.slice(0, TEAM_ACTIVE_PREVIEW_LIMIT).map((visit) => (
              <li key={visit.id}>
                <Link
                  href={visitHref(visit.id)}
                  aria-current={visit.id === focusedVisitId ? "true" : undefined}
                  className={`flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-muted/40 sm:px-5 ${visit.id === focusedVisitId ? "bg-muted/60 shadow-[inset_3px_0_0_hsl(var(--primary))]" : ""}`}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">{visit.contact?.displayName ? `${visit.contact.displayName} · ${visit.customer?.name || t("unknownCustomer")}` : visit.customer?.name || t("unknownCustomer")}</span>
                    <span className="block truncate text-sm text-muted-foreground">{visit.agent?.name || t("unknownAgent")} · {t("activeSince", { time: formattedDate(visit.checkInAt) })}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
          {teamActiveVisits.length > TEAM_ACTIVE_PREVIEW_LIMIT ? (
            <div className="border-t border-border px-4 py-3 sm:px-5">
              <Button
                variant="ghost"
                size="sm"
                className="min-h-10"
                onClick={() => {
                  setHistoryRange("all")
                  setActiveFilter("CHECKED_IN")
                  document.getElementById("visit-history-title")?.scrollIntoView({ behavior: "smooth", block: "start" })
                }}
              >
                {t("teamActiveMore", { count: teamActiveVisits.length - TEAM_ACTIVE_PREVIEW_LIMIT })}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* The visit open in the card above already says it was left open. */}
      {otherLeftOpenVisits.length > 0 ? (
        <LeftOpenVisits
          visits={otherLeftOpenVisits}
          now={now}
          timezone={meta.timezone}
          orgId={orgId ? String(orgId) : undefined}
          focusedVisitId={focusedVisitId}
          visitHref={visitHref}
          openForText={openForText}
          canRemind={viewer?.role !== "AGENT"}
        />
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-labelledby="visit-history-title">
        <header className="space-y-4 border-b border-border p-4 sm:p-5">
          <h2 id="visit-history-title" className="text-lg font-semibold text-foreground">{t("historyTitle")}</h2>
          {/* Owner 2026-09-27: filters in one row. The period sat apart as
              a segmented control and four stat tiles stood between it and
              the rest; the numbers are one line under the row now. */}
          <MtmFilterBar testId="mtm-visits-filters">
            <MtmFilterSearch value={search} onChange={setSearch} delayMs={150} placeholder={t("searchPlaceholder")} label={t("searchPlaceholder")} clearLabel={tFilters("clearSearch")} />
            {agentPickerShown ? (
              <Hint wrap text={t("hint.agent")}>
                <MtmFilterPick testId="mtm-visits-agent" label={t("agentFilter")} value={agentFilter} allLabel={t("allAgents")}
                  options={agentOptions} onChange={chooseAgent}
                  searchPlaceholder={t("agentSearchPlaceholder")} emptyLabel={t("agentNoMatch")} />
              </Hint>
            ) : null}
            <Hint wrap text={t("hint.range")}>
              <MtmFilterSelect testId="mtm-visits-range" label={t("rangeLabel")} value={historyRange} emptyValue="today" showValue allLabel={t("rangeToday")}
                options={HISTORY_RANGES.map((range) => ({ value: range.value, label: t(range.label) }))}
                onChange={(value) => {
                  setRangeChosenByUser(true)
                  setWidenedFrom(null)
                  setHistoryRange(value as HistoryRange)
                }} />
            </Hint>
            <Hint wrap text={t("hint.status")}>
              <MtmFilterSelect testId="mtm-visits-status" label={t("statusFilterLabel")} value={activeFilter} emptyValue="all" allLabel={t("all")}
                options={[
                  { value: "all", label: `${t("all")} (${visits.length})` },
                  ...(["CHECKED_IN", "CHECKED_OUT"] as const).map((status) => ({ value: status, label: `${t(VISIT_FILTER_LABELS[status])} (${statusCounts[status] || 0})` })),
                ]}
                onChange={setActiveFilter} />
            </Hint>
            <Hint wrap text={t("hint.sort")}>
              <MtmFilterSelect testId="mtm-visits-sort" label={tFilters("sort")} value={sortBy} emptyValue="date_desc" showValue clearable={false} allLabel={t("sortDateDesc")}
                options={[
                  { value: "date_desc", label: t("sortDateDesc") },
                  { value: "date_asc", label: t("sortDateAsc") },
                  { value: "duration", label: t("sortDuration") },
                ]}
                onChange={setSortBy} />
            </Hint>
          </MtmFilterBar>
          {widenedFrom ? (
            <p role="status" data-testid="mtm-visits-widened" className="text-sm text-muted-foreground">
              {t("widenedNotice", { from: t(rangeLabelKey(widenedFrom)), to: t(rangeLabelKey(historyRange)) })}
            </p>
          ) : null}
          <MtmResultLine
            aside={<HintValue text={t("hint.summary")}><span data-testid="mtm-visits-summary">
              {listIsPartial ? null : <>{t("statTotal")}: {displayedTotal} · </>}{t("statCheckedOut")}: {statusCounts.CHECKED_OUT || 0} · {t("statMedianDuration")}:{" "}
              <span data-testid="mtm-visits-median-duration">{medianDuration == null ? "—" : `${medianDuration} ${t("min")}`}</span> · {t("statGpsConfirmed")}: {confirmedGps}
            </span></HintValue>}
          >
            {meta.sourceTruncated ? (
              <span role="status" className="text-amber-700 dark:text-amber-300">
                {t("resultBounded", { shown: visits.length, limit: meta.candidateLimit || 2_000 })}
              </span>
            ) : meta.totalExact && meta.total != null && meta.total > visits.length ? (
              <span role="status">{t("resultPartial", { shown: visits.length, total: meta.total })}</span>
            ) : (
              <span role="status" className="font-medium text-foreground">{t("resultCount", { count: filtered.length })}</span>
            )}
          </MtmResultLine>
        </header>

        {loading ? (
          <div className="flex min-h-48 items-center justify-center text-sm text-muted-foreground" role="status">{t("loading")}</div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-56 flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="rounded-full bg-muted p-3"><CheckSquare className="h-6 w-6 text-muted-foreground" aria-hidden="true" /></div>
            <div>
              <p className="font-semibold text-foreground">{visits.length === 0 ? t("emptyForRange") : t("noResults")}</p>
              <p className="mt-1 text-sm text-muted-foreground">{visits.length === 0 ? t("emptyForRangeHint") : t("noResultsHint")}</p>
            </div>
          </div>
        ) : (
          <div className="p-3 sm:p-5">
            <div className="hidden overflow-hidden rounded-xl border border-border xl:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">{t("colCustomer")}</th>
                    <th className="px-4 py-3 font-medium">{t("colAgent")}</th>
                    <th className="px-4 py-3 font-medium">{t("colStatus")}</th>
                    <th className="px-4 py-3 font-medium">{t("colTiming")}</th>
                    <th className="px-4 py-3 font-medium">{t("colDuration")}</th>
                    <th className="px-4 py-3 font-medium">{t("colGps")}</th>
                    <th className="w-28 px-3 py-3"><span className="sr-only">{t("actions")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((visit) => {
                    const isFocused = focusedVisit?.id === visit.id
                    return (
                      <tr
                        key={visit.id}
                        onClick={() => openVisit(visit.id)}
                        aria-selected={isFocused}
                        className={`cursor-pointer border-b last:border-0 hover:bg-muted/30 ${isFocused ? "bg-muted/60 shadow-[inset_3px_0_0_hsl(var(--primary))]" : ""}`}
                      >
                        <td className="px-4 py-3">
                          {/* The doctor visited first, where he works under him (audit 2026-12-28: the column named only the institution). */}
                          <Link href={visitHref(visit.id)} onClick={(event) => event.stopPropagation()} className="font-semibold text-foreground hover:underline">
                            {visit.contact?.displayName || visit.customer?.name || t("unknownCustomer")}
                          </Link>
                          <DoctorCheckMark contact={visit.contact} t={t} />
                          <p className="mt-0.5 max-w-64 truncate text-xs text-muted-foreground">{visit.contact?.displayName
                            ? [visit.contact.specialtyName, visit.customer?.name].filter(Boolean).join(" · ") || t("noAddress")
                            : visit.customer?.address || t("noAddress")}</p>
                        </td>
                        <td className="px-4 py-3 text-foreground">
                          {visit.agent?.name || t("unknownAgent")}
                          {visit.joint ? <span className="mt-0.5 block"><JointVisitMark /></span> : null}
                        </td>
                        <td className="px-4 py-3">{statusBadge(visit)}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-foreground">{formattedDate(visit.checkInAt)}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{visit.checkOutAt ? t("finishedAt", { time: formattedDate(visit.checkOutAt) }) : t("notFinished")}</p>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{visit.duration != null ? `${visit.duration} ${t("min")}` : "—"}</td>
                        <td className="px-4 py-3">{gpsBadge(visit)}</td>
                        {/* Menu items render in a portal but their clicks still bubble through React to the row. */}
                        <td className="px-3 py-2" onClick={(event) => event.stopPropagation()}>{visitActions(visit, false)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid gap-3 xl:hidden" data-testid="mtm-visit-mobile-cards">
              {filtered.map((visit) => {
                const isFocused = focusedVisit?.id === visit.id
                return (
                  <article key={visit.id} className={`rounded-xl border bg-background p-4 ${isFocused ? "border-primary ring-1 ring-primary/30" : "border-border"}`}>
                    <Link href={visitHref(visit.id)} className="block" aria-current={isFocused ? "true" : undefined}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="truncate font-semibold text-foreground">{visit.contact?.displayName || visit.customer?.name || t("unknownCustomer")}</h3>
                          <DoctorCheckMark contact={visit.contact} t={t} />
                          {visit.contact?.displayName && visit.customer?.name ? <p className="mt-0.5 truncate text-sm text-muted-foreground">{[visit.contact.specialtyName, visit.customer.name].filter(Boolean).join(" · ")}</p> : null}
                          <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
                            <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{visit.customer?.address || t("noAddress")}</span>
                          </p>
                        </div>
                        {statusBadge(visit)}
                      </div>

                      <dl className="mt-4 grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
                        <div>
                          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><UserRound className="h-3.5 w-3.5" aria-hidden="true" />{t("colAgent")}</dt>
                          <dd className="mt-1 text-sm font-medium text-foreground">{visit.agent?.name || t("unknownAgent")}</dd>
                          {visit.joint ? <dd className="mt-0.5"><JointVisitMark /></dd> : null}
                        </div>
                        <div>
                          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Clock className="h-3.5 w-3.5" aria-hidden="true" />{t("colCheckIn")}</dt>
                          <dd className="mt-1 text-sm font-medium text-foreground">{formattedDate(visit.checkInAt)}</dd>
                        </div>
                        <div>
                          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Timer className="h-3.5 w-3.5" aria-hidden="true" />{t("colDuration")}</dt>
                          <dd className="mt-1 text-sm font-medium text-foreground">{visit.duration != null ? `${visit.duration} ${t("min")}` : t("notFinished")}</dd>
                        </div>
                        <div>
                          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Building2 className="h-3.5 w-3.5" aria-hidden="true" />{t("colGps")}</dt>
                          <dd className="mt-1">{gpsBadge(visit)}</dd>
                        </div>
                      </dl>
                    </Link>

                    {visit.canMutate === true ? <div className="mt-3 border-t border-border pt-2">{visitActions(visit, true)}</div> : null}
                  </article>
                )
              })}
            </div>
          </div>
        )}
        {!loading && visitsRemaining > 0 ? (
          <div className="flex justify-center border-t border-border px-4 py-3">
            <Hint wrap text={t("hint.loadMore")}>
              <Button data-testid="mtm-visits-load-more" variant="outline" className="min-h-11" disabled={visitsLoadingMore} onClick={() => void loadMoreVisits()}>
                {visitsLoadingMore ? <RefreshCw className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
                {t("loadMore", { count: Math.min(VISIT_PAGE_SIZE, visitsRemaining) })}
              </Button>
            </Hint>
          </div>
        ) : null}
      </section>

      <MtmVisitForm
        open={formOpen}
        onOpenChange={setFormOpen}
        onSaved={refreshAll}
        initialData={editData}
        orgId={orgId ? String(orgId) : undefined}
      />
      <DeleteConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onConfirm={confirmDelete}
        title={t("delete")}
        itemName={deleteItem?.customer?.name || tf("thisVisit")}
      />
    </div>
  )
}

/**
 * Visits the agents opened and did not close, apart from those going on now
 * (owner, 2026-10-15). Each says since when and for how long, and reminds the
 * agent; the office does not close it for him (2026-09-25).
 */
function LeftOpenVisits({ visits, now, timezone, orgId, focusedVisitId, visitHref, openForText, canRemind }: {
  visits: ActiveVisitRow[]
  now: Date
  timezone: string
  orgId?: string
  focusedVisitId: string | null
  visitHref: (id: string | null) => string
  openForText: (checkInAt: string, now: Date) => string
  canRemind: boolean
}) {
  const t = useTranslations("mtmVisitsPage")
  const since = useLeftOpenSince(timezone)
  return (
    <section data-testid="mtm-visits-left-open" className="rounded-2xl border border-l-4 border-border border-l-amber-500 bg-card text-foreground dark:border-l-amber-500 shadow-sm" aria-labelledby="left-open-visits-title">
      <div className="border-b border-amber-200 p-4 dark:border-amber-900 sm:p-5">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-amber-500" aria-hidden="true" />
          <h2 id="left-open-visits-title" className="font-semibold text-foreground">{t("leftOpenTitle", { count: visits.length })}</h2>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t("leftOpenHint")}</p>
      </div>
      <ul className="divide-y divide-amber-200 dark:divide-amber-900">
        {visits.map((visit) => (
          <li key={visit.id} className={`flex min-h-14 flex-wrap items-center gap-3 px-4 py-3 sm:px-5 ${visit.id === focusedVisitId ? "bg-muted/60 shadow-[inset_3px_0_0_hsl(var(--primary))]" : ""}`}>
            <Link href={visitHref(visit.id)} aria-current={visit.id === focusedVisitId ? "true" : undefined} className="min-w-0 flex-1 hover:underline">
              <span className="block truncate font-medium text-foreground">{visit.contact?.displayName ? `${visit.contact.displayName} · ${visit.customer?.name || t("unknownCustomer")}` : visit.customer?.name || t("unknownCustomer")}</span>
              <span className="block truncate text-sm text-muted-foreground">
                {visit.agent?.name || t("unknownAgent")} · <span className="font-medium text-amber-800 dark:text-amber-300">{t("leftOpenSince", { since: since(visit.checkInAt), openFor: openForText(visit.checkInAt, now) })}</span>
              </span>
            </Link>
            {canRemind && visit.agentId ? (
              <RemindAgentButton
                agentId={visit.agentId}
                customerName={visit.customer?.name || t("unknownCustomer")}
                checkInAt={visit.checkInAt}
                timezone={timezone}
                orgId={orgId}
                testId={`mtm-visit-remind-${visit.id}`}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * A visit to a doctor an agent brought in (2026-12-29): «Yoxlanılır» while the manager has not decided,
 * «Təsdiqlənmədi» once he refused — the visit stays, and is read apart from the plan.
 */
function DoctorCheckMark({ contact, t }: { contact?: { pendingRequestId?: string | null; deletedAt?: string | null } | null; t: ReturnType<typeof useTranslations> }) {
  if (!contact?.pendingRequestId) return null
  const refused = Boolean(contact.deletedAt)
  return (
    <span className={`ml-1 inline-flex items-center gap-1 text-xs font-medium ${refused ? "text-red-700 dark:text-red-300" : "text-amber-700 dark:text-amber-300"}`} data-testid="mtm-visit-doctor-check">
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${refused ? "bg-red-500" : "bg-amber-500"}`} />
      {refused ? t("doctorRefused") : t("doctorWaiting")}
    </span>
  )
}
