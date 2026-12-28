"use client"

import { Hint, HintValue } from "@/components/hint"
import { useCallback, useEffect, useState, useMemo, useRef } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { toast } from "sonner"
import { useLocale, useTranslations } from "next-intl"
import { HelpButton } from "@/components/help/help-button"
import { MtmRouteBuilder } from "@/components/mtm/route-builder"
import { MtmRouteCalendar } from "@/components/mtm/route-calendar"
import type { WorkCalendarOverride } from "@/lib/mtm/work-calendar"
import { MtmRouteWeekPlan } from "@/components/mtm/route-week-plan"
import { MtmRoutePlanningMatrix } from "@/components/mtm/route-planning-matrix"
import { MtmRouteApprovalQueue } from "@/components/mtm/route-approval-queue"
import { MtmRoutesAwaitingPublish } from "@/components/mtm/routes-awaiting-publish"
import { MtmRouteTravelPanel } from "@/components/mtm/route-travel-panel"
import { MtmCustomerCreateRequestPanel } from "@/components/mtm/customer-create-request-panel"
import { MtmCustomerRequestQueue } from "@/components/mtm/customer-request-queue"
import { MtmCustomerLocationRequestQueue } from "@/components/mtm/customer-location-request-queue"
import { MtmCustomerHoursRequestQueue } from "@/components/mtm/customer-hours-request-queue"
import { MtmExcelExchangePanel } from "@/components/mtm/excel-exchange-panel"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { MtmRouteRepeatDialog } from "@/components/mtm/route-repeat-dialog"
import dynamic from "next/dynamic"
import type { MtmRouteAssignment, MtmRoutePoint, MtmRouteRecord } from "@/components/mtm/route-types"
import {
  Route, MapPin, User, CheckCircle2, Plus, Pencil, Trash2, Send,
  ArrowLeft, List, CalendarDays, Clock, Navigation, RefreshCw, X, Columns3, ClipboardCheck, Users, UserRound, FileSpreadsheet, TableProperties,
  Camera, PenLine, StickyNote, ArrowDownUp, Repeat,
} from "lucide-react"
import { mtmRouteReturnTarget, type MtmRouteAssignmentDirection } from "@/lib/mtm/route-links"
import { fetchMtmRoutesInRange } from "@/lib/mtm/route-range-client"
import {
  emptyMtmRoutePlannerContext,
  mergeMtmRoutePlannerContext,
  mtmRoutePlannerContextStorageKey,
  mtmRoutePlannerContextsEqual,
  parseMtmRoutePlannerContext,
  type MtmRoutePlannerContext,
  type MtmRoutePlannerContextPatch,
} from "@/lib/mtm/route-planner-context"
import { formatDate, formatTime } from "@/lib/format-date"
import { mtmRouteStatusLabel, mtmStatusLabel } from "@/lib/mtm/status-labels"
import { MtmAgentPeriodView } from "@/components/mtm/agent-period-view"
import { MtmFilterBar, MtmFilterSearch, MtmFilterSelect } from "@/components/mtm/filter-bar"
import { isMtmRouteShortOfPlan } from "@/lib/mtm/calendar-day-summary"
import { canUseMtmRouteView, defaultMtmRouteView, type MtmRouteSurface, type MtmRouteViewMode } from "@/lib/mtm/route-sections"
import { mtmCalendarDayKey } from "@/lib/mtm/calendar-day-tone"
import { mtmDurationParts, summarizeMtmRouteExecution } from "@/lib/mtm/route-point-execution"
import { visitPlaceSummary } from "@/lib/mtm/visit-place-check"
import { VisitPlaceBadge } from "@/components/mtm/visit-place-badge"
import { MtmWord } from "@/components/mtm/button-word"
import { MtmPageTitle } from "@/components/mtm/page-header"

const MtmRouteMap = dynamic(() => import("@/components/mtm/route-map"), { ssr: false })

const statusBadge: Record<string, { className: string }> = {
  DRAFT: { className: "text-amber-700 dark:text-amber-300" },
  PLANNED: { className: "text-foreground/70" },
  IN_PROGRESS: { className: "text-sky-700 dark:text-sky-300" },
  COMPLETED: { className: "text-emerald-700 dark:text-emerald-300" },
  INCOMPLETE: { className: "text-orange-700 dark:text-orange-300" },
  CANCELLED: { className: "text-red-700 dark:text-red-300" },
}


const pointStatusLabelKey: Partial<Record<MtmRoutePoint["status"], "pointStatusPending" | "pointStatusVisited" | "pointStatusSkipped">> = {
  PENDING: "pointStatusPending",
  VISITED: "pointStatusVisited",
  SKIPPED: "pointStatusSkipped",
}

type RouteViewMode = MtmRouteViewMode

interface RouteBuilderPreset {
  date?: string
  agentId?: string
  direction?: MtmRouteAssignmentDirection
  returnView: RouteViewMode
  plannerContext?: MtmRoutePlannerContext
}

type DayPlannerLaunch = {
  date: string
  agentId?: string | null
  direction?: MtmRouteAssignmentDirection | null
  search?: string
  routeId?: string | null
}

type RouteCapabilities = {
  canCreateRoute: boolean
  canPublish: boolean
  canReview: boolean
  canRequestCustomer: boolean
  actorAgentId: string | null
}

