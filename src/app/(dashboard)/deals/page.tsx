"use client"

import { OwnMultiCell, OwnMultiChips, chosenOf } from "@/components/custom-fields/own-multi-choice"
import { useEffect, useState, useCallback, useMemo, useRef } from "react"
import { useSession } from "next-auth/react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useStageLabel } from "@/lib/status-labels"
import { Button } from "@/components/ui/button"
import { KanbanBoard } from "@/components/deals/kanban-board"
import { ListFirstLook } from "@/components/list-first-look"
import { useFirstLookContent } from "@/components/list-first-look-content"
import { Handshake, Plus, BarChart3, Columns3, List, Lock, Sparkles, X, Loader2, Search, Pencil, Trash2, Calendar, CheckSquare, Square, MinusSquare, FileText } from "lucide-react"
import { EntityBulkBar } from "@/components/entity-bulk-bar"
import { UserPicker } from "@/components/user-picker"
import { SavedViewBar, type SavedView } from "@/components/saved-view-bar"
import { ActiveFilters, ColumnFilterPopover, FilterableHead, GroupHeaderRow, SortButton, useSumsText, type FilterOption, type GroupRow } from "@/components/deals/list-filters"
import { columnFilterKind, groupableColumn, readColumnFilters, type ColumnFilter } from "@/lib/deals/list-filters"
import { DealForm } from "@/components/deal-form"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { DealsAnalytics } from "@/components/deals/deals-analytics"
import { cn } from "@/lib/utils"
import { STAGE_COLORS } from "@/lib/constants"
import { createDateFormatter } from "@/lib/format-date"
import { useLocale } from "next-intl"
import { DidYouKnow } from "@/components/did-you-know"
import { InlineTitleCell, InlineTextCell, InlineDateCell, InlineCustomFieldCell } from "@/components/tasks/inline-tasks-table"
import { ColumnChooserButton, ColumnChooserPanel } from "@/components/list-columns/column-chooser"
import { readDealNamingView } from "@/lib/deals/deal-naming"
import { isOwnColumn, ownColumnField, readColumns, sameColumns, visibleColumns, type ListColumnCatalog } from "@/lib/list-columns"
import { NO_OWN_FIELDS, readOwnFieldsAccess, useOwnValueText, type OwnFieldsAccess } from "@/components/custom-fields/own-fields-panel"
import { useOwnFieldProblemText } from "@/components/custom-fields/own-field-inputs"
import { ownSortKey, parseOwnSort } from "@/lib/list-own-sort"
import type { OwnFieldDef, OwnFieldValue } from "@/lib/custom-fields/own-fields"
import { MeddpiccChips } from "@/components/deals/meddpicc-chips"
import { parseMeddpicc, summarizeMeddpicc } from "@/lib/meddpicc"
import { toast } from "sonner"
import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import { InfoHint } from "@/components/info-hint"
import { bucketByCurrency, leadBucket, formatBucket, formatExtras, weightedForCurrency, currencyOf } from "@/lib/deal-money"
import { useDebouncedValue } from "@/lib/client/use-debounced-value"

interface Deal {
  id: string
  name: string
  /** «Код и название сделки» (src/lib/deals/deal-naming.ts). */
  code?: string | null
  meddpicc?: unknown
  valueAmount: number
  currency: string
  stage: string
  pipelineId: string | null
  assignedTo: string | null
  /** The owner's name — the list answer adds it for the «Ответственный» column. */
  assignedToName?: string
  /** The organisation's own fields: `{ fieldName: value }`. */
  customFields?: Record<string, unknown> | null
  probability: number
  notes: string | null
  expectedClose: string | null
  createdAt: string
  stageChangedAt: string | null
  company: { id: string; name: string } | null
  nextTask?: { id: string; title: string; dueDate: string | null; status: string } | null
  _count?: { offers: number }
}

/** One stage × currency of the whole board, from the server (closed stages too). */
interface StageTotal {
  stage: string
  currency: string
  count: number
  /** null when the role may not see deal values. */
  value: number | null
}

/**
 * The list's standard columns, in the order the chooser offers them; the first
 * seven are what the list showed before columns could be chosen. The name is
 * not here: it is always first (src/lib/list-columns.ts).
 */
const DEAL_COLUMNS = ["company", "value", "stage", "probability", "meddpicc", "offers", "expectedClose", "owner", "createdAt", "stageChangedAt", "code"] as const
const DEAL_DEFAULT_COLUMNS: readonly string[] = DEAL_COLUMNS.slice(0, 7)
const DEAL_COLUMN_HEAD: Record<string, string> = {
  company: "text-left min-w-[150px]",
  value: "text-right min-w-[130px]",
  stage: "text-left min-w-[120px]",
  probability: "text-center w-[130px]",
  meddpicc: "text-left min-w-[170px]",
  offers: "text-left min-w-[130px]",
  expectedClose: "text-left min-w-[130px]",
  owner: "text-left min-w-[150px]",
  createdAt: "text-left min-w-[120px]",
  stageChangedAt: "text-left min-w-[130px]",
  code: "text-left min-w-[120px]",
}

/** Deals per request — what the board loaded in one go before it paged. */
const DEALS_PAGE = 200
/** The bulk endpoint takes at most this many ids per request. */
const BULK_CHUNK = 100

