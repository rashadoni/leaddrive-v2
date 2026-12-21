"use client"

import { useEffect, useRef, useState, useMemo, useCallback } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { LeadForm, type CreatedLead } from "@/components/lead-form"
import { LeadConvertDialog } from "@/components/lead-convert-dialog"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import {
  Search, Pencil, Trash2, ArrowRight, Plus,
  Phone, Mail, Building2, Calendar, ChevronLeft, ChevronRight,
  LayoutGrid, List, BarChart3, Columns3,
  CheckSquare, Square, Zap, ListOrdered, PhoneCall,
} from "lucide-react"
import { EnrollInSequenceDialog } from "@/components/sequences/enroll-in-sequence-dialog"
import { cn, fmtAmount } from "@/lib/utils"
import { useLocale, useTranslations } from "next-intl"
import { useCategoryLabel } from "@/lib/status-labels"
import { formatDate } from "@/lib/format-date"
import { MotionList, MotionItem } from "@/components/ui/motion"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { LeadsAnalytics } from "@/components/leads/leads-analytics"
import { modelConversionProbability } from "@/lib/leads/conversion-probability"
import { LateCallbacksPanel } from "@/components/leads/late-callbacks-panel"
import { LeadBrowserCallAction } from "@/components/leads/lead-browser-call-action"
import { PageDescription } from "@/components/page-description"
import { DidYouKnow } from "@/components/did-you-know"
import { InlineTitleCell, InlineTextCell, InlineSelectCell } from "@/components/tasks/inline-tasks-table"
import { Button } from "@/components/ui/button"
import { EntityBulkBar } from "@/components/entity-bulk-bar"
import { UserPicker } from "@/components/user-picker"
import { SavedViewBar, type SavedView } from "@/components/saved-view-bar"
import { VoiceCallQueuePreview } from "@/components/voice-call-queues/voice-call-queue-preview"
import { toast } from "sonner"
import { compareLeads, DEFAULT_LEAD_SORT } from "@/lib/leads/sort"
import { useDebouncedValue } from "@/lib/client/use-debounced-value"
import { checkPermission, type Role } from "@/lib/permissions"
import { ColumnChooserButton, ColumnChooserPanel } from "@/components/list-columns/column-chooser"
import { ListTable, ListTableControls, OwnFieldsLine, readSort, useListTableWords } from "@/components/list-columns/list-table"
import { useListTable } from "@/components/list-columns/use-list-table"
import { ListFirstLook } from "@/components/list-first-look"
import { useFirstLookContent } from "@/components/list-first-look-content"
import { useOwnFieldProblemText } from "@/components/custom-fields/own-field-inputs"
import { LEAD_COLUMNS, LEAD_COLUMN_SORTS, LEAD_COLUMN_SPECS, LEAD_DEFAULT_COLUMNS } from "@/lib/leads/list-columns"

interface Lead {
  id: string
  contactName: string
  companyName: string | null
  company?: { id: string; name: string } | null
  email: string | null
  phone: string | null
  source: string | null
  brand: string | null
  category: string | null
  status: string
  priority: string
  score: number
  scoreDetails: any
  estimatedValue: number | null
  interest?: string | null
  notes: string | null
  pipelineId: string | null
  lastScoredAt: string | null
  createdAt: string
  assignedTo: string | null
  assignedToName: string | null
  /** Values of the organisation's own fields; absent when hidden from this role. */
  customFields?: Record<string, unknown> | null
}

// Grade: compact colored squares — functional, not decorative
const gradeStyle: Record<string, string> = {
  A: "bg-foreground text-background",
  B: "bg-foreground/70 text-background",
  C: "bg-amber-500 text-white",
  D: "bg-red-500 text-white",
  F: "bg-[#FF4D00] text-white",
}

// Status: colored dot + text
// Kanban column-header dot — still used by the Kanban view (table rows
// were migrated to InlineSelectCell pills in Roadmap #6).
const statusDot: Record<string, string> = {
  new:       "bg-sky-400",
  contacted: "bg-amber-400",
  qualified: "bg-violet-500",
  converted: "bg-emerald-500",
  lost:      "bg-gray-300",
}

// Module-level constants for inline-editable list cells (Roadmap #6).
// Same shape as the deals/contacts pattern: OPTIONS tuple + per-value
// badgeClasses map. Status uses the same colors as the existing dot+text
// rendering, repackaged as pill-style bg+text classes.
const STATUS_OPTIONS = ["new", "contacted", "qualified", "converted", "lost"] as const
const STATUS_BADGE_CLASSES: Record<string, string> = {
  new:       "bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400",
  contacted: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  qualified: "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300",
  converted: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
  lost:      "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500",
}
const SOURCE_OPTIONS = ["website", "referral", "cold_call", "linkedin", "email"] as const
const SOURCE_BADGE_CLASSES: Record<string, string> = {
  website:   "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  referral:  "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  cold_call: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400",
  linkedin:  "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400",
  email:     "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400",
  demo:      "bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900/30 dark:text-fuchsia-400",
}
// Category includes "regular" — that value pre-existed in old data, the
// filter dropdown, and lead-form.tsx. Omitting it would render those leads
// as placeholder + make "regular" unselectable via inline edit.
const CATEGORY_OPTIONS = ["vip", "partner", "prospect", "regular", "inactive"] as const
const CATEGORY_BADGE_CLASSES: Record<string, string> = {
  vip:      "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400",
  partner:  "bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-400",
  prospect: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  regular:  "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  inactive: "bg-muted text-muted-foreground",
}
// Display labels (proper capitalization — old rendering used CSS capitalize).
function getGrade(score: number): string {
  if (score >= 80) return "A"
  if (score >= 60) return "B"
  if (score >= 40) return "C"
  if (score >= 20) return "D"
  return "F"
}

const TABLE_PAGE_SIZE = 50
/** The bulk endpoint takes at most this many ids per request. */
const BULK_CHUNK = 100
/** The orders the page has always offered by name. */
const SORT_CHOICES = ["score_desc", "score_asc", "name_asc", "name_desc", "newest", "oldest"]
const leadDefaults = () => LEAD_DEFAULT_COLUMNS