const EMPTY_ROUTE_CAPABILITIES: RouteCapabilities = {
  canCreateRoute: false,
  canPublish: false,
  canReview: false,
  canRequestCustomer: false,
  actorAgentId: null,
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

/**
 * «Not visited» is a verdict, so it needs the moment to have passed: the route
 * is closed, or the stop's planned time is behind us. Review of #205: stops
 * planned for later today on a running route already read «Not visited».
 */
function isStopOverdue(point: MtmRoutePoint, routeStatus: MtmRouteRecord["status"], now = Date.now()): boolean {
  if (point.status !== "PENDING") return false
  if (routeStatus === "COMPLETED" || routeStatus === "INCOMPLETE" || routeStatus === "CANCELLED") return true
  if (routeStatus !== "IN_PROGRESS" && routeStatus !== "PLANNED") return false
  const planned = point.plannedTime ? Date.parse(point.plannedTime) : Number.NaN
  return Number.isFinite(planned) && planned < now
}

function routeAssignmentDirection(value: string | null): MtmRouteAssignmentDirection | undefined {
  return value === "DOCTOR" || value === "PHARMACY" || value === "ORGANIZATION" ? value : undefined
}

function routeViewMode(value: string | null): RouteViewMode | null {
  return value === "calendar" || value === "week" || value === "list" || value === "matrix" || value === "approvals" || value === "agent"
    ? value
    : null
}

/**
 * Owner 2026-09-23: «remove the calendar from this section and make a separate
 * Calendar section, opening on the team calendar». Both surfaces are the same
 * workspace — the routes, their planner and their dialogs — so the section
 * only decides which views it offers and which one it opens on.
 */
export function MtmRoutesWorkspace({ surface = "routes" }: { surface?: MtmRouteSurface } = {}) {
  const calendarSurface = surface === "calendar"
  const { data: session } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const t = useTranslations("mtmRoutesPage")
  const tFilters = useTranslations("mtmFilters")
  const statusT = useTranslations("mtmStatus")
  const locale = useLocale()
  const tPlace = useTranslations("mtmPlaceCheck")
  const tf = useTranslations("mtmForms")
  const [routes, setRoutes] = useState<MtmRouteRecord[]>([])
  // The server's count for the same filter. The chip read «Hamısı (200)» —
  // the page size — while 432 routes existed (audit 2026-09-14).
  const [routesTotal, setRoutesTotal] = useState(0)
  // Routes audit 2026-09-26: «son 200 / 482» — the rest were unreachable.
  const [routesPage, setRoutesPage] = useState(1)
  const [routesLoadingMore, setRoutesLoadingMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [builderOpen, setBuilderOpen] = useState(false)
  const [builderPreset, setBuilderPreset] = useState<RouteBuilderPreset | null>(null)
  const [editData, setEditData] = useState<MtmRouteRecord | undefined>(undefined)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteItem, setDeleteItem] = useState<MtmRouteRecord | null>(null)
  const [search, setSearch] = useState("")
  const [activeFilter, setActiveFilter] = useState("all")
  const [sortBy, setSortBy] = useState("date_desc")
  const defaultView = defaultMtmRouteView(surface)
  const [viewMode, setViewMode] = useState<RouteViewMode>(defaultView)
  const [viewPreferenceReady, setViewPreferenceReady] = useState(false)
  const [selectedRoute, setSelectedRoute] = useState<MtmRouteRecord | null>(null)
  const [routeDetailLoading, setRouteDetailLoading] = useState(false)
  const [focusedRouteUnavailable, setFocusedRouteUnavailable] = useState(false)
  const [calendarMonth, setCalendarMonth] = useState<Date | null>(null)
  const [calendarRoutes, setCalendarRoutes] = useState<MtmRouteRecord[]>([])
  const [calendarLoading, setCalendarLoading] = useState(false)
  const [calendarError, setCalendarError] = useState(false)
  const [calendarRefreshVersion, setCalendarRefreshVersion] = useState(0)
  const [approvalRefreshVersion, setApprovalRefreshVersion] = useState(0)
  // Routes audit 2026-09-26, «Согласования»: with nothing pending the tab
  // showed three blocks each saying «nothing» — the first titled «Требует
  // внимания» — and with something pending the tab itself did not say so.
  const [approvalCounts, setApprovalCounts] = useState<{ routeChanges: number; customerRequests: number; customerLocationRequests: number; customerHoursRequests: number } | null>(null)
  const [removalPointId, setRemovalPointId] = useState<string | null>(null)
  const [removalReason, setRemovalReason] = useState("")
  const [requestingRemoval, setRequestingRemoval] = useState(false)
  const [capabilities, setCapabilities] = useState<RouteCapabilities>(EMPTY_ROUTE_CAPABILITIES)
  const [customerRequestOpen, setCustomerRequestOpen] = useState(false)
  const [excelOpen, setExcelOpen] = useState(false)
  const [customerRequestRouteId, setCustomerRequestRouteId] = useState<string | undefined>()
  const [timezone, setTimezone] = useState("Asia/Baku")
  const [workCalendarEnforced, setWorkCalendarEnforced] = useState(false)
  const [workCalendarOverrides, setWorkCalendarOverrides] = useState<WorkCalendarOverride[]>([])
  // Загружены ли исключения на самом деле. Пустой список сам по себе не
  // отличает «у тенанта их нет» от «запрос не вернулся»: полевому агенту этот
  // эндпоинт отказывает по роли всегда.
  const [workCalendarKnown, setWorkCalendarKnown] = useState(false)
  const [plannerContext, setPlannerContext] = useState<MtmRoutePlannerContext>(() => emptyMtmRoutePlannerContext())
  const [plannerContextReady, setPlannerContextReady] = useState(false)
  useEffect(() => { setCalendarMonth(new Date()) }, [])
  const orgId = session?.user?.organizationId
  const requestedRouteId = searchParams.get("routeId")
  const requestedCustomerId = searchParams.get("customerId")
  const requestedContactId = searchParams.get("contactId")
  const requestedPlanningAgentId = searchParams.get("planAgentId")?.trim() || null
  const requestedPlanningDate = searchParams.get("planDate")
  const requestedPlanningDirection = routeAssignmentDirection(searchParams.get("planDirection"))
  const requestedViewMode = routeViewMode(searchParams.get("view"))
  const returnTarget = mtmRouteReturnTarget(searchParams.get("returnTo"))
  const handledCustomerPrefill = useRef("")
  const handledPlanningHandoff = useRef("")
  const selectedRouteRef = useRef<MtmRouteRecord | null>(null)
  const routeDetailRequestRef = useRef<{ id: string; controller: AbortController | null }>({
    id: "",
    controller: null,
  })
  const routeRequestRef = useRef<{ id: number; identity: string; controller: AbortController | null }>({
    id: 0,
    identity: "",
    controller: null,
  })
  const viewerKey = String(session?.user?.id ?? session?.user?.email ?? "")
  // Each section remembers its own view; one key for both opened the
  // calendar's view inside «Маршруты».
  const viewPreferenceKey = orgId && viewerKey
    ? `leaddrive:mtm:${calendarSurface ? "calendar" : "routes"}:view:${String(orgId)}:${viewerKey}`
    : ""
  const plannerContextStorageKey = orgId && viewerKey
    ? mtmRoutePlannerContextStorageKey(String(orgId), viewerKey)
    : ""
  const routeIdentityKey = `${String(orgId ?? "")}:${viewerKey}:${requestedRouteId ?? ""}`

  useEffect(() => {
    selectedRouteRef.current = selectedRoute
  }, [selectedRoute])

  useEffect(() => {
    setPlannerContextReady(false)
    if (!plannerContextStorageKey) {
      setPlannerContext(emptyMtmRoutePlannerContext())
      setPlannerContextReady(true)
      return
    }
    try {
      setPlannerContext(parseMtmRoutePlannerContext(window.sessionStorage.getItem(plannerContextStorageKey)))
    } catch {
      setPlannerContext(emptyMtmRoutePlannerContext())
    } finally {
      setPlannerContextReady(true)
    }
  }, [plannerContextStorageKey])

  useEffect(() => {
    if (!plannerContextReady || !plannerContextStorageKey) return
    try {
      window.sessionStorage.setItem(plannerContextStorageKey, JSON.stringify(plannerContext))
    } catch {
      // The planner remains usable when session storage is blocked; only context continuity is lost.
    }
  }, [plannerContext, plannerContextReady, plannerContextStorageKey])

  useEffect(() => {
    if (!plannerContext.date) return
    const selectedDate = new Date(`${plannerContext.date}T12:00:00`)
    if (Number.isNaN(selectedDate.getTime())) return
    setCalendarMonth((current) => {
      if (current && current.getFullYear() === selectedDate.getFullYear() && current.getMonth() === selectedDate.getMonth()) {
        return current
      }
      return new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1)
    })
  }, [plannerContext.date])

  const updatePlannerContext = useCallback((patch: MtmRoutePlannerContextPatch) => {
    setPlannerContext((current) => {
      const next = mergeMtmRoutePlannerContext(current, patch)
      return mtmRoutePlannerContextsEqual(current, next) ? current : next
    })
  }, [])

  const fetchRoutes = useCallback(async () => {
    routeRequestRef.current.controller?.abort()
    routeDetailRequestRef.current.controller?.abort()
    routeDetailRequestRef.current = { id: "", controller: null }
    const requestId = routeRequestRef.current.id + 1
    const controller = new AbortController()
    routeRequestRef.current = { id: requestId, identity: routeIdentityKey, controller }
    const previousSelectedId = selectedRouteRef.current?.id ?? null
    const isCurrentRequest = () => (
      !controller.signal.aborted
      && routeRequestRef.current.id === requestId
      && routeRequestRef.current.identity === routeIdentityKey
      && routeRequestRef.current.controller === controller
    )

    selectedRouteRef.current = null
    setRoutes([])
    setSelectedRoute(null)
    setRouteDetailLoading(false)
    setEditData(undefined)
    if (!requestedCustomerId) setBuilderOpen(false)
    setDeleteItem(null)
    setDeleteOpen(false)
    setCustomerRequestOpen(false)
    setCustomerRequestRouteId(undefined)
    setExcelOpen(false)
    setRemovalPointId(null)
    setRemovalReason("")
    setFocusedRouteUnavailable(false)
    setCapabilities(EMPTY_ROUTE_CAPABILITIES)
    setLoading(true)

    try {
      const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
      const [res, focusedResponse] = await Promise.all([
        fetch("/api/v1/mtm/routes?limit=200", { headers, signal: controller.signal }),
        requestedRouteId
          ? fetch(`/api/v1/mtm/routes/${encodeURIComponent(requestedRouteId)}`, { headers, signal: controller.signal })
          : Promise.resolve(null),
      ])
      const r = await res.json().catch(() => null)
      if (!isCurrentRequest()) return
      if (!res.ok || !r?.success) {
        setFocusedRouteUnavailable(Boolean(requestedRouteId))
        toast.error(`Failed to load routes: ${r?.error || "Unknown error"}`)
        return
      }

      let nextRoutes: MtmRouteRecord[] = r.data.routes || []
      let focusedUnavailable = false
      if (focusedResponse) {
        const focusedResult = await focusedResponse.json().catch(() => null)
        if (!isCurrentRequest()) return
        if (focusedResponse.ok && focusedResult?.success && focusedResult.data?.id === requestedRouteId) {
          const focusedRoute = focusedResult.data as MtmRouteRecord
          nextRoutes = nextRoutes.some((route) => route.id === focusedRoute.id)
            ? nextRoutes.map((route) => route.id === focusedRoute.id ? focusedRoute : route)
            : [focusedRoute, ...nextRoutes]
        } else {
          focusedUnavailable = true
          nextRoutes = nextRoutes.filter((route) => route.id !== requestedRouteId)
        }
      }

      if (!isCurrentRequest()) return
      const routeToRestore = requestedRouteId ?? previousSelectedId
      const nextSelectedRoute = routeToRestore
        ? nextRoutes.find((route) => route.id === routeToRestore) ?? null
        : null
      setRoutes(nextRoutes)
      setRoutesPage(1)
      setRoutesTotal(Number.isFinite(Number(r.data.total)) ? Number(r.data.total) : nextRoutes.length)
      setCapabilities(r.data.capabilities ?? EMPTY_ROUTE_CAPABILITIES)
      setFocusedRouteUnavailable(focusedUnavailable)
      selectedRouteRef.current = nextSelectedRoute
      setSelectedRoute(nextSelectedRoute)
      if (requestedRouteId && nextSelectedRoute) setViewMode("list")
      return nextRoutes
    } catch (e) {
      if (!isCurrentRequest() || (e as { name?: string })?.name === "AbortError") return
      setFocusedRouteUnavailable(Boolean(requestedRouteId))
      toast.error(`Failed to load routes: ${e instanceof Error ? e.message : "Network error"}`)
    } finally {
      if (isCurrentRequest()) setLoading(false)
    }
  }, [orgId, requestedCustomerId, requestedRouteId, routeIdentityKey])

  async function loadMoreRoutes() {
    const requestId = routeRequestRef.current.id
    const nextPage = routesPage + 1
    setRoutesLoadingMore(true)
    try {
      const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
      const response = await fetch(`/api/v1/mtm/routes?limit=200&page=${nextPage}`, { headers })
      const result = await response.json().catch(() => null)
      // A reload in between started the list over; this page belongs to the old one.
      if (routeRequestRef.current.id !== requestId) return
      if (!response.ok || !result?.success) {
        toast.error(t("loadMoreRoutesFailed"))
        return
      }
      const more = (result.data.routes ?? []) as MtmRouteRecord[]
      setRoutes((current) => {
        const known = new Set(current.map((route) => route.id))
        return [...current, ...more.filter((route) => !known.has(route.id))]
      })
      setRoutesPage(nextPage)
      if (Number.isFinite(Number(result.data.total))) setRoutesTotal(Number(result.data.total))
    } catch {
      if (routeRequestRef.current.id === requestId) toast.error(t("loadMoreRoutesFailed"))
    } finally {
      setRoutesLoadingMore(false)
    }
  }

  useEffect(() => {
    if (!capabilities.canReview) return
    const controller = new AbortController()
    fetch("/api/v1/mtm/routes/needs-attention", { headers: orgId ? { "x-organization-id": String(orgId) } : {}, signal: controller.signal })
      .then((response) => response.json().then((result) => ({ ok: response.ok, result })))
      .then(({ ok, result }) => {
        const categories = result?.data?.categories
        // Unknown is not «nothing to approve»: the queues then load on their own.
        setApprovalCounts(ok && categories ? {
          routeChanges: Number(categories.routeChanges?.count) || 0,
          customerRequests: Number(categories.customerRequests?.count) || 0,
          // «Клиент здесь»: requests to move a customer's pin, sent from the spot.
          customerLocationRequests: Number(categories.customerLocationRequests?.count) || 0,
          customerHoursRequests: Number(categories.customerHoursRequests?.count) || 0,
        } : null)
      })
      .catch((error: unknown) => {
        if ((error as { name?: string })?.name !== "AbortError") setApprovalCounts(null)
      })
    return () => controller.abort()
  }, [approvalRefreshVersion, capabilities.canReview, orgId])

  const refreshRoutes = useCallback(async () => {
    const result = await fetchRoutes()
    setCalendarRefreshVersion((current) => current + 1)
    return result
  }, [fetchRoutes])

  const refreshRouteViews = useCallback(async () => {
    await refreshRoutes()
  }, [refreshRoutes])

  const refreshApprovalViews = useCallback(async () => {
    setApprovalRefreshVersion((current) => current + 1)
    await refreshRouteViews()
  }, [refreshRouteViews])

  useEffect(() => {
    void fetchRoutes()
    return () => {
      routeRequestRef.current.controller?.abort()
      routeDetailRequestRef.current.controller?.abort()
    }
  }, [fetchRoutes])

  useEffect(() => {
    if (loading || !viewPreferenceKey) return

    setViewPreferenceReady(false)
    if (requestedRouteId) {
      // The route opens in its dialog; the calendar stays under it.
      if (!calendarSurface) setViewMode("list")
      setViewPreferenceReady(true)
      return
    }
    if (requestedViewMode) {
      setViewMode(canUseMtmRouteView(requestedViewMode, capabilities.canReview, surface) ? requestedViewMode : defaultView)
      setViewPreferenceReady(true)
      return
    }
    if (requestedCustomerId || requestedContactId || requestedPlanningAgentId) {
      setViewPreferenceReady(true)
      return
    }

    try {
      const savedView = routeViewMode(window.localStorage.getItem(viewPreferenceKey))
      if (savedView && canUseMtmRouteView(savedView, capabilities.canReview, surface) && savedView !== "agent" && savedView !== "matrix") setViewMode(savedView)
      else if (savedView) window.localStorage.removeItem(viewPreferenceKey)
    } catch {
      // Storage can be unavailable in hardened browsers; calendar remains the safe default.
    }
    setViewPreferenceReady(true)
  }, [calendarSurface, capabilities.canReview, defaultView, loading, requestedContactId, requestedCustomerId, requestedPlanningAgentId, requestedRouteId, requestedViewMode, surface, viewPreferenceKey])

  useEffect(() => {
    if (!viewPreferenceReady || !viewPreferenceKey) return
    if (requestedRouteId || requestedViewMode || requestedCustomerId || requestedContactId || requestedPlanningAgentId) return
    try {
      window.localStorage.setItem(viewPreferenceKey, viewMode)
    } catch {
      // The view still works when storage is blocked; only cross-visit memory is lost.
    }
  }, [requestedContactId, requestedCustomerId, requestedPlanningAgentId, requestedRouteId, requestedViewMode, viewMode, viewPreferenceKey, viewPreferenceReady])

  useEffect(() => {
    if (!calendarMonth) return
    const controller = new AbortController()
    const start = localDateKey(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1))
    const endExclusive = localDateKey(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))
    setCalendarLoading(true)
    setCalendarError(false)
    fetchMtmRoutesInRange({ start, endExclusive, orgId: orgId ? String(orgId) : undefined, signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setCalendarRoutes(result)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && (error as { name?: string })?.name !== "AbortError") {
          setCalendarRoutes([])
          setCalendarError(true)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCalendarLoading(false)
      })
    return () => controller.abort()
  }, [calendarMonth, calendarRefreshVersion, orgId])

  useEffect(() => {
    if (!requestedCustomerId || requestedRouteId || !capabilities.canCreateRoute) {
      if (!requestedCustomerId) handledCustomerPrefill.current = ""
      return
    }
    const prefillKey = `${String(orgId ?? "")}:${viewerKey}:${requestedCustomerId}:${requestedContactId ?? ""}`
    if (handledCustomerPrefill.current === prefillKey) return
    handledCustomerPrefill.current = prefillKey
    setEditData(undefined)
    setBuilderPreset({ returnView: "list", plannerContext })
    setBuilderOpen(true)
  }, [capabilities.canCreateRoute, orgId, plannerContext, requestedContactId, requestedCustomerId, requestedRouteId, viewerKey])

  useEffect(() => {
    if (!requestedPlanningAgentId || requestedRouteId || requestedCustomerId || !capabilities.canCreateRoute) {
      if (!requestedPlanningAgentId) handledPlanningHandoff.current = ""
      return
    }
    const prefillKey = `${String(orgId ?? "")}:${viewerKey}:${requestedPlanningAgentId}:${requestedPlanningDate ?? ""}:${requestedPlanningDirection ?? ""}`
    if (handledPlanningHandoff.current === prefillKey) return
    handledPlanningHandoff.current = prefillKey
    const handoffContext = mergeMtmRoutePlannerContext(plannerContext, {
      date: requestedPlanningDate ?? plannerContext.date,
      agentId: requestedPlanningAgentId,
      direction: requestedPlanningDirection ?? plannerContext.direction,
    })
    updatePlannerContext(handoffContext)
    setEditData(undefined)
    setBuilderPreset({
      date: handoffContext.date ?? localDateKey(new Date()),
      agentId: requestedPlanningAgentId,
      direction: handoffContext.direction ?? undefined,
      returnView: "list",
      plannerContext: handoffContext,
    })
    setBuilderOpen(true)
  }, [capabilities.canCreateRoute, orgId, plannerContext, requestedCustomerId, requestedPlanningAgentId, requestedPlanningDate, requestedPlanningDirection, requestedRouteId, updatePlannerContext, viewerKey])

  const clearRoutePrefill = useCallback(() => {
    if (!requestedCustomerId && !requestedContactId && !requestedPlanningAgentId && !requestedPlanningDate && !requestedPlanningDirection) return
    const next = new URLSearchParams(searchParams.toString())
    next.delete("customerId")
    next.delete("contactId")
    next.delete("planAgentId")
    next.delete("planDate")
    next.delete("planDirection")
    const query = next.toString()
    router.replace(query ? `/mtm/routes?${query}` : "/mtm/routes", { scroll: false })
  }, [requestedContactId, requestedCustomerId, requestedPlanningAgentId, requestedPlanningDate, requestedPlanningDirection, router, searchParams])

  useEffect(() => {
    const controller = new AbortController()
    setTimezone("Asia/Baku")
    setWorkCalendarEnforced(false)
    fetch("/api/v1/mtm/settings", {
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      signal: controller.signal,
    })
      .then((response) => response.json())
      .then((result) => {
        if (controller.signal.aborted || !result.success) return
        if (typeof result.data?.timezone === "string") setTimezone(result.data.timezone)
        setWorkCalendarEnforced(result.data?.enforceWorkCalendarForRoutes === true)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [orgId])

  // Overrides for the visible grid. Shading degrades to nothing on failure:
  // the endpoint sits behind the Workforce HRM module, and a tenant without it
  // must still get a working calendar rather than a 403 turned into a blank
  // screen. Empty overrides simply mean "weekends only".
  useEffect(() => {
    if (!orgId || !workCalendarEnforced || !calendarMonth) {
      setWorkCalendarOverrides([])
      setWorkCalendarKnown(false)
      return
    }
    // Сбрасываем на каждый месяц: иначе прежние данные секунду выдаются за
    // данные нового месяца, и та же суббота успевает мигнуть выходным.
    setWorkCalendarKnown(false)
    const controller = new AbortController()
    const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1)
    const start = new Date(first)
    start.setDate(start.getDate() - 7)
    const endExclusive = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1)
    endExclusive.setDate(endExclusive.getDate() + 7)
    const key = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
    fetch(`/api/v1/mtm/work-calendar?start=${key(start)}&endExclusive=${key(endExclusive)}`, {
      headers: { "x-organization-id": String(orgId) },
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((result) => {
        if (controller.signal.aborted) return
        const ok = result?.success === true && Array.isArray(result.data?.days)
        setWorkCalendarOverrides(ok ? result.data.days : [])
        // Только успех делает пустой список утверждением. Отказ по роли и
        // сетевая ошибка оставляют «не знаю».
        setWorkCalendarKnown(ok)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [orgId, calendarMonth, workCalendarEnforced])

  useEffect(() => {
    if (!requestedRouteId || routes.length === 0) return
    const route = routes.find((item) => item.id === requestedRouteId)
    if (!route) return
    updatePlannerContext({
      date: route.date.slice(0, 10),
      agentId: route.agentId ?? plannerContext.agentId,
    })
    setSelectedRoute(route)
    setViewMode("list")
  }, [plannerContext.agentId, requestedRouteId, routes, updatePlannerContext])

  const selectedRouteId = selectedRoute?.id
  useEffect(() => {
    if (!selectedRouteId) return
    const refreshed = routes.find((route) => route.id === selectedRouteId)
    if (refreshed) {
      setSelectedRoute((current) => current?.id === selectedRouteId ? refreshed : current)
    }
  }, [routes, selectedRouteId])

  const todayKey = mtmCalendarDayKey(new Date())
  // «Повторить маршрут» (Zeytun 2026-11-13): the route open in the details.
  const [repeatOpen, setRepeatOpen] = useState(false)
  const approvalTotal = approvalCounts ? approvalCounts.routeChanges + approvalCounts.customerRequests + approvalCounts.customerLocationRequests + approvalCounts.customerHoursRequests : 0
  const filtered = routes.filter(r => {
    if (activeFilter !== "all" && r.status !== activeFilter) return false
    if (search) {
      const s = search.toLowerCase()
      if (!r.agent?.name?.toLowerCase().includes(s) && !r.name?.toLowerCase().includes(s)) return false
    }
    return true
  }).sort((a, b) => {
    switch (sortBy) {
      case "date_desc": return new Date(b.date).getTime() - new Date(a.date).getTime()
      case "date_asc": return new Date(a.date).getTime() - new Date(b.date).getTime()
      case "status": return (a.status || "").localeCompare(b.status || "")
      default: return 0
    }
  })

  const statusCounts: Record<string, number> = {}
  for (const r of routes) statusCounts[r.status] = (statusCounts[r.status] || 0) + 1

  async function confirmDelete() {
    if (!deleteItem) return
    const res = await fetch(`/api/v1/mtm/routes/${deleteItem.id}`, { method: "DELETE", headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string> })
    if (!res.ok) throw new Error((await res.json()).error || "Failed to delete")
    void refreshRoutes()
    if (selectedRoute?.id === deleteItem.id) setSelectedRoute(null)
  }

  async function publishRoute(route: MtmRouteRecord) {
    const res = await fetch(`/api/v1/mtm/routes/${route.id}/publish`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(orgId ? { "x-organization-id": String(orgId) } : {}),
      },
      body: JSON.stringify({ expectedVersion: route.version }),
    })
    const result = await res.json()
    if (!res.ok) {
      toast.error(result.code === "ROUTE_VERSION_CONFLICT"
        ? t("versionConflict")
        : result.error || t("publishFailed"))
      return
    }
    toast.success(t("publishSuccess"))
    await refreshRoutes()
    setSelectedRoute((current) => current?.id === route.id ? {
      ...current,
      status: "PLANNED",
      version: result.data?.version ?? current.version,
      publishedVersion: result.data?.publishedVersion ?? current.publishedVersion,
    } : current)
  }

  async function requestStopRemoval(routeId: string, routePointId: string) {
    if (removalReason.trim().length < 3) return
    setRequestingRemoval(true)
    try {
      const response = await fetch(`/api/v1/mtm/routes/${routeId}/change-requests`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
        body: JSON.stringify({ changeType: "REMOVE_STOP", routePointId, reason: removalReason.trim() }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || t("requestFailed"))
      toast.success(t("requestSubmitted"))
      setRemovalPointId(null)
      setRemovalReason("")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("requestFailed"))
    } finally {
      setRequestingRemoval(false)
    }
  }

  function closeRouteBuilder() {
    setBuilderOpen(false)
    setEditData(undefined)
    setBuilderPreset(null)
    clearRoutePrefill()
  }

  function closeRouteDetails() {
    routeDetailRequestRef.current.controller?.abort()
    routeDetailRequestRef.current = { id: "", controller: null }
    setRouteDetailLoading(false)
    setSelectedRoute(null)
    setRemovalPointId(null)
    setRemovalReason("")
  }

  function openNewRoute(preset: Omit<RouteBuilderPreset, "returnView"> & { returnView?: RouteViewMode } = {}) {
    if (!capabilities.canCreateRoute) {
      toast.error(t("selfPlanningDisabled"))
      return
    }
    closeRouteDetails()
    setEditData(undefined)
    const nextPlannerContext = preset.plannerContext ?? mergeMtmRoutePlannerContext(plannerContext, {
      date: preset.date ?? plannerContext.date,
      agentId: preset.agentId ?? plannerContext.agentId ?? (capabilities.canReview ? null : capabilities.actorAgentId),
      direction: preset.direction ?? plannerContext.direction,
    })
    updatePlannerContext(nextPlannerContext)
    setBuilderPreset({
      date: preset.date ?? nextPlannerContext.date ?? undefined,
      agentId: preset.agentId ?? nextPlannerContext.agentId ?? (capabilities.canReview ? undefined : capabilities.actorAgentId ?? undefined),
      direction: preset.direction ?? nextPlannerContext.direction ?? undefined,
      returnView: preset.returnView ?? viewMode,
      plannerContext: nextPlannerContext,
    })
    setBuilderOpen(true)
  }

  /**
   * A new route is planned on its own page, on a map (/mtm/routes/plan; owner,
   * 2026-10-15). It opens on the day and the employee the screen is on; an
   * existing route is still changed in the builder.
   */
  function openPlanner(preset: { date?: string | null; agentId?: string | null } = {}) {
    if (!capabilities.canCreateRoute) {
      toast.error(t("selfPlanningDisabled"))
      return
    }
    const params = new URLSearchParams()
    const date = preset.date ?? plannerContext.date
    const agentId = preset.agentId ?? plannerContext.agentId ?? (capabilities.canReview ? null : capabilities.actorAgentId)
    if (date) params.set("date", date)
    if (agentId) params.set("agentId", agentId)
    const query = params.toString()
    router.push(query ? `/mtm/routes/plan?${query}` : "/mtm/routes/plan")
  }

  function openRouteEditor(route: MtmRouteRecord) {
    closeRouteDetails()
    const nextPlannerContext = mergeMtmRoutePlannerContext(plannerContext, {
      date: route.date.slice(0, 10),
      agentId: route.agentId ?? plannerContext.agentId,
    })
    updatePlannerContext(nextPlannerContext)
    setEditData(route)
    setBuilderPreset({ returnView: viewMode, plannerContext: nextPlannerContext })
    setBuilderOpen(true)
  }

  async function hydrateRouteDetail(route: MtmRouteRecord) {
    routeDetailRequestRef.current.controller?.abort()
    const controller = new AbortController()
    routeDetailRequestRef.current = { id: route.id, controller }
    setRouteDetailLoading(true)

    try {
      const response = await fetch(`/api/v1/mtm/routes/${encodeURIComponent(route.id)}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {},
        signal: controller.signal,
      })
      const result = await response.json().catch(() => null)
      if (
        controller.signal.aborted
        || routeDetailRequestRef.current.controller !== controller
        || !response.ok
        || !result?.success
        || result.data?.id !== route.id
      ) return

      const detail = result.data as MtmRouteRecord
      setRoutes((current) => current.map((item) => item.id === detail.id ? detail : item))
      setSelectedRoute((current) => current?.id === detail.id ? detail : current)
    } catch (error) {
      if ((error as { name?: string })?.name !== "AbortError") {
        // Keep the already-scoped list projection visible when the optional
        // detail enrichment fails. Opening a route must not depend on a map.
      }
    } finally {
      if (routeDetailRequestRef.current.controller === controller) setRouteDetailLoading(false)
    }
  }

  function openRouteDetails(route: MtmRouteRecord) {
    updatePlannerContext({
      date: route.date.slice(0, 10),
      agentId: route.agentId ?? plannerContext.agentId,
    })
    setSelectedRoute(route)
    void hydrateRouteDetail(route)
  }

  async function openDayPlannerFromMatrix(input: DayPlannerLaunch) {
    const nextPlannerContext = mergeMtmRoutePlannerContext(plannerContext, {
      date: input.date,
      agentId: input.agentId ?? plannerContext.agentId,
      direction: input.direction ?? plannerContext.direction,
      search: input.search ?? plannerContext.search,
    })
    updatePlannerContext(nextPlannerContext)

    if (!input.routeId) {
      openNewRoute({
        date: nextPlannerContext.date ?? input.date,
        agentId: nextPlannerContext.agentId ?? undefined,
        direction: nextPlannerContext.direction ?? undefined,
        returnView: "matrix",
        plannerContext: nextPlannerContext,
      })
      return
    }

    try {
      const response = await fetch(`/api/v1/mtm/routes/${encodeURIComponent(input.routeId)}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {},
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || !result?.success || !result.data) throw new Error("MTM_ROUTE_LOAD_FAILED")
      closeRouteDetails()
      setEditData(result.data as MtmRouteRecord)
      setBuilderPreset({ returnView: "matrix", plannerContext: nextPlannerContext })
      setBuilderOpen(true)
    } catch {
      toast.error(t("matrixLoadFailed"))
    }
  }

  const routeMetrics = useMemo(() => {
    if (!selectedRoute) return null
    const completion = selectedRoute.totalPoints > 0 ? Math.round((selectedRoute.visitedPoints / selectedRoute.totalPoints) * 100) : 0
    const duration = selectedRoute.startedAt && selectedRoute.completedAt
      ? Math.round((new Date(selectedRoute.completedAt).getTime() - new Date(selectedRoute.startedAt).getTime()) / 60000) : null
    return { completion, duration }
  }, [selectedRoute])
  const selectedRoutePoints = selectedRoute?.points ?? []
  const selectedRouteExecution = useMemo(
    () => summarizeMtmRouteExecution(selectedRoute?.points ?? []),
    [selectedRoute],
  )
  const tenantTime = (value: string | null | undefined) =>
    value ? formatTime(new Date(value), locale, { hour: "2-digit", minute: "2-digit", timeZone: timezone }) : ""
  const durationLabel = (minutes: number) => {
    const parts = mtmDurationParts(minutes)
    return parts.hours > 0
      ? t("stopFact.durationHoursMinutes", parts)
      : t("stopFact.durationMinutes", { minutes: parts.minutes })
  }
  // Published and started routes open the builder's published-edit mode for
  // managers, supervisors and admins; the server re-checks scope and locks
  // stops with field history (PUT /api/v1/mtm/routes/[id]).
  const canEditRoute = (route: MtmRouteRecord) => route.historicalAccessOnly !== true && (
    route.status === "DRAFT"
      ? capabilities.canReview || (capabilities.canCreateRoute && route.agentId === capabilities.actorAgentId)
      : (route.status === "PLANNED" || route.status === "IN_PROGRESS") && capabilities.canReview
  )
  const preferredPlanningAgentId = !capabilities.canReview && capabilities.actorAgentId
    ? capabilities.actorAgentId
    : selectedRoute?.agentId
    ?? routes.find((route) => route.status === "IN_PROGRESS")?.agentId
    ?? routes[0]?.agentId
    ?? null
  const primaryCalendarLabel = t(capabilities.canReview ? "viewTeamCalendar" : "viewMyCalendar")
  const showApprovalsTab = !calendarSurface && capabilities.canReview && (approvalTotal > 0 || viewMode === "approvals")
  const sideViewOpen = viewMode === "agent" || viewMode === "matrix"
  // One view and nothing else to switch to: no switch.
  const tabCount = (calendarSurface ? 1 + (capabilities.canReview ? 1 : 0) : 1 + (showApprovalsTab ? 1 : 0)) + (sideViewOpen ? 1 : 0)
  const showViewTabs = tabCount > 1
  const sectionPath = calendarSurface ? "/mtm/calendar" : "/mtm/routes"
  /** An employee over a period, from a name in the team week. */
  const openAgentPeriod = (agentId: string) => router.replace(`${sectionPath}?view=agent&agentId=${encodeURIComponent(agentId)}`, { scroll: false })
  const closeSideView = () => {
    router.replace(sectionPath, { scroll: false })
    setViewMode(calendarSurface && capabilities.canReview && viewMode === "agent" ? "week" : defaultView)
  }

  if (loading) return (
    <div className="space-y-3" aria-busy="true">
      <div className="flex animate-pulse flex-col gap-3 border-b border-border pb-3 motion-reduce:animate-none xl:flex-row xl:items-center">
        <div className="flex-1 space-y-2"><div className="h-5 w-28 rounded bg-muted" /><div className="h-4 w-72 max-w-full rounded bg-muted" /></div>
        <div className="flex gap-2"><div className="h-11 w-32 rounded-xl bg-muted" /><div className="h-11 w-32 rounded-xl bg-muted" /><div className="h-11 w-40 rounded-xl bg-muted" /></div>
      </div>
      <div className="h-[34rem] animate-pulse rounded-xl border border-border bg-muted/50 motion-reduce:animate-none" />
    </div>
  )

  return (
    <div className="space-y-3">
      {/* Prod 2026-09-26 at 1568 px: with six view tabs in one row next to the
          heading, the row wrapped and its second line lay over the heading.
          The heading keeps its own line; the tabs and actions take the next. */}
      <header data-testid="mtm-route-header" className="flex flex-col gap-3 border-b border-border pb-3">
        {/* One header for the module (owner, 2026-10-31): the large title, the
            quiet «Kömək» with its word on the right — not an orange icon and a
            round «?». */}
        <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
          <MtmPageTitle title={t(calendarSurface ? "calendarTitle" : "title")} />
          {/*
            Audit W-05 / task C5. Measured on the owner's screen at 1470x675:
            the first row of data began at y=312, so 46 % of the window was
            spent before anything to work with. Part of that was this line,
            and it was the fourth place saying the same thing — the module tab
            strip already highlights "Marşrutlar", the heading repeats it, and
            the help article behind this button explains the page properly.
            The Definition of Done puts the explanation behind "?", which is
            where it now lives.
          */}
          <HelpButton slug="mtm-routes" variant="quiet" className="shrink-0" />
        </div>
        <div data-testid="mtm-route-toolbar" className="flex w-full min-w-0 flex-col gap-2 md:flex-row md:items-center">
          {/* Owner 2026-09-25: «if I as the architect can't make sense of it, an
              ordinary user won't». Four views hid behind a dropdown next to two
              visible ones; every view is now its own tab in one row, and the
              Excel exchange is a button with words, not a menu item. */}
          <nav data-testid="mtm-route-view-switcher" className="flex min-w-0 flex-1 flex-wrap items-center gap-2" aria-label={t("primaryViews")}>
            {showViewTabs ? (
            <div data-testid="mtm-route-view-tabs" className="flex min-w-0 flex-wrap gap-1 border-b border-border" role="group" aria-label={t("primaryViews")}>
              {calendarSurface ? <Hint text={t("hint.viewCalendar")}><Button data-testid="mtm-routes-view-calendar" aria-pressed={viewMode === "calendar"} variant="ghost" size="sm" className={viewTabClass(viewMode === "calendar")} onClick={() => setViewMode("calendar")}><CalendarDays className="mr-1 h-4 w-4" />{primaryCalendarLabel}</Button></Hint> : null}
              {calendarSurface && capabilities.canReview ? <Hint text={t("hint.viewWeek")}><Button data-testid="mtm-routes-view-week" aria-pressed={viewMode === "week"} variant="ghost" size="sm" className={viewTabClass(viewMode === "week")} onClick={() => setViewMode("week")}><Columns3 className="mr-1 h-4 w-4" />{t("viewWeek")}</Button></Hint> : null}
              {!calendarSurface ? <Hint text={t("hint.viewList")}><Button data-testid="mtm-routes-view-list" aria-pressed={viewMode === "list"} variant="ghost" size="sm" className={viewTabClass(viewMode === "list")} onClick={() => setViewMode("list")}><List className="mr-1 h-4 w-4" />{t(capabilities.canReview ? "viewList" : "viewMyRoutes")}</Button></Hint> : null}
              {/* Shown only when something waits, or while it is open: an empty
                  tab was one more place to look for nothing. */}
              {showApprovalsTab ? <Hint text={t("hint.viewApprovals")}><Button data-testid="mtm-routes-view-approvals" aria-pressed={viewMode === "approvals"} variant="ghost" size="sm" className={viewTabClass(viewMode === "approvals")} onClick={() => setViewMode("approvals")}><ClipboardCheck className="mr-1 h-4 w-4" />{t("viewApprovals")}{approvalTotal > 0 ? <span data-testid="mtm-routes-approvals-count" className="ml-1.5 min-w-5 rounded-full border border-zinc-300 px-1.5 text-center text-xs font-semibold leading-5 text-foreground dark:border-zinc-600">{approvalTotal}</span> : null}</Button></Hint> : null}
              {/* A view without a tab, opened by a name or a link: lit while it is open, with a way back. */}
              {viewMode === "agent" || viewMode === "matrix" ? (
                <span data-testid="mtm-routes-side-view" className="-mb-px inline-flex min-h-10 items-center gap-1 border-b-2 border-primary px-3 text-sm font-semibold text-foreground">
                  {viewMode === "agent" ? <UserRound className="h-4 w-4" aria-hidden="true" /> : <TableProperties className="h-4 w-4" aria-hidden="true" />}
                  {t(viewMode === "agent" ? "viewAgentPeriod" : "viewMatrix")}
                  <Hint text={t("hint.closeSideView")}><button type="button" data-testid="mtm-routes-side-view-close" aria-label={t("closeSideView")} onClick={closeSideView} className="ml-1 flex h-6 w-6 items-center justify-center rounded-full hover:bg-muted"><X className="h-3.5 w-3.5" aria-hidden="true" /></button></Hint>
                </span>
              ) : null}
            </div>
            ) : null}
          </nav>
          <div className="flex shrink-0 items-center justify-end gap-2">
            {/* Zeytun 2026-11-13: «общий календарь… не нашёл — либо кнопку, либо в
                маршруте посмотреть весь календарь». The sidebar has it; the
                routes page now opens it with a button that says so. */}
            {!calendarSurface ? <Hint text={t("hint.openCalendar")}><Button data-testid="mtm-routes-open-calendar" asChild variant="outline" className="min-h-11 whitespace-nowrap px-3 lg:min-h-10"><Link href="/mtm/calendar"><CalendarDays className="mr-1 h-4 w-4" />{t("openCalendar")}</Link></Button></Hint> : null}
            {returnTarget ? <Hint text={t("hint.returnBack")}><Button asChild variant="outline" className="min-h-11 whitespace-nowrap px-3 lg:min-h-10"><Link href={returnTarget.href}><ArrowLeft className="mr-1 h-4 w-4" />{t(returnTarget.label)}</Link></Button></Hint> : null}
            {capabilities.canReview ? <Hint text={t("hint.excel")}><Button data-testid="mtm-routes-excel-exchange" variant="outline" className="min-h-11 whitespace-nowrap px-3 lg:min-h-10" onClick={() => setExcelOpen(true)}><FileSpreadsheet className="mr-1 h-4 w-4" />{t("excelExchange")}</Button></Hint> : null}
            <Hint wrap text={capabilities.canCreateRoute ? t("hint.addRoute") : t("selfPlanningDisabled")}><Button data-testid="mtm-route-builder-open" className="min-h-11 flex-1 whitespace-nowrap px-4 sm:flex-none lg:min-h-10" onClick={() => openPlanner()} disabled={!capabilities.canCreateRoute}><Plus className="mr-1 h-4 w-4" /> {t("add")}</Button></Hint>
          </div>
        </div>
      </header>

      <MtmRoutesAwaitingPublish
        routes={routes}
        todayKey={todayKey}
        canPublish={capabilities.canPublish}
        onOpen={(route) => setSelectedRoute(route)}
        onPublish={publishRoute}
      />

      {!capabilities.canCreateRoute ? (
        <p data-testid="mtm-route-self-planning-disabled" role="status" className="rounded-lg border border-l-4 border-border border-l-amber-500 bg-card text-foreground dark:border-l-amber-500 px-3 py-2 text-sm">
          {t("selfPlanningDisabled")}
        </p>
      ) : null}

      {focusedRouteUnavailable && requestedRouteId ? (
        <div role="status" className="border border-l-4 border-border border-l-amber-500 bg-card text-foreground dark:border-l-amber-500 px-4 py-3 text-sm">
          {t("focusedUnavailable")}
        </div>
      ) : null}

      <Dialog
        open={builderOpen}
        onOpenChange={(open) => { if (!open) closeRouteBuilder() }}
        widthClassName="max-w-6xl"
        maxHeightClassName="max-h-dvh min-[900px]:max-h-[min(52rem,calc(100dvh-2rem))]"
        hideClose
        mobileFullscreen
        mobileFullscreenBreakpoint="tablet"
      >
        <DialogTitle className="sr-only">{editData ? t("builderEditTitle") : t("builderNewTitle")}</DialogTitle>
        <div data-testid="mtm-route-builder-dialog" className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <MtmRouteBuilder
            open={builderOpen}
            initialData={editData}
            initialDate={editData ? undefined : builderPreset?.date}
            initialAgentId={editData ? undefined : builderPreset?.agentId}
            initialDirection={editData ? undefined : builderPreset?.direction}
            initialPlannerContext={builderPreset?.plannerContext}
            initialCustomerId={editData ? null : requestedCustomerId}
            initialContactId={editData ? null : requestedContactId}
            orgId={orgId ? String(orgId) : undefined}
            viewerKey={viewerKey || undefined}
            timezone={timezone}
            canPublish={capabilities.canPublish}
            canManageAssignments={capabilities.canReview}
            canRequestCustomer={capabilities.canRequestCustomer}
            onClose={closeRouteBuilder}
            onSaved={async () => {
              const returnView = builderPreset?.returnView ?? viewMode
              await refreshRoutes()
              setBuilderPreset(null)
              setViewMode(returnView)
            }}
            onPlannerContextChange={updatePlannerContext}
            onOpenExisting={(routeId) => {
              const route = routes.find((item) => item.id === routeId)
              closeRouteBuilder()
              if (route) openRouteDetails(route)
              setViewMode("list")
            }}
            onRequestCustomer={(routeId) => {
              setCustomerRequestRouteId(routeId)
              setCustomerRequestOpen(true)
            }}
          />
        </div>
      </Dialog>

      <MtmCustomerCreateRequestPanel
        open={customerRequestOpen}
        routeId={customerRequestRouteId}
        orgId={orgId ? String(orgId) : undefined}
        onClose={() => setCustomerRequestOpen(false)}
        onRouteChanged={refreshRouteViews}
      />

      <MtmRouteRepeatDialog
        open={repeatOpen && selectedRoute !== null}
        source={selectedRoute ? {
          date: String(selectedRoute.date),
          name: selectedRoute.name ?? null,
          agentId: selectedRoute.agentId ?? null,
          assignments: (selectedRoute.assignments ?? []).map((assignment: MtmRouteAssignment) => ({ agentId: assignment.agentId, role: assignment.role })),
          points: selectedRoutePoints.flatMap((point: MtmRoutePoint) => (point.customerId ?? point.customer?.id) ? [{
            customerId: (point.customerId ?? point.customer?.id) as string,
            contactId: point.contactId ?? null,
            orderIndex: point.orderIndex,
            plannedTime: point.plannedTime ? String(point.plannedTime) : null,
          }] : []),
        } : null}
        today={todayKey}
        publish={capabilities.canPublish && selectedRoute?.status !== "DRAFT"}
        orgId={orgId ? String(orgId) : undefined}
        onClose={() => setRepeatOpen(false)}
        onCreated={refreshRouteViews}
      />

      <MtmExcelExchangePanel
        open={excelOpen}
        orgId={orgId ? String(orgId) : undefined}
        onClose={() => setExcelOpen(false)}
        onApplied={refreshRouteViews}
      />

      {/* Route details stay in the current context instead of opening above the list. */}
      <Dialog
        open={selectedRoute !== null}
        onOpenChange={(open) => { if (!open) closeRouteDetails() }}
        widthClassName="max-w-5xl"
        maxHeightClassName="max-h-[calc(100dvh-2rem)]"
        hideClose
      >
        {selectedRoute ? (
          <>
            <DialogTitle className="sr-only">{t("viewRoute")}</DialogTitle>
            <section data-testid="mtm-route-detail-dialog" className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-card px-4 py-3 outline-none sm:px-6" aria-busy={routeDetailLoading}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">{selectedRoute.name || selectedRoute.agent?.name} — {formatDate(new Date(selectedRoute.date), locale)}</h3>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Users className="h-3.5 w-3.5" />
                <span>{t("assignedAgents")}:</span>
                <span>{selectedRoute.assignments?.map((assignment: MtmRouteAssignment) => assignment.agent?.name).filter(Boolean).join(", ") || selectedRoute.agent?.name}</span>
              </div>
            </div>
            <Hint text={t("hint.requestCustomer")}>
              <div className="flex flex-wrap items-center gap-1">
                {capabilities.canRequestCustomer && selectedRoute.historicalAccessOnly !== true ? <Button size="sm" variant="outline" onClick={() => { setCustomerRequestRouteId(selectedRoute.id); setCustomerRequestOpen(true) }}>
                  <User className="mr-1 h-4 w-4" />{t("requestNewCustomer")}
                </Button> : null}
                {capabilities.canCreateRoute && selectedRoute.historicalAccessOnly !== true && selectedRoute.agentId && selectedRoutePoints.length > 0 ? (
                  <Hint text={t("hint.repeat")}><Button data-testid="mtm-route-repeat" size="sm" variant="outline" onClick={() => setRepeatOpen(true)}><Repeat className="mr-1 h-4 w-4" />{t("repeatButton")}</Button></Hint>
                ) : null}
                {canEditRoute(selectedRoute) ? (
                  <>
                    <Hint text={t("hint.edit")}><Button data-testid="mtm-route-edit" size="sm" variant="outline" onClick={() => openRouteEditor(selectedRoute)}><Pencil className="mr-1 h-4 w-4" />{t("edit")}</Button></Hint>
                    {selectedRoute.status === "DRAFT" && capabilities.canPublish ? <Hint text={t("hint.publish")}><Button data-testid="mtm-route-publish" size="sm" onClick={() => publishRoute(selectedRoute)}><Send className="mr-1 h-4 w-4" />{t("publishRoute")}</Button></Hint> : null}
                  </>
                ) : null}
                <Hint text={t("hint.close")}><Button variant="ghost" size="sm" className="min-h-11 gap-1.5" onClick={closeRouteDetails} aria-label={t("closeRouteDetails")}><X className="h-4 w-4" /><MtmWord word="close" /></Button></Hint>
              </div>
            </Hint>
          </div>
          <div className="grid grid-cols-2 divide-x divide-y divide-border border-y border-border sm:grid-cols-5 sm:divide-y-0">
            <div className="p-3 text-center"><CheckCircle2 className="mx-auto mb-1 h-4 w-4 text-green-500" /><div className="text-lg font-bold">{selectedRoute.visitedPoints}/{selectedRoute.totalPoints}</div><div className="text-xs text-muted-foreground"><HintValue text={t("hint.completed")}>{t("completed")}</HintValue></div></div>
            <div className="p-3 text-center"><Navigation className="mx-auto mb-1 h-4 w-4 text-blue-500" /><div className="text-lg font-bold">{routeMetrics?.completion ?? 0}%</div><div className="text-xs text-muted-foreground"><HintValue text={t("hint.execution")}>{t("execution")}</HintValue></div></div>
            <div className="p-3 text-center"><Clock className="mx-auto mb-1 h-4 w-4 text-amber-500" /><div className="text-lg font-bold">{routeMetrics?.duration ? durationLabel(routeMetrics.duration) : "—"}</div><div className="text-xs text-muted-foreground"><HintValue text={t("hint.duration")}>{t("duration")}</HintValue></div></div>
            <div className="p-3 text-center"><MapPin className="mx-auto mb-1 h-4 w-4 text-fuchsia-500" /><div className="text-lg font-bold">{selectedRoute.totalPoints}</div><div className="text-xs text-muted-foreground"><HintValue text={t("hint.points")}>{t("points")}</HintValue></div></div>
            <div className="p-3 text-center"><Route className="mx-auto mb-1 h-4 w-4 text-cyan-600" /><div className="text-lg font-bold">{selectedRoute.distanceKm ? `${selectedRoute.distanceKm} km` : "—"}</div><div className="text-xs text-muted-foreground"><HintValue text={t("hint.distance")}>{t("distance")}</HintValue></div></div>
          </div>
          {selectedRoutePoints.length > 0 && (
            <div className="rounded-lg border border-border overflow-hidden" style={{ height: 360 }}><MtmRouteMap points={selectedRoutePoints} timezone={timezone} /></div>
          )}
          <MtmRouteTravelPanel
            route={selectedRoute}
            canCalculate={selectedRoute.status === "DRAFT" && canEditRoute(selectedRoute)}
            locale={locale}
            orgId={orgId ? String(orgId) : undefined}
          />
          {selectedRoutePoints.length > 0 && (
            <div className="space-y-1">
              {[...selectedRoutePoints].sort((a: MtmRoutePoint, b: MtmRoutePoint) => a.orderIndex - b.orderIndex).map((p: MtmRoutePoint, i: number) => {
                // Plan versus fact (audit 2026-09-14): the row used to show one
                // time — the check-out — and nothing about lateness, order,
                // zone or what was collected.
                const fact = selectedRouteExecution.points.find((item) => item.pointId === p.id)
                const visit = fact?.visit ?? null
                // The rule of the visit review (visitPlaceSummary): the detail
                // payload already resolved the customer's radius or the
                // organization default into geofenceRadiusMeters.
                // A co-participant outside the reader's scope comes with its
                // coordinates withheld: that is not "no GPS", so no verdict.
                const place = visit && !visit.locationHidden ? visitPlaceSummary({
                  ...visit,
                  customer: { latitude: p.customer?.latitude, longitude: p.customer?.longitude, geofenceRadius: p.geofenceRadiusMeters ?? p.customer?.geofenceRadius },
                }) : null
                return (
                <div key={p.id} data-testid="mtm-route-detail-stop" className="border-b border-border py-2 text-xs last:border-b-0">
                  <div className="flex items-center gap-2">
                  <span className={`w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${p.status === "VISITED" ? "text-emerald-700 dark:text-emerald-300" : p.status === "SKIPPED" ? "text-red-700 dark:text-red-300" : "bg-muted text-muted-foreground"}`}>{i + 1}</span>
                  <span className="min-w-0 flex-1 font-medium">
                    {visit ? (
                      <Hint text={t("hint.openVisit")}><Link className="hover:underline" href={`/mtm/visits?visitId=${encodeURIComponent(visit.id)}`}>{p.customer?.name || "—"}</Link></Hint>
                    ) : (p.customer?.name || "—")}
                  </span>
                  <span className={`rounded px-1.5 py-0.5 text-xs ${p.status === "VISITED" ? "text-emerald-700 dark:text-emerald-300" : p.status === "SKIPPED" ? "text-red-700 dark:text-red-300" : "text-muted-foreground"}`}>{t(pointStatusLabelKey[p.status] ?? "pointStatusUnknown")}</span>
                  {p.changeRequests?.some((request) => request.changeType === "REMOVE_STOP") ? (
                    <HintValue className="px-1.5 py-0.5 text-xs text-amber-700 dark:text-amber-300" text={t("hint.removalPending")}>{t("removalPending")}</HintValue>
                  ) : null}
                  {selectedRoute.historicalAccessOnly !== true && (selectedRoute.status === "PLANNED" || selectedRoute.status === "IN_PROGRESS") && p.status !== "VISITED" && !p.changeRequests?.some((request) => request.changeType === "REMOVE_STOP") ? (
                    <Hint text={t("hint.requestRemoval")}><Button variant="ghost" size="sm" onClick={() => { setRemovalPointId(p.id); setRemovalReason("") }}>{t("requestRemoval")}</Button></Hint>
                  ) : null}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 text-muted-foreground">
                    <span>{p.plannedTime ? t("stopFact.planned", { time: tenantTime(p.plannedTime) }) : t("stopFact.notPlanned")}</span>
                    {fact?.checkInAt && visit ? (
                      <span className="font-medium text-foreground">
                        {fact.checkOutAt
                          ? t("stopFact.fact", { from: tenantTime(fact.checkInAt), to: tenantTime(fact.checkOutAt) })
                          : t("stopFact.factOpen", { from: tenantTime(fact.checkInAt) })}
                        {fact.durationMinutes !== null ? ` · ${durationLabel(fact.durationMinutes)}` : ""}
                      </span>
                    ) : p.visitedAt ? (
                      <span>{t("stopFact.closedAt", { time: tenantTime(p.visitedAt) })}</span>
                    ) : isStopOverdue(p, selectedRoute.status) ? (
                      <span>{t("stopFact.notVisited")}</span>
                    ) : null}
                    {fact?.timing === "LATE" && fact.delayMinutes !== null ? (
                      <HintValue className="rounded px-1.5 py-0.5 text-xs font-medium text-red-700 dark:text-red-300" text={t("hint.late")}>{t("stopFact.late", { delay: durationLabel(fact.delayMinutes) })}</HintValue>
                    ) : fact?.timing === "EARLY" && fact.delayMinutes !== null ? (
                      <HintValue className="rounded px-1.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300" text={t("hint.early")}>{t("stopFact.early", { delay: durationLabel(Math.abs(fact.delayMinutes)) })}</HintValue>
                    ) : fact?.timing === "ON_TIME" ? (
                      <HintValue className="rounded px-1.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300" text={t("hint.onTime")}>{t("stopFact.onTime")}</HintValue>
                    ) : null}
                    {fact?.outOfOrder && fact.actualSequence !== null ? (
                      <HintValue className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300" text={t("hint.outOfOrder")}><ArrowDownUp className="h-3 w-3" />{t("stopFact.outOfOrder", { actual: fact.actualSequence })}</HintValue>
                    ) : null}
                    {visit?.locationHidden ? (
                      <span data-place-verdict="location_hidden" className="text-xs text-muted-foreground">{tPlace("locationHidden")}</span>
                    ) : place ? <VisitPlaceBadge place={place} size="xs" /> : null}
                    {visit?.photoCount ? (
                      <span className="inline-flex items-center gap-1"><Camera className="h-3 w-3" />{t("stopFact.photos", { count: visit.photoCount })}</span>
                    ) : null}
                    {visit?.hasSignature ? (
                      <span className="inline-flex items-center" title={t("stopFact.signature")} aria-label={t("stopFact.signature")}><PenLine className="h-3 w-3" /></span>
                    ) : null}
                    {visit?.hasNote ? (
                      <span className="inline-flex items-center" title={t("stopFact.note")} aria-label={t("stopFact.note")}><StickyNote className="h-3 w-3" /></span>
                    ) : null}
                    {visit ? (
                      <Link className="ml-auto text-primary hover:underline" href={`/mtm/visits?visitId=${encodeURIComponent(visit.id)}`}>{t("stopFact.openVisit")}</Link>
                    ) : null}
                  </div>
                  {removalPointId === p.id ? (
                    <div className="mt-2 flex flex-col gap-2 pl-7 sm:flex-row">
                      <Input value={removalReason} onChange={(event) => setRemovalReason(event.target.value)} placeholder={t("removalReason")} />
                      <Button size="sm" onClick={() => requestStopRemoval(selectedRoute.id, p.id)} disabled={requestingRemoval || removalReason.trim().length < 3}>{t("submitRequest")}</Button>
                      <Button size="sm" variant="ghost" onClick={() => setRemovalPointId(null)}>{t("cancelBuilder")}</Button>
                    </div>
                  ) : null}
                </div>
                )
              })}
            </div>
          )}
            </section>
          </>
        ) : null}
      </Dialog>

      {viewMode === "list" ? (
        <>
          {/* Owner 2026-09-27: filters in one row — search, statuses, order. */}
          <MtmFilterBar testId="mtm-route-list-filters">
            <MtmFilterSearch testId="mtm-route-list-search" value={search} onChange={setSearch} delayMs={150} placeholder={t("searchPlaceholder")} label={t("searchPlaceholder")} clearLabel={tFilters("clearSearch")} />
            <div data-testid="mtm-route-status-filters" role="group" aria-label={t("routeSummary")} className="flex flex-wrap gap-1">
              <Hint text={t("hint.statusAll")}><Button aria-pressed={activeFilter === "all"} variant="outline" size="sm" className={filterChipClass(activeFilter === "all")} onClick={() => setActiveFilter("all")}>{routesTotal > routes.length ? t("allLatest", { shown: routes.length, total: routesTotal }) : `${t("all")} (${routes.length})`}</Button></Hint>
              {(["DRAFT", "PLANNED", "IN_PROGRESS", "COMPLETED", "INCOMPLETE", "CANCELLED"] as const).map(s => (
                <Hint key={s} text={t(`hint.status${s}`)}><Button aria-pressed={activeFilter === s} variant="outline" size="sm" className={filterChipClass(activeFilter === s)} onClick={() => setActiveFilter(s)}>
                  {mtmStatusLabel(statusT, "route", s)} ({statusCounts[s] || 0})
                </Button></Hint>
              ))}
            </div>
            <span className="ml-auto">
              <Hint wrap text={t("hint.sort")}>
                <MtmFilterSelect label={tFilters("sort")} value={sortBy} emptyValue="date_desc" showValue clearable={false} allLabel={t("sortDateDesc")}
                  options={[{ value: "date_desc", label: t("sortDateDesc") }, { value: "date_asc", label: t("sortDateAsc") }, { value: "status", label: t("sortStatus") }]}
                  onChange={setSortBy} />
              </Hint>
            </span>
          </MtmFilterBar>
          {filtered.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-muted-foreground border border-border rounded-lg bg-card">{routes.length === 0 ? t("empty") : t("noResults")}</div>
          ) : (
            <div className="space-y-1.5">
              {filtered.map((route) => {
                const badge = statusBadge[route.status] || statusBadge.PLANNED
                const completion = route.totalPoints > 0 ? Math.round((route.visitedPoints / route.totalPoints) * 100) : 0
                const shortOfPlan = isMtmRouteShortOfPlan(route, route.date.slice(0, 10) < todayKey)
                // Routes audit 2026-09-26: a card took half a screen — three
                // buttons and every stop as a chip. One row now: who, when,
                // what came of it; the stops are one click away in the route.
                // Who the route is to: the doctors, not «2 saylı Poliklinika» three times over (audit 2026-12-28).
                // A stop without a doctor is named by its place; the same name is said once.
                const stopNames = [...new Set((route.points ?? []).map((point) => point.contact?.displayName || point.customer?.name).filter((name): name is string => Boolean(name)))]
                const stopsLine = route.name || [stopNames.slice(0, 3).join(", "), stopNames.length > 3 ? `+${stopNames.length - 3}` : ""].filter(Boolean).join(" ")
                return (
                  <article key={route.id} data-testid="mtm-route-list-item" data-route-id={route.id} data-route-status={route.status} className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2 transition-colors hover:border-primary/40 sm:flex-row sm:items-center sm:gap-4">
                    <button
                      type="button"
                      data-testid={`mtm-route-open-${route.id}`}
                      className="min-h-11 min-w-0 flex-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => openRouteDetails(route)}
                      aria-label={t("openRouteDetails", { employee: route.agent?.name ?? "—", date: formatDate(new Date(route.date), locale) })}
                    >
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-semibold text-foreground">{route.agent?.name ?? "—"}</span>
                        {(route.assignments?.length ?? 0) > 1 ? <span className="text-xs text-muted-foreground">+{(route.assignments?.length ?? 1) - 1}</span> : null}
                        <span className="text-sm capitalize text-muted-foreground">{formatDate(new Date(route.date), locale, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</span>
                      </span>
                      {stopsLine ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{stopsLine}</span> : null}
                      {/* Says the one thing the chip and the counters do not:
                          nobody closed this route, the day simply ended. */}
                      {route.status === "INCOMPLETE" ? (
                        <span className="mt-0.5 block text-xs text-orange-700 dark:text-orange-300">{t("incompleteReason")}</span>
                      ) : null}
                    </button>
                    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
                      <Hint text={`${completion}% · ${t("hint.progress")}`}><span tabIndex={0} className="flex items-center gap-2 text-xs">
                        <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden="true"><span className={`block h-full rounded-full ${shortOfPlan ? "bg-amber-500" : "bg-green-500"}`} style={{ width: `${completion}%` }} /></span>
                        <span className="font-medium tabular-nums">{route.visitedPoints}/{route.totalPoints}</span>
                      </span></Hint>
                      {shortOfPlan ? (
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-300">{t("weekStopsMissed", { count: route.totalPoints - route.visitedPoints })}</span>
                      ) : null}
                      <span className={`rounded-full px-2 py-0.5 text-xs ${badge.className}`}>{mtmRouteStatusLabel(statusT, route)}</span>
                      {route.changeRequests?.length ? <span className="text-xs text-amber-700 dark:text-amber-300">{t("viewApprovals")}: {route.changeRequests.length}</span> : null}
                      {canEditRoute(route) ? (
                        <span className="flex items-center">
                          <Hint text={t("hint.edit")}><Button variant="ghost" size="sm" className="min-h-11 gap-1.5" aria-label={t("edit")} onClick={() => openRouteEditor(route)}><Pencil className="h-4 w-4" /><MtmWord word="edit" /></Button></Hint>
                          {route.status === "DRAFT" ? (
                            <Hint text={t("hint.delete")}><Button variant="ghost" size="sm" className="min-h-11 text-destructive gap-1.5" aria-label={t("delete")} onClick={() => { setDeleteItem(route); setDeleteOpen(true) }}><Trash2 className="h-4 w-4" /><MtmWord word="delete" /></Button></Hint>
                          ) : null}
                        </span>
                      ) : null}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
          {routesTotal > routes.length ? (
            <div className="flex justify-center">
              <Hint wrap text={t("hint.loadMore")}>
                <Button data-testid="mtm-route-list-load-more" variant="outline" className="min-h-11" disabled={routesLoadingMore} onClick={() => void loadMoreRoutes()}>
                  {routesLoadingMore ? <RefreshCw className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" /> : null}
                  {t("loadMoreRoutes", { count: Math.min(200, routesTotal - routes.length) })}
                </Button>
              </Hint>
            </div>
          ) : null}
        </>
      ) : viewMode === "matrix" ? (
        <MtmRoutePlanningMatrix
          orgId={orgId ? String(orgId) : undefined}
          timezone={timezone}
          preferredAgentId={plannerContext.agentId ?? preferredPlanningAgentId}
          preferredStartDate={plannerContext.date}
          preferredDirection={plannerContext.direction ?? undefined}
          canManageAssignments={capabilities.canReview}
          canCreateRoutes={capabilities.canCreateRoute}
          selfAgentId={capabilities.actorAgentId}
          onPlannerContextChange={updatePlannerContext}
          onOpenDayPlanner={openDayPlannerFromMatrix}
        />
      ) : viewMode === "week" ? (
        <MtmRouteWeekPlan
          orgId={orgId ? String(orgId) : undefined}
          locale={locale}
          timezone={timezone}
          refreshVersion={calendarRefreshVersion}
          initialDate={plannerContext.date}
          onSelectRoute={openRouteDetails}
          onDateChange={(date) => updatePlannerContext({ date })}
          canCreateRoutes={capabilities.canCreateRoute}
          canManageAssignments={capabilities.canReview}
          selfAgentId={capabilities.actorAgentId}
          onCreateRoute={({ date, agentId }) => openPlanner({ date, agentId })}
          onOpenAgent={openAgentPeriod}
        />
      ) : viewMode === "agent" ? (
        <MtmAgentPeriodView timezone={timezone} initialAgentId={capabilities.canReview ? searchParams.get("agentId") : capabilities.actorAgentId} />
      ) : viewMode === "approvals" ? (
        approvalCounts && approvalTotal === 0 ? (
          <div data-testid="mtm-approvals-empty" role="status" className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-4 text-sm">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            {t("needsAttentionClearDescription")}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Only the queue that has something in it; both while the count is unknown. */}
            {!approvalCounts || approvalCounts.routeChanges > 0 ? <MtmRouteApprovalQueue orgId={orgId ? String(orgId) : undefined} active onChanged={refreshApprovalViews} /> : null}
            {!approvalCounts || approvalCounts.customerRequests > 0 ? <MtmCustomerRequestQueue orgId={orgId ? String(orgId) : undefined} active onChanged={refreshApprovalViews} /> : null}
            {!approvalCounts || approvalCounts.customerLocationRequests > 0 ? <MtmCustomerLocationRequestQueue orgId={orgId ? String(orgId) : undefined} active onChanged={refreshApprovalViews} /> : null}
            {!approvalCounts || approvalCounts.customerHoursRequests > 0 ? <MtmCustomerHoursRequestQueue orgId={orgId ? String(orgId) : undefined} onChanged={refreshApprovalViews} /> : null}
          </div>
        )
      ) : (
        <MtmRouteCalendar
          routes={calendarRoutes}
          month={calendarMonth}
          workCalendarOverrides={workCalendarOverrides}
          workCalendarKnown={workCalendarKnown}
          workCalendarEnforced={workCalendarEnforced}
          selectedDate={plannerContext.date}
          locale={locale}
          loading={calendarLoading}
          error={calendarError}
          onMonthChange={setCalendarMonth}
          onSelectedDateChange={(date) => updatePlannerContext({ date })}
          onRetry={() => setCalendarRefreshVersion((current) => current + 1)}
          onSelectRoute={openRouteDetails}
          canCreateRoutes={capabilities.canCreateRoute}
          onCreateRoute={(date) => openPlanner({ date })}
        />
      )}

      <DeleteConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={confirmDelete} title={t("delete")} itemName={deleteItem?.name || tf("thisRoute")} />
    </div>
  )
}

/**
 * One menu at the top of the module, and inside the page plain tabs with an
 * underline: the orange fill is kept for the page's main button (owner-
 * approved colours, 2026-10-18). The same for the status filters: the chosen
 * one is dark, not orange.
 */
function viewTabClass(active: boolean): string {
  return `-mb-px min-h-10 whitespace-nowrap rounded-none border-b-2 px-3 hover:bg-transparent ${active ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`
}

function filterChipClass(active: boolean): string {
  return `h-10 rounded-full ${active ? "crm-choice-selected text-foreground" : "text-muted-foreground"}`
}

export default function MtmRoutesPage() {
  return <MtmRoutesWorkspace />
}
