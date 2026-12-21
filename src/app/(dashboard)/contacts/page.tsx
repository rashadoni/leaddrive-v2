"use client"

import { useEffect, useState, useMemo, useCallback, useRef } from "react"
import { useSession } from "next-auth/react"
import { useRouter, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { useCategoryLabel } from "@/lib/status-labels"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { ColorStatCard } from "@/components/color-stat-card"
import { Select } from "@/components/ui/select"
import { Users, Plus, Mail, Phone, Pencil, Trash2, Search, ChevronLeft, ChevronRight, CheckSquare, Square, Upload, BarChart3 } from "lucide-react"
import { ExcelImportDialog } from "@/components/excel-import-dialog"
import { ContactForm } from "@/components/contact-form"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import {
  InlineTitleCell, InlineTextCell, InlineSelectCell, InlineBooleanCell,
} from "@/components/tasks/inline-tasks-table"
import { EntityBulkBar } from "@/components/entity-bulk-bar"
import { SavedViewBar, type SavedView } from "@/components/saved-view-bar"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { PageDescription } from "@/components/page-description"
import { DidYouKnow } from "@/components/did-you-know"
import { useDebouncedValue } from "@/lib/client/use-debounced-value"
import { formatDate } from "@/lib/format-date"
import { checkPermission, type Role } from "@/lib/permissions"
import { ColumnChooserButton, ColumnChooserPanel } from "@/components/list-columns/column-chooser"
import { ListTable, ListTableControls, OwnFieldsLine, readSort, useListTableWords } from "@/components/list-columns/list-table"
import { useListTable } from "@/components/list-columns/use-list-table"
import { ListFirstLook } from "@/components/list-first-look"
import { useFirstLookContent } from "@/components/list-first-look-content"
import { CONTACT_COLUMNS, CONTACT_COLUMN_SORTS, CONTACT_COLUMN_SPECS, CONTACT_DEFAULT_COLUMNS } from "@/lib/contacts/list-columns"
import { useOwnFieldProblemText } from "@/components/custom-fields/own-field-inputs"

interface Contact {
  id: string
  fullName: string
  email: string | null
  phone: string | null
  position: string | null
  source: string | null
  brand: string | null
  category: string | null
  companyId: string | null
  isActive: boolean
  portalAccessEnabled: boolean
  /** Whether the contact has set a portal password (the hash never leaves the server). */
  portalPasswordSet?: boolean
  company: { id: string; name: string } | null
  engagementScore?: number
  createdAt?: string
  /** Values of the organisation's own fields; absent when hidden from this role. */
  customFields?: Record<string, unknown> | null
}

// Source field — options + label maps + per-value badge classes
const SOURCE_OPTIONS = ["website", "referral", "cold_call", "linkedin", "email", "sms", "social", "other"] as const
const SOURCE_BADGE_CLASSES: Record<string, string> = {
  website:   "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  referral:  "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  cold_call: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400",
  linkedin:  "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400",
  email:     "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400",
  sms:       "bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-400",
  social:    "bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-400",
  other:     "bg-muted text-foreground/70",
}

// Category field — options + per-value badge classes
const CATEGORY_OPTIONS = ["vip", "partner", "prospect", "inactive"] as const
const CATEGORY_BADGE_CLASSES: Record<string, string> = {
  vip:      "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400",
  partner:  "bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-400",
  prospect: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  inactive: "bg-muted text-muted-foreground",
}

import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { PageHeader } from "@/components/page-header"

/** Counters over every contact the user may see; null where the role cannot see the column. */
interface ContactStats {
  total: number
  active: number | null
  withEmail: number | null
  withPhone: number | null
  hot: number | null
  warm: number | null
  cold: number | null
}

const PAGE_SIZE = 20
/** The bulk endpoint takes at most this many ids per request. */
const BULK_CHUNK = 100

/** The orders the page has always offered by name. */
const SORT_CHOICES = ["name_asc", "name_desc", "company", "email", "active"]
const contactDefaults = () => CONTACT_DEFAULT_COLUMNS

export default function ContactsPage() {
  const router = useRouter()
  const { data: session } = useSession()
  const t = useTranslations("contacts")
  const tc = useTranslations("common")
  const te = useTranslations("engagement")
  const tlc = useTranslations("listColumns")
  const tlf = useTranslations("listFilters")
  const locale = useLocale()
  const ownProblemText = useOwnFieldProblemText()
  // known-set intentionally includes "regular" (rendered only in the bulk-set
  // dropdown below) even though CATEGORY_OPTIONS omits it — don't "align" the two
  // or the regular label silently falls back to raw.
  const categoryLabel = useCategoryLabel("common", ["vip", "partner", "prospect", "regular", "inactive"])
  const categoryLabels = Object.fromEntries(CATEGORY_OPTIONS.map((v) => [v, categoryLabel(v)] as const))
  const [contacts, setContacts] = useState<Contact[]>([])
  useAutoTour("contacts")
  // `total` counts the rows the search and filters match; `stats` the whole book.
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState<ContactStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [fetching, setFetching] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editData, setEditData] = useState<Record<string, any> | undefined>()
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteItem, setDeleteItem] = useState<Contact | null>(null)
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [bulkDeleting, setBulkDeleting] = useState(false)
  // Phase E: force-remount keys for the controlled <select>s in bulk bar
  // so they snap back to the placeholder after each action.
  const [bulkCategoryKey, setBulkCategoryKey] = useState(0)
  const [bulkSourceKey, setBulkSourceKey] = useState(0)
  const [bulkActiveKey, setBulkActiveKey] = useState(0)
  const [bulkTagInput, setBulkTagInput] = useState("")
  const searchParams = useSearchParams()
  const [sortBy, setSortBy] = useState("name_asc")
  // The order the applied view holds: the table says when it was changed.
  const [savedSort, setSavedSort] = useState("name_asc")
  const [sortDeclined, setSortDeclined] = useState(false)
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [search, setSearch] = useState(searchParams?.get("search") || "")
  const [categoryFilter, setCategoryFilter] = useState<string>(searchParams?.get("category") || "")
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [importOpen, setImportOpen] = useState(false)
  // «Загрузить клиентов» on the campaigns' first steps opens the import straight away (`?import=1`).
  const importAsked = searchParams?.get("import") === "1"
  useEffect(() => { if (importAsked) setImportOpen(true) }, [importAsked])
  const ti = useTranslations("excelImport")
  const orgId = session?.user?.organizationId
  const userId = session?.user?.id
  const pageSize = PAGE_SIZE
  // The box follows every keystroke; the server gets the text after a pause.
  const debouncedSearch = useDebouncedValue(search.trim())

  const role = session?.user?.role
  const mayWrite = !role || checkPermission(role as Role, "contacts", "write")
  const look = useFirstLookContent("contacts")

  const orgHeaders = useCallback(
    (): Record<string, string> => (orgId ? { "x-organization-id": String(orgId) } : {}),
    [orgId],
  )

  // Search, filter, sort and paging all happen on the server: the browser
  // used to load the first 500 contacts and search those, so the 501st could
  // not be found at all.
  const baseQuery = useMemo(() => {
    const q = new URLSearchParams({ view: "list", sort: sortBy })
    if (debouncedSearch) q.set("search", debouncedSearch)
    if (categoryFilter) q.set("category", categoryFilter)
    return q.toString()
  }, [debouncedSearch, categoryFilter, sortBy])

  // i18n labels for inline select cells (Source uses common namespace, Category falls back to value)
  const SOURCE_LABELS: Record<string, string> = {
    website: tc("website"), referral: tc("referral"), cold_call: tc("coldCall"),
    linkedin: tc("linkedin"), email: tc("email"), sms: tc("sms"),
    social: tc("social"), other: tc("other"),
  }

  // The table: columns, filters by column, grouping (src/components/list-columns/use-list-table.ts).
  const table = useListTable<Contact>({
    active: true, api: "/api/v1/contacts", rowsKey: "contacts", specs: CONTACT_COLUMN_SPECS,
    standard: CONTACT_COLUMNS, defaults: contactDefaults, baseQuery, headers: orgHeaders, pageSize: PAGE_SIZE,
  })
  const words = useListTableWords(table, {
    standardLabel: (column) => {
      switch (column) {
        case "company": return t("colCompany")
        case "email": return t("colEmail")
        case "phone": return t("colPhone")
        case "source": return t("colSource")
        case "category": return tc("category")
        case "score": return tc("score")
        case "status": return t("colStatus")
        case "portal": return t("colPortal")
        case "position": return tc("position")
        case "brand": return tc("brand")
        case "createdAt": return tc("createdAt")
        default: return column
      }
    },
    standardValue: (column, key) => {
      switch (column) {
        case "source": return SOURCE_LABELS[key] ?? null
        case "category": return categoryLabel(key)
        case "status": return key === "true" ? tc("active") : tc("inactive")
        case "portal": return key === "true" ? tlf("yes") : tlf("no")
        default: return null
      }
    },
  })
  const HINTS: Record<string, string> = {
    name: t("hintColName"), company: t("hintColCompany"), email: t("hintColEmail"), phone: t("hintColPhone"), portal: t("hintColPortal"),
  }

  // Roadmap #20 — saved-view integration. The table's part is the table's own.
  const { readView, pending: tablePending } = table
  const currentFiltersSnapshot = { sortBy, search, categoryFilter, ...table.snapshot }
  const applySavedView = useCallback((view: SavedView) => {
    const f = (view.filters ?? {}) as Record<string, unknown>
    const sort = typeof f.sortBy === "string" ? f.sortBy : "name_asc"
    setSortBy(sort)
    setSavedSort(sort)
    if (typeof f.search === "string") setSearch(f.search)
    if (typeof f.categoryFilter === "string") setCategoryFilter(f.categoryFilter)
    readView(f, true)
  }, [readView])
  const sortChanged = sortBy !== savedSort
  const pendingView = tablePending || sortChanged
    ? { ...(tablePending ?? {}), ...(sortChanged ? { sortBy } : {}) }
    : null
  // URL query params (?search, ?category) WIN over the saved default
  // view — if a user opens a linked URL we honour the linker's intent
  // instead of silently swapping in personal preferences (architect P1).
  // The default-load path is skipped when ANY relevant param is present.
  const hasUrlFilterParam = !!(searchParams?.get("search") || searchParams?.get("category"))
  const onDefaultLoadGuarded = hasUrlFilterParam ? undefined : applySavedView

  // A new search, filter or sort starts from the first page with nothing
  // selected. Adjusted during render, so the request goes out once, for page 1.
  const queryKey = `${table.query}\u0000${table.groupBy}`
  const [pagedQueryKey, setPagedQueryKey] = useState(queryKey)
  if (pagedQueryKey !== queryKey) {
    setPagedQueryKey(queryKey)
    setPage(1)
    setSelected(new Set())
  }

  // Only the newest request may write the list: a slow answer for "Ba" must
  // not land after the answer for "Bakı".
  const requestSeq = useRef(0)
  const fetchContacts = useCallback(async (signal?: AbortSignal) => {
    const seq = ++requestSeq.current
    setFetching(true)
    try {
      const res = await fetch(`/api/v1/contacts?${table.query}&page=${page}&limit=${pageSize}`, {
        headers: orgHeaders(),
        signal,
      })
      const json = await res.json()
      if (seq !== requestSeq.current || signal?.aborted) return
      if (json.success) {
        setContacts(json.data.contacts)
        setTotal(json.data.total)
        setSortDeclined(json.data.sortDeclined === true)
        if (json.data.stats) setStats(json.data.stats)
        // A delete can empty the last page: step back to the one that exists.
        const lastPage = Math.max(1, Math.ceil(json.data.total / pageSize))
        if (page > lastPage) setPage(lastPage)
      }
    } catch (err) {
      if (!signal?.aborted) console.error(err)
    } finally {
      if (seq === requestSeq.current && !signal?.aborted) {
        setLoading(false)
        setFetching(false)
      }
    }
  }, [table.query, page, pageSize, orgHeaders])

  // Auth.js replaces the session object on every token refresh; only another
  // person or organization needs a new request.
  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    void fetchContacts(controller.signal)
    return () => controller.abort()
  }, [fetchContacts, userId])

  // After an edit: the list, and the groups with what is open in them.
  const refreshList = () => {
    void fetchContacts()
    if (table.grouped) table.refreshGroups()
  }

  // Inline-edit helper — PATCH /api/v1/contacts/[id] then refetch.
  // Uses a `handled` sentinel on thrown errors so the network-error toast
  // only fires for actual network failures (not when server already toasted).
  const inlineUpdate = async (contactId: string, patch: Record<string, unknown>): Promise<void> => {
    try {
      const res = await fetch(`/api/v1/contacts/${contactId}`, {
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

  // The list carries only what a row shows; the form needs the whole contact — without it
  // «Save» wrote the portal access and the language back as unset.
  async function handleEdit(item: Contact) {
    try {
      const res = await fetch(`/api/v1/contacts/${item.id}`, { headers: orgHeaders() })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || tc("errorNetwork"))
      setEditData(json.data)
      setFormOpen(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tc("errorNetwork"))
    }
  }

  function handleAdd() {
    setEditData(undefined)
    setFormOpen(true)
  }

  function handleDelete(item: Contact) {
    setDeleteItem(item)
    setDeleteOpen(true)
  }

  async function confirmDelete() {
    if (!deleteItem) return
    const res = await fetch(`/api/v1/contacts/${deleteItem.id}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    if (!res.ok) throw new Error((await res.json()).error || tc("errorDeleteFailed"))
    setSelected(prev => { const next = new Set(prev); next.delete(deleteItem.id); return next })
    refreshList()
  }

  async function confirmBulkDelete() {
    await handleBulkAction("delete")
  }

  // Unified bulk-action dispatcher — Roadmap #19 Phase E. Replaces the old
  // /contacts/bulk-delete one-shot. Same shape as deals/leads/companies.
  async function handleBulkAction(action: string, value?: string) {
    if (selected.size === 0) return
    setBulkDeleting(true)
    try {
      const ids = Array.from(selected)
      // "Select all N found" can hold more ids than one bulk request takes.
      for (let i = 0; i < ids.length; i += BULK_CHUNK) {
        const res = await fetch("/api/v1/contacts/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...orgHeaders() },
          body: JSON.stringify({ ids: ids.slice(i, i + BULK_CHUNK), action, value }),
        })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({})))?.error || tc("errorDeleteFailed")
          throw new Error(err)
        }
      }
      const toastKey = action === "delete"
        ? "bulkDeletedToast"
        : action === "update_category"
        ? "bulkCategoryToast"
        : action === "update_source"
        ? "bulkSourceToast"
        : action === "set_active"
        ? "bulkActiveToast"
        : action === "add_tag"
        ? "bulkTagAddToast"
        : action === "remove_tag"
        ? "bulkTagRemoveToast"
        : "bulkUpdatedToast"
      toast.success(t(toastKey, { count: selected.size }))
      setSelected(new Set())
      refreshList()
    } catch (err: any) {
      toast.error(`${tc("error")}: ${err.message}`)
      // Part of a chunked action may have gone through: show what is there now.
      refreshList()
    } finally {
      setBulkDeleting(false)
    }
  }

  const totalPages = Math.ceil(total / pageSize)

  const allFilteredSelected = total > 0 && selected.size >= total

  // Every contact the search and filters match, not only this page.
  async function selectAllFiltered() {
    try {
      const res = await fetch(`/api/v1/contacts?${table.query}&idsOnly=1`, { headers: orgHeaders() })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || "")
      setSelected(new Set<string>(json.data.ids))
      if (json.data.capped) toast.info(tc("selectAllCapped", { count: json.data.ids.length }))
    } catch (err: any) {
      toast.error(`${tc("error")}: ${err?.message || tc("errorNetwork")}`)
    }
  }

  function toggleSelect(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  // A phone's row: tap opens the contact (Roadmap #18); the table is the rest of the screens'.
  const renderCard = (item: Contact) => {
    const initials = item.fullName.split(" ").map((n: string) => n[0]).join("").slice(0, 2)
    const score = item.engagementScore ?? 0
    const scoreColor = score >= 50
      ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
      : score >= 20
      ? "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
      : "bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400"
    return (
      <div
        key={item.id}
        className={cn(
          "rounded-xl border border-border bg-card p-3 shadow-[0_1px_3px_rgba(0,0,0,0.05)] transition-colors",
          selected.has(item.id) && "ring-1 ring-primary/40 bg-blue-50/40 dark:bg-blue-900/10",
        )}
      >
        <div className="flex items-start gap-2">
          {/* Bulk select — 44px touch target */}
          <button
            type="button"
            onClick={() => toggleSelect(item.id)}
            aria-label={tc("select") || "Select"}
            className="flex h-11 w-6 items-center justify-center -ml-1 shrink-0"
          >
            {selected.has(item.id)
              ? <CheckSquare className="h-4 w-4 text-primary" />
              : <Square className="h-4 w-4 text-muted-foreground" />}
          </button>

          {/* Tap content → detail page */}
          <button
            type="button"
            onClick={() => router.push(`/contacts/${item.id}`)}
            className="flex-1 min-w-0 text-left"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-sm shrink-0">
                {initials}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h3 className="text-base font-medium leading-snug truncate">{item.fullName}</h3>
                  {item.brand && (
                    <span className="text-[10px] bg-muted text-muted-foreground px-1.5 py-0.5 rounded-full">{item.brand}</span>
                  )}
                  <span className={cn("text-[10px] font-medium px-1.5 py-0.5 rounded-full", scoreColor)}>
                    {score}
                  </span>
                </div>
                {(item.position || item.company?.name) && (
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {item.position}{item.position && item.company?.name ? " · " : ""}{item.company?.name}
                  </div>
                )}
                <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                  {item.email && (
                    <div className="flex items-center gap-1.5">
                      <Mail className="h-3 w-3 shrink-0" />
                      <span className="truncate">{item.email}</span>
                    </div>
                  )}
                  {item.phone && (
                    <div className="flex items-center gap-1.5">
                      <Phone className="h-3 w-3 shrink-0" />
                      <span className="truncate">{item.phone}</span>
                    </div>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {item.source && SOURCE_LABELS[item.source] && (
                    <span className={cn(
                      "text-[10px] px-1.5 py-0.5 rounded uppercase tracking-wide font-semibold",
                      SOURCE_BADGE_CLASSES[item.source] || "bg-zinc-100 text-zinc-600",
                    )}>
                      {SOURCE_LABELS[item.source]}
                    </span>
                  )}
                  {item.category && CATEGORY_BADGE_CLASSES[item.category] && (
                    <span className={cn(
                      "text-[10px] px-1.5 py-0.5 rounded uppercase tracking-wide font-semibold",
                      CATEGORY_BADGE_CLASSES[item.category] || "bg-zinc-100 text-zinc-600",
                    )}>
                      {categoryLabel(item.category)}
                    </span>
                  )}
                  {item.portalAccessEnabled && (
                    item.portalPasswordSet ? (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400 uppercase font-semibold">Portal</span>
                    ) : (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400 uppercase font-semibold">Pending</span>
                    )
                  )}
                  {!item.isActive && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400 uppercase font-semibold">
                      {tc("inactive")}
                    </span>
                  )}
                </div>
                <OwnFieldsLine table={table} row={item} />
              </div>
            </div>
          </button>

          {/* Action strip — 44px Apple HIG targets */}
          <div className="flex flex-col gap-1 shrink-0">
            <button
              type="button"
              onClick={() => handleEdit(item)}
              aria-label={tc("edit")}
              className="h-11 w-11 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => handleDelete(item)}
              aria-label={tc("delete")}
              className="h-11 w-11 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-red-50 dark:hover:bg-red-900/20 hover:text-red-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    )
  }

  const renderName = (item: Contact) => (
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-sm shrink-0">
          {item.fullName.split(" ").map((n: string) => n[0]).join("").slice(0, 2)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <div className="font-medium">
              <InlineTitleCell
                value={item.fullName}
                onSave={(v) => inlineUpdate(item.id, { fullName: v })}
                onOpen={() => router.push(`/contacts/${item.id}`)}
              />
            </div>
            {item.brand && (
              <span className="text-[10px] bg-muted text-muted-foreground px-1.5 py-0.5 rounded-full font-normal">
                {item.brand}
              </span>
            )}
          </div>
          <div className="text-xs text-muted-foreground">{item.position || "—"}</div>
        </div>
      </div>
  )

  // A standard column's cell; the organisation's own fields are the table's. Empty text is
  // saved as null so the database keeps one kind of «nothing».
  const renderCell = (item: Contact, column: string) => {
    switch (column) {
      case "company": return item.company?.name || <span className="text-muted-foreground">—</span>
      case "email": return (
          <div className="flex items-center gap-1 text-muted-foreground">
            <Mail className="h-3 w-3 shrink-0" />
            <InlineTextCell
              value={item.email ?? ""}
              inputType="text"
              placeholder={t("noEmail")}
              onSave={(v) => inlineUpdate(item.id, { email: v === "" ? null : v })}
            />
          </div>
      )
      case "phone": return (
          <div className="flex items-center gap-1 text-muted-foreground whitespace-nowrap">
            <Phone className="h-3 w-3 shrink-0" />
            <InlineTextCell
              value={item.phone ?? ""}
              inputType="text"
              placeholder={t("noPhone")}
              onSave={(v) => inlineUpdate(item.id, { phone: v === "" ? null : v })}
            />
          </div>
      )
      case "source": return (
          <InlineSelectCell
            value={item.source ?? ""}
            options={[...SOURCE_OPTIONS]}
            labels={SOURCE_LABELS}
            badgeClasses={SOURCE_BADGE_CLASSES}
            placeholder={t("selectSource")}
            onSave={(v) => inlineUpdate(item.id, { source: v })}
          />
      )
      case "category": return (
          <InlineSelectCell
            value={item.category ?? ""}
            options={[...CATEGORY_OPTIONS]}
            labels={categoryLabels}
            badgeClasses={CATEGORY_BADGE_CLASSES}
            placeholder={t("selectCategory")}
            onSave={(v) => inlineUpdate(item.id, { category: v })}
          />
      )
      case "score": {
        const score = item.engagementScore ?? 0
        const color = score >= 50 ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
          : score >= 20 ? "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
          : "bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400"
        return <span className={cn("text-xs font-medium px-1.5 py-0.5 rounded-full", color)}>{score}</span>
      }
      case "status": return (
          <div className="flex items-center gap-2">
            <InlineBooleanCell
              value={item.isActive}
              onSave={(v) => inlineUpdate(item.id, { isActive: v })}
            />
            <span className="text-xs text-muted-foreground">
              {item.isActive ? tc("active") : tc("inactive")}
            </span>
          </div>
      )
      case "portal": return item.portalAccessEnabled ? (
        item.portalPasswordSet ? (
          <Badge className="bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400 text-xs">Portal</Badge>
        ) : (
          <Badge className="bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400 text-xs">Pending</Badge>
        )
      ) : null
      case "createdAt": return <span className="whitespace-nowrap text-muted-foreground">{formatDate(item.createdAt, locale) || "—"}</span>
      case "position": case "brand": return <span className="text-muted-foreground">{item[column] || "—"}</span>
      default: return null
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <div className="animate-pulse"><div className="h-96 bg-muted rounded-lg" /></div>
      </div>
    )
  }

  // No contact in the organisation at all — not «nothing under this search or filter».
  const firstLook = !fetching && total === 0 && !search && !categoryFilter && Object.keys(table.columnFilters).length === 0

  return (
    <div className="space-y-6">
      <PageHeader
        title={<>{t("title")} <TourReplayButton tourId="contacts" /><HelpButton slug="contacts-list" variant="label" /></>}
        description={<p className="text-sm text-muted-foreground">{t("subtitle")}</p>}
        actions={
          <>
            <Button variant="outline" onClick={() => router.push("/contacts/segments")} className="gap-1.5">
              <BarChart3 className="h-4 w-4" /> Insights
            </Button>
            <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4 mr-1" /> {ti("button")}</Button>
            <Button variant={firstLook ? "outline" : undefined} onClick={handleAdd} data-tour-id="contacts-new"><Plus className="h-4 w-4 mr-1" /> {t("addContact")}</Button>
          </>
        }
      />

      <PageDescription text={t("pageDescription")} />
      <DidYouKnow page="contacts" className="mb-4" />

      {/* A company with no contact at all sees what the list is and how to start it, not four zeros and «nothing found». */}
      {firstLook ? (
        <ListFirstLook
          list="contacts"
          title={look.title}
          text={look.text}
          primary={mayWrite ? { label: look.add, onClick: handleAdd } : undefined}
          secondary={mayWrite && look.importLabel ? { label: look.importLabel, onClick: () => setImportOpen(true) } : undefined}
          examples={look.examples}
        />
      ) : (
      <>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 stagger-children" data-tour-id="contacts-stats">
        <ColorStatCard label={t("statTotal")} value={stats?.total ?? total} icon={<Users className="h-4 w-4" />} hint={t("hintTotalContacts")} />
        <ColorStatCard label={t("statActive")} value={stats?.active ?? "—"} icon={<Users className="h-4 w-4" />} hint={t("hintActiveContacts")} />
        <ColorStatCard label={t("statWithEmail")} value={stats?.withEmail ?? "—"} icon={<Mail className="h-4 w-4" />} />
        <ColorStatCard label={t("statWithPhone")} value={stats?.withPhone ?? "—"} icon={<Phone className="h-4 w-4" />} />
      </div>

      {/* Engagement Overview */}
      {stats && stats.total > 0 && stats.hot !== null && stats.warm !== null && stats.cold !== null && (() => {
        const { hot, warm, cold } = stats
        return (
          <div className="flex items-center gap-4 px-4 py-2.5 bg-muted/30 rounded-lg border border-border text-sm">
            <span className="text-muted-foreground font-medium">{te("title")}:</span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500" /> {te("hot")} ({hot})
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> {te("warm")} ({warm})
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-400" /> {te("cold")} ({cold})
            </span>
          </div>
        )
      })()}

      {/* Selection action bar — shared shell (Roadmap #19), contacts-
          specific actions inside. Phase E adds category / source / active
          toggle + tag add/remove next to the existing destructive Delete. */}
      <EntityBulkBar
        selectedCount={selected.size}
        onClearSelection={() => setSelected(new Set())}
        countLabel={t("selected", { count: selected.size, total })}
      >
        {!allFilteredSelected && (
          <button
            onClick={selectAllFiltered}
            className="text-sm text-primary hover:text-primary/80 underline"
          >
            {t("selectAll", { count: total })}
          </button>
        )}

        {/* Category — vip/regular/partner/prospect/inactive */}
        <select
          key={bulkCategoryKey}
          defaultValue=""
          onChange={(e) => {
            const v = e.target.value
            if (!v) return
            handleBulkAction("update_category", v)
            setBulkCategoryKey(k => k + 1)
          }}
          disabled={bulkDeleting}
          aria-label={t("bulkSetCategory")}
          className="h-8 px-2 rounded-md border border-input bg-card text-xs"
        >
          <option value="" disabled>{t("bulkSetCategory")}</option>
          <option value="vip">{categoryLabel("vip")}</option>
          <option value="regular">{categoryLabel("regular")}</option>
          <option value="partner">{categoryLabel("partner")}</option>
          <option value="prospect">{categoryLabel("prospect")}</option>
          <option value="inactive">{categoryLabel("inactive")}</option>
        </select>

        {/* Source — website/referral/cold_call/sms/email/social/event/other */}
        <select
          key={bulkSourceKey}
          defaultValue=""
          onChange={(e) => {
            const v = e.target.value
            if (!v) return
            handleBulkAction("update_source", v)
            setBulkSourceKey(k => k + 1)
          }}
          disabled={bulkDeleting}
          aria-label={t("bulkSetSource")}
          className="h-8 px-2 rounded-md border border-input bg-card text-xs"
        >
          <option value="" disabled>{t("bulkSetSource")}</option>
          {Object.entries(SOURCE_LABELS).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>

        {/* Active toggle */}
        <select
          key={bulkActiveKey}
          defaultValue=""
          onChange={(e) => {
            const v = e.target.value
            if (!v) return
            handleBulkAction("set_active", v)
            setBulkActiveKey(k => k + 1)
          }}
          disabled={bulkDeleting}
          aria-label={t("bulkSetActive")}
          className="h-8 px-2 rounded-md border border-input bg-card text-xs"
        >
          <option value="" disabled>{t("bulkSetActive")}</option>
          <option value="true">{tc("active")}</option>
          <option value="false">{tc("inactive")}</option>
        </select>

        {/* Tag — single input that drives both add/remove via the two buttons */}
        <div className="flex items-center gap-1">
          <input
            value={bulkTagInput}
            onChange={(e) => setBulkTagInput(e.target.value)}
            placeholder={t("bulkTagPlaceholder")}
            disabled={bulkDeleting}
            className="h-8 w-28 px-2 rounded-md border border-input bg-card text-xs"
            aria-label={t("bulkTagPlaceholder")}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={!bulkTagInput.trim() || bulkDeleting}
            onClick={async () => {
              await handleBulkAction("add_tag", bulkTagInput.trim())
              setBulkTagInput("")
            }}
            className="h-8 px-2 text-xs"
          >
            {t("bulkTagAdd")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!bulkTagInput.trim() || bulkDeleting}
            onClick={async () => {
              await handleBulkAction("remove_tag", bulkTagInput.trim())
              setBulkTagInput("")
            }}
            className="h-8 px-2 text-xs"
          >
            {t("bulkTagRemove")}
          </Button>
        </div>

        <Button
          variant="destructive"
          size="sm"
          className="gap-1 ml-auto"
          onClick={() => setBulkDeleteOpen(true)}
        >
          <Trash2 className="h-3.5 w-3.5" /> {t("deleteSelected", { count: selected.size })}
        </Button>
      </EntityBulkBar>

      {/* Roadmap #20 — saved-view chips */}
      <SavedViewBar
        entityType="contacts"
        currentFilters={currentFiltersSnapshot}
        onApply={applySavedView}
        onDefaultLoad={onDefaultLoadGuarded}
        pendingChange={pendingView}
        onRevert={() => { table.revert(); setSortBy(savedSort) }}
        onViewSaved={(view) => {
          const f = (view.filters ?? {}) as Record<string, unknown>
          readView(f, false)
          setSavedSort(typeof f.sortBy === "string" ? f.sortBy : "name_asc")
        }}
        onCleared={() => { readView({}, false); setSavedSort("name_asc") }}
        trailing={<ColumnChooserButton count={table.shownColumns.length + 1} open={columnsOpen} onToggle={() => setColumnsOpen((open) => !open)} />}
      />
      {columnsOpen && (
        <ColumnChooserPanel
          columns={table.shownColumns}
          onChange={table.setColumns}
          catalog={table.catalog}
          standardLabel={words.columnLabel}
          ownFields={table.ownAccess.fields}
          nameLabel={t("colName")}
          onClose={() => setColumnsOpen(false)}
          defineFor={table.ownAccess.mayDefine ? "contact" : null}
          onFieldCreated={table.reloadOwnFields}
        />
      )}

      {/* Search + Sort */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 max-w-sm max-sm:basis-full">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={t("searchPlaceholder")}
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <span className={cn("text-sm text-muted-foreground", fetching && "opacity-60")} aria-live="polite">{tc("results", { count: total })}</span>
        <div className="flex-1 max-sm:hidden" />
        <Select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} className="w-[160px]">
          <option value="">{t("allCategories")}</option>
          <option value="vip">{categoryLabel("vip")}</option>
          <option value="regular">{categoryLabel("regular")}</option>
          <option value="partner">{categoryLabel("partner")}</option>
          <option value="prospect">{categoryLabel("prospect")}</option>
          <option value="inactive">{categoryLabel("inactive")}</option>
        </Select>
        <Select value={sortBy} onChange={e => setSortBy(e.target.value)} className="w-[200px]">
          <option value="name_asc">{t("sortNameAsc")}</option>
          <option value="name_desc">{t("sortNameDesc")}</option>
          <option value="company">{t("sortCompany")}</option>
          <option value="email">{t("sortWithEmail")}</option>
          <option value="active">{t("sortActiveFirst")}</option>
          {/* An order chosen in the table's head that the list above does not name. */}
          {!SORT_CHOICES.includes(sortBy) && (() => {
            const by = readSort(sortBy, CONTACT_COLUMN_SORTS)
            return <option value={sortBy}>{by ? `${words.columnLabel(by.column)} ${by.direction === "asc" ? "↑" : "↓"}` : sortBy}</option>
          })()}
        </Select>
      </div>

      <ListTableControls table={table} words={words} noun="contacts" total={total} />
      {sortDeclined && (
        <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">{tlc("sortDeclined")}</p>
      )}

      <ListTable<Contact>
        table={table}
        words={words}
        noun="contacts"
        rows={contacts}
        nameLabel={t("colName")}
        emptyText={search || Object.keys(table.columnFilters).length > 0 ? t("noResults") : t("noContacts")}
        hintOf={(column) => HINTS[column]}
        renderName={renderName}
        renderCell={renderCell}
        renderActions={(item) => (
          <div className="flex items-center gap-0.5 opacity-50 hover:opacity-100 focus-within:opacity-100 transition-opacity">
            <button type="button" onClick={() => { void handleEdit(item) }} className="p-1.5 rounded hover:bg-muted" title={tc("edit")} aria-label={tc("edit")}>
              <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
            <button type="button" onClick={() => handleDelete(item)} className="p-1.5 rounded hover:bg-red-50 dark:hover:bg-red-900/20" title={tc("delete")} aria-label={tc("delete")}>
              <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-red-500" />
            </button>
          </div>
        )}
        selected={selected}
        onSelect={(ids, on) => setSelected(prev => {
          const next = new Set(prev)
          for (const id of ids) { if (on) next.add(id); else next.delete(id) }
          return next
        })}
        sort={sortBy}
        sorts={CONTACT_COLUMN_SORTS}
        onSort={setSortBy}
        onSaveOwn={mayWrite ? (item, field, value) => inlineUpdate(item.id, { customFields: { [field]: value } }) : undefined}
        renderCard={renderCard}
      />

      {/* Pagination */}
      {!table.grouped && totalPages > 1 && (
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">
            {tc("pageOf", { current: page, total: totalPages })}
          </span>
          <div className="flex gap-1">
            <Button variant="outline" size="icon" aria-label={tc("previousPage")} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" aria-label={tc("nextPage")} onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      </>
      )}

      <ContactForm open={formOpen} onOpenChange={setFormOpen} onSaved={() => refreshList()} initialData={editData} orgId={orgId} />
      <DeleteConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={confirmDelete} title={t("deleteContact")} itemName={deleteItem?.fullName} />
      <DeleteConfirmDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        onConfirm={confirmBulkDelete}
        title={t("deleteContact")}
        itemName={t("bulkDeleteItemName", { count: selected.size })}
      />

      {/* Import from Excel or CSV (docs/sales-procurement/README.md, task 7.4) */}
      <ExcelImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        entity="contacts"
        onImported={() => refreshList()}
      />
    </div>
  )
}