export default function LeadsPage() {
  const { data: session } = useSession()
  const router = useRouter()
  const orgId = session?.user?.organizationId
  const t = useTranslations("leads")
  const tc = useTranslations("common")
  const tlc = useTranslations("listColumns")
  const ownProblemText = useOwnFieldProblemText()
  const locale = useLocale()
  const categoryLabel = useCategoryLabel("common", Object.keys(CATEGORY_BADGE_CLASSES))
  const categoryLabels = Object.fromEntries(CATEGORY_OPTIONS.map((v) => [v, categoryLabel(v)] as const))

  const statusLabels: Record<string, string> = {
    new: t("statusNew"), contacted: t("statusContacted"), qualified: t("statusQualified"),
    converted: t("statusConverted"), lost: t("statusLost"),
  }
  const sourceLabels: Record<string, string> = {
    website: t("sourceWebsite"), referral: t("sourceReferral"), cold_call: t("sourceColdCall"),
    linkedin: t("sourceLinkedin"), email: t("sourceEmail"),
    // A prospect who verified their email in a private demo (src/lib/demo-center/prospect-lead.ts).
    demo: t("sourceDemo"),
  }

  const [leads, setLeads] = useState<Lead[]>([])
  const [loading, setLoading] = useState(true)
  useAutoTour("leads")
  const searchParams = useSearchParams()
  const [search, setSearch] = useState(searchParams?.get("search") || "")
  const [statusFilter, setStatusFilter] = useState("all")
  const [categoryFilter, setCategoryFilter] = useState(searchParams?.get("category") || "")
  const [sourceFilter, setSourceFilter] = useState(searchParams?.get("source") || "")
  const [sortBy, setSortBy] = useState(DEFAULT_LEAD_SORT)
  const [showForm, setShowForm] = useState(searchParams?.get("new") === "1")
  const [editData, setEditData] = useState<Lead | undefined>()
  const [convertLead, setConvertLead] = useState<Lead | CreatedLead | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteName, setDeleteName] = useState("")
  const [tab, setTab] = useState<"analytics" | "workspace">("workspace")
  const [viewMode, setViewMode] = useState<"table" | "kanban">("kanban")
  // ── The table: the server's page of every lead, not a part of the loaded ones. The board,
  // the counters and the analytics still read the newest 500 (`leads`). ──
  const tableActive = viewMode === "table" && tab === "workspace"
  const [rows, setRows] = useState<Lead[]>([])
  const [total, setTotal] = useState(0)
  const [rowsLoaded, setRowsLoaded] = useState(false)
  const [sortDeclined, setSortDeclined] = useState(false)
  const [page, setPage] = useState(1)
  const [columnsOpen, setColumnsOpen] = useState(false)
  // The order the applied view holds: the table says when it was changed.
  const [savedSort, setSavedSort] = useState(DEFAULT_LEAD_SORT)
  // The box follows every keystroke; the server gets the text after a pause.
  const debouncedSearch = useDebouncedValue(search.trim())
  const baseQuery = useMemo(() => {
    const q = new URLSearchParams({ view: "list", sort: sortBy })
    if (debouncedSearch) q.set("search", debouncedSearch)
    if (statusFilter !== "all") q.set("status", statusFilter)
    if (categoryFilter) q.set("category", categoryFilter)
    if (sourceFilter) q.set("source", sourceFilter)
    return q.toString()
  }, [sortBy, debouncedSearch, statusFilter, categoryFilter, sourceFilter])
  const orgHeaders = useCallback(
    (): Record<string, string> => (orgId ? { "x-organization-id": String(orgId) } : {}),
    [orgId],
  )
  const table = useListTable<Lead>({
    active: tableActive, api: "/api/v1/leads", rowsKey: "leads", specs: LEAD_COLUMN_SPECS,
    standard: LEAD_COLUMNS, defaults: leadDefaults, baseQuery, headers: orgHeaders, pageSize: TABLE_PAGE_SIZE,
  })
  const priorityLabels: Record<string, string> = { low: t("priorityLow"), medium: t("priorityMedium"), high: t("priorityHigh") }
  const words = useListTableWords(table, {
    standardLabel: (column) => {
      switch (column) {
        case "score": return t("ldmGrade")
        case "company": return t("colCompany")
        case "contacts": return t("colContacts")
        case "conversion": return t("colConversion")
        case "source": return t("colSource")
        case "category": return t("colCategory")
        case "status": return t("colStatus")
        case "assignee": return tc("assignee")
        case "priority": return tc("priority")
        case "estimatedValue": return t("modalEstimatedValue")
        case "brand": return tc("brand")
        case "email": return tc("email")
        case "phone": return tc("phone")
        case "createdAt": return tc("createdAt")
        default: return column
      }
    },
    standardValue: (column, key) => {
      switch (column) {
        case "source": return sourceLabels[key] ?? null
        case "category": return categoryLabel(key)
        case "status": return statusLabels[key] ?? null
        case "priority": return priorityLabels[key] ?? null
        default: return null
      }
    },
  })
  const role = session?.user?.role
  const mayWrite = !role || checkPermission(role as Role, "leads", "write")
  const look = useFirstLookContent("leads")

  // Roadmap #20 — saved-view integration. The table's part is the table's own.
  const { readView, pending: tablePending } = table
  const currentFiltersSnapshot = { sortBy, search, statusFilter, categoryFilter, sourceFilter, viewMode, tab, ...table.snapshot }
  const applySavedView = useCallback((view: SavedView) => {
    const f = (view.filters ?? {}) as Record<string, unknown>
    const sort = typeof f.sortBy === "string" ? f.sortBy : DEFAULT_LEAD_SORT
    setSortBy(sort)
    setSavedSort(sort)
    if (typeof f.search === "string") setSearch(f.search)
    if (typeof f.statusFilter === "string") setStatusFilter(f.statusFilter)
    if (typeof f.categoryFilter === "string") setCategoryFilter(f.categoryFilter)
    if (typeof f.sourceFilter === "string") setSourceFilter(f.sourceFilter)
    if (f.viewMode === "table" || f.viewMode === "kanban") setViewMode(f.viewMode)
    if (f.tab === "analytics" || f.tab === "workspace") setTab(f.tab)
    readView(f, true)
  }, [readView])
  const sortChanged = sortBy !== savedSort
  const pendingView = tablePending || sortChanged
    ? { ...(tablePending ?? {}), ...(sortChanged ? { sortBy } : {}) }
    : null
  // URL query params win over saved default — see contacts page for the
  // same guard (architect P1 from #20 rollout review).
  const hasUrlFilterParam = !!(searchParams?.get("search") || searchParams?.get("category") || searchParams?.get("source"))
  const onDefaultLoadGuarded = hasUrlFilterParam ? undefined : applySavedView
  // Bulk selection (Roadmap #19 Phase C). Table view only; kanban groups
  // by status, which already affords mass-moves via drag-drop.
  // The leads themselves, not only ids: a selection outlives the page it was made on.
  const [selectedLeads, setSelectedLeads] = useState<ReadonlyMap<string, Lead>>(new Map())
  const selectedLeadIds = useMemo(() => new Set(selectedLeads.keys()), [selectedLeads])
  const clearSelection = useCallback(() => setSelectedLeads(new Map()), [])
  const [bulkConfirmAction, setBulkConfirmAction] = useState<null | "delete">(null)
  const [showBulkEnroll, setShowBulkEnroll] = useState(false)
  const [showAiQueuePreview, setShowAiQueuePreview] = useState(false)
  // Force-remount key for the status-picker <select> so it returns to its
  // placeholder after each action without mutating event.target.value
  // (architect-mandated controlled pattern, see deals page).
  const [statusMenuKey, setStatusMenuKey] = useState(0)

  const fetchLeads = async () => {
    try {
      const res = await fetch("/api/v1/leads?limit=500&includeConverted=true", {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success) setLeads(json.data.leads || [])
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }

  useEffect(() => { fetchLeads() }, [session?.user?.id, session?.user?.organizationId])

  // A new search, filter, order or grouping starts from the first page. Adjusted during
  // render, so the request goes out once, for page 1.
  const queryKey = `${table.query}\u0000${table.groupBy}`
  const [pagedQueryKey, setPagedQueryKey] = useState(queryKey)
  if (pagedQueryKey !== queryKey) {
    setPagedQueryKey(queryKey)
    setPage(1)
    clearSelection()
  }
  // Only the newest request may write the table: a slow answer must not land after a later one.
  const rowsSeq = useRef(0)
  const fetchRows = useCallback(async () => {
    const seq = ++rowsSeq.current
    try {
      const res = await fetch(`/api/v1/leads?${table.query}&page=${page}&limit=${TABLE_PAGE_SIZE}`, { headers: orgHeaders() })
      const json = await res.json()
      if (seq !== rowsSeq.current || !json.success) return
      setRows(json.data.leads)
      setTotal(json.data.total)
      setSortDeclined(json.data.sortDeclined === true)
      setRowsLoaded(true)
      // A delete can empty the last page: step back to the one that exists.
      const lastPage = Math.max(1, Math.ceil(json.data.total / TABLE_PAGE_SIZE))
      if (page > lastPage) setPage(lastPage)
    } catch (err) { console.error(err) }
  }, [table.query, page, orgHeaders])
  const userId = session?.user?.id
  useEffect(() => {
    if (userId && tableActive) void fetchRows()
  }, [fetchRows, userId, tableActive])
  // After an edit: the loaded leads, and the table with the groups open in it.
  const refreshLeads = () => {
    void fetchLeads()
    if (!tableActive) return
    void fetchRows()
    if (table.grouped) table.refreshGroups()
  }

  // Drop bulk selection whenever the underlying view changes — selected ids
  // could point at rows no longer in the filtered/kanban scope.
  useEffect(() => {
    clearSelection()
    setShowAiQueuePreview(false)
  }, [clearSelection, viewMode, tab, statusFilter, categoryFilter, sourceFilter])

  useEffect(() => {
    if (selectedLeadIds.size === 0) setShowAiQueuePreview(false)
  }, [selectedLeadIds.size])

  const selectedQueueLeads = useMemo(
    () => [...selectedLeads.values()].map((lead) => ({
      id: lead.id,
      contactName: lead.contactName,
      assignedTo: lead.assignedTo,
    })),
    [selectedLeads],
  )

  const selectedQueueOwnerUserId = useMemo(() => {
    const owners = Array.from(new Set(
      selectedQueueLeads
        .map((lead) => lead.assignedTo)
        .filter((value): value is string => Boolean(value)),
    ))
    return owners.length === 1 ? owners[0] : undefined
  }, [selectedQueueLeads])

  // Bulk-action dispatcher. Mirrors deals/page handleBulkAction.
  const handleBulkAction = async (action: string, value?: string) => {
    if (selectedLeadIds.size === 0) return
    try {
      const ids = Array.from(selectedLeadIds)
      for (let i = 0; i < ids.length; i += BULK_CHUNK) {
        const res = await fetch("/api/v1/leads/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...orgHeaders() },
          body: JSON.stringify({ ids: ids.slice(i, i + BULK_CHUNK), action, value }),
        })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({})))?.error || t("bulkActionFailed")
          throw new Error(err)
        }
      }
      const labelKey = action === "delete"
        ? "bulkDeletedToast"
        : action === "update_status"
        ? "bulkStatusToast"
        : "bulkReassignToast"
      toast.success(t(labelKey, { count: selectedLeadIds.size }))
      clearSelection()
      refreshLeads()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("bulkActionFailed"))
      // Part of a chunked action may have gone through: show what is there now.
      refreshLeads()
    }
  }

  const selectLeads = (ids: string[], on: boolean) => {
    const known = new Map([...rows, ...Object.values(table.groupRows).flatMap((group) => group.rows)].map((lead) => [lead.id, lead]))
    setSelectedLeads((before) => {
      const next = new Map(before)
      for (const id of ids) {
        const lead = known.get(id)
        if (!on) next.delete(id)
        else if (lead) next.set(id, lead)
      }
      return next
    })
  }

  // Inline-edit helper — PATCH /api/v1/leads/[id] then refetch.
  // Uses {handled:true} sentinel so the network-error toast only fires
  // for actual network failures (not when server already toasted).
  const inlineUpdate = async (leadId: string, patch: Record<string, unknown>): Promise<void> => {
    try {
      const res = await fetch(`/api/v1/leads/${leadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
        body: JSON.stringify(patch),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        // A refusal about one of the organisation's own fields is said in the reader's language.
        const msg = (body?.ownField ? ownProblemText(body.ownField) : "") || body?.error || t("updateFailed", { status: res.status })
        toast.error(msg)
        throw Object.assign(new Error(msg), { handled: true })
      }
      refreshLeads()
    } catch (err: any) {
      if (!err?.handled) toast.error(t("networkError"))
      throw err
    }
  }

  // Kanban drag-and-drop — mirrors tasks/page.tsx handleKanbanDrop: move the
  // card optimistically first, revert + toast if the server rejects. No
  // refetch on success (would clobber other in-flight optimistic edits).
  // «Converted» is not a label to put on a lead: it means its deal was made. Dropped there (or picked in
  // the table's status cell), the lead opens the convert window. Until 2026-12-14 the status was simply
  // written — no deal, no contact, and the convert button gone with it.
  const [dragLeadId, setDragLeadId] = useState<string | null>(null)
  const handleKanbanDrop = async (leadId: string, newStatus: string) => {
    setDragLeadId(null)
    const lead = leads.find(l => l.id === leadId)
    if (!lead || lead.status === newStatus) return
    if (newStatus === "converted") { setConvertLead(lead); return }
    const prev = leads
    setLeads(p => p.map(l => l.id === leadId ? { ...l, status: newStatus } : l))
    try {
      const res = await fetch(`/api/v1/leads/${leadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
        body: JSON.stringify({ status: newStatus }),
      })
      if (!res.ok) {
        setLeads(prev)
        const body = await res.json().catch(() => ({}))
        toast.error(body?.error || t("updateFailed", { status: res.status }))
      }
    } catch {
      setLeads(prev)
      toast.error(t("networkError"))
    }
  }

  // A row of the table carries only what it shows; the form needs the whole lead.
  const openEdit = async (lead: Lead) => {
    try {
      const res = await fetch(`/api/v1/leads/${lead.id}`, { headers: orgHeaders() })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || t("networkError"))
      setEditData(json.data)
      setShowForm(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("networkError"))
    }
  }

  const handleDelete = async () => {
    if (!deleteId) return
    await fetch(`/api/v1/leads/${deleteId}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    selectLeads([deleteId], false)
    refreshLeads()
  }

  // ── Filter & sort ─────────────────────────────────────────────────────────
  const filtered = leads.filter(l => {
    if (statusFilter !== "all" && l.status !== statusFilter) return false
    if (categoryFilter && l.category !== categoryFilter) return false
    if (sourceFilter === "__none__" && l.source) return false
    if (sourceFilter && sourceFilter !== "__none__" && l.source !== sourceFilter) return false
    if (search) {
      const q = search.toLowerCase()
      return (
        l.contactName.toLowerCase().includes(q) ||
        (l.companyName || "").toLowerCase().includes(q) ||
        (l.email || "").toLowerCase().includes(q) ||
        (l.phone || "").toLowerCase().includes(q) ||
        (l.brand || "").toLowerCase().includes(q)
      )
    }
    return true
  }).sort((a, b) => compareLeads(a, b, sortBy))

  // ── Stats ─────────────────────────────────────────────────────────────────
  const statusCounts: Record<string, number> = {}
  leads.forEach(l => { statusCounts[l.status] = (statusCounts[l.status] || 0) + 1 })
  const sourceOptions = Array.from(new Set([
    ...SOURCE_OPTIONS,
    ...leads.map(lead => lead.source).filter((source): source is string => Boolean(source)),
  ])).sort((a, b) => (sourceLabels[a] || a).localeCompare(sourceLabels[b] || b))
  const hasLeadsWithoutSource = leads.some(lead => !lead.source)
  const avgScore = leads.length > 0 ? Math.round(leads.reduce((s, l) => s + l.score, 0) / leads.length) : 0
  const hotLeads = leads.filter(l => l.score >= 80).length

  const totalPages = Math.ceil(total / TABLE_PAGE_SIZE)

  // ── A row of the table ────────────────────────────────────────────────────
  const renderName = (lead: Lead) => (
    <div className="flex items-center gap-2">
      <div className="font-semibold text-foreground">
        <InlineTitleCell
          value={lead.contactName}
          onSave={(v) => inlineUpdate(lead.id, { contactName: v })}
          onOpen={() => router.push(`/leads/${lead.id}`)}
        />
      </div>
      {lead.estimatedValue ? (
        <span className="text-xs text-muted-foreground">
          {fmtAmount(lead.estimatedValue)}
        </span>
      ) : null}
    </div>
  )

  const renderActions = (lead: Lead) => (
    <div className="flex items-center gap-0.5 opacity-50 hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150">
      <LeadBrowserCallAction leadId={lead.id} phone={lead.phone} />
      {lead.status !== "converted" && (
        <button
          className="p-1.5 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors"
          onClick={() => setConvertLead(lead)}
          title={t("convertTooltip")}
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        className="p-1.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
        onClick={() => { void openEdit(lead) }}
        title={tc("edit")}
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
      <button
        className="p-1.5 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
        onClick={() => { setDeleteId(lead.id); setDeleteName(lead.contactName) }}
        title={tc("delete")}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  )

  const plain = (value: string | null | undefined) => <span className="text-muted-foreground">{value || "—"}</span>

  const renderCell = (lead: Lead, column: string) => {
    switch (column) {
      case "score": {
        const letter = getGrade(lead.score)
        return (
          <div className="flex items-center gap-2">
            <span className={cn("w-6 h-6 flex items-center justify-center text-[10px] font-bold rounded-sm flex-shrink-0", gradeStyle[letter])}>
              {letter}
            </span>
            <span className="text-sm text-muted-foreground tabular-nums">{lead.score}</span>
          </div>
        )
      }
      case "company": return lead.companyName ? (
        <span className="flex items-center gap-1 text-muted-foreground text-sm">
          <Building2 className="h-3 w-3 shrink-0" /> {lead.companyName}
        </span>
      ) : <span className="text-muted-foreground/30">—</span>
      // Both the e-mail and the phone, each changed in place; saved empty as null.
      case "contacts": return (
        <div className="flex flex-col gap-0.5 text-xs text-muted-foreground min-w-0">
          <div className="flex items-center gap-1 w-full min-w-0">
            <Mail className="h-3 w-3 shrink-0" />
            <InlineTextCell
              value={lead.email ?? ""}
              inputType="text"
              placeholder={t("noEmail")}
              onSave={(v) => inlineUpdate(lead.id, { email: v === "" ? null : v })}
            />
          </div>
          <div className="flex items-center gap-1 whitespace-nowrap">
            <Phone className="h-3 w-3 shrink-0" />
            <InlineTextCell
              value={lead.phone ?? ""}
              inputType="text"
              placeholder={t("noPhone")}
              onSave={(v) => inlineUpdate(lead.id, { phone: v === "" ? null : v })}
            />
          </div>
        </div>
      )
      // Da Vinci's own estimate, or «—».
      case "conversion": {
        const convProb = modelConversionProbability(lead.scoreDetails)
        return (
          <span
            className={cn(
              "text-sm font-semibold tabular-nums",
              convProb == null ? "text-muted-foreground" :
              convProb >= 50 ? "text-emerald-600 dark:text-emerald-400" :
              convProb >= 30 ? "text-amber-600 dark:text-amber-400" :
              "text-[#FF4D00]"
            )}
            title={convProb == null ? t("convProbNone") : undefined}
          >
            {convProb == null ? "—" : `${convProb}%`}
          </span>
        )
      }
      case "source": return (
        <div className="flex flex-col gap-0.5">
          <InlineSelectCell
            value={lead.source ?? ""}
            options={[...SOURCE_OPTIONS]}
            labels={sourceLabels}
            badgeClasses={SOURCE_BADGE_CLASSES}
            placeholder={t("selectSourcePlaceholder")}
            onSave={(v) => inlineUpdate(lead.id, { source: v })}
          />
          {lead.brand && (
            <span className="text-[10px] text-muted-foreground/50 uppercase tracking-wider">
              {lead.brand}
            </span>
          )}
        </div>
      )
      case "category": return (
        <InlineSelectCell
          value={lead.category ?? ""}
          options={[...CATEGORY_OPTIONS]}
          labels={categoryLabels}
          badgeClasses={CATEGORY_BADGE_CLASSES}
          placeholder={t("selectCategoryPlaceholder")}
          onSave={(v) => inlineUpdate(lead.id, { category: v })}
        />
      )
      // Status is required: without a placeholder the cell has no «clear», so v is never null.
      case "status": return (
        <InlineSelectCell
          value={lead.status}
          options={[...STATUS_OPTIONS]}
          labels={statusLabels}
          badgeClasses={STATUS_BADGE_CLASSES}
          onSave={async (v) => {
            if (v === "converted") setConvertLead(lead)
            else if (v) await inlineUpdate(lead.id, { status: v })
          }}
        />
      )
      case "assignee": return plain(lead.assignedToName)
      case "priority": return plain(priorityLabels[lead.priority] ?? lead.priority)
      case "estimatedValue": return plain(lead.estimatedValue?.toLocaleString(locale))
      case "brand": return plain(lead.brand)
      case "email": return plain(lead.email)
      case "phone": return <span className="whitespace-nowrap">{plain(lead.phone)}</span>
      case "createdAt": return <span className="whitespace-nowrap">{plain(formatDate(lead.createdAt, locale))}</span>
      default: return null
    }
  }

  // A phone's row (Roadmap #18): tap opens the lead; convert, edit and delete are buttons.
  const renderCard = (lead: Lead) => {
    const letter = getGrade(lead.score)
    // Only Da Vinci's own estimate — never the score × 0.85.
    const convProb = modelConversionProbability(lead.scoreDetails)
    const convColor = convProb == null
      ? "text-muted-foreground"
      : convProb >= 50
      ? "text-emerald-600 dark:text-emerald-400"
      : convProb >= 30
      ? "text-amber-600 dark:text-amber-400"
      : "text-[#FF4D00]"
    return (
      <div
        key={lead.id}
        className={cn(
          "rounded-xl border border-border bg-card p-3 shadow-[0_1px_3px_rgba(0,0,0,0.05)]",
          selectedLeadIds.has(lead.id) && "ring-1 ring-primary/40 bg-primary/[0.04]",
        )}
      >
        <div className="flex items-start gap-2">
          {/* Bulk select — 44px touch target via padding (Phase C) */}
          <button
            type="button"
            onClick={() => selectLeads([lead.id], !selectedLeadIds.has(lead.id))}
            aria-label={tc("selectRow")}
            className="flex h-11 w-6 items-center justify-center -ml-1 shrink-0"
          >
            {selectedLeadIds.has(lead.id)
              ? <CheckSquare className="h-4 w-4 text-primary" />
              : <Square className="h-4 w-4 text-muted-foreground" />}
          </button>
          <button
            type="button"
            onClick={() => router.push(`/leads/${lead.id}`)}
            className="flex-1 min-w-0 text-left"
          >
            <div className="flex items-center gap-2 flex-wrap">
              <span className={cn("w-6 h-6 flex items-center justify-center text-[10px] font-bold rounded-sm shrink-0", gradeStyle[letter])}>
                {letter}
              </span>
              <h3 className="text-base font-semibold leading-snug">{lead.contactName}</h3>
              <span
                className={cn("text-sm font-semibold tabular-nums ml-auto", convColor)}
                title={convProb == null ? t("convProbNone") : undefined}
              >
                {convProb == null ? "—" : `${convProb}%`}
              </span>
            </div>
            {lead.companyName && (
              <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1">
                <Building2 className="h-3 w-3 shrink-0" />
                {lead.companyName}
                {lead.estimatedValue ? <span className="ml-auto">{fmtAmount(lead.estimatedValue)}</span> : null}
              </div>
            )}
            <div className="mt-2 space-y-1 text-xs text-muted-foreground">
              {lead.email && (
                <div className="flex items-center gap-1.5">
                  <Mail className="h-3 w-3 shrink-0" />
                  <span className="truncate">{lead.email}</span>
                </div>
              )}
              {lead.phone && (
                <div className="flex items-center gap-1.5">
                  <Phone className="h-3 w-3 shrink-0" />
                  <span className="truncate">{lead.phone}</span>
                </div>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {lead.status && statusLabels[lead.status] && (
                <span className={cn(
                  "text-[10px] px-1.5 py-0.5 rounded uppercase tracking-wide font-semibold",
                  STATUS_BADGE_CLASSES[lead.status] || "bg-zinc-100 text-zinc-600",
                )}>
                  {statusLabels[lead.status]}
                </span>
              )}
              {lead.source && sourceLabels[lead.source] && (
                <span className={cn(
                  "text-[10px] px-1.5 py-0.5 rounded uppercase tracking-wide font-semibold",
                  SOURCE_BADGE_CLASSES[lead.source] || "bg-zinc-100 text-zinc-600",
                )}>
                  {sourceLabels[lead.source]}
                </span>
              )}
              {lead.category && CATEGORY_BADGE_CLASSES[lead.category] && (
                <span className={cn(
                  "text-[10px] px-1.5 py-0.5 rounded uppercase tracking-wide font-semibold",
                  CATEGORY_BADGE_CLASSES[lead.category] || "bg-zinc-100 text-zinc-600",
                )}>
                  {categoryLabel(lead.category)}
                </span>
              )}
            </div>
            <OwnFieldsLine table={table} row={lead} />
          </button>
          <div className="flex flex-col gap-1 shrink-0">
            <LeadBrowserCallAction leadId={lead.id} phone={lead.phone} />
            {lead.status !== "converted" && (
              <button
                type="button"
                onClick={() => setConvertLead(lead)}
                aria-label={t("convertTooltip")}
                className="h-11 w-11 rounded-lg flex items-center justify-center text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => { void openEdit(lead) }}
              aria-label={tc("edit")}
              className="h-11 w-11 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => { setDeleteId(lead.id); setDeleteName(lead.contactName) }}
              aria-label={tc("delete")}
              className="h-11 w-11 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── Loading skeleton ──────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className={"space-y-5"}>
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <div className="h-8 w-28 bg-muted animate-pulse rounded" />
            <div className="h-4 w-48 bg-muted animate-pulse rounded" />
          </div>
          <div className="h-9 w-28 bg-muted animate-pulse rounded" />
        </div>
        <div className="rounded-lg border border-border overflow-hidden">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="h-12 bg-muted/40 animate-pulse border-b border-border" style={{ animationDelay: `${i * 50}ms` }} />
          ))}
        </div>
      </div>
    )
  }

  // No lead in the organisation at all (the board reads them unfiltered) — not «nothing under this filter».
  const firstLook = leads.length === 0 && total === 0

  return (
    <div className={"space-y-5"}>

      {/* ── HEADER ────────────────────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-4 max-md:flex-col">
        <div>
          <h1
            data-tour-id="leads-list"
            className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2 flex-wrap"
          >
            {t("title")}
            <span className="text-muted-foreground font-normal text-lg">({leads.length})</span>
            <TourReplayButton tourId="leads" />
            <HelpButton slug="leads" variant="label" />
          </h1>
          <p className="text-sm text-muted-foreground mt-1" data-tour-id="leads-score">
            {t("avgScore")}: <span className="font-medium text-foreground">{avgScore}</span>/100
            {" · "}{t("hotLeads")}: <span className={cn("font-medium", hotLeads > 0 ? "text-[#FF4D00]" : "text-foreground")}>{hotLeads}</span>
          </p>
        </div>

        {/* Right controls */}
        <div className="flex flex-wrap items-center gap-2 md:flex-shrink-0">
          {/* Tab switcher */}
          <div data-crm-tabs="" className="flex items-center gap-1 border border-border rounded-lg p-1">
            {([
              { key: "analytics" as const, Icon: BarChart3, label: tc("analytics") },
              { key: "workspace" as const, Icon: Columns3,  label: tc("list") },
            ]).map(({ key, Icon, label }) => (
              <button data-crm-tab="" data-state={tab === key ? "active" : "inactive"}
                key={key}
                onClick={() => setTab(key)}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors",
                  tab === key
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* Insights */}
          <button
            onClick={() => router.push("/contacts?entity=leads")}
            className="text-sm font-medium text-muted-foreground hover:text-foreground px-3 py-1.5 border border-border rounded-lg transition-colors"
          >
            {t("insightsBtn")}
          </button>

          <button
            type="button"
            onClick={() => {
              const ownerUserId = session?.user?.id
              router.push(`/voip/call-queues${ownerUserId ? `?ownerUserId=${encodeURIComponent(ownerUserId)}` : ""}`)
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ListOrdered aria-hidden="true" className="h-3.5 w-3.5" />
            {t("aiCallQueues")}
          </button>

          {/* New Lead — only this button gets orange */}
          <button
            onClick={() => { setEditData(undefined); setShowForm(true) }}
            className={cn(
              "flex items-center gap-1.5 text-sm font-semibold px-4 py-1.5 rounded-lg transition-colors",
              // while the first look carries the filled button, this one is an outline: one filled button a screen
              firstLook ? "border border-border text-foreground hover:bg-muted" : "bg-primary text-primary-foreground hover:bg-primary/90",
            )}
            data-crm-button={firstLook ? "outline" : "default"}
          >
            <Plus className="h-4 w-4" />
            {t("newLead")}
          </button>
        </div>
      </div>

      {/* ── ANALYTICS TAB ────────────────────────────────────────────────── */}
      {tab === "analytics" ? (
        <>
        {/* Promises made to customers on AI calls, settled against whether the
            seller actually called back - and how late. */}
        <section className="mb-6 space-y-3" data-testid="late-callbacks-section">
          <h2 className="text-lg font-semibold">{t("lateCallbacksTitle")}</h2>
          <LateCallbacksPanel days={7} />
        </section>
        <LeadsAnalytics
          leads={leads}
          labels={{
            totalLeads: t("title"), hotLeads: t("hotLeads"), avgScore: t("avgScore"),
            converted: t("statusConverted"), lost: t("statusLost"),
            conversionRate: t("analyticsConversionRate"), avgDaysToConvert: t("analyticsAvgDays"),
            statusDistribution: t("analyticsStatusDist"), scoreDistribution: t("analyticsScoreDist"),
            sourceBreakdown: t("analyticsSourceBreakdown"), priorityBreakdown: t("analyticsPriorityBreakdown"),
            topLeads: t("analyticsTopLeads"), conversionFunnel: t("analyticsConvFunnel"),
            conversionProbability: t("analyticsConvProb"), topLeadsRingNote: t("analyticsTopLeadsRing"),
            score: t("colScore"),
            estimatedValue: t("modalEstimatedValue"), noData: t("noLeads"),
            new: t("statusNew"), contacted: t("statusContacted"), qualified: t("statusQualified"),
            high: t("priorityHigh"), medium: t("priorityMedium"), low: t("priorityLow"),
            leadsByMonth: t("analyticsLeadsByMonth"), pipelineValue: t("analyticsPipelineValue"),
          }}
        />
        </>
      ) : firstLook ? (
        // A company with no lead at all sees what a lead is and how to add the first, not an empty board.
        <ListFirstLook
          list="leads"
          title={look.title}
          text={look.text}
          primary={mayWrite ? { label: look.add, onClick: () => { setEditData(undefined); setShowForm(true) } } : undefined}
          examples={look.examples}
        />
      ) : (
        <>
          <PageDescription text={t("pageDescription")} />
          <DidYouKnow page="leads" className="mb-2" />

          {/* ── STATS ──────────────────────────────────────────────────── */}
          <div className="grid grid-cols-4 gap-0 rounded-lg border border-border overflow-hidden">
            {[
              { value: leads.length,                label: t("title") },
              { value: statusCounts.converted || 0, label: t("statusConverted") },
              { value: `${avgScore}/100`,            label: t("avgScore") },
              { value: hotLeads,                     label: t("hotLeads"), hot: true },
            ].map((stat, i) => (
              <div key={i} className={cn("px-6 py-4 max-sm:px-2.5", i > 0 && "border-l border-border")}>
                <div className={cn(
                  "text-3xl font-bold tracking-tight max-sm:text-lg",
                  stat.hot && hotLeads > 0 ? "text-[#FF4D00]" : "text-foreground"
                )}>
                  {stat.value}
                </div>
                <div className="text-xs text-muted-foreground mt-1 font-medium">
                  {stat.label}
                </div>
              </div>
            ))}
          </div>

          {/* ── STATUS FILTER PILLS ──────────────────────────────────── */}
          <div
            data-tour-id="leads-status-filter"
            className="flex flex-wrap gap-1.5"
          >
            {[
              { key: "all", label: `${t("all")} (${leads.length})` },
              ...Object.entries(statusLabels).map(([key, label]) => ({
                key, label: `${label} (${statusCounts[key] || 0})`
              }))
            ].map(item => (
              <button
                key={item.key}
                onClick={() => setStatusFilter(item.key)}
                className={cn(
                  "px-3 py-1 text-sm rounded-full border transition-colors",
                  statusFilter === item.key
                    ? "crm-choice-selected"
                    : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* ── TOOLBAR ──────────────────────────────────────────────── */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Search */}
            <div className="relative flex-1 min-w-48 max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                placeholder={t("searchPlaceholder")}
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-full border border-input rounded-lg py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-foreground/10 bg-background"
              />
            </div>

            {/* Category */}
            <select
              value={categoryFilter}
              onChange={e => setCategoryFilter(e.target.value)}
              className="border border-input rounded-lg py-2 px-3 text-sm bg-background focus:outline-none cursor-pointer text-muted-foreground hover:border-foreground/40 transition-colors"
            >
              <option value="">{t("allCategories")}</option>
              <option value="vip">{categoryLabel("vip")}</option>
              <option value="regular">{categoryLabel("regular")}</option>
              <option value="partner">{categoryLabel("partner")}</option>
              <option value="prospect">{categoryLabel("prospect")}</option>
              <option value="inactive">{categoryLabel("inactive")}</option>
            </select>

            {/* Source */}
            <select
              value={sourceFilter}
              onChange={e => setSourceFilter(e.target.value)}
              aria-label={t("filterBySource")}
              className="border border-input rounded-lg py-2 px-3 text-sm bg-background focus:outline-none cursor-pointer text-muted-foreground hover:border-foreground/40 transition-colors"
            >
              <option value="">{t("allSources")}</option>
              {sourceOptions.map(source => (
                <option key={source} value={source}>{sourceLabels[source] || source}</option>
              ))}
              {hasLeadsWithoutSource && <option value="__none__">{t("sourceNotSpecified")}</option>}
            </select>

            {/* Sort */}
            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value)}
              className="border border-input rounded-lg py-2 px-3 text-sm bg-background focus:outline-none cursor-pointer text-muted-foreground hover:border-foreground/40 transition-colors"
            >
              <option value="score_desc">{t("sortScoreDesc")}</option>
              <option value="score_asc">{t("sortScoreAsc")}</option>
              <option value="name_asc">{t("sortNameAsc")}</option>
              <option value="name_desc">{t("sortNameDesc")}</option>
              <option value="newest">{t("sortNewest")}</option>
              <option value="oldest">{t("sortOldest")}</option>
              {/* An order chosen in the table's head that the list above does not name. */}
              {!SORT_CHOICES.includes(sortBy) && (() => {
                const by = readSort(sortBy, LEAD_COLUMN_SORTS)
                return <option value={sortBy}>{by ? `${words.columnLabel(by.column)} ${by.direction === "asc" ? "↑" : "↓"}` : sortBy}</option>
              })()}
            </select>

            {/* View toggle */}
            <div data-crm-tabs="" className="flex items-center border border-border rounded-lg overflow-hidden">
              {([
                { mode: "table"  as const, Icon: List,       label: tc("list") },
                { mode: "kanban" as const, Icon: LayoutGrid, label: tc("kanban") },
              ]).map(({ mode, Icon, label }) => (
                <button data-crm-tab="" data-state={viewMode === mode ? "active" : "inactive"}
                  key={mode}
                  onClick={() => setViewMode(mode)}
                  title={label}
                  className={cn(
                    "p-2 transition-colors",
                    viewMode === mode
                      ? "text-foreground"
                      : "text-muted-foreground hover:bg-muted"
                  )}
                >
                  <Icon className="h-4 w-4" />
                </button>
              ))}
            </div>

            {/* Count */}
            <span className="text-sm text-muted-foreground ml-auto">
              {viewMode === "table"
                ? tc("results", { count: total })
                : filtered.length !== leads.length
                ? `${filtered.length} / ${leads.length}`
                : `${leads.length}`}
            </span>
          </div>

          {/* ── KANBAN VIEW ──────────────────────────────────────────── */}
          {viewMode === "kanban" && (() => {
            const KNOWN_STATUSES = ["new", "contacted", "qualified", "converted", "lost"] as const
            // Orphan leads: status values not in the standard set (legacy/imported data).
            // Show them in an extra "Other" column so they don't silently disappear.
            const orphanLeads = filtered.filter(l => !KNOWN_STATUSES.includes(l.status as any))
            const showOther = orphanLeads.length > 0
            return (
            <div data-tour-id="leads-convert">
            <MotionList
              className={cn("grid gap-4", showOther ? "grid-cols-6" : "grid-cols-5")}
              staggerDelay={0.06}
            >
              {KNOWN_STATUSES.map(status => {
                const statusLeads = filtered.filter(l => l.status === status)
                return (
                  <MotionItem key={status} className="min-w-0">
                    {/* Whole column is the drop target (tasks-kanban parity);
                        dashed outline appears while any card is dragged. */}
                    <div
                      className={cn("h-full rounded-lg", dragLeadId && "outline-dashed outline-2 outline-zinc-300 dark:outline-zinc-600")}
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move" }}
                      onDrop={(e) => {
                        e.preventDefault()
                        const id = e.dataTransfer.getData("text/plain")
                        if (id) handleKanbanDrop(id, status)
                      }}
                    >
                    <div className="mb-3 pb-2 border-b border-border flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className={cn("h-2 w-2 rounded-full flex-shrink-0", statusDot[status])} />
                        <span className="text-xs font-semibold text-foreground">
                          {statusLabels[status] || status}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">{statusLeads.length}</span>
                    </div>

                    <div className="min-h-[200px] space-y-2">
                      {statusLeads.map(lead => {
                        const letter = getGrade(lead.score)
                        return (
                          <div
                            key={lead.id}
                            draggable
                            onDragStart={(e) => { e.dataTransfer.setData("text/plain", lead.id); e.dataTransfer.effectAllowed = "move"; setDragLeadId(lead.id) }}
                            onDragEnd={() => setDragLeadId(null)}
                            className={cn(
                              "bg-card border border-border rounded-lg p-3 cursor-grab active:cursor-grabbing hover:border-foreground/30 hover:shadow-sm transition-all",
                              dragLeadId === lead.id && "opacity-50",
                            )}
                            onClick={() => router.push(`/leads/${lead.id}`)}
                          >
                            <div className="flex items-center gap-2 mb-1.5">
                              <span className={cn("w-6 h-6 flex items-center justify-center text-[10px] font-bold rounded-sm flex-shrink-0", gradeStyle[letter])}>
                                {letter}
                              </span>
                              <span className="font-medium text-xs text-foreground truncate flex-1">
                                {lead.contactName}
                              </span>
                            </div>
                            {lead.companyName && (
                              <p className="text-[11px] text-muted-foreground truncate flex items-center gap-1">
                                <Building2 className="h-2.5 w-2.5" /> {lead.companyName}
                              </p>
                            )}
                            <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
                              <p className="flex items-center gap-1 truncate">
                                <Calendar className="h-3 w-3 shrink-0" />
                                {formatDate(lead.createdAt, locale)}
                              </p>
                              <p className="truncate">
                                {tc("assignee")}: {lead.assignedToName || tc("unassigned")}
                              </p>
                            </div>
                            <div className="flex items-center justify-between mt-2">
                              <span className="text-[11px] text-muted-foreground">{lead.score}/100</span>
                              {lead.estimatedValue ? (
                                <span className="text-xs font-semibold text-foreground">
                                  {fmtAmount(lead.estimatedValue)}
                                </span>
                              ) : null}
                            </div>
                            <div
                              className="flex gap-1 mt-2 border-t border-border pt-2"
                              onClick={e => e.stopPropagation()}
                            >
                              {lead.status !== "converted" && (
                                <button
                                  className="text-emerald-600 p-0.5 hover:opacity-70 transition-opacity"
                                  onClick={() => setConvertLead(lead)}
                                  title={t("convertTooltip")}
                                >
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              )}
                              <button
                                className="text-muted-foreground p-0.5 hover:text-foreground transition-colors"
                                onClick={() => { setEditData(lead); setShowForm(true) }}
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                className="text-muted-foreground p-0.5 hover:text-destructive transition-colors ml-auto"
                                onClick={() => { setDeleteId(lead.id); setDeleteName(lead.contactName) }}
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        )
                      })}
                      {statusLeads.length === 0 && (
                        <div className="flex h-20 items-center justify-center text-xs text-muted-foreground/40 border border-dashed border-border rounded-lg">
                          —
                        </div>
                      )}
                    </div>
                    </div>
                  </MotionItem>
                )
              })}
              {/* "Other" column for any leads with non-standard status (legacy/imported data) */}
              {showOther && (
                <MotionItem className="min-w-0">
                  <div className="mb-3 pb-2 border-b border-border flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full flex-shrink-0 bg-zinc-400" />
                      <span className="text-xs font-semibold text-foreground">{tc("other")}</span>
                    </div>
                    <span className="text-xs text-muted-foreground">{orphanLeads.length}</span>
                  </div>
                  {/* Orphan cards can be dragged OUT into a real stage; the
                      Other column itself is not a drop target (no canonical
                      status to assign). */}
                  <div className="min-h-[200px] space-y-2">
                    {orphanLeads.map(lead => (
                      <div
                        key={lead.id}
                        draggable
                        onDragStart={(e) => { e.dataTransfer.setData("text/plain", lead.id); e.dataTransfer.effectAllowed = "move"; setDragLeadId(lead.id) }}
                        onDragEnd={() => setDragLeadId(null)}
                        onClick={() => router.push(`/leads/${lead.id}`)}
                        className={cn(
                          "rounded-lg border border-border p-3 cursor-grab active:cursor-grabbing hover:shadow-md transition-shadow bg-card",
                          dragLeadId === lead.id && "opacity-50",
                        )}
                      >
                        <div className="text-sm font-semibold truncate">{lead.contactName}</div>
                        {lead.companyName && (
                          <div className="text-xs text-muted-foreground truncate">{lead.companyName}</div>
                        )}
                        <div className="text-[10px] text-muted-foreground mt-1 uppercase tracking-wider">
                          {t("colStatus")}: {lead.status || "—"}
                        </div>
                      </div>
                    ))}
                  </div>
                </MotionItem>
              )}
            </MotionList>
            </div>
            )
          })()}

          {/* ── TABLE VIEW ───────────────────────────────────────────── */}
          {viewMode === "table" && (
            <>
            {/* Bulk-actions bar — Roadmap #19 Phase C. Table view only.
                Status picker + destructive Delete. Reassign deferred until
                a shared UserPicker popover lands across deals/leads/companies. */}
            <EntityBulkBar
              selectedCount={selectedLeadIds.size}
              onClearSelection={() => {
                clearSelection()
                setShowAiQueuePreview(false)
              }}
            >
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs text-muted-foreground">{t("bulkSetStatus")}</span>
                <select
                  key={statusMenuKey}
                  defaultValue=""
                  onChange={(e) => {
                    const status = e.target.value
                    if (!status) return
                    handleBulkAction("update_status", status)
                    setStatusMenuKey(k => k + 1)
                  }}
                  className="h-8 px-2 rounded-md border border-input bg-card text-xs"
                  aria-label={t("bulkSetStatus")}
                >
                  <option value="" disabled>{t("bulkSetStatus")}</option>
                  {(["new", "contacted", "qualified", "lost"] as const).map((s) => (
                    <option key={s} value={s}>{statusLabels[s]}</option>
                  ))}
                </select>
              </div>
              {/* Phase F: reassign popover. Endpoint supported it; UI added now. */}
              <UserPicker
                module="sales"
                orgId={orgId ? String(orgId) : undefined}
                onSelect={(userId) => handleBulkAction("reassign", userId ?? "")}
              />
              <Button
                variant="outline"
                size="sm"
                className="gap-1"
                onClick={() => setShowBulkEnroll(true)}
              >
                <Zap className="h-3.5 w-3.5" /> {t("addToSequence")}
              </Button>
              <Button
                type="button"
                size="sm"
                className="gap-1"
                aria-expanded={showAiQueuePreview}
                aria-controls="voice-call-queue-preview-title"
                onClick={() => setShowAiQueuePreview(true)}
              >
                <PhoneCall aria-hidden="true" className="h-3.5 w-3.5" />
                {t("aiCallSelected")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                className="gap-1 ml-auto"
                onClick={() => setBulkConfirmAction("delete")}
              >
                <Trash2 className="h-3.5 w-3.5" /> {tc("delete")}
              </Button>
            </EntityBulkBar>

            {showAiQueuePreview && selectedQueueLeads.length > 0 ? (
              <VoiceCallQueuePreview
                leads={selectedQueueLeads}
                organizationId={orgId ? String(orgId) : undefined}
                onClose={() => setShowAiQueuePreview(false)}
                onCreated={(queueId) => {
                  const ownerQuery = selectedQueueOwnerUserId
                    ? `?ownerUserId=${encodeURIComponent(selectedQueueOwnerUserId)}`
                    : ""
                  router.push(`/voip/call-queues/${encodeURIComponent(queueId)}${ownerQuery}`)
                }}
              />
            ) : null}

            <EnrollInSequenceDialog
              open={showBulkEnroll}
              onClose={() => setShowBulkEnroll(false)}
              entityType="lead"
              entityIds={Array.from(selectedLeadIds)}
              onDone={clearSelection}
            />

            {/* Roadmap #20 — saved-view chips */}
            <SavedViewBar
              entityType="leads"
              currentFilters={currentFiltersSnapshot}
              onApply={applySavedView}
              onDefaultLoad={onDefaultLoadGuarded}
              pendingChange={pendingView}
              onRevert={() => { table.revert(); setSortBy(savedSort) }}
              onViewSaved={(view) => {
                const f = (view.filters ?? {}) as Record<string, unknown>
                readView(f, false)
                setSavedSort(typeof f.sortBy === "string" ? f.sortBy : DEFAULT_LEAD_SORT)
              }}
              onCleared={() => { readView({}, false); setSavedSort(DEFAULT_LEAD_SORT) }}
              trailing={<ColumnChooserButton count={table.shownColumns.length + 1} open={columnsOpen} onToggle={() => setColumnsOpen((open) => !open)} />}
            />
            {columnsOpen && (
              <ColumnChooserPanel
                columns={table.shownColumns}
                onChange={table.setColumns}
                catalog={table.catalog}
                standardLabel={words.columnLabel}
                ownFields={table.ownAccess.fields}
                nameLabel={t("colLead")}
                onClose={() => setColumnsOpen(false)}
                defineFor={table.ownAccess.mayDefine ? "lead" : null}
                onFieldCreated={table.reloadOwnFields}
              />
            )}

            <ListTableControls table={table} words={words} noun="leads" total={total} />
            {sortDeclined && (
              <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">{tlc("sortDeclined")}</p>
            )}

            <div data-tour-id="leads-convert">
              <ListTable<Lead>
                table={table}
                words={words}
                noun="leads"
                rows={rows}
                nameLabel={t("colLead")}
                emptyText={!rowsLoaded ? tc("loading") : search || statusFilter !== "all" || categoryFilter || sourceFilter || Object.keys(table.columnFilters).length > 0 ? t("noResults") : t("noLeads")}
                hintOf={(column) => (column === "conversion" ? t("convProbLifetime") : undefined)}
                numeric={["estimatedValue"]}
                renderName={renderName}
                renderCell={renderCell}
                renderActions={renderActions}
                selected={selectedLeadIds}
                onSelect={selectLeads}
                sort={sortBy}
                sorts={LEAD_COLUMN_SORTS}
                onSort={setSortBy}
                onSaveOwn={mayWrite ? (lead, field, value) => inlineUpdate(lead.id, { customFields: { [field]: value } }) : undefined}
                renderCard={renderCard}
              />
            </div>

            {!table.grouped && totalPages > 1 && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">{tc("pageOf", { current: page, total: totalPages })}</span>
                <div className="flex gap-1">
                  <Button variant="outline" size="icon" aria-label={tc("previousPage")} onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button variant="outline" size="icon" aria-label={tc("nextPage")} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
            </>
          )}
        </>
      )}

      {/* ── DIALOGS ───────────────────────────────────────────────────────── */}
      <LeadForm
        open={showForm}
        onOpenChange={open => { setShowForm(open); if (!open) setEditData(undefined) }}
        onSaved={(created) => {
          // The next step stands where the person is looking, not on a card they have to find.
          if (created) {
            toast.success(t("leadCreated", { name: created.contactName }), {
              duration: 12_000,
              action: { label: t("convertTooltip"), onClick: () => setConvertLead(created) },
            })
          }
          // A successful create should never appear to vanish behind a saved
          // view or stale local filter. Edits keep the user's current context.
          if (!editData) {
            setSearch("")
            setStatusFilter("all")
            setCategoryFilter("")
            setSourceFilter("")
            table.clearFilters()
            setSortBy("newest")
            setTab("workspace")
          }
          refreshLeads()
        }}
        initialData={editData}
        orgId={orgId}
      />
      {convertLead && (
        <LeadConvertDialog
          open={!!convertLead}
          onOpenChange={open => { if (!open) setConvertLead(null) }}
          onConverted={(deal) => {
            if (deal) router.push(`/deals/${deal.id}`)
            else refreshLeads()
          }}
          lead={convertLead as any}
          orgId={orgId}
        />
      )}
      <DeleteConfirmDialog
        open={!!deleteId}
        onOpenChange={open => { if (!open) setDeleteId(null) }}
        onConfirm={handleDelete}
        title={t("deleteLead")}
        itemName={deleteName}
      />

      {/* Bulk-delete confirmation — Roadmap #19 Phase C. ICU-plural label so
          EN/RU agree ("1 lead" vs "5 leads"; "1 лид" vs "5 лидов"). */}
      <DeleteConfirmDialog
        open={bulkConfirmAction === "delete"}
        onOpenChange={(open) => { if (!open) setBulkConfirmAction(null) }}
        onConfirm={async () => {
          await handleBulkAction("delete")
          setBulkConfirmAction(null)
        }}
        title={t("deleteLead")}
        itemName={t("bulkDeleteItemName", { count: selectedLeadIds.size })}
      />
    </div>
  )
}