export default function DealsPage() {
  const t = useTranslations("deals")
  const tc = useTranslations("common")
  const tlc = useTranslations("listColumns")
  const tdn = useTranslations("dealNaming")
  const tlf = useTranslations("listFilters")
  const look = useFirstLookContent("deals")
  const sumsText = useSumsText()
  const ownProblemText = useOwnFieldProblemText()
  const ownValueText = useOwnValueText()
  const stageLabel = useStageLabel()
  const locale = useLocale()
  const { data: session } = useSession()
  const router = useRouter()
  const [deals, setDeals] = useState<Deal[]>([])
  // `total` — deals the search and filters match; `stageTotals` — the whole board.
  const [total, setTotal] = useState(0)
  const [stageTotals, setStageTotals] = useState<StageTotal[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  useAutoTour("deals")
  const [formOpen, setFormOpen] = useState(false)
  const [editDeal, setEditDeal] = useState<Deal | undefined>()
  const [sortBy, setSortBy] = useState("newest")
  const [tab, setTab] = useState<"analytics" | "kanban" | "list">("kanban")
  const [search, setSearch] = useState("")
  const [stageFilter, setStageFilter] = useState("all")
  const [offerFilter, setOfferFilter] = useState<"all" | "with" | "without">("all")
  const [aiOpen, setAiOpen] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiResult, setAiResult] = useState<string | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const [pipelines, setPipelines] = useState<any[]>([])
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>("")
  // Deals wait for the pipeline list; an organization without one still gets its deals.
  const [pipelinesLoaded, setPipelinesLoaded] = useState(false)
  const [pipelineSummary, setPipelineSummary] = useState<{
    total: number
    weighted: number
    byStage: any[]
    byCurrency?: { currency: string; count: number; value: number; weighted: number }[]
  } | null>(null)
  // Roadmap #20 — saved-view integration. Declared AFTER selectedPipelineId
  // (architect P0 fix — the useState below was in the TDZ when this
  // useMemo factory referenced it; first render would crash with
  // "Cannot access 'selectedPipelineId' before initialization").
  // The list's columns (src/lib/list-columns.ts). `columns` — what the person
  // chose, `null` while nobody did (the list's default); `savedColumns` — what
  // the applied view holds. They differ → the view bar offers to save.
  const [ownAccess, setOwnAccess] = useState<OwnFieldsAccess>(NO_OWN_FIELDS)
  const [columns, setColumns] = useState<string[] | null>(null)
  const [savedColumns, setSavedColumns] = useState<string[] | null>(null)
  const [columnsOpen, setColumnsOpen] = useState(false)
  // Filters by column and the grouping of the list (src/lib/deals/list-filters.ts):
  // what is in force, and what the applied view holds — they differ → the bar offers to save.
  const [columnFilters, setColumnFilters] = useState<Record<string, ColumnFilter>>({})
  const [savedFilters, setSavedFilters] = useState<Record<string, ColumnFilter>>({})
  const [groupBy, setGroupBy] = useState("")
  const [savedGroupBy, setSavedGroupBy] = useState("")
  /** Words for the values a filter was set with: a chip says «Leyla, Murad», not two ids. */
  const [filterLabels, setFilterLabels] = useState<Record<string, Record<string, string>>>({})
  const [filterOpen, setFilterOpen] = useState<{ column: string; anchor: HTMLElement } | null>(null)
  const currentFiltersSnapshot = useMemo(
    () => ({
      sortBy, search, stageFilter, offerFilter, tab, selectedPipelineId,
      ...(columns ? { columns } : {}),
      ...(Object.keys(columnFilters).length ? { columnFilters } : {}),
      ...(groupBy ? { groupBy } : {}),
    }),
    [sortBy, search, stageFilter, offerFilter, tab, selectedPipelineId, columns, columnFilters, groupBy],
  )
  const applySavedView = useCallback((view: SavedView) => {
    const f = view.filters as Record<string, unknown>
    if (typeof f.sortBy === "string") setSortBy(f.sortBy)
    if (typeof f.search === "string") setSearch(f.search)
    if (typeof f.stageFilter === "string") setStageFilter(f.stageFilter)
    if (f.offerFilter === "all" || f.offerFilter === "with" || f.offerFilter === "without") setOfferFilter(f.offerFilter)
    if (f.tab === "analytics" || f.tab === "kanban" || f.tab === "list") setTab(f.tab)
    if (typeof f.selectedPipelineId === "string") setSelectedPipelineId(f.selectedPipelineId)
    // A view saved before columns could be chosen shows the list's default.
    const chosen = readColumns(f.columns)
    setColumns(chosen)
    setSavedColumns(chosen)
    // A view saved before filters and grouping existed shows the whole list, ungrouped.
    const filters = readColumnFilters(f.columnFilters)
    setColumnFilters(filters)
    setSavedFilters(filters)
    const grouping = typeof f.groupBy === "string" ? f.groupBy : ""
    setGroupBy(grouping)
    setSavedGroupBy(grouping)
  }, [])
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteName, setDeleteName] = useState("")
  // Bulk selection (Roadmap #19 Phase B). List-view only; kanban/analytics
  // don't expose row-level multi-select. Cleared whenever pipeline switches
  // or the user navigates away from list view.
  const [selectedDealIds, setSelectedDealIds] = useState<Set<string>>(new Set())
  const [bulkConfirmAction, setBulkConfirmAction] = useState<null | "delete">(null)
  // Forces the "Move to stage" <select> to remount with cleared value after
  // each action — controlled-React way to make it behave as a one-shot
  // trigger without mutating event.target.value (architect P1 fix).
  const [stageMenuKey, setStageMenuKey] = useState(0)
  const orgId = session?.user?.organizationId
  const userId = session?.user?.id

  const selectedPipeline = pipelines.find(p => p.id === selectedPipelineId)
  const STAGES = (selectedPipeline?.stages || []).map((s: any) => ({
    key: s.name,
    name: s.name,
    label: stageLabel(s.name, s.displayName),
    displayName: stageLabel(s.name, s.displayName),
    color: s.color,
    hint: "",
  }))

  const fetchPipelines = async () => {
    try {
      const res = await fetch("/api/v1/pipelines")
      const json = await res.json()
      if (json.success && json.data.length > 0) {
        setPipelines(json.data)
        const def = json.data.find((p: any) => p.isDefault) || json.data[0]
        setSelectedPipelineId(def.id)
      }
    } catch {} finally {
      setPipelinesLoaded(true)
    }
  }

  // Search, the stage and offer filters, sort and paging run on the server:
  // the board used to load 200 deals and search those, so the 201st could not
  // be found. The analytics tab charts the whole board, so it asks without the
  // board's filters.
  const debouncedSearch = useDebouncedValue(search.trim())
  const boardFiltered = tab !== "analytics"
  const listQuery = useMemo(() => {
    const q = new URLSearchParams({ view: "list", sort: boardFiltered ? sortBy : "newest" })
    if (selectedPipelineId) q.set("pipelineId", selectedPipelineId)
    if (boardFiltered) {
      if (debouncedSearch) q.set("search", debouncedSearch)
      if (stageFilter !== "all") q.set("stage", stageFilter)
      if (offerFilter !== "all") q.set("hasOffer", offerFilter === "with" ? "true" : "false")
    }
    // Filters by column belong to the list; the board keeps its own.
    if (tab === "list" && Object.keys(columnFilters).length > 0) q.set("cf", JSON.stringify(columnFilters))
    return q.toString()
  }, [boardFiltered, sortBy, selectedPipelineId, debouncedSearch, stageFilter, offerFilter, tab, columnFilters])

  const orgHeaders = useCallback(
    (): Record<string, string> => (orgId ? { "x-organization-id": String(orgId) } : {}),
    [orgId],
  )

  // The organisation's own fields of a deal, as this person may see them.
  const fetchOwnFields = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/deals/own-fields", { headers: orgHeaders() })
      if (res.ok) setOwnAccess(readOwnFieldsAccess(await res.json()))
    } catch { /* the list works without own-field columns */ }
  }, [orgHeaders])
  useEffect(() => { void fetchOwnFields() }, [fetchOwnFields])

  // «Код и название сделки» (src/lib/deals/deal-naming.ts): while names are assembled by the
  // organisation's rule, the list does not rename a deal on a double click.
  const [namesByRule, setNamesByRule] = useState(false)
  useEffect(() => {
    fetch("/api/v1/deals/naming", { headers: orgHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => setNamesByRule(readDealNamingView(json)?.name.enabled === true))
      .catch(() => { /* the name stays editable, as before the rule existed */ })
  }, [orgHeaders])

  const columnCatalog = useMemo<ListColumnCatalog>(
    () => ({ standard: DEAL_COLUMNS, defaults: DEAL_DEFAULT_COLUMNS, ownFields: ownAccess.fields.map((field) => field.fieldName) }),
    [ownAccess.fields],
  )
  const shownColumns = useMemo(() => visibleColumns(columnCatalog, columns), [columnCatalog, columns])
  const columnsChanged = !sameColumns(columns ?? DEAL_DEFAULT_COLUMNS, savedColumns ?? DEAL_DEFAULT_COLUMNS)
  const sameFilters = (a: Record<string, ColumnFilter>, b: Record<string, ColumnFilter>) => {
    const key = (f: Record<string, ColumnFilter>) => JSON.stringify(Object.keys(f).sort().map((k) => [k, f[k]]))
    return key(a) === key(b)
  }
  const filtersChanged = !sameFilters(columnFilters, savedFilters)
  const groupingChanged = groupBy !== savedGroupBy
  // What «Сохранить в этот вид» writes: only what changed, so another part of the view stays as it was.
  const pendingView = useMemo(
    () => (columnsChanged || filtersChanged || groupingChanged
      ? {
          ...(columnsChanged ? { columns: columns ?? [...DEAL_DEFAULT_COLUMNS] } : {}),
          ...(filtersChanged ? { columnFilters } : {}),
          ...(groupingChanged ? { groupBy } : {}),
        }
      : null),
    [columnsChanged, columns, filtersChanged, columnFilters, groupingChanged, groupBy],
  )
  const ownFieldOf = (columnId: string): OwnFieldDef | null => {
    const name = ownColumnField(columnId)
    return name === null ? null : ownAccess.fields.find((field) => field.fieldName === name) ?? null
  }
  const columnLabel = (columnId: string): string => {
    switch (columnId) {
      case "company": return t("company")
      case "value": return t("dealValue")
      case "stage": return tc("status")
      case "probability": return t("winProbability")
      case "meddpicc": return "MEDDPICC"
      case "offers": return t("offers")
      case "expectedClose": return t("expectedClose")
      case "owner": return tlc("colOwner")
      case "createdAt": return tlc("colCreated")
      case "stageChangedAt": return tlc("colStageSince")
      case "code": return tdn("code")
      default: return columnId
    }
  }

  // Only the newest request may write the board: a slow answer for "Ba" must
  // not land after the answer for "Bakı".
  const requestSeq = useRef(0)
  /** More deals match than are sorted by an own field: the list keeps its usual order and says so. */
  const [sortDeclined, setSortDeclined] = useState(false)
  const applyBoard = (data: any) => {
    setTotal(data.total)
    setSortDeclined(data.sortDeclined === true)
    if (data.pipelineSummary) setPipelineSummary(data.pipelineSummary)
    if (data.stageTotals) setStageTotals(data.stageTotals)
  }

  const fetchDeals = useCallback(async (signal?: AbortSignal) => {
    const seq = ++requestSeq.current
    try {
      const res = await fetch(`/api/v1/deals?${listQuery}&offset=0&limit=${DEALS_PAGE}`, {
        headers: orgHeaders(),
        signal,
      })
      const json = await res.json()
      if (seq !== requestSeq.current || signal?.aborted) return
      if (json.success) {
        setDeals(json.data.deals)
        applyBoard(json.data)
      }
    } catch (err) {
      if (!signal?.aborted) console.error(err)
    } finally {
      if (seq === requestSeq.current && !signal?.aborted) setLoading(false)
    }
  }, [listQuery, orgHeaders])

  // The next DEALS_PAGE deals after the ones on the board.
  const loadMoreDeals = async () => {
    const seq = requestSeq.current
    setLoadingMore(true)
    try {
      const res = await fetch(`/api/v1/deals?${listQuery}&offset=${deals.length}&limit=${DEALS_PAGE}`, { headers: orgHeaders() })
      const json = await res.json()
      if (seq !== requestSeq.current || !json.success) return
      setDeals(prev => {
        // A deal created or removed meanwhile shifts the pages; never show one twice.
        const seen = new Set(prev.map(d => d.id))
        return [...prev, ...json.data.deals.filter((d: Deal) => !seen.has(d.id))]
      })
      applyBoard(json.data)
    } catch (err) {
      console.error(err)
    } finally {
      setLoadingMore(false)
    }
  }

  // ── Groups of the list (src/lib/deals/list-groups.ts) ──
  // The groups come from the server over every deal the filters match; a group's
  // deals are read when it is opened, a page at a time.
  const grouped = tab === "list" && groupBy !== ""
  // The groups remember the column they were read for: between choosing another column and its answer, the old
  // groups (people, stages) must not be drawn as the new column's — an owner's id read as a month broke the page.
  const [groupsState, setGroupsState] = useState<{ column: string; list: GroupRow[] } | null>(null)
  const groups = groupsState && groupsState.column === groupBy ? groupsState.list : null
  const [groupsTotal, setGroupsTotal] = useState(0)
  const [groupsCapped, setGroupsCapped] = useState(false)
  const [groupsError, setGroupsError] = useState(false)
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  const [groupRows, setGroupRows] = useState<Record<string, { deals: Deal[]; total: number; loading: boolean }>>({})
  const groupSeq = useRef(0)
  const groupQuery = useCallback((key: string, offset: number) => {
    const q = new URLSearchParams(listQuery)
    q.set("inGroup", groupBy)
    q.set("groupKey", key)
    q.set("offset", String(offset))
    q.set("limit", String(DEALS_PAGE))
    return q.toString()
  }, [listQuery, groupBy])
  const loadGroupRows = useCallback(async (key: string, append = false) => {
    const seq = groupSeq.current
    setGroupRows(prev => ({ ...prev, [key]: { deals: prev[key]?.deals ?? [], total: prev[key]?.total ?? 0, loading: true } }))
    try {
      const offset = append ? (groupRowsRef.current[key]?.deals.length ?? 0) : 0
      const res = await fetch(`/api/v1/deals?${groupQuery(key, offset)}`, { headers: orgHeaders() })
      const json = await res.json()
      if (seq !== groupSeq.current) return
      setGroupRows(prev => {
        const before = append ? prev[key]?.deals ?? [] : []
        const seen = new Set(before.map(d => d.id))
        const deals = json.success ? [...before, ...json.data.deals.filter((d: Deal) => !seen.has(d.id))] : before
        return { ...prev, [key]: { deals, total: json.success ? json.data.total : before.length, loading: false } }
      })
    } catch {
      if (seq === groupSeq.current) setGroupRows(prev => ({ ...prev, [key]: { deals: prev[key]?.deals ?? [], total: prev[key]?.total ?? 0, loading: false } }))
    }
  }, [groupQuery, orgHeaders])
  const groupRowsRef = useRef(groupRows)
  groupRowsRef.current = groupRows
  const openGroupsRef = useRef(openGroups)
  openGroupsRef.current = openGroups
  /** Reads the groups again; `keepOpen` — after an edit, the groups the person opened stay open. */
  const fetchGroups = useCallback(async (keepOpen: boolean) => {
    if (!grouped) { setGroupsState(null); return }
    const seq = ++groupSeq.current
    setGroupsError(false)
    try {
      const res = await fetch(`/api/v1/deals?${listQuery}&groupBy=${encodeURIComponent(groupBy)}`, { headers: orgHeaders() })
      const json = await res.json()
      if (seq !== groupSeq.current) return
      if (!res.ok || !json.success) { setGroupsError(true); setGroupsState({ column: groupBy, list: [] }); return }
      const list: GroupRow[] = json.data.groups
      setGroupsState({ column: groupBy, list })
      setGroupsTotal(json.data.total)
      setGroupsCapped(json.data.capped === true)
      // A few groups open at once; many start closed, so the screen is not one long list again.
      const open = keepOpen
        ? new Set([...openGroupsRef.current].filter(key => list.some(g => g.key === key)))
        : new Set(list.length <= 8 ? list.map(g => g.key) : [])
      setOpenGroups(open)
      setGroupRows({})
      for (const key of open) void loadGroupRows(key)
    } catch {
      if (seq === groupSeq.current) { setGroupsError(true); setGroupsState({ column: groupBy, list: [] }) }
    }
  }, [grouped, listQuery, groupBy, orgHeaders, loadGroupRows])
  useEffect(() => { if (pipelinesLoaded) void fetchGroups(false) }, [fetchGroups, pipelinesLoaded])
  const toggleGroup = (key: string) => {
    const open = new Set(openGroups)
    if (open.has(key)) open.delete(key)
    else {
      open.add(key)
      if (!groupRows[key]) void loadGroupRows(key)
    }
    setOpenGroups(open)
  }
  /** After an edit: the list, and the groups with what is open in them. */
  const refreshList = () => {
    void fetchDeals()
    if (grouped) void fetchGroups(true)
  }

  // The values a column offers to filter by — the column's groups under the other filters.
  const loadFilterOptions = async (column: string): Promise<FilterOption[] | null> => {
    const others = Object.fromEntries(Object.entries(columnFilters).filter(([key]) => key !== column))
    const q = new URLSearchParams(listQuery)
    if (Object.keys(others).length) q.set("cf", JSON.stringify(others))
    else q.delete("cf")
    q.set("groupBy", column)
    try {
      const res = await fetch(`/api/v1/deals?${q.toString()}`, { headers: orgHeaders() })
      const json = await res.json()
      if (!res.ok || !json.success) return null
      return (json.data.groups as GroupRow[]).map(g => ({ key: g.key, label: groupLabel(column, g.key, g.label), count: g.count }))
    } catch { return null }
  }
  const setColumnFilter = (column: string, filter: ColumnFilter | null, labels?: Record<string, string>) => {
    setColumnFilters(prev => {
      const next = { ...prev }
      if (filter) next[column] = filter
      else delete next[column]
      return next
    })
    if (labels) setFilterLabels(prev => ({ ...prev, [column]: { ...(prev[column] ?? {}), ...labels } }))
    setFilterOpen(null)
  }

  // Auth.js replaces the session object on every token refresh; only another
  // person needs the pipelines again.
  useEffect(() => { if (userId) fetchPipelines() }, [userId])
  useEffect(() => {
    if (!pipelinesLoaded) return
    const controller = new AbortController()
    void fetchDeals(controller.signal)
    return () => controller.abort()
  }, [fetchDeals, pipelinesLoaded])
  // Drop selection whenever the data underneath changes (pipeline switch /
  // tab switch / a new query) — selected ids could point at deals no longer in view.
  useEffect(() => { setSelectedDealIds(new Set()) }, [selectedPipelineId, tab, listQuery])

  // Bulk-action dispatcher. Mirrors tasks/page.tsx handleBulkAction shape.
  const handleBulkAction = async (action: string, value?: string) => {
    if (selectedDealIds.size === 0) return
    try {
      const ids = Array.from(selectedDealIds)
      for (let i = 0; i < ids.length; i += BULK_CHUNK) {
        const res = await fetch("/api/v1/deals/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: ids.slice(i, i + BULK_CHUNK), action, value }),
        })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({})))?.error || "Bulk action failed"
          throw new Error(err)
        }
      }
      const labelKey = action === "delete" ? "bulkDeletedToast" : action === "update_stage" ? "bulkStageToast" : "bulkReassignToast"
      toast.success(t(labelKey, { count: selectedDealIds.size }))
      setSelectedDealIds(new Set())
      refreshList()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Bulk action failed")
      // Part of a chunked action may have gone through: show what is there now.
      refreshList()
    }
  }

  const toggleDealSelect = (id: string) => {
    setSelectedDealIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // Inline-edit helper — PATCH /api/v1/deals/[id] then refetch.
  // toast.error on server/network failure; re-throws so cell state can revert.
  // Uses a `handled` sentinel on thrown errors to avoid double-toasting when
  // the server returned an explicit error (was both server-toast + network-toast).
  const inlineUpdate = async (dealId: string, patch: Record<string, unknown>): Promise<void> => {
    try {
      const res = await fetch(`/api/v1/deals/${dealId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
        body: JSON.stringify(patch),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        // A refusal about one of the organisation's own fields is said in the reader's language.
        const msg = (body?.ownField ? ownProblemText(body.ownField) : "") || body?.error || `Update failed (${res.status})`
        toast.error(msg)
        throw Object.assign(new Error(msg), { handled: true })
      }
      refreshList()
    } catch (err: any) {
      if (!err?.handled) toast.error("Network error — change not saved")
      throw err
    }
  }

  // Validate-and-save helper for numeric cells. Returns a thenable; throws a
  // {handled:true} error on validation failure so the cell reverts cleanly.
  const inlineUpdateNumber = async (
    dealId: string,
    field: string,
    raw: string,
    opts?: { min?: number; max?: number; allowZero?: boolean },
  ): Promise<void> => {
    const trimmed = raw.trim()
    if (trimmed === "") {
      toast.error(`${field} cannot be empty`)
      throw Object.assign(new Error("empty"), { handled: true })
    }
    const n = Number(trimmed)
    if (!Number.isFinite(n)) {
      toast.error(`${field} must be a number`)
      throw Object.assign(new Error("nan"), { handled: true })
    }
    if (!opts?.allowZero && n === 0 && field === "valueAmount") {
      // valueAmount=0 is technically valid but almost always a typo — soft warn
      toast.warning("Value set to 0")
    }
    const min = opts?.min ?? 0
    const max = opts?.max ?? Number.MAX_SAFE_INTEGER
    const clamped = Math.min(max, Math.max(min, n))
    return inlineUpdate(dealId, { [field]: clamped })
  }

  const runAiAnalysis = async () => {
    setAiLoading(true)
    setAiError(null)
    setAiResult(null)
    setAiOpen(true)
    // Client-side backstop: guarantee the panel never hangs on "Загрузка..." even
    // if the server stops responding. Slightly above the route's ~90s worst case so
    // the server's own clean 503 normally wins the race on a slow upstream.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 100_000)
    try {
      const res = await fetch("/api/v1/deals/ai-analysis", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify({ lang: locale }),
        signal: controller.signal,
      })
      const json = await res.json()
      if (json.success) {
        setAiResult(json.data.analysis)
      } else {
        setAiError(json.error || "Analysis failed")
      }
    } catch {
      setAiError(tc("errorNetwork"))
    } finally {
      clearTimeout(timer)
      setAiLoading(false)
    }
  }

  // Filtered + sorted deals
  // D2 sort support: totalScore per deal, computed once per data change —
  // the comparator must not re-parse JSON O(n log n) times.
  const meddpiccScores = useMemo(
    () => new Map(deals.map(d => [d.id, summarizeMeddpicc(parseMeddpicc(d.meddpicc)).totalScore])),
    [deals],
  )

  // The server has already searched, filtered and sorted. Only MEDDPICC is
  // ordered here: its score lives in JSON, so the server sends those newest-first.
  const filteredDeals = useMemo(() => {
    if (sortBy !== "meddpicc") return deals
    return [...deals].sort((a, b) => (meddpiccScores.get(b.id) ?? 0) - (meddpiccScores.get(a.id) ?? 0))
  }, [deals, sortBy, meddpiccScores])

  const kanbanDeals = filteredDeals.map(d => ({
    id: d.id,
    name: d.name,
    company: d.company?.name || "",
    valueAmount: d.valueAmount,
    currency: d.currency,
    stage: d.stage,
    assignedTo: d.assignedTo || "",
    probability: d.probability,
    stageChangedAt: d.stageChangedAt,
    nextTask: d.nextTask || null,
    meddpicc: d.meddpicc,
  }))

  const [moveError, setMoveError] = useState<string | null>(null)

  const handleDealMove = useCallback(async (dealId: string, newStage: string) => {
    setMoveError(null)
    setDeals(prev => prev.map(d => d.id === dealId ? { ...d, stage: newStage } : d))
    try {
      const res = await fetch(`/api/v1/deals/${dealId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify({ stage: newStage }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        if (data?.validationErrors?.length) {
          setMoveError(data.validationErrors.map((e: any) => e.message).join(". "))
        } else {
          setMoveError(data?.error || "Failed to move deal")
        }
        fetchDeals()
      }
    } catch {
      setMoveError(tc("errorNetwork"))
      fetchDeals()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, fetchDeals])

  const handleDelete = async () => {
    if (!deleteId) return
    await fetch(`/api/v1/deals/${deleteId}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    fetchDeals()
  }

  // Карточки «Выиграно»/«Проиграно» над канбаном: по смыслу стадии, иначе
  // самая крупная сделка организации (CLOSED_WON) в сумму не попадает, а
  // конверсия во вкладке «Аналитика» считается от заниженного знаменателя.
  // Считается по серверным итогам всей воронки, а не по загруженной странице
  // (и не по результату поиска).
  const stageTotalRows = (stageTotals || []).map(r => ({
    stage: r.stage,
    valueAmount: r.value ?? 0,
    currency: r.currency,
    count: r.count,
    hasValue: r.value !== null,
  }))
  const wonDeals = stageTotalRows.filter(r => canonicalDealStage(r.stage) === "WON")
  // Сделок во всей воронке — заголовок и «N / всего» у поиска.
  const boardTotal = stageTotals ? stageTotalRows.reduce((n, r) => n + r.count, 0) : total
  const lostCount = deals.filter(d => canonicalDealStage(d.stage) === "LOST").length

  // Деньги на этом экране группируются по валюте и НИКОГДА не складываются
  // между валютами: доска с 12 000 USD и 8 000 AZN складывала их в одно
  // число под знаком маната — числа, которого нет ни в одной валюте.
  // Почему группируем, а не переводим по курсу — `src/lib/deal-money.ts`.
  const openDeals = useMemo(
    () => deals.filter(d => {
      const canonical = canonicalDealStage(d.stage)
      return canonical !== "WON" && canonical !== "LOST"
    }),
    [deals],
  )
  // Сервер считает сводку по ВСЕЙ воронке, а `deals` — это страница на 200
  // записей. Поэтому ведущая цифра берётся из сводки, а клиентский расчёт
  // остаётся запасным путём для ответа без `byCurrency` (старый кэш SW).
  const pipelineBuckets = useMemo(
    () => (pipelineSummary?.byCurrency?.length
      ? pipelineSummary.byCurrency.map(b => ({ currency: b.currency, value: b.value, count: b.count }))
      : bucketByCurrency(openDeals)),
    [pipelineSummary, openDeals],
  )
  const { primary: pipelinePrimary, extras: pipelineExtras } = leadBucket(pipelineBuckets)
  const pipelineExtrasLabel = formatExtras(pipelineExtras)
  const singleCurrency = pipelineBuckets.length <= 1
  const weightedValue = pipelineSummary?.byCurrency?.length
    ? pipelineSummary.byCurrency.find(b => b.currency === pipelinePrimary.currency)?.weighted ?? 0
    : weightedForCurrency(openDeals, pipelinePrimary.currency)
  const { primary: wonPrimary, extras: wonExtras } = leadBucket(bucketByCurrency(wonDeals), pipelinePrimary.currency)
  const wonExtrasLabel = formatExtras(wonExtras)
  const openCount = pipelineBuckets.reduce((n, b) => n + b.count, 0)

  // Вкладка «Аналитика» строит все свои графики из одного массива сделок.
  // Отдать ей смесь валют — значит снова показать сумму, которой нет; поэтому
  // она видит только главную валюту, а под KPI пишется, сколько сделок из-за
  // этого не попало в расчёт.
  const analyticsDeals = useMemo(
    () => deals.filter(d => currencyOf(d) === pipelinePrimary.currency),
    [deals, pipelinePrimary.currency],
  )
  const analyticsExcluded = deals.length - analyticsDeals.length
  const analyticsLostCount = analyticsDeals.filter(d => canonicalDealStage(d.stage) === "LOST").length

  const stageNames = useMemo(() => {
    // Стадии воронки в её порядке — и следом те, что встречаются в данных, но
    // в воронке не описаны. Раньше вторые отбрасывались, и сделка в такой
    // стадии исчезала с экрана целиком: колонки для неё на доске нет, чипа
    // фильтра тоже не было. На проде это два реальных случая — `lead` строчными
    // рядом с `LEAD` и `CLOSED_WON` рядом с `WON`: сумма чипов давала 17 при
    // 19 сделках в заголовке, а у сегмента полосы не было подписи.
    const present = [...new Set([
      ...deals.map(d => d.stage),
      ...stageTotalRows.map(r => r.stage),
      ...((pipelineSummary?.byStage || []).map((s: any) => s.name)),
    ])]
    if (STAGES.length === 0) return present
    const defined = STAGES.map((s: any) => s.key).filter((k: string) => present.includes(k))
    return [...defined, ...present.filter((name: string) => !defined.includes(name))]
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deals, STAGES, pipelineSummary, stageTotals])

  // Стадии перечислялись на экране трижды: чипы фильтра, полоса и подпись под
  // ней. Осталось одно место — легенда под полосой, она же и фильтр. Каждая
  // стадия — открытая и закрытая — берёт число и сумму из серверных итогов по
  // всей воронке (`stageTotals`), по валютам: не из загруженной страницы и не
  // из результата поиска, иначе чип «Выиграно» обнулялся бы от фильтра.
  const legendStages = useMemo(() => {
    return stageNames.map((name: string) => {
      const rows = stageTotalRows.filter(r => r.stage === name)
      // Своя валюта стадии: выигранная сделка в долларах, подписанная манатом
      // главной воронки, — ровно тот дефект, который здесь чинился.
      const stageBuckets = bucketByCurrency(rows)
      const { primary } = leadBucket(stageBuckets, pipelinePrimary.currency)
      return {
        name,
        count: rows.reduce((n, r) => n + r.count, 0),
        value: primary.value,
        currency: primary.currency,
        showMoney: stageBuckets.length <= 1 && rows.every(r => r.hasValue),
      }
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageNames, stageTotals, pipelinePrimary.currency])
  const legendTotalCount = legendStages.reduce((n, stage) => n + stage.count, 0)

  const getStageLabel = (stage: string) => {
    const s = STAGES.find((st: any) => st.key === stage)
    return s?.label || stage
  }

  const getStageColor = (stage: string) => {
    const s = STAGES.find((st: any) => st.key === stage)
    return s?.color || STAGE_COLORS.LEAD
  }

  // A group or a filter value in words: the stage's name, the person, the month; «not set» said as such.
  // Not Intl directly: Chrome has no Azerbaijani month names and wrote «2026 M10».
  const monthFormat = createDateFormatter(locale, { month: "long", year: "numeric", timeZone: "UTC" })
  function groupLabel(column: string, key: string, label: string | null): string {
    const def = isOwnColumn(column) ? ownFieldOf(column) : null
    if (key === "") {
      if (column === "owner") return tlf("noOwner")
      if (column === "company") return tlf("noCompany")
      if (column === "expectedClose") return tlf("noDate")
      return tlf("notSet")
    }
    if (column === "stage") return getStageLabel(key)
    if (column === "expectedClose") return /^\d{4}-\d{2}$/.test(key) ? monthFormat.format(`${key}-01T00:00:00Z`) : key
    if (def?.fieldType === "boolean") return key === "true" ? tlf("yes") : tlf("no")
    if (column === "owner" || column === "company") return label ?? tlf("unknown")
    return key
  }
  // A filter in force, as its chip says it.
  const filterChipText = (column: string, filter: ColumnFilter): string => {
    const name = isOwnColumn(column) ? ownFieldOf(column)?.fieldLabel ?? column : columnLabel(column)
    let what: string
    if ("empty" in filter) what = tlf("notSet")
    else if ("values" in filter) {
      const words = filter.values.map(v => filterLabels[column]?.[v] ?? (column === "owner" || column === "company" ? null : groupLabel(column, v, null)))
      what = words.every(Boolean) ? (words as string[]).join(", ") : tlf("valuesCount", { count: filter.values.length })
    } else if ("contains" in filter) what = `«${filter.contains}»`
    else {
      const kind = columnFilterKind(column, ownAccess.fields)
      const show = (v?: string) => (v === undefined ? "" : kind === "date" ? formatDay(v) : Number(v).toLocaleString(locale))
      what = filter.min !== undefined && filter.max !== undefined
        ? tlf("between", { from: show(filter.min), to: show(filter.max) })
        : filter.min !== undefined ? tlf("fromOnly", { from: show(filter.min) }) : tlf("toOnly", { to: show(filter.max) })
    }
    return `${name}: ${what}`
  }
  const formatDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC" })

  if (loading) {
    return (
      <div className={"space-y-6"}>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <div className="animate-pulse"><div className="h-96 bg-muted rounded-lg" /></div>
      </div>
    )
  }

  // No deal at all under this pipeline — not «nothing under this search or filter».
  const firstLook = total === 0 && deals.length === 0 && !search && stageFilter === "all" && offerFilter === "all" && Object.keys(columnFilters).length === 0

  const tabs = [
    { mode: "analytics" as const, Icon: BarChart3, label: tc("analytics"), tourId: undefined },
    { mode: "kanban"    as const, Icon: Columns3,  label: tc("kanban"),    tourId: "deals-kanban" },
    { mode: "list"      as const, Icon: List,      label: tc("list"),      tourId: undefined },
  ]

  // One row of the table — the same in the plain list and inside a group.
  const renderDealRow = (deal: Deal) => (
    <tr
      key={deal.id}
      className={cn(
        "border-b border-border last:border-0 transition-colors hover:bg-muted/50 group",
        selectedDealIds.has(deal.id) && "bg-primary/[0.04]",
      )}
    >
      {/* Bulk-select cell */}
      <td className="px-3 py-3" onClick={e => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => toggleDealSelect(deal.id)}
          aria-label={tc("selectRow")}
          className="p-0.5 rounded hover:bg-muted"
        >
          {selectedDealIds.has(deal.id)
            ? <CheckSquare className="h-4 w-4 text-primary" />
            : <Square className="h-4 w-4 text-muted-foreground" />}
        </button>
      </td>
      {/* Name (click → /deals/[id], double-click → rename inline) */}
      <td className="px-4 py-3">
        <div className="font-medium text-foreground">
          <InlineTitleCell
            value={deal.name}
            onSave={(v) => inlineUpdate(deal.id, { name: v })}
            onOpen={() => router.push(`/deals/${deal.id}`)}
            readOnly={namesByRule}
          />
        </div>
      </td>
      {shownColumns.map((id) => {
        switch (id) {
          case "company":
            return (
              <td key={id} className="px-4 py-3 text-muted-foreground">
                {deal.company?.name || "—"}
              </td>
            )
          case "value":
            // Inline editable number — validates NaN/empty.
            return (
              <td key={id} className="px-4 py-3 text-right tabular-nums text-foreground whitespace-nowrap">
                <div className="inline-flex items-center gap-1 justify-end">
                  <InlineTextCell
                    value={String(deal.valueAmount)}
                    inputType="number"
                    placeholder="0"
                    onSave={(v) => inlineUpdateNumber(deal.id, "valueAmount", v, { min: 0, max: 999999999 })}
                  />
                  <span className="text-xs text-muted-foreground">{deal.currency}</span>
                </div>
              </td>
            )
          case "stage":
            return (
              <td key={id} className="px-4 py-3">
                <InlineStageCell
                  value={deal.stage}
                  stages={STAGES}
                  getColor={getStageColor}
                  getLabel={getStageLabel}
                  onSave={(v) => inlineUpdate(deal.id, { stage: v })}
                />
              </td>
            )
          case "probability":
            // Inline editable 0-100 — validates + clamps.
            return (
              <td key={id} className="px-4 py-3 text-center">
                <div className={cn(
                  "inline-flex items-center text-sm font-medium tabular-nums",
                  deal.probability >= 70 ? "text-emerald-600 dark:text-emerald-400" :
                  deal.probability >= 40 ? "text-amber-600 dark:text-amber-400" :
                  "text-muted-foreground"
                )}>
                  <InlineTextCell
                    value={String(deal.probability)}
                    inputType="number"
                    placeholder="0"
                    onSave={(v) => inlineUpdateNumber(deal.id, "probability", v, { min: 0, max: 100, allowZero: true })}
                  />
                  <span>%</span>
                </div>
              </td>
            )
          case "meddpicc":
            return (
              <td key={id} className="px-4 py-3">
                <MeddpiccChips meddpicc={deal.meddpicc} />
              </td>
            )
          case "offers":
            return (
              <td key={id} className="px-4 py-3">
                <span className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium",
                  (deal._count?.offers ?? 0) > 0
                    ? "bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300"
                    : "bg-muted text-muted-foreground",
                )}>
                  <FileText className="h-3 w-3" />
                  {(deal._count?.offers ?? 0) > 0
                    ? t("offerCount", { count: deal._count?.offers ?? 0 })
                    : t("offerNone")}
                </span>
              </td>
            )
          case "expectedClose":
            return (
              <td key={id} className="px-4 py-3 text-muted-foreground text-sm">
                <InlineDateCell
                  value={deal.expectedClose}
                  status=""
                  onSave={(v) => inlineUpdate(deal.id, { expectedClose: v })}
                />
              </td>
            )
          case "owner":
            return <td key={id} className="px-4 py-3 text-muted-foreground">{deal.assignedToName || "—"}</td>
          case "createdAt":
            return <td key={id} className="px-4 py-3 text-muted-foreground text-sm whitespace-nowrap">{new Date(deal.createdAt).toLocaleDateString(locale)}</td>
          case "stageChangedAt":
            return (
              <td key={id} className="px-4 py-3 text-muted-foreground text-sm whitespace-nowrap">
                {deal.stageChangedAt ? new Date(deal.stageChangedAt).toLocaleDateString(locale) : "—"}
              </td>
            )
          case "code":
            return (
              <td key={id} className="px-4 py-3 text-sm font-semibold tabular-nums whitespace-nowrap" data-deal-code-cell>
                {deal.code || "—"}
              </td>
            )
          default: {
            // One of the organisation's own fields: edited in place by whoever
            // may change it, read by everyone else.
            const def = ownFieldOf(id)
            if (!def) return null
            const value = (deal.customFields ?? {})[def.fieldName] ?? null
            const mayChange = ownAccess.editable && (!def.adminOnly || ownAccess.mayChangeLocked)
            return (
              <td key={id} data-own-cell={def.fieldName} className={cn("px-4 py-3 text-sm", def.fieldType === "number" && "text-right tabular-nums")}>
                {def.fieldType === "multiselect" ? (
                  mayChange ? (
                    <OwnMultiCell
                      fieldName={def.fieldName}
                      label={def.fieldLabel}
                      options={def.options}
                      value={value}
                      onSave={(v) => inlineUpdate(deal.id, { customFields: { [def.fieldName]: v } })}
                    />
                  ) : <OwnMultiChips value={chosenOf(value)} />
                ) : mayChange && def.fieldType === "date" ? (
                  // «completed»: a day of the organisation's own is a fact, not a deadline — never red.
                  <InlineDateCell
                    text={ownValueText(def, value as OwnFieldValue | null)}
                    value={typeof value === "string" ? value : null}
                    status="completed"
                    onSave={(v) => inlineUpdate(deal.id, { customFields: { [def.fieldName]: v } })}
                  />
                ) : mayChange ? (
                  <InlineCustomFieldCell
                    def={{ ...def, isActive: true }}
                    value={value}
                    onSave={(v) => inlineUpdate(deal.id, { customFields: { [def.fieldName]: v === "" ? null : v } })}
                  />
                ) : (
                  <span className="text-muted-foreground">{ownValueText(def, value as OwnFieldValue | null) ?? "—"}</span>
                )}
              </td>
            )
          }
        }
      })}
      {/* Actions */}
      <td className="px-4 py-3 text-right" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-0.5 justify-end opacity-50 hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <button
            onClick={(e) => { e.stopPropagation(); setEditDeal(deal); setFormOpen(true) }}
            className="p-1.5 rounded-md hover:bg-muted transition-colors"
            title={t("editDeal")}
          >
            <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); setDeleteId(deal.id); setDeleteName(deal.name) }}
            className="p-1.5 rounded-md hover:bg-muted transition-colors"
            title={t("deleteDealBtn")}
          >
            <Trash2 className="h-3.5 w-3.5 text-[#FF4D00]" />
          </button>
        </div>
      </td>
    </tr>
  )

  // One card of the phone list — the same in the plain list and inside a group.
  const renderDealCard = (deal: Deal) => {
    const probColor = deal.probability >= 70
      ? "text-emerald-600 dark:text-emerald-400"
      : deal.probability >= 40
      ? "text-amber-600 dark:text-amber-400"
      : "text-muted-foreground"
    const stageColor = getStageColor(deal.stage)
    const isSelected = selectedDealIds.has(deal.id)
    return (
      <div
        key={deal.id}
        className={cn(
          "rounded-xl border border-border bg-card p-3 shadow-[0_1px_3px_rgba(0,0,0,0.05)]",
          isSelected && "ring-1 ring-primary/40 bg-primary/[0.04]",
        )}
      >
        <div className="flex items-start gap-2">
          {/* Bulk select — 44px touch target via padding */}
          <button
            type="button"
            onClick={() => toggleDealSelect(deal.id)}
            aria-label={tc("selectRow")}
            className="flex h-11 w-6 items-center justify-center -ml-1 shrink-0"
          >
            {isSelected
              ? <CheckSquare className="h-4 w-4 text-primary" />
              : <Square className="h-4 w-4 text-muted-foreground" />}
          </button>
          <button
            type="button"
            onClick={() => router.push(`/deals/${deal.id}`)}
            className="flex-1 min-w-0 text-left"
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-medium leading-snug break-words flex-1">{deal.name}</h3>
              <div className="text-right shrink-0">
                <div className="text-base font-semibold tabular-nums whitespace-nowrap">
                  {deal.valueAmount.toLocaleString()} <span className="text-xs text-muted-foreground">{deal.currency}</span>
                </div>
                <div className={cn("text-xs font-medium tabular-nums", probColor)}>
                  {deal.probability}%
                </div>
              </div>
            </div>
            {deal.company?.name && (
              <div className="text-xs text-muted-foreground mt-0.5">{deal.company.name}</div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: stageColor }} />
                <span className="font-medium">{getStageLabel(deal.stage)}</span>
              </span>
              {deal.expectedClose && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Calendar className="h-3 w-3" />
                  {new Date(deal.expectedClose).toLocaleDateString(locale)}
                </span>
              )}
              <span className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium",
                (deal._count?.offers ?? 0) > 0
                  ? "bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300"
                  : "bg-muted text-muted-foreground",
              )}>
                <FileText className="h-3 w-3" />
                {(deal._count?.offers ?? 0) > 0
                  ? t("offerCount", { count: deal._count?.offers ?? 0 })
                  : t("offerNone")}
              </span>
            </div>
            {(() => {
              // A phone card keeps its own layout; what the person added to the
              // table — the owner, the code and the organisation's own fields — follows it.
              const extra: { id: string; label: string; text: string }[] = []
              for (const id of shownColumns) {
                if (extra.length >= 4) break
                if (id === "owner" && deal.assignedToName) extra.push({ id, label: columnLabel(id), text: deal.assignedToName })
                if (id === "code" && deal.code) extra.push({ id, label: columnLabel(id), text: deal.code })
                const def = isOwnColumn(id) ? ownFieldOf(id) : null
                const text = def ? ownValueText(def, ((deal.customFields ?? {})[def.fieldName] ?? null) as OwnFieldValue | null) : null
                if (def && text) extra.push({ id, label: def.fieldLabel, text })
              }
              return extra.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs" data-card-columns>
                  {extra.map((item) => (
                    <span key={item.id} className="text-muted-foreground">{item.label}: <span className="text-foreground">{item.text}</span></span>
                  ))}
                </div>
              )
            })()}
          </button>
          <div className="flex flex-col gap-1 shrink-0">
            <button
              type="button"
              onClick={() => { setEditDeal(deal); setFormOpen(true) }}
              aria-label={t("editDeal")}
              className="h-11 w-11 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => { setDeleteId(deal.id); setDeleteName(deal.name) }}
              aria-label={t("deleteDealBtn")}
              className="h-11 w-11 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-red-50 dark:hover:bg-red-900/20 hover:text-red-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={"space-y-5"}>

      {/* ── Заголовок, режим просмотра и действия — одной строкой ──
           Раньше это были две полосы поверх ещё пяти: до первой сделки экран
           показывал только органы управления. Заголовок держит строку слева,
           переключатель режима идёт следом, действия прижаты вправо. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2 max-sm:flex-wrap">
            {t("title")}
            <TourReplayButton tourId="deals" />
            <HelpButton slug="deals" variant="label" />
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("totalDeals", { count: boardTotal })}
          </p>
        </div>

        {/* Вкладки и действия — одна группа: при переносе на узком экране они
            уезжают вниз вместе и остаются прижатыми вправо, а не оставляют
            дыру посередине строки. */}
        <div className="flex flex-wrap items-center gap-2 ml-auto max-sm:w-full">
        <div data-crm-tabs="" className="flex border border-border rounded-lg p-1 bg-muted/30 w-fit max-sm:w-full">
          {tabs.map(({ mode, Icon, label, tourId }) => (
            <button data-crm-tab="" data-state={tab === mode ? "active" : "inactive"}
              key={mode}
              data-tour-id={tourId}
              onClick={() => setTab(mode)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-md transition-all max-sm:flex-auto max-sm:justify-center max-sm:px-1.5 max-sm:[&_svg]:hidden",
                tab === mode
                  ? "bg-background shadow-sm font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              )}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-2 max-sm:w-full max-sm:flex-wrap">
          {pipelines.length > 1 && (
            <select
              data-tour-id="deals-pipeline-select"
              value={selectedPipelineId}
              onChange={e => setSelectedPipelineId(e.target.value)}
              className="border border-input rounded-lg py-2 px-3 text-sm bg-background text-foreground cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring max-sm:min-w-0 max-sm:flex-[1_1_96px] max-sm:px-2"
            >
              {pipelines.map(p => (
                <option key={p.id} value={p.id}>{p.name}{p.isDefault ? " ★" : ""}</option>
              ))}
            </select>
          )}
          {(tab === "kanban" || tab === "list") && (
            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value)}
              className="border border-input rounded-lg py-2 px-3 text-sm bg-background text-foreground cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring max-sm:min-w-0 max-sm:flex-[1_1_96px] max-sm:px-2"
            >
              <option value="newest">{t("sortNewest")}</option>
              <option value="oldest">{t("sortOldest")}</option>
              <option value="value_desc">{t("sortAmountDesc")}</option>
              <option value="value_asc">{t("sortAmountAsc")}</option>
              <option value="name">{t("sortNameAsc")}</option>
              <option value="meddpicc">MEDDPICC</option>
              <option value="probability">{t("winProbability")} ↓</option>
              <option value="close_date">{t("expectedClose")} ↑</option>
              {(() => {
                // An order chosen in the head of an own field's column.
                const own = parseOwnSort(sortBy)
                return own && (
                  <option value={sortBy}>{ownAccess.fields.find(f => f.fieldName === own.field)?.fieldLabel ?? own.field} {own.direction === "asc" ? "↑" : "↓"}</option>
                )
              })()}
            </select>
          )}
          <button
            data-tour-id="deals-new"
            onClick={() => { setEditDeal(undefined); setFormOpen(true) }}
            className={cn(
              "flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors rounded-lg max-sm:flex-auto max-sm:justify-center max-sm:whitespace-nowrap",
              // while the first look carries the filled button, this one is an outline: one filled button a screen
              firstLook ? "border border-border text-foreground hover:bg-muted" : "bg-primary text-primary-foreground hover:bg-primary/90",
            )}
            data-crm-button={firstLook ? "outline" : "default"}
          >
            <Plus className="h-4 w-4" />
            {t("newDeal")}
          </button>
        </div>
        </div>
      </div>

      <DidYouKnow page="deals" className="mb-1" />

      {/* ── Сводка воронки и строка поиска ──
          До первой сделки экран показывал семь горизонтальных полос: заголовок,
          вкладки, поиск, чипы стадий, кнопку ИИ, четыре карточки метрик, полосу
          воронки и подпись под ней. Осталось две — карточка сводки (одна
          главная цифра, три вспомогательных, полоса и легенда, она же фильтр по
          стадиям) и строка поиска. Блок общий для доски и списка: фильтр по
          стадиям нужен обоим режимам. */}
      {(tab === "kanban" || tab === "list") && !firstLook && (
        <>
          <div data-tour-id="deals-summary" className="rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
              <div className="min-w-0">
                <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t("statPipelineValue")}
                  <InfoHint text={t("hintPipelineValue")} size={12} />
                </p>
                <p className="mt-1 text-3xl sm:text-4xl font-semibold leading-none tracking-tight tabular-nums">
                  {formatBucket(pipelinePrimary)}
                </p>
                {pipelineExtrasLabel && (
                  <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                    {pipelineExtrasLabel}
                    <InfoHint text={t("mixedCurrencyHint")} size={12} />
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-end gap-x-7 gap-y-3 sm:ml-auto">
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("weightedBar")}</p>
                  <p className="mt-0.5 text-lg font-semibold leading-tight tabular-nums">
                    {formatBucket({ currency: pipelinePrimary.currency, value: weightedValue, count: pipelinePrimary.count })}
                  </p>
                </div>
                <div>
                  <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {t("statWon")}
                    <InfoHint text={t("hintWonValue")} size={12} />
                  </p>
                  <p className="mt-0.5 flex items-center gap-1 text-lg font-semibold leading-tight tabular-nums text-emerald-600 dark:text-emerald-400">
                    {formatBucket(wonPrimary)}
                    {wonExtrasLabel && (
                      <span className="text-xs font-normal text-muted-foreground" title={wonExtrasLabel}>
                        {wonExtrasLabel}
                      </span>
                    )}
                  </p>
                </div>
                <div>
                  <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {t("statLost")}
                    <InfoHint text={t("hintLostCount")} size={12} />
                  </p>
                  <p className="mt-0.5 text-lg font-semibold leading-tight tabular-nums text-red-600 dark:text-red-400">
                    {lostCount}
                  </p>
                </div>
              </div>
            </div>

            {pipelineSummary && pipelineSummary.byStage.length > 0 && (
              <div className="mt-4 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted">
                  {pipelineSummary.byStage.map((s: any) => {
                    // На доске с одной валютой полоса показывает доли по
                    // деньгам. Если валют несколько, складывать их нельзя —
                    // тогда доли считаются по числу сделок, и легенда рядом
                    // перестаёт называть суммы.
                    const pct = singleCurrency
                      ? (pipelineSummary.total > 0 ? (s.value / pipelineSummary.total) * 100 : 0)
                      : (openCount > 0 ? (s.count / openCount) * 100 : 0)
                    const stageInfo = STAGES.find((st: any) => st.key === s.name)
                    const money = formatBucket({ currency: pipelinePrimary.currency, value: s.value, count: s.count })
                    const weighted = formatBucket({ currency: pipelinePrimary.currency, value: s.weighted, count: s.count })
                    return (
                      <div
                        key={s.name}
                        className="h-full rounded-sm transition-all"
                        style={{
                          width: `${Math.max(pct, 2)}%`,
                          backgroundColor: stageInfo?.color || STAGE_COLORS.LEAD,
                        }}
                        title={singleCurrency
                          ? `${stageInfo?.label || s.name}: ${money} (${t("weightedTooltip")} ${weighted})`
                          : `${stageInfo?.label || s.name}: ${s.count}`}
                      />
                    )
                })}
              </div>
            )}

            {/* Легенда полосы — она же единственный фильтр по стадиям.
                Рисуется отдельно от полосы: полоса живёт из серверной сводки
                по ОТКРЫТЫМ сделкам, и когда открытых нет (всё закрыто, либо
                так отработало правило видимости), фильтр вместе с полосой
                исчезал с экрана — а сброс фильтра, восстановленного из
                сохранённого представления, нажать было бы нечем. */}
            {legendStages.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <button
                  type="button"
                  onClick={() => setStageFilter("all")}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs transition-colors",
                    stageFilter === "all"
                      ? "crm-choice-selected"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tc("all")} <span className="tabular-nums">{legendTotalCount}</span>
                </button>
                {legendStages.map((stage) => {
                  const stageInfo = STAGES.find((st: any) => st.key === stage.name)
                  const active = stageFilter === stage.name
                  return (
                    <button
                      key={stage.name}
                      type="button"
                      onClick={() => setStageFilter(active ? "all" : stage.name)}
                      className={cn(
                        "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-colors",
                        active ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: stageInfo?.color || STAGE_COLORS.LEAD }} />
                      <span className="truncate">{stageInfo?.label || stage.name}</span>
                      {stage.showMoney && stage.value > 0 && (
                        <span className="font-semibold text-foreground tabular-nums">
                          {formatBucket({ currency: stage.currency, value: stage.value, count: stage.count })}
                        </span>
                      )}
                      <span className="tabular-nums">· {stage.count}</span>
                    </button>
                  )
              })}
            </div>
            )}
          </div>

          {/* Поиск, фильтр по предложениям и счётчик — одна строка. Полоса
              чипов стадий, которая стояла под ней, уехала в легенду сводки. */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-[260px] max-w-full">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                placeholder={t("searchPlaceholder")}
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-full border border-input rounded-lg py-2 pl-9 pr-3 text-sm bg-background focus:outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/60"
              />
            </div>
            <select
              value={offerFilter}
              onChange={(event) => setOfferFilter(event.target.value as "all" | "with" | "without")}
              className="h-9 rounded-lg border border-input bg-background px-3 text-sm"
              aria-label={t("offerFilter")}
            >
              <option value="all">{t("offerFilterAll")}</option>
              <option value="with">{t("offerFilterWith")}</option>
              <option value="without">{t("offerFilterWithout")}</option>
            </select>
            {(search || stageFilter !== "all" || offerFilter !== "all") && (
              <span className="text-xs text-muted-foreground tabular-nums">
                {total} / {boardTotal}
              </span>
            )}
          </div>
        </>
      )}

      {/* ── Da Vinci AI button ──
           Только на вкладке «Аналитика»: на канбане фиолетовая кнопка была
           третьим конкурирующим акцентом рядом с оранжевой «Новая сделка» и
           цветной полосой стадий, а звала она именно в аналитику. */}
      {tab === "analytics" && (
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={runAiAnalysis}
          disabled={aiLoading || boardTotal === 0}
          className="gap-1.5"
        >
          {aiLoading ? (
            <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
          ) : (
            <span className="relative mr-1.5 flex h-4 w-4 items-center justify-center">
              <Sparkles className="h-4 w-4 animate-pulse" />
            </span>
          )}
          Da Vinci {tc("analytics").toLowerCase()}
        </Button>
      </div>
      )}

      {/* ── Da Vinci AI result card ── */}
      {aiOpen && tab === "analytics" && (
        <div className="crm-panel p-5">
          <div className="flex justify-between items-center mb-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-muted">
                <Sparkles className="h-4 w-4 text-muted-foreground" />
              </div>
              <h3 className="text-sm font-semibold">Da Vinci — {t("title")}</h3>
            </div>
            <button onClick={() => { setAiOpen(false); setAiResult(null) }} className="p-1 rounded-md hover:bg-muted transition-colors">
              <X className="h-4 w-4" />
            </button>
          </div>
          {aiLoading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {tc("loading")}...
            </div>
          )}
          {aiError && (
            <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-900/20 dark:border-red-800 p-4 text-sm text-red-700 dark:text-red-400">
              {aiError}
            </div>
          )}
          {aiResult && (
            <div className="text-sm whitespace-pre-wrap leading-relaxed">{aiResult}</div>
          )}
        </div>
      )}

      {/* ── Content ── */}
      {firstLook && tab !== "analytics" ? (
        // No deal at all: what a deal is and how to add the first, not an empty board and a zero summary.
        <ListFirstLook
          list="deals"
          title={look.title}
          text={look.text}
          primary={{ label: look.add, onClick: () => { setEditDeal(undefined); setFormOpen(true) } }}
          examples={look.examples}
        />
      ) : tab === "analytics" ? (
        <DealsAnalytics
          deals={analyticsDeals.map(d => ({
            id: d.id,
            title: d.name,
            value: d.valueAmount,
            stage: d.stage,
            probability: d.probability,
            company: d.company ? { name: d.company.name } : undefined,
            expectedCloseDate: d.expectedClose || undefined,
            createdAt: d.createdAt,
          }))}
          pipelineValue={pipelinePrimary.value}
          wonValue={wonPrimary.value}
          lostCount={analyticsLostCount}
          wonCount={wonPrimary.count}
          currency={pipelinePrimary.currency}
          excludedNote={analyticsExcluded > 0 ? t("mixedCurrencyHint") : null}
        />
      ) : tab === "list" ? (
        /* ── LIST VIEW ── */
        <>
        {/* Bulk-actions bar — Roadmap #19 Phase B. List view only.
            Stage selector + reassign use the same `handleBulkAction` dispatcher
            wired to `/api/v1/deals/bulk`. */}
        <EntityBulkBar
          selectedCount={selectedDealIds.size}
          onClearSelection={() => setSelectedDealIds(new Set())}
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs text-muted-foreground">{t("bulkSetStage")}</span>
            <select
              key={stageMenuKey}
              defaultValue=""
              onChange={(e) => {
                const stage = e.target.value
                if (!stage) return
                handleBulkAction("update_stage", stage)
                // Force remount so the select returns to the "Move to..."
                // placeholder. Controlled approach without mutating
                // event.target.value (architect P1 fix on `ccc60f91`).
                setStageMenuKey(k => k + 1)
              }}
              className="h-8 px-2 rounded-md border border-input bg-card text-xs"
              aria-label={t("bulkSetStage")}
            >
              <option value="" disabled>{t("bulkSetStage")}</option>
              {STAGES.map((s: { key: string; label: string }) => (
                <option key={s.key} value={s.key}>{s.label}</option>
              ))}
            </select>
          </div>
          {/* Phase F: reassign popover. Endpoint already supported it; UI was the gap. */}
          <UserPicker
            module="sales"
            orgId={orgId ? String(orgId) : undefined}
            onSelect={(userId) => handleBulkAction("reassign", userId ?? "")}
          />
          <Button
            variant="destructive"
            size="sm"
            className="gap-1 ml-auto"
            onClick={() => setBulkConfirmAction("delete")}
          >
            <Trash2 className="h-3.5 w-3.5" /> {tc("delete")}
          </Button>
        </EntityBulkBar>

        {/* Roadmap #20 — saved-view chips */}
        <SavedViewBar
          entityType="deals"
          currentFilters={currentFiltersSnapshot}
          onApply={applySavedView}
          onDefaultLoad={applySavedView}
          pendingChange={pendingView}
          onRevert={() => { setColumns(savedColumns); setColumnFilters(savedFilters); setGroupBy(savedGroupBy) }}
          onViewSaved={(view) => {
            const f = (view.filters as Record<string, unknown> | null) ?? {}
            setSavedColumns(readColumns(f.columns))
            setSavedFilters(readColumnFilters(f.columnFilters))
            setSavedGroupBy(typeof f.groupBy === "string" ? f.groupBy : "")
          }}
          onCleared={() => { setSavedColumns(null); setSavedFilters({}); setSavedGroupBy("") }}
          trailing={<ColumnChooserButton count={shownColumns.length + 1} open={columnsOpen} onToggle={() => setColumnsOpen((open) => !open)} />}
        />
        {columnsOpen && (
          <ColumnChooserPanel
            columns={shownColumns}
            onChange={setColumns}
            catalog={columnCatalog}
            standardLabel={columnLabel}
            ownFields={ownAccess.fields}
            nameLabel={tc("name")}
            onClose={() => setColumnsOpen(false)}
            defineFor={ownAccess.mayDefine ? "deal" : null}
            onFieldCreated={fetchOwnFields}
          />
        )}

        {/* Grouping and the filters in force (src/lib/deals/list-filters.ts) */}
        <div className="flex flex-wrap items-center gap-2" data-list-grouping>
          <label htmlFor="deals-group-by" className="text-xs text-muted-foreground">{tlf("groupBy")}</label>
          <select
            id="deals-group-by"
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value)}
            className="h-8 rounded-md border border-input bg-card px-2 text-xs"
          >
            <option value="">{tlf("noGrouping")}</option>
            {["stage", "owner", "company", "expectedClose"].map(id => (
              <option key={id} value={id}>{id === "expectedClose" ? tlf("byCloseMonth") : columnLabel(id)}</option>
            ))}
            {ownAccess.fields.filter(f => groupableColumn(`own:${f.fieldName}`, ownAccess.fields)).map(f => (
              <option key={f.fieldName} value={`own:${f.fieldName}`}>{f.fieldLabel}</option>
            ))}
          </select>
          <div className="min-w-0 flex-1 basis-[260px]">
            <ActiveFilters
              chips={Object.entries(columnFilters).map(([column, filter]) => ({ column, text: filterChipText(column, filter) }))}
              onRemove={(column) => setColumnFilter(column, null)}
              onClear={() => { setColumnFilters({}); setFilterOpen(null) }}
              total={grouped ? groupsTotal : total}
            />
          </div>
        </div>
        {filterOpen && (() => {
          const kind = columnFilterKind(filterOpen.column, ownAccess.fields)
          if (!kind) return null
          const own = isOwnColumn(filterOpen.column) ? ownFieldOf(filterOpen.column) : null
          return (
            <ColumnFilterPopover
              key={filterOpen.column}
              anchor={filterOpen.anchor}
              columnLabel={own ? own.fieldLabel : columnLabel(filterOpen.column)}
              kind={kind}
              current={columnFilters[filterOpen.column]}
              loadOptions={() => loadFilterOptions(filterOpen.column)}
              money={filterOpen.column === "value"}
              canBeEmpty={!!own || filterOpen.column === "expectedClose" || filterOpen.column === "stageChangedAt"}
              onApply={(filter, labels) => setColumnFilter(filterOpen.column, filter, labels)}
              onClose={() => setFilterOpen(null)}
            />
          )
        })()}

        {sortDeclined && (
          <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">{tlc("sortDeclined")}</p>
        )}
        {/* Mobile stacked-card view (#18) — shown below md:. Tap → /deals/[id]. */}
        <div className="md:hidden space-y-2">
          {grouped ? (
            (groups ?? []).map(group => {
              const open = openGroups.has(group.key)
              const rows = groupRows[group.key]
              return (
                <div key={group.key} className="space-y-2" data-group-card={group.key}>
                  <button type="button" aria-expanded={open} onClick={() => toggleGroup(group.key)} className="flex w-full flex-wrap items-center gap-x-2 rounded-lg bg-muted/50 px-3 py-2 text-left text-sm">
                    <span className="font-semibold">{groupLabel(groupBy, group.key, group.label)}</span>
                    <span className="text-xs text-muted-foreground">{tlf("dealsCount", { count: group.count })}</span>
                    {sumsText(group.sums) && <span className="ml-auto text-xs font-semibold tabular-nums">{sumsText(group.sums)}</span>}
                  </button>
                  {open && (rows?.deals ?? []).map(renderDealCard)}
                  {open && rows && !rows.loading && rows.deals.length < rows.total && (
                    <Button variant="ghost" size="sm" className="w-full" onClick={() => void loadGroupRows(group.key, true)}>{tlf("moreInGroup", { count: rows.total - rows.deals.length })}</Button>
                  )}
                </div>
              )
            })
          ) : filteredDeals.length === 0 ? (
            <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
              <Handshake className="h-8 w-8 mx-auto mb-2 opacity-50" />
              {t("noDeals")}
            </div>
          ) : (
            filteredDeals.map(renderDealCard)
          )}
        </div>

        {/* Desktop table — hidden below md: */}
        <div className="hidden md:block rounded-lg border border-border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" style={{ minWidth: 330 + shownColumns.length * 90 }} data-deals-table>
              <thead>
                <tr className="bg-muted border-b border-border">
                  {/* Bulk-select header — Roadmap #19 Phase B. Tri-state:
                      empty / partial / all-page selected. `every`/`some`
                      computed once and reused (architect P2). */}
                  {(() => {
                    const allOnPageSelected = filteredDeals.length > 0 && filteredDeals.every(d => selectedDealIds.has(d.id))
                    const someOnPageSelected = !allOnPageSelected && filteredDeals.some(d => selectedDealIds.has(d.id))
                    return (
                      <th className="px-3 py-3 w-10">
                        <button
                          type="button"
                          onClick={() => {
                            if (allOnPageSelected) setSelectedDealIds(new Set())
                            else setSelectedDealIds(new Set(filteredDeals.map(d => d.id)))
                          }}
                          aria-label={tc("selectAllRows")}
                          className="p-0.5 rounded hover:bg-muted"
                        >
                          {allOnPageSelected
                            ? <CheckSquare className="h-4 w-4 text-primary" />
                            : someOnPageSelected
                            ? <MinusSquare className="h-4 w-4 text-primary" />
                            : <Square className="h-4 w-4 text-muted-foreground" />}
                        </button>
                      </th>
                    )
                  })()}
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground min-w-[220px]">{tc("name")}</th>
                  {shownColumns.map((id) => {
                    const def = isOwnColumn(id) ? ownFieldOf(id) : null
                    const locked = !!def && def.adminOnly && !ownAccess.mayChangeLocked
                    return (
                      <th
                        key={id}
                        data-list-column={id}
                        className={cn(
                          "px-4 py-3 text-xs font-medium text-muted-foreground",
                          def ? (def.fieldType === "number" ? "text-right min-w-[120px]" : "text-left min-w-[140px]") : DEAL_COLUMN_HEAD[id],
                        )}
                      >
                        {(() => {
                          const label = def ? (
                            <span className="inline-flex items-center gap-1" title={locked ? tlc("lockedCell") : undefined}>
                              {def.fieldLabel}
                              {locked && <Lock className="h-3 w-3" aria-label={tlc("lockedCell")} />}
                            </span>
                          ) : columnLabel(id)
                          // One of the organisation's own fields also sorts the list (src/lib/list-own-sort.ts).
                          const own = def && parseOwnSort(sortBy)
                          const sort = def && (
                            <SortButton
                              name={def.fieldLabel}
                              direction={own && own.field === def.fieldName ? own.direction : null}
                              onSort={(direction) => setSortBy(ownSortKey(def.fieldName, direction))}
                            />
                          )
                          if (!columnFilterKind(id, ownAccess.fields)) return <span className="inline-flex items-center gap-1.5">{label}{sort}</span>
                          const head = (
                            <FilterableHead
                              testId={id}
                              label={label}
                              name={def ? def.fieldLabel : columnLabel(id)}
                              active={!!columnFilters[id]}
                              open={filterOpen?.column === id}
                              onToggle={(anchor) => setFilterOpen(filterOpen?.column === id ? null : { column: id, anchor })}
                            />
                          )
                          return sort ? <span className="inline-flex items-center gap-1.5">{head}{sort}</span> : head
                        })()}
                      </th>
                    )
                  })}
                  <th className="px-4 py-3 w-20"></th>
                </tr>
              </thead>
              <tbody>
                {grouped ? (
                  groups === null ? null : groups.length === 0 ? (
                    <tr>
                      <td colSpan={shownColumns.length + 3} className="px-4 py-12 text-center text-muted-foreground">
                        {groupsError ? tlf("groupsFailed") : t("noDeals")}
                      </td>
                    </tr>
                  ) : groups.flatMap(group => {
                    const open = openGroups.has(group.key)
                    const rows = groupRows[group.key]
                    return [
                      <GroupHeaderRow
                        key={`g:${group.key}`}
                        groupKey={group.key}
                        colSpan={shownColumns.length + 3}
                        label={groupLabel(groupBy, group.key, group.label)}
                        count={group.count}
                        sumsText={sumsText(group.sums)}
                        open={open}
                        onToggle={() => toggleGroup(group.key)}
                      />,
                      ...(open ? (rows?.deals ?? []).map(renderDealRow) : []),
                      ...(open && rows && (rows.loading || rows.deals.length < rows.total) ? [
                        <tr key={`m:${group.key}`} className="border-b border-border">
                          <td colSpan={shownColumns.length + 3} className="px-4 py-2 text-center">
                            {rows.loading
                              ? <Loader2 className="mx-auto h-4 w-4 animate-spin text-muted-foreground" />
                              : <Button variant="ghost" size="sm" onClick={() => void loadGroupRows(group.key, true)}>{tlf("moreInGroup", { count: rows.total - rows.deals.length })}</Button>}
                          </td>
                        </tr>,
                      ] : []),
                    ]
                  })
                ) : filteredDeals.length === 0 ? (
                  <tr>
                    <td colSpan={shownColumns.length + 3} className="px-4 py-12 text-center text-muted-foreground">
                      <Handshake className="h-8 w-8 mx-auto mb-2 opacity-50" />
                      {t("noDeals")}
                    </td>
                  </tr>
                ) : (
                  filteredDeals.map(renderDealRow)
                )}
              </tbody>
            </table>
          </div>
          {grouped && groupsCapped && (
            <div className="px-4 py-2 border-t border-border bg-amber-50 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">{tlf("groupsCapped")}</div>
          )}
          {!grouped && filteredDeals.length > 0 && (
            <div className="px-4 py-2 border-t border-border bg-muted/30 text-xs text-muted-foreground">
              {total}{total !== boardTotal ? ` / ${boardTotal}` : ""} {t("totalDeals", { count: total }).replace(/\d+\s*/, "")}
            </div>
          )}
        </div>
        </>
      ) : (
        /* ── KANBAN VIEW ── */
        <>
          {moveError && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-800/30 px-4 py-2.5 text-sm text-red-700 dark:text-red-400">
              <span className="flex-1">{moveError}</span>
              <button onClick={() => setMoveError(null)} className="text-red-400 hover:text-red-600"><X className="h-4 w-4" /></button>
            </div>
          )}

          <div data-tour-id="deals-card">
            <KanbanBoard
              stages={STAGES}
              deals={kanbanDeals}
              onDealClick={(deal) => router.push(`/deals/${deal.id}`)}
              onDealMove={handleDealMove}
              onQuickAddTask={async (dealId, title) => {
                await fetch(`/api/v1/deals/${dealId}/next-steps`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
                  body: JSON.stringify({ title }),
                })
                fetchDeals()
              }}
            />
          </div>
        </>
      )}

      {/* Следующие сделки по тому же запросу — доска и список показывают
          их порциями по DEALS_PAGE, а не обрезают на двухсотой. */}
      {tab !== "analytics" && !grouped && deals.length < total && (
        <div className="flex flex-col items-center gap-2">
          <span className="text-xs text-muted-foreground">{tc("shownOf", { shown: deals.length, total })}</span>
          <Button variant="outline" onClick={() => { void loadMoreDeals() }} disabled={loadingMore}>
            {loadingMore ? tc("loading") : tc("loadMore")}
          </Button>
        </div>
      )}

      <DealForm
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setEditDeal(undefined) }}
        onSaved={() => fetchDeals()}
        orgId={orgId}
        pipelineId={selectedPipelineId}
        initialData={editDeal}
      />

      <DeleteConfirmDialog
        open={!!deleteId}
        onOpenChange={(open) => { if (!open) setDeleteId(null) }}
        onConfirm={handleDelete}
        title={t("deleteDeal")}
        itemName={deleteName}
      />

      {/* Bulk-delete confirmation — Roadmap #19 Phase B. itemName uses an
          ICU-plural key so RU agrees ("1 сделка" vs "5 сделок") and EN
          stays grammatical ("1 deal" vs "5 deals"). Architect P1 fix. */}
      <DeleteConfirmDialog
        open={bulkConfirmAction === "delete"}
        onOpenChange={(open) => { if (!open) setBulkConfirmAction(null) }}
        onConfirm={async () => {
          await handleBulkAction("delete")
          setBulkConfirmAction(null)
        }}
        title={t("deleteDeal")}
        itemName={t("bulkDeleteItemName", { count: selectedDealIds.size })}
      />
    </div>
  )
}

// ─── Inline Stage Cell ──────────────────────────────────────────
// Custom click-to-edit cell for the deal stage — preserves the
// dot+colored-text trigger and shows stage options with matching dot
// colors in the popover. Stages come from the active pipeline so the
// shared InlineSelectCell (which uses Tailwind class maps) wouldn't fit
// arbitrary HEX colors from pipeline config.
function InlineStageCell({
  value, stages, getColor, getLabel, onSave,
}: {
  value: string
  stages: { name: string; label: string; color?: string }[]
  getColor: (s: string) => string
  getLabel: (s: string) => string
  onSave: (v: string) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [open])

  const pick = async (next: string) => {
    setOpen(false)
    if (next === value) return
    setSaving(true)
    try { await onSave(next) } finally { setSaving(false) }
  }

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setOpen(o => !o) }}
        disabled={saving}
        title="Click to change stage"
        className="inline-flex items-center gap-1.5 px-1 -mx-1 py-0.5 rounded hover:bg-muted transition"
      >
        <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: getColor(value) }} />
        <span className="text-sm" style={{ color: getColor(value) }}>{getLabel(value)}</span>
        {saving && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
      </button>
      {open && (
        <div className="absolute z-50 mt-1 min-w-[180px] rounded-lg border border-border bg-popover shadow-md py-1">
          {stages.map(s => (
            <button
              key={s.name}
              type="button"
              onClick={(e) => { e.stopPropagation(); pick(s.name) }}
              className={cn(
                "w-full text-left px-3 py-1.5 text-xs hover:bg-muted transition-colors flex items-center gap-2",
                s.name === value && "bg-muted/60 font-medium",
              )}
            >
              <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: s.color || getColor(s.name) }} />
              <span style={{ color: s.color || getColor(s.name) }}>{s.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
