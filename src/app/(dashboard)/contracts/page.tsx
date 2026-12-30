"use client"

import { SetupHelperInvite } from "@/components/setup-helper/setup-helper-invite"
import { useEffect, useRef, useState, useMemo } from "react"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations, useLocale } from "next-intl"
import { formatDate as formatDateIntl } from "@/lib/format-date"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { DataTable } from "@/components/data-table"
import { ModuleRequestsStrip } from "@/components/contracts/module-requests"
import { ColorStatCard } from "@/components/color-stat-card"
import Link from "next/link"
import { contractEditHref } from "@/lib/clm/contract-edit-href"
import { ConfirmDialog, DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { Select } from "@/components/ui/select"
import { InfoHint } from "@/components/info-hint"
import { PageDescription } from "@/components/page-description"
import { DidYouKnow } from "@/components/did-you-know"
import { FileText, Plus, Pencil, Trash2, AlertTriangle, Clock, TrendingUp, Building2, History, X, Download, File, Loader2, Handshake, User, Receipt, CheckSquare, FileDown, Layers, Sparkles, Search, Eye, MoreHorizontal, ArrowUpDown } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { contractRenewalMark, contractListStats, currencyFiguresText, daysUntilContractEnd, isContractExpiringSoon } from "@/lib/contract-lifecycle/list-stats"
import { toast } from "sonner"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { SavedViewBar, type SavedView } from "@/components/saved-view-bar"
import { ColumnChooserButton, ColumnChooserPanel } from "@/components/list-columns/column-chooser"
import { useColumnChoice } from "@/components/list-columns/use-column-choice"
import { CONTRACT_COLUMN_CATALOG } from "@/lib/clm/list-columns"
import { PageHeader } from "@/components/page-header"
import { Switch } from "@/components/ui/switch"
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useContractsSimpleView } from "@/lib/clm/use-contracts-simple-view"
import { cardAmount } from "@/lib/clm/simple-card"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { checkPermission, type Role } from "@/lib/permissions"
import { amountWithCurrency, approvalRefusalKey, deleteRefusalKey } from "@/lib/clm/screen-refusals"
import { ApproverRoleSelect } from "@/components/contracts/approver-role-select"
import { ContractFiles, ContractHistory } from "@/components/contracts/contract-files-history"

interface ContractTag {
  id: string
  name: string
  color?: string | null
}

interface Contract {
  id: string
  contractNumber: string
  title: string
  companyId?: string
  company?: { id: string; name: string } | null
  dealId?: string
  deal?: { id: string; name: string } | null
  contactId?: string
  contact?: { id: string; fullName?: string; name?: string } | null
  type?: string
  /** `buy` — we pay by it. */
  side?: string
  status: string
  startDate?: string
  endDate?: string
  valueAmount?: number
  currency: string
  notes?: string
  createdAt: string
  updatedAt: string
  tags?: ContractTag[]
  /** CLM Slice 4c: open (flagged) deviation flags for list indicator */
  deviationFlags?: { id: string; severity: string }[]
}

const statusColors: Record<string, string> = {
  draft: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  pending_approval: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  approved: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  rejected: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
  cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
  active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  expired: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
  renewed: "bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-300",
  renewing: "bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300",
  terminated: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
}

function formatDate(dateStr: string | undefined, locale: string): string {
  if (!dateStr) return "—"
  return formatDateIntl(dateStr, locale, { day: "2-digit", month: "short", year: "numeric" })
}

function daysUntilExpiry(endDate?: string): number | null {
  return daysUntilContractEnd(endDate)
}

// Module-scope types + helpers — defined here (not inside the component) to
// avoid re-allocation on every render and to keep the component body lean.
interface ApprovalStageInput { label: string; assigneeRole: string }
const defaultApprovalStage = (): ApprovalStageInput => ({ label: "", assigneeRole: "" })

/** What the server is asked to narrow the list by: the tags and the «advanced filters». */
interface ListFilters {
  tagIds: string[]
  valueMin: string
  valueMax: string
  startFrom: string
  startTo: string
  endFrom: string
  endTo: string
  type: string
  hasDeviations: boolean
}
/** An invoice's statuses, as «Счета» names them (`invoices.status.*`). */
const INVOICE_STATUSES = new Set(["draft", "sent", "viewed", "partially_paid", "paid", "overdue", "cancelled", "refunded"])
const NO_FILTERS: ListFilters = { tagIds: [], valueMin: "", valueMax: "", startFrom: "", startTo: "", endFrom: "", endTo: "", type: "", hasDeviations: false }

export default function ContractsPage() {
  const { data: session } = useSession()
  // what this organization has besides Contracts (audit 2026-12-03, «договоры без других модулей»)
  const orgModules = useOrgModules()
  const financeOn = orgModules.has("finance")
  const aiOn = orgModules.has("ai")
  const router = useRouter()
  const t = useTranslations("contracts")
  const tc = useTranslations("common")
  const tInvoices = useTranslations("invoices")
  const tFiles = useTranslations("contractFiles")
  const locale = useLocale()
  // What this person may do here — the same reading as the card and the server (src/lib/permissions.ts):
  // a button the server would refuse is not drawn (audit 2026-12-05).
  const userRole = session?.user?.role as string | undefined
  const canWriteContracts = Boolean(userRole && checkPermission(userRole as Role, "contracts", "write"))
  const canDeleteContracts = Boolean(userRole && checkPermission(userRole as Role, "contracts", "delete"))
  // The list's export asks for the right to export (2026-12-05): sales and support read contracts and do not export them.
  const canExportContracts = Boolean(userRole && checkPermission(userRole as Role, "contracts", "export"))
  const [contracts, setContracts] = useState<Contract[]>([])
  useAutoTour("contracts")
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  /** The last read of the list failed: that is not «no contracts» (audit 2026-12-05). */
  const [listFailed, setListFailed] = useState(false)
  /** The list was read at least once: a later failure keeps the rows already read on screen. */
  const [listRead, setListRead] = useState(false)
  /** The rows on screen were asked with tags or advanced filters: «nothing found», not «no contracts yet». */
  const [listNarrowed, setListNarrowed] = useState(false)
  /** Only the freshest read of the list is applied. */
  const listReads = useRef(0)
  // «Простой вид договоров» (src/lib/clm/simple-view.ts): the organization's switch.
  const ts = useTranslations("contracts.simple")
  const ti = useTranslations("contractInbox")
  const { simple, canEdit: canEditView, save: saveView } = useContractsSimpleView()
  const [viewOpen, setViewOpen] = useState(false)
  /** One search for the table and for the phone's own search box (DataTable `searchValue`). */
  const [listSearch, setListSearch] = useState("")
  const [viewSaving, setViewSaving] = useState(false)
  /** What clients owe on all contracts' invoices; null for a person who does not see invoices, undefined until read. */
  const [clientsDebt, setClientsDebt] = useState<Array<{ currency: string; debt: number }> | null | undefined>(undefined)
  useEffect(() => {
    if (!simple) return
    let alive = true
    fetch("/api/v1/contracts/debt")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (alive) setClientsDebt(Array.isArray(json?.data?.debt) ? json.data.debt : null)
      })
      .catch(() => alive && setClientsDebt(null))
    return () => {
      alive = false
    }
  }, [simple])
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteName, setDeleteName] = useState("")
  const [activeFilter, setActiveFilter] = useState("all")
  const [sortBy, setSortBy] = useState("date_desc")
  const [detailContract, setDetailContract] = useState<Contract | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailInvoices, setDetailInvoices] = useState<any[]>([])
  /** The quick view's invoices could not be read — not «no invoices». */
  const [detailInvoicesFailed, setDetailInvoicesFailed] = useState(false)
  const [detailFileCount, setDetailFileCount] = useState<number | null>(null)
  /** Only the answer for the contract opened last fills the quick view. */
  const detailReads = useRef(0)
  const orgId = session?.user?.organizationId

  // Tags (CLM Slice 4b-1)
  const [orgTags, setOrgTags] = useState<ContractTag[]>([])
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([])
  const [tagManageOpen, setTagManageOpen] = useState(false)
  const [newTagName, setNewTagName] = useState("")
  const [newTagColor, setNewTagColor] = useState("")
  const [tagCreating, setTagCreating] = useState(false)
  const [tagError, setTagError] = useState<string | null>(null)
  const [tagToDelete, setTagToDelete] = useState<ContractTag | null>(null)

  // Advanced filters (CLM Slice 4b-1 + 4c)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [filterValueMin, setFilterValueMin] = useState("")
  const [filterValueMax, setFilterValueMax] = useState("")
  const [filterStartFrom, setFilterStartFrom] = useState("")
  const [filterStartTo, setFilterStartTo] = useState("")
  const [filterEndFrom, setFilterEndFrom] = useState("")
  const [filterEndTo, setFilterEndTo] = useState("")
  const [filterType, setFilterType] = useState("")
  // CLM Slice 4c: filter contracts with open deviations
  const [filterHasDeviations, setFilterHasDeviations] = useState(false)

  // CLM Slice 6c: AI semantic search state
  const [semanticMode, setSemanticMode] = useState(false)
  const [semanticQuery, setSemanticQuery] = useState("")
  const [semanticResults, setSemanticResults] = useState<Array<{
    contractId: string
    contractNumber: string
    title: string
    status: string
    valueAmount: number | null
    currency: string
    similarity: number
  }> | null>(null)
  const [semanticLoading, setSemanticLoading] = useState(false)
  const [semanticError, setSemanticError] = useState<string | null>(null)
  /** «meaning» — by Voyage vectors; «words» — no Voyage for this organization now, so by words, and the page says so. */
  const [semanticFoundBy, setSemanticFoundBy] = useState<"meaning" | "words" | null>(null)
  /** The switch is off: the page says where an admin turns it on. */
  const [semanticOff, setSemanticOff] = useState(false)

  const handleSemanticSearch = async () => {
    if (!semanticQuery.trim()) return
    setSemanticLoading(true)
    setSemanticError(null)
    setSemanticResults(null)
    setSemanticFoundBy(null)
    setSemanticOff(false)
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(orgId ? { "x-organization-id": String(orgId) } : {}),
      }
      const res = await fetch("/api/v1/contracts/search/semantic", {
        method: "POST",
        headers,
        body: JSON.stringify({ query: semanticQuery.trim(), limit: 10, threshold: 0.3 }),
      })
      const json = await res.json()
      if (!res.ok) {
        if (json.code === "SEMANTIC_SEARCH_OFF") setSemanticOff(true)
        setSemanticError(json.errorKey ? t(json.errorKey) : t("semanticSearchError"))
        return
      }
      setSemanticFoundBy(json.mode === "words" ? "words" : "meaning")
      setSemanticResults(json.results || [])
    } catch {
      setSemanticError(t("semanticSearchError"))
    } finally {
      setSemanticLoading(false)
    }
  }

  // Count active advanced filters
  const advancedActiveCount = [filterValueMin, filterValueMax, filterStartFrom, filterStartTo, filterEndFrom, filterEndTo, filterType, filterHasDeviations ? "1" : ""].filter(Boolean).length

  // Which columns the full view's table shows; the simple view has no choice.
  const tableColumns = useColumnChoice(CONTRACT_COLUMN_CATALOG)

  // Saved views (CLM Slice 4b-2) — active filter snapshot for SavedViewBar
  const currentFiltersSnapshot = useMemo(
    () => ({
      search: activeFilter,   // the status tab selection is the primary "search" filter
      status: activeFilter,
      tagIds: selectedTagIds,
      valueMin: filterValueMin,
      valueMax: filterValueMax,
      startFrom: filterStartFrom,
      startTo: filterStartTo,
      endFrom: filterEndFrom,
      endTo: filterEndTo,
      type: filterType,
      hasDeviations: filterHasDeviations,
      sort: sortBy,
    }),
    [activeFilter, selectedTagIds, filterValueMin, filterValueMax, filterStartFrom, filterStartTo, filterEndFrom, filterEndTo, filterType, filterHasDeviations, sortBy],
  )

  // A saved view asks the server with ITS filters — handed to the read itself, not left to a state that has
  // not settled yet (the list used to be read with the filters of before the click; audit 2026-12-05).
  const applySavedView = (view: SavedView) => {
    const f = view.filters as Record<string, unknown>
    tableColumns.readView(f, true)
    const over: Partial<ListFilters> = {}
    if (typeof f.status === "string") setActiveFilter(f.status)
    if (Array.isArray(f.tagIds)) { over.tagIds = f.tagIds as string[]; setSelectedTagIds(over.tagIds) }
    if (typeof f.valueMin === "string") { over.valueMin = f.valueMin; setFilterValueMin(f.valueMin) }
    if (typeof f.valueMax === "string") { over.valueMax = f.valueMax; setFilterValueMax(f.valueMax) }
    if (typeof f.startFrom === "string") { over.startFrom = f.startFrom; setFilterStartFrom(f.startFrom) }
    if (typeof f.startTo === "string") { over.startTo = f.startTo; setFilterStartTo(f.startTo) }
    if (typeof f.endFrom === "string") { over.endFrom = f.endFrom; setFilterEndFrom(f.endFrom) }
    if (typeof f.endTo === "string") { over.endTo = f.endTo; setFilterEndTo(f.endTo) }
    if (typeof f.type === "string") { over.type = f.type; setFilterType(f.type) }
    if (typeof f.hasDeviations === "boolean") { over.hasDeviations = f.hasDeviations; setFilterHasDeviations(f.hasDeviations) }
    if (typeof f.sort === "string") setSortBy(f.sort)
    void fetchContracts(over)
  }

  // ── New-from-template dialog state ───────────────────────────────────────
  interface TemplateOption { id: string; name: string; variables: any[]; defaultContractType: string }
  interface TemplateVarValue { [key: string]: string }

  const [fromTemplateOpen, setFromTemplateOpen] = useState(false)
  const [templates, setTemplates] = useState<TemplateOption[]>([])
  const [templatesLoading, setTemplatesLoading] = useState(false)
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateOption | null>(null)
  const [templateVarValues, setTemplateVarValues] = useState<TemplateVarValue>({})
  const [fromTemplateCompanyId, setFromTemplateCompanyId] = useState("")
  const [fromTemplateDealId, setFromTemplateDealId] = useState("")
  const [fromTemplateTitle, setFromTemplateTitle] = useState("")
  const [fromTemplateContractNumber, setFromTemplateContractNumber] = useState("")
  const [fromTemplateContactId, setFromTemplateContactId] = useState("")
  const [fromTemplateStartDate, setFromTemplateStartDate] = useState("")
  const [fromTemplateEndDate, setFromTemplateEndDate] = useState("")
  const [fromTemplateValueAmount, setFromTemplateValueAmount] = useState("")
  const [fromTemplateCurrency, setFromTemplateCurrency] = useState("")
  const [fromTemplateGenerating, setFromTemplateGenerating] = useState(false)
  const [fromTemplateError, setFromTemplateError] = useState<string | null>(null)
  // Companies + deals + contacts for pickers (reuse from contract-form pattern)
  const [ftCompanies, setFtCompanies] = useState<{ id: string; name: string }[]>([])
  const [ftDeals, setFtDeals] = useState<{ id: string; name: string }[]>([])
  const [ftDealsShown, setFtDealsShown] = useState(true)
  const [ftContacts, setFtContacts] = useState<{ id: string; fullName: string | null }[]>([])

  const openFromTemplate = async () => {
    setFromTemplateOpen(true)
    setFromTemplateError(null)
    setSelectedTemplate(null)
    setTemplateVarValues({})
    setFromTemplateCompanyId("")
    setFromTemplateDealId("")
    setFromTemplateTitle("")
    setFromTemplateContractNumber("")
    setFromTemplateContactId("")
    setFromTemplateStartDate("")
    setFromTemplateEndDate("")
    setFromTemplateValueAmount("")
    setFromTemplateCurrency("")
    if (templates.length === 0) {
      const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}

      // 1) The template list is the ONLY thing gating the picker. Load it on its
      //    own — previously it shared a single Promise.all with the three heavy
      //    company/deal/contact lists, so a slow or hung helper request left the
      //    select stuck on "Yüklənir…" forever even though the templates were ready.
      setTemplatesLoading(true)
      try {
        const tRes = await fetch("/api/v1/contract-templates?limit=200&active=true", { headers })
        const tJson = tRes.ok ? await tRes.json() : null
        if (tJson?.success) setTemplates(tJson.data?.templates || tJson.data || [])
      } catch {
        /* non-fatal — the picker just shows no options; user can reopen to retry */
      } finally {
        setTemplatesLoading(false)
      }

      // 2) Prefetch the OPTIONAL company/deal/contact pickers without gating the
      //    template select — fault-tolerant so one failing/slow list can't hang
      //    the dialog. (deals caps limit at 200 server-side → the old 500 was a
      //    guaranteed 400, leaving the deal picker silently empty.)
      void (async () => {
        const safe = async (url: string) => {
          try {
            const r = await fetch(url, { headers })
            return r.ok ? await r.json() : null
          } catch {
            return null
          }
        }
        // The contracts module's own list, not the CRM's and Sales': an organization with Contracts alone has its
        // companies and people too (audit 2026-12-03). No deals without Sales — then that picker is not drawn.
        const parties = await safe("/api/v1/contracts/parties")
        if (parties?.success) {
          setFtCompanies(parties.data?.companies || [])
          setFtContacts(parties.data?.contacts || [])
          setFtDeals(parties.data?.deals || [])
          setFtDealsShown(Array.isArray(parties.data?.deals))
        }
      })()
    }
  }

  const handleFromTemplateGenerate = async () => {
    if (!selectedTemplate) { setFromTemplateError(t("fromTemplateSelectRequired")); return }
    setFromTemplateGenerating(true)
    setFromTemplateError(null)
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(orgId ? { "x-organization-id": String(orgId) } : {}),
      }
      const res = await fetch(`/api/v1/contract-templates/${selectedTemplate.id}/generate`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          variables: templateVarValues,
          ...(fromTemplateCompanyId ? { companyId: fromTemplateCompanyId } : {}),
          ...(fromTemplateDealId ? { dealId: fromTemplateDealId } : {}),
          ...(fromTemplateContactId ? { contactId: fromTemplateContactId } : {}),
          ...(fromTemplateTitle.trim() ? { title: fromTemplateTitle.trim() } : {}),
          ...(fromTemplateContractNumber.trim() ? { contractNumber: fromTemplateContractNumber.trim() } : {}),
          ...(fromTemplateStartDate ? { startDate: fromTemplateStartDate } : {}),
          ...(fromTemplateEndDate ? { endDate: fromTemplateEndDate } : {}),
          ...(fromTemplateValueAmount.trim() && !isNaN(parseFloat(fromTemplateValueAmount))
            ? { valueAmount: parseFloat(fromTemplateValueAmount) }
            : {}),
          ...(fromTemplateCurrency.trim() ? { currency: fromTemplateCurrency.trim() } : {}),
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        const missing = json.missingVars?.length > 0 ? ` (${t("missingVars")}: ${json.missingVars.join(", ")})` : ""
        setFromTemplateError(
          json.code === "CONTRACT_NUMBER_TAKEN"
            ? t("safety.numberTaken", { number: fromTemplateContractNumber.trim() })
            : t("fromTemplateGenerateFailed") + missing,
        )
        return
      }
      setFromTemplateOpen(false)
      toast.success(t("contractCreated"))
      fetchContracts()
    } catch {
      setFromTemplateError(t("fromTemplateGenerateFailed"))
    } finally {
      setFromTemplateGenerating(false)
    }
  }

  // Submit-for-approval dialog state (lives here so the panel can open it)
  const [approvalOpen, setApprovalOpen] = useState(false)
  const [approvalStages, setApprovalStages] = useState<ApprovalStageInput[]>([defaultApprovalStage()])
  const [approvalLoading, setApprovalLoading] = useState(false)
  const [approvalError, setApprovalError] = useState<string | null>(null)

  const addStage = () => { if (approvalStages.length < 5) setApprovalStages(s => [...s, defaultApprovalStage()]) }
  const removeStage = (idx: number) => setApprovalStages(s => s.filter((_, i) => i !== idx))
  const updateStage = (idx: number, field: keyof ApprovalStageInput, value: string) =>
    setApprovalStages(s => s.map((st, i) => i === idx ? { ...st, [field]: value } : st))

  const handleSubmitForApproval = async () => {
    if (!detailContract) return
    if (approvalStages.some(s => !s.label.trim())) {
      setApprovalError(t("approvalStageLabelRequired"))
      return
    }
    setApprovalLoading(true)
    setApprovalError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${detailContract.id}/submit-for-approval`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stages: approvalStages.map(s => ({
            label: s.label.trim(),
            ...(s.assigneeRole.trim() ? { assigneeRole: s.assigneeRole.trim() } : {}),
          })),
        }),
      })
      const json = await res.json().catch(() => null)
      // the refusal in words, never the server's English sentence
      if (!res.ok || !json?.success) { setApprovalError(t(approvalRefusalKey(json?.code) as never)); return }
      setApprovalOpen(false)
      setApprovalStages([defaultApprovalStage()])
      // Refresh both the panel and the list
      await openDetail(detailContract)
      fetchContracts()
    } catch {
      setApprovalError(t("approvalSubmitError"))
    } finally {
      setApprovalLoading(false)
    }
  }

  const statusLabels: Record<string, string> = {
    draft: t("statusDraft"),
    pending_approval: t("statusPendingApproval"),
    approved: t("statusApproved"),
    rejected: t("statusRejected"),
    cancelled: t("statusCancelled"),
    active: t("statusActive"),
    expired: t("statusExpired"),
    renewed: t("statusRenewed"),
    renewing: t("statusRenewing"),
    terminated: t("statusTerminated"),
  }

  const typeLabels: Record<string, string> = {
    service_agreement: t("typeService"),
    sale: t("typeSale"),
    supply: t("typeSupply"),
    lease: t("typeLease"),
    works: t("typeWorks"),
    loan: t("typeLoan"),
    nda: t("typeNda"),
    maintenance: t("typeMaintenance"),
    license: t("typeLicense"),
    sla: t("typeSla"),
    other: t("typeOther"),
  }

  /**
   * Reads the list. `over` is what the caller has just changed: a click sets its state AND hands the new value
   * here, so the server is asked with the filters on screen, not with those of the render before (audit
   * 2026-12-05: a tag chip did not narrow the list, «clear» and a saved view read it with the old filters).
   * Only the freshest read is applied; a read that failed says so instead of leaving «no contracts».
   */
  const fetchContracts = async (over: Partial<ListFilters> = {}) => {
    const f: ListFilters = {
      tagIds: selectedTagIds,
      valueMin: filterValueMin,
      valueMax: filterValueMax,
      startFrom: filterStartFrom,
      startTo: filterStartTo,
      endFrom: filterEndFrom,
      endTo: filterEndTo,
      type: filterType,
      hasDeviations: filterHasDeviations,
      ...over,
    }
    const read = ++listReads.current
    try {
      const params = new URLSearchParams({ limit: "500" })
      if (f.tagIds.length > 0) params.set("tagIds", f.tagIds.join(","))
      if (f.valueMin) params.set("valueMin", f.valueMin)
      if (f.valueMax) params.set("valueMax", f.valueMax)
      if (f.startFrom) params.set("startFrom", f.startFrom)
      if (f.startTo) params.set("startTo", f.startTo)
      if (f.endFrom) params.set("endFrom", f.endFrom)
      if (f.endTo) params.set("endTo", f.endTo)
      if (f.type) params.set("type", f.type)
      if (f.hasDeviations) params.set("hasDeviations", "true")
      const narrowed = [...params.keys()].length > 1

      const res = await fetch(`/api/v1/contracts?${params.toString()}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json().catch(() => null)
      if (read !== listReads.current) return
      if (!res.ok || !json?.success || !Array.isArray(json.data?.contracts)) throw new Error("load")
      setContracts(json.data.contracts)
      setTotal(json.data.total)
      setListNarrowed(narrowed)
      setListFailed(false)
      setListRead(true)
    } catch {
      if (read === listReads.current) setListFailed(true)
    } finally {
      if (read === listReads.current) setLoading(false)
    }
  }

  /** «Сбросить»: every filter off — the server's, the status tab and the search — and the list read again. */
  const resetFilters = () => {
    setSelectedTagIds([])
    setFilterValueMin(""); setFilterValueMax("")
    setFilterStartFrom(""); setFilterStartTo("")
    setFilterEndFrom(""); setFilterEndTo("")
    setFilterType("")
    setFilterHasDeviations(false)
    setActiveFilter("all")
    setListSearch("")
    void fetchContracts(NO_FILTERS)
  }

  const fetchOrgTags = async () => {
    try {
      const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
      const res = await fetch("/api/v1/contract-tags", { headers })
      const json = await res.json()
      if (json.success) setOrgTags(json.data)
    } catch { /* non-fatal */ }
  }

  useEffect(() => { fetchContracts(); fetchOrgTags() }, [session?.user?.id, session?.user?.organizationId])

  /**
   * Opens the quick view. The answer is applied only if this contract is still the one opened last: a slow
   * answer for the row clicked before used to fill the panel of the row clicked after (audit 2026-12-05).
   * Files and the history read themselves (the card's own components).
   */
  async function openDetail(contract: Contract) {
    const read = ++detailReads.current
    setDetailContract(contract)
    setDetailLoading(true)
    setDetailInvoices([])
    setDetailInvoicesFailed(false)
    setDetailFileCount(null)
    const headers = orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>
    const [contractJson, invoicesJson] = await Promise.all([
      fetch(`/api/v1/contracts/${contract.id}`, { headers }).then((res) => (res.ok ? res.json() : null)).catch(() => null),
      // invoices are the Finance module's: without it nothing is asked
      financeOn
        ? fetch(`/api/v1/invoices?contractId=${contract.id}&limit=50`, { headers }).then((res) => (res.ok ? res.json() : null)).catch(() => null)
        : Promise.resolve(undefined),
    ])
    if (read !== detailReads.current) return
    // the row of the list stays on the panel when the contract itself could not be read again
    if (contractJson?.success && contractJson.data) setDetailContract(contractJson.data)
    if (invoicesJson !== undefined) {
      if (invoicesJson?.success) setDetailInvoices(invoicesJson.data?.invoices || invoicesJson.data || [])
      else setDetailInvoicesFailed(true)
    }
    setDetailLoading(false)
  }

  const closeDetail = () => {
    detailReads.current += 1
    setDetailContract(null)
  }

  const handleCreateTag = async () => {
    if (!newTagName.trim()) return
    setTagCreating(true)
    setTagError(null)
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(orgId ? { "x-organization-id": String(orgId) } : {}),
      }
      const body: Record<string, string> = { name: newTagName.trim() }
      if (newTagColor.match(/^#[0-9a-fA-F]{6}$/)) body.color = newTagColor
      const res = await fetch("/api/v1/contract-tags", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      })
      if (!res.ok) { setTagError(t(res.status === 409 ? "tagCreateDuplicate" : "tagCreateError")); return }
      toast.success(t("tagCreateSuccess"))
      setNewTagName("")
      setNewTagColor("")
      await fetchOrgTags()
    } catch {
      setTagError(t("tagCreateError"))
    } finally {
      setTagCreating(false)
    }
  }

  // The tag is gone only when the server said so: the window stays open with the refusal in words, and the
  // tag stays in the list (it used to be «deleted» on screen whatever the server answered; audit 2026-12-05).
  const handleDeleteTag = async () => {
    const tag = tagToDelete
    if (!tag) return
    const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
    const res = await fetch(`/api/v1/contract-tags/${tag.id}`, { method: "DELETE", headers }).catch(() => null)
    if (!res?.ok) throw new Error(t("tagDeleteError"))
    toast.success(t("tagDeleteSuccess"))
    const tagIds = selectedTagIds.filter(id => id !== tag.id)
    setSelectedTagIds(tagIds)
    await fetchOrgTags()
    void fetchContracts({ tagIds })
  }

  const handleDelete = async () => {
    if (!deleteId) return
    const res = await fetch(`/api/v1/contracts/${deleteId}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    }).catch(() => null)
    if (!res?.ok) {
      // A signed contract is terminated or cancelled, not deleted (src/lib/clm/contract-safety.ts); one with
      // signed documents or invoices stays too — each refusal in its own words.
      const json = res ? await res.json().catch(() => ({})) : {}
      const key = deleteRefusalKey(json?.code)
      throw new Error(key ? t(key as never) : tc("errorDeleteFailed"))
    }
    void fetchContracts()
  }

  // Filter + sort
  const filtered = contracts.filter(c => {
    if (activeFilter === "all") return true
    if (activeFilter === "expiring_soon") return isExpiringSoon(c)
    return c.status === activeFilter
  }).sort((a, b) => {
    switch (sortBy) {
      case "date_desc": return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      case "date_asc": return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      case "value_desc": return (b.valueAmount || 0) - (a.valueAmount || 0)
      case "value_asc": return (a.valueAmount || 0) - (b.valueAmount || 0)
      case "expiry": return new Date(a.endDate || "9999").getTime() - new Date(b.endDate || "9999").getTime()
      case "company": return (a.company?.name || "zzz").localeCompare(b.company?.name || "zzz")
      default: return 0
    }
  })

  function isExpiringSoon(c: Contract) {
    return isContractExpiringSoon(c)
  }

  // Stats — the arithmetic lives in list-stats.ts, shared with the guided demo.
  const { activeCount, byCurrency, expiringSoon, statusCounts } = contractListStats(contracts)

  const columns = [
    {
      key: "contractNumber",
      label: t("number"),
      sortable: true,
      hint: t("hintColNumber"),
      render: (item: any) => <span className="font-mono text-xs text-muted-foreground whitespace-nowrap">{item.contractNumber}</span>,
    },
    {
      key: "title", label: t("name"), sortable: true,
      render: (item: any) => (
        <span className="block max-w-[280px]"><span className="font-medium text-foreground line-clamp-2" title={item.title}>{item.title}</span>{item.side === "buy" && <span className="mt-0.5 inline-flex rounded-full bg-sky-100 px-2 text-xs font-semibold text-sky-900 dark:bg-sky-500/20 dark:text-sky-200">{ti("side.buy")}</span>}</span>
      ),
    },
    {
      key: "company",
      label: t("company"),
      sortable: true,
      render: (item: any) => (
        <div className="flex items-center gap-1.5">
          {item.company ? (
            <>
              <Building2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <span className="text-sm line-clamp-1">{item.company.name}</span>
            </>
          ) : <span className="text-muted-foreground/40">—</span>}
        </div>
      ),
    },
    {
      key: "type", label: t("type"), sortable: true, hint: t("hintColType"),
      render: (item: any) => <span className="text-sm">{typeLabels[item.type] || item.type || "—"}</span>,
    },
    {
      key: "valueAmount", label: t("amount"), sortable: true, hint: t("hintColAmount"),
      render: (item: any) => (
        <span className="font-medium tabular-nums whitespace-nowrap">
          {item.valueAmount ? amountWithCurrency(cardAmount(Number(item.valueAmount), locale), item.currency) : <span className="text-muted-foreground/40">—</span>}
        </span>
      ),
    },
    {
      key: "status", label: t("status"), sortable: true, hint: t("hintColStatus"),
      render: (item: any) => (
        <span className={cn("inline-block whitespace-nowrap text-xs px-2.5 py-1 rounded-md font-medium", statusColors[item.status] || "bg-muted")}>
          {statusLabels[item.status] || item.status}
        </span>
      ),
    },
    {
      key: "deviationFlags",
      label: "",
      sortable: false,
      className: "w-8",
      render: (item: any) => {
        const flags = item.deviationFlags as { id: string; severity: string }[] | undefined
        const hasCritical = flags?.some((f) => f.severity === "critical") ?? false
        if (!flags || flags.length === 0) return null
        return (
          <span
            title={t("deviationsIndicatorTitle")}
            className={`inline-flex items-center justify-center h-5 w-5 rounded-full text-[10px] font-bold ${hasCritical ? "bg-destructive text-destructive-foreground" : "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400"}`}
          >
            {flags.length}
          </span>
        )
      },
    },
    {
      key: "endDate", label: t("endDate"), sortable: true, hint: t("hintColDates"),
      render: (item: any) => {
        const days = daysUntilExpiry(item.endDate)
        // A contract that renews by itself is not running out: no warning, a mark instead.
        const mark = contractRenewalMark(item)
        // The same rule as the «90 gündə bitən» tab and figure: a draft, a cancelled or a terminated contract is not
        // «running out» (2026-12-07: the list warned «55 gün qalıb» on a cancelled contract the tab did not count).
        const isExpiring = isContractExpiringSoon(item)
        const isExpired = days !== null && days <= 0
        return (
          <div className={cn(
            "flex flex-wrap items-center gap-1 text-sm",
            isExpired && item.status !== "renewed" && "text-red-500 font-medium",
            isExpiring && "text-orange-500 font-medium"
          )}>
            {isExpiring && <AlertTriangle className="h-3 w-3" />}
            {formatDate(item.endDate, locale)}
            {isExpiring && days !== null && <span className="text-[10px]" data-testid="contract-days-left">({ts("termLeft", { days })})</span>}
            {mark && (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-medium",
                  mark === "auto" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200" : "bg-muted text-foreground",
                )}
                data-testid={`contract-renewal-mark-${mark}`}
              >
                {t(mark === "auto" ? "autoRenew.listAuto" : "autoRenew.listStopped")}
              </span>
            )}
          </div>
        )
      },
    },
    // Offered by «Столбцы» in the full view, not shown until chosen.
    {
      key: "startDate", label: t("startDate"), sortable: true,
      render: (item: any) => <span className="whitespace-nowrap text-sm">{formatDate(item.startDate, locale)}</span>,
    },
    {
      key: "signedAt", label: t("paperSignDate"), sortable: true,
      render: (item: any) => <span className="whitespace-nowrap text-sm">{formatDate(item.signedAt, locale)}</span>,
    },
    {
      key: "contact", label: t("contact"),
      render: (item: any) => <span className="text-sm line-clamp-1">{item.contact?.fullName || "—"}</span>,
    },
    {
      key: "deal", label: t("deal"),
      render: (item: any) => <span className="text-sm line-clamp-1">{item.deal?.name || "—"}</span>,
    },
    {
      key: "tags", label: t("colTags"),
      render: (item: any) => {
        const tags = (item.tags ?? []) as ContractTag[]
        return tags.length === 0 ? "—" : (
          <div className="flex flex-wrap gap-1">
            {tags.map((tag) => (
              <span key={tag.id} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">
                {tag.color && <span className="h-2 w-2 rounded-full" style={{ background: tag.color }} aria-hidden />}
                {tag.name}
              </span>
            ))}
          </div>
        )
      },
    },
    {
      key: "createdAt", label: t("versionsCreatedAt"), sortable: true,
      render: (item: any) => <span className="whitespace-nowrap text-sm">{formatDate(item.createdAt, locale)}</span>,
    },
    {
      key: "actions", label: "", className: "w-28",
      render: (item: any) => (
        <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={(e) => { e.stopPropagation(); openDetail(item) }}
            className="p-1.5 rounded hover:bg-muted"
            title={t("quickView")}
            aria-label={t("quickView")}
            data-testid={`contract-row-view-${item.id}`}
          >
            <Eye className="h-3.5 w-3.5 text-muted-foreground" />
          </button>
          {/* what the server would refuse is not drawn: editing needs the right to write, deleting — to delete */}
          {canWriteContracts && (
            <button onClick={() => router.push(contractEditHref(item))} className="p-1.5 rounded hover:bg-muted" title={t("editContract")} aria-label={t("editContract")} data-testid={`contract-row-edit-${item.id}`}>
              <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          )}
          {canDeleteContracts && (
            <button onClick={() => { setDeleteId(item.id); setDeleteName(item.title) }} className="p-1.5 rounded hover:bg-red-50 dark:hover:bg-red-900/20" title={t("deleteContract")} aria-label={t("deleteContract")} data-testid={`contract-row-delete-${item.id}`}>
              <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-red-500" />
            </button>
          )}
        </div>
      ),
    },
  ]

  // The number and the name first, the row's buttons last, between them — the chosen columns.
  const columnOf = (key: string) => columns.filter((column) => column.key === key)
  const shownColumns = [
    ...columnOf("contractNumber"), ...columnOf("title"),
    ...(simple ? CONTRACT_COLUMN_CATALOG.defaults : tableColumns.shown).flatMap(columnOf),
    ...columnOf("actions"),
  ]

  // The XLSX export with the list's filters — the same link on a desktop and in a phone's «More».
  const exportHref = `/api/v1/contracts/export${(() => {
                const p = new URLSearchParams()
                if (selectedTagIds.length > 0) p.set("tagIds", selectedTagIds.join(","))
                if (filterValueMin) p.set("valueMin", filterValueMin)
                if (filterValueMax) p.set("valueMax", filterValueMax)
                if (filterStartFrom) p.set("startFrom", filterStartFrom)
                if (filterStartTo) p.set("startTo", filterStartTo)
                if (filterEndFrom) p.set("endFrom", filterEndFrom)
                if (filterEndTo) p.set("endTo", filterEndTo)
                if (filterType) p.set("type", filterType)
                if (filterHasDeviations) p.set("hasDeviations", "true")
                if (activeFilter !== "all" && activeFilter !== "expiring_soon") p.set("status", activeFilter)
                return p.toString() ? `?${p.toString()}` : ""
              })()}`

  // A phone's one line above the cards: search, the status filter and the order, instead of the
  // rows of buttons and the sort box a desktop has (owner 2026-12-01, mock «Договоры на телефоне»).
  const phoneStatuses = (["draft", "pending_approval", "approved", "active", "renewing", "renewed", "expired", "terminated", "rejected", "cancelled"] as const)
    .filter((key) => statusCounts[key])
  const phoneToolbar = (
    <div className="flex items-center gap-1.5" data-testid="contracts-phone-toolbar">
      <div className="relative min-w-0 flex-1">
        <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label={ts("phoneSearch")}
          // «Поиск по договорам» showed as «Поиск по» beside the status and the order (audit 2026-12-03).
          placeholder={ts("phoneSearchShort")}
          value={listSearch}
          onChange={(e) => setListSearch(e.target.value)}
          className="pl-8"
          data-testid="contracts-phone-search"
        />
      </div>
      {/* The shared Select draws a full-width box inside a plain div: the width is given by this wrapper. */}
      <div className="w-[8.5rem] shrink-0">
      <Select
        aria-label={ts("phoneStatus")}
        value={activeFilter}
        onChange={(e) => setActiveFilter(e.target.value)}
        className="truncate pr-7"
        data-testid="contracts-phone-status"
      >
        <option value="all">{t("filterAll")} · {total}</option>
        {phoneStatuses.map((key) => (
          <option key={key} value={key}>{statusLabels[key]} · {statusCounts[key]}</option>
        ))}
        <option value="expiring_soon">{t("filterExpiring90d")} · {expiringSoon}</option>
      </Select>
      </div>
      <div className="relative w-10 shrink-0">
        <ArrowUpDown className="pointer-events-none absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Select
          aria-label={ts("phoneSort")}
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          className="px-0 text-transparent [&>option]:text-foreground"
          data-testid="contracts-phone-sort"
        >
          <option value="date_desc">{t("sortNewest")}</option>
          <option value="date_asc">{t("sortOldest")}</option>
          <option value="value_desc">{t("sortAmountDesc")}</option>
          <option value="value_asc">{t("sortAmountAsc")}</option>
          <option value="expiry">{t("sortByExpiry")}</option>
          <option value="company">{t("sortByCompany")}</option>
        </Select>
      </div>
    </div>
  )

  /** One contract as a card on a phone: what the table's columns say, read top to bottom. */
  function phoneCard(item: Contract) {
    const days = daysUntilExpiry(item.endDate)
    const mark = contractRenewalMark(item)
    const expiring = days !== null && days > 0 && days <= 90 && mark !== "auto"
    return (
      <Link
        href={`/contracts/${item.id}`}
        className="block rounded-xl border bg-card px-3 py-2.5 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="contract-phone-card"
      >
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{item.title}</span>
          <span className={cn("shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium", statusColors[item.status] || "bg-muted")}>
            {statusLabels[item.status] || item.status}
          </span>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {[item.side === "buy" ? ti("side.buy") : null, item.company?.name, item.contractNumber ? `№ ${item.contractNumber}` : null].filter(Boolean).join(" · ")}
        </div>
        <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span className="text-sm font-bold tabular-nums">
            {item.valueAmount ? `${cardAmount(Number(item.valueAmount), locale)}\u00a0${item.currency ?? ""}`.trim() : ts("amountNone")}
          </span>
          {item.endDate && (
            <span className="text-xs text-muted-foreground">
              {ts("termUntil", { date: formatDate(item.endDate, locale) })}
              {mark === "auto" && <span className="font-semibold text-emerald-700 dark:text-emerald-400" data-testid="contract-phone-mark-auto"> · {t("autoRenew.listAuto")}</span>}
              {mark === "stopped" && <span> · {t("autoRenew.listStopped")}</span>}
              {expiring && <span className="font-semibold text-orange-600 dark:text-orange-400"> · {ts("termLeft", { days })}</span>}
            </span>
          )}
        </div>
      </Link>
    )
  }

  // The list was never read: an error with «Повторить», not six zeroes and «Создать первый договор».
  if (!loading && listFailed && !listRead) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4" data-testid="contracts-load-failed">
          <p className="text-sm text-destructive">{t("listLoadFailed")}</p>
          <Button variant="outline" onClick={() => { setLoading(true); void fetchContracts() }} data-testid="contracts-load-retry">{t("retry")}</Button>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <div className="animate-pulse space-y-4">
          <div className={cn("grid gap-4", simple ? "grid-cols-2 lg:grid-cols-4" : "md:grid-cols-6")}>{(simple ? [1, 2, 3, 4] : [1, 2, 3, 4, 5, 6]).map(i => <div key={i} className="h-24 bg-muted rounded-lg" />)}</div>
          <div className="h-96 bg-muted rounded-lg" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={<>{t("title")} <TourReplayButton tourId="contracts" /></>}
        description={<p className="hidden text-sm text-muted-foreground md:block">{t("subtitle")}</p>}
        actions={
          <>
            {/* A phone (below md): «New contract», help and «More» on one line; the rest of the buttons are in «More». */}
            <span className="contents md:hidden">
              {canWriteContracts && (
                <Button asChild data-testid="contracts-new-phone">
                  <Link href="/contracts/new">
                    <Plus className="h-4 w-4 mr-1" /> {t("newContract")}
                  </Link>
                </Button>
              )}
              <HelpButton slug="contracts" variant="icon" />
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" data-testid="contracts-more">
                    <MoreHorizontal className="h-4 w-4 mr-1" /> {ts("phoneMore")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-60 p-1.5" data-testid="contracts-more-menu">
                  {canExportContracts && (
                    <PopoverClose asChild>
                      <a href={exportHref} download className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent">
                        <Download className="h-4 w-4 text-muted-foreground" /> {t("exportXlsx")}
                      </a>
                    </PopoverClose>
                  )}
                  {!simple && canWriteContracts && (
                    <PopoverClose asChild>
                      <button type="button" onClick={openFromTemplate} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent">
                        <Layers className="h-4 w-4 text-muted-foreground" /> {t("newFromTemplate")}
                      </button>
                    </PopoverClose>
                  )}
                  <PopoverClose asChild>
                    <button
                      type="button"
                      onClick={() => {
                        setSemanticMode((prev) => !prev)
                        if (semanticMode) { setSemanticResults(null); setSemanticQuery(""); setSemanticError(null) }
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                    >
                      <Sparkles className="h-4 w-4 text-muted-foreground" /> {t("semanticSearchToggle")}
                    </button>
                  </PopoverClose>
                  {canEditView && (
                    <PopoverClose asChild>
                      <button type="button" onClick={() => setViewOpen(true)} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent">
                        <Layers className="h-4 w-4 text-muted-foreground" /> {ts("viewButton")}
                      </button>
                    </PopoverClose>
                  )}
                </PopoverContent>
              </Popover>
            </span>
            <span className="hidden md:contents">
            <HelpButton slug="contracts" variant="label" />
            {canExportContracts && (
              <a
                href={exportHref}
                download
                className="inline-flex items-center gap-1.5 text-sm h-9 px-3 rounded-md border border-input bg-background hover:bg-accent hover:text-accent-foreground transition-colors font-medium"
                title={t("exportXlsx")}
                data-testid="contracts-export"
              >
                <Download className="h-4 w-4" />
                {t("exportXlsx")}
              </a>
            )}
            {/* One way to make a contract in the simple view: the wizard. */}
            {!simple && canWriteContracts && (
              <Button variant="outline" onClick={openFromTemplate} data-testid="contracts-from-template">
                <Layers className="h-4 w-4 mr-1" /> {t("newFromTemplate")}
              </Button>
            )}
            {/* A new contract is made by the wizard (template → parties by VÖEN → terms → check); the form stays for editing. */}
            {canWriteContracts && (
              <Button asChild data-tour-id="contracts-new" data-testid="contracts-new">
                <Link href="/contracts/new">
                  <Plus className="h-4 w-4 mr-1" /> {t("newContract")}
                </Link>
              </Button>
            )}
            </span>
          </>
        }
      />
      {/* Another section waits for a contract (src/lib/clm/contract-requests.ts). */}
      <ModuleRequestsStrip />
      {/* «Помощник настройки»: the company's own details and bank account, which every contract prints. An offer, not a gate. */}
      <SetupHelperInvite home="contracts" quiet />

      {/* On a phone the contracts themselves come first: the page's explanations stay for wider screens. */}
      <div className="hidden md:block">
        <PageDescription text={t("pageDescription")} />
        <DidYouKnow page="contracts" className="mb-4" />
      </div>

      {/* Stats — the simple view counts what a small company asks first: in force, waiting for a signature, ending soon, owed.
          Labels wrap: two to a row on a phone they read «Qüvvəd…», «İmza gö…». */}
      {simple && (
        <div className="grid grid-cols-2 gap-1.5 md:hidden" data-testid="contracts-phone-stats">
          {[
            { label: ts("listActive"), value: String(activeCount), tone: "" },
            { label: ts("listAwaiting"), value: String(statusCounts.approved ?? 0), tone: "" },
            { label: ts("listExpiring"), value: String(expiringSoon), tone: "" },
            ...(clientsDebt
              ? [{
                  label: ts("listDebt"),
                  value: clientsDebt.length > 0 ? clientsDebt.map((line) => `${cardAmount(line.debt, locale)}\u00a0${line.currency}`).join(" · ") : ts("listDebtNone"),
                  tone: clientsDebt.length > 0 ? "text-destructive" : "",
                }]
              : []),
          ].map((figure) => (
            <div key={figure.label} className="min-w-0 rounded-lg border bg-card px-2.5 py-1.5">
              <div className="text-[11px] font-medium leading-tight text-muted-foreground">{figure.label}</div>
              <div className={cn("text-[15px] font-bold leading-snug tabular-nums [overflow-wrap:anywhere]", figure.tone)}>{figure.value}</div>
            </div>
          ))}
        </div>
      )}
      {simple && (
        <div className={cn("hidden grid-cols-2 gap-3 md:grid", clientsDebt ? "lg:grid-cols-4" : "lg:grid-cols-3")} data-tour-id="contracts-stats" data-testid="contracts-simple-stats">
          <ColorStatCard wrapLabel label={ts("listActive")} value={activeCount} icon={<FileText className="h-4 w-4" />} hint={ts("hintListActive")} />
          <ColorStatCard wrapLabel label={ts("listAwaiting")} value={statusCounts.approved ?? 0} icon={<Clock className="h-4 w-4" />} hint={ts("hintListAwaiting")} />
          <ColorStatCard wrapLabel label={ts("listExpiring")} value={expiringSoon} icon={<AlertTriangle className="h-4 w-4" />} hint={ts("hintListExpiring")} />
          {clientsDebt && (
            <ColorStatCard
              wrapLabel
              label={ts("listDebt")}
              value={clientsDebt.length > 0 ? clientsDebt.map((line) => `${cardAmount(line.debt, locale)} ${line.currency}`).join(" · ") : ts("listDebtNone")}
              icon={<TrendingUp className="h-4 w-4" />}
              hint={ts("hintListDebt")}
            />
          )}
        </div>
      )}
      {!simple && (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3" data-tour-id="contracts-stats">
        <ColorStatCard label={t("statTotal")} value={total} icon={<FileText className="h-4 w-4" />} hint={t("hintTotalContracts")} />
        <ColorStatCard label={t("statActive")} value={activeCount} icon={<FileText className="h-4 w-4" />} hint={t("hintActiveContracts")} />
        <ColorStatCard label={t("statTotalAmount")} value={currencyFiguresText(byCurrency, "total")} icon={<TrendingUp className="h-4 w-4" />} hint={t("hintContractValue")} />
        <ColorStatCard label={t("statMrr")} value={currencyFiguresText(byCurrency, "mrr")} icon={<TrendingUp className="h-4 w-4" />} />
        <ColorStatCard label={t("statAvgValue")} value={currencyFiguresText(byCurrency, "avg")} icon={<TrendingUp className="h-4 w-4" />} />
        <ColorStatCard label={t("statExpiringSoon")} value={expiringSoon} icon={<AlertTriangle className="h-4 w-4" />} hint={t("hintExpiringSoon")} />
      </div>
      )}

      {/* Filter tabs — on a phone the same choice is a list beside the search (phoneToolbar). */}
      <div className="hidden flex-wrap gap-2 md:flex">
        <Button variant={activeFilter === "all" ? "selected" : "outline"} size="sm" onClick={() => setActiveFilter("all")}>
          {t("filterAll")} ({total})
        </Button>
        {(["draft", "pending_approval", "approved", "active", "renewing", "renewed", "expired", "terminated", "rejected", "cancelled"] as const).map(key => (
          statusCounts[key] ? (
            <Button key={key} variant={activeFilter === key ? "selected" : "outline"} size="sm" onClick={() => setActiveFilter(key)}>
              {statusLabels[key]} ({statusCounts[key]})
            </Button>
          ) : null
        ))}
        <Button
          variant={activeFilter === "expiring_soon" ? "selected" : "outline"}
          size="sm"
          onClick={() => setActiveFilter("expiring_soon")}
          className={cn(expiringSoon > 0 && activeFilter !== "expiring_soon" && "border-orange-300 text-orange-600")}
        >
          <AlertTriangle className="h-3 w-3 mr-1" /> {t("filterExpiring90d")} ({expiringSoon})
        </Button>
      </div>

      {/* Sort — on a phone it sits beside the search (phoneToolbar). */}
      <div className="hidden justify-end md:flex">
        <Select value={sortBy} onChange={e => setSortBy(e.target.value)} className="w-[200px]">
          <option value="date_desc">{t("sortNewest")}</option>
          <option value="date_asc">{t("sortOldest")}</option>
          <option value="value_desc">{t("sortAmountDesc")}</option>
          <option value="value_asc">{t("sortAmountAsc")}</option>
          <option value="expiry">{t("sortByExpiry")}</option>
          <option value="company">{t("sortByCompany")}</option>
        </Select>
      </div>

      {/* Saved views bar (CLM Slice 4b-2) */}
      {!simple && (
        <SavedViewBar
          entityType="contracts"
          currentFilters={{ ...currentFiltersSnapshot, ...(tableColumns.columns ? { columns: tableColumns.columns } : {}) }}
          onApply={applySavedView}
          onDefaultLoad={applySavedView}
          pendingChange={tableColumns.pending}
          onRevert={tableColumns.revert}
          onViewSaved={(view) => tableColumns.readView(view.filters, false)}
          onCleared={() => tableColumns.readView({}, false)}
          // A phone shows cards: there is no table to choose columns for.
          trailing={<span className="hidden md:block"><ColumnChooserButton count={tableColumns.shown.length + 2} open={tableColumns.open} onToggle={() => tableColumns.setOpen((open) => !open)} /></span>}
        />
      )}
      {!simple && tableColumns.open && (
        <div className="hidden md:block">
          <ColumnChooserPanel
            columns={tableColumns.shown}
            onChange={tableColumns.setColumns}
            catalog={CONTRACT_COLUMN_CATALOG}
            standardLabel={(id) => (id === "deviationFlags" ? t("deviationsSectionTitle") : String(columns.find((column) => column.key === id)?.label ?? id))}
            ownFields={[]}
            nameLabel={`${t("number")} · ${t("name")}`}
            onClose={() => tableColumns.setOpen(false)}
          />
        </div>
      )}

      {/* Tag filter bar */}
      {!simple && orgTags.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{t("tagFilterLabel")}:</span>
          {orgTags.map(tag => (
            <button
              key={tag.id}
              // the chip narrows the list at once: the server is asked with the tags as they are after the click
              onClick={() => {
                const tagIds = selectedTagIds.includes(tag.id) ? selectedTagIds.filter(id => id !== tag.id) : [...selectedTagIds, tag.id]
                setSelectedTagIds(tagIds)
                void fetchContracts({ tagIds })
              }}
              aria-pressed={selectedTagIds.includes(tag.id)}
              data-testid={`contract-tag-chip-${tag.id}`}
              className={cn(
                "text-xs px-2.5 py-1 rounded-full border transition-colors",
                selectedTagIds.includes(tag.id)
                  ? "crm-choice-selected  "
                  : "bg-muted/50 text-muted-foreground border-muted hover:border-muted-foreground"
              )}
              style={tag.color && !selectedTagIds.includes(tag.id) ? {
                borderColor: tag.color + "66",
                color: tag.color,
                backgroundColor: tag.color + "11",
              } : undefined}
            >
              {tag.name}
            </button>
          ))}
          {selectedTagIds.length > 0 && (
            <button
              onClick={() => { setSelectedTagIds([]); void fetchContracts({ tagIds: [] }) }}
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
              data-testid="contract-tags-clear"
            >
              <X className="h-3 w-3" /> {t("advancedFiltersClear")}
            </button>
          )}
        </div>
      )}

      {/* Advanced filter toggle + manage tags */}
      {!simple && (
      <div className="flex items-center gap-2">
        <button
          onClick={() => setAdvancedOpen(prev => !prev)}
          className={cn(
            "text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-md border transition-colors",
            advancedActiveCount > 0
              ? "border-primary text-primary bg-primary/5"
              : "border-muted text-muted-foreground hover:border-muted-foreground"
          )}
        >
          <FileText className="h-3.5 w-3.5" />
          {t("advancedFilters")}
          {advancedActiveCount > 0 && (
            <span className="ml-1 bg-primary text-primary-foreground text-[10px] px-1.5 py-0.5 rounded-full">
              {advancedActiveCount}
            </span>
          )}
        </button>
        {/* tags are made by those who write contracts (and removed by those who delete) */}
        {canWriteContracts && (
          <button
            onClick={() => setTagManageOpen(prev => !prev)}
            className="text-xs text-muted-foreground hover:text-foreground underline"
            data-testid="contract-tags-manage"
          >
            {t("tagManageTitle")}
          </button>
        )}
        {advancedActiveCount > 0 && (
          <button
            onClick={() => {
              setFilterValueMin(""); setFilterValueMax("")
              setFilterStartFrom(""); setFilterStartTo("")
              setFilterEndFrom(""); setFilterEndTo("")
              setFilterType("")
              setFilterHasDeviations(false)
              void fetchContracts({ ...NO_FILTERS, tagIds: selectedTagIds })
            }}
            className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
            data-testid="contract-advanced-clear"
          >
            <X className="h-3 w-3" /> {t("advancedFiltersClear")}
          </button>
        )}
      </div>
      )}

      {/* Advanced filter panel */}
      {!simple && advancedOpen && (
        <div className="p-4 border rounded-lg bg-muted/20 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t("filterValueMin")}</Label>
              <Input type="number" value={filterValueMin} onChange={e => setFilterValueMin(e.target.value)} className="h-8 text-sm" placeholder="0" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t("filterValueMax")}</Label>
              <Input type="number" value={filterValueMax} onChange={e => setFilterValueMax(e.target.value)} className="h-8 text-sm" placeholder="∞" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t("filterStartFrom")}</Label>
              <Input type="date" value={filterStartFrom} onChange={e => setFilterStartFrom(e.target.value)} className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t("filterStartTo")}</Label>
              <Input type="date" value={filterStartTo} onChange={e => setFilterStartTo(e.target.value)} className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t("filterEndFrom")}</Label>
              <Input type="date" value={filterEndFrom} onChange={e => setFilterEndFrom(e.target.value)} className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t("filterEndTo")}</Label>
              <Input type="date" value={filterEndTo} onChange={e => setFilterEndTo(e.target.value)} className="h-8 text-sm" />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs text-muted-foreground">{t("filterType")}</Label>
              <Select value={filterType} onChange={e => setFilterType(e.target.value)} className="w-full">
                <option value="">{t("filterTypeAll")}</option>
                <option value="service_agreement">{t("typeService")}</option>
                <option value="sale">{t("typeSale")}</option>
                <option value="supply">{t("typeSupply")}</option>
                <option value="lease">{t("typeLease")}</option>
                <option value="works">{t("typeWorks")}</option>
                <option value="loan">{t("typeLoan")}</option>
                <option value="nda">{t("typeNda")}</option>
                <option value="maintenance">{t("typeMaintenance")}</option>
                <option value="license">{t("typeLicense")}</option>
                <option value="sla">{t("typeSla")}</option>
                <option value="other">{t("typeOther")}</option>
              </Select>
            </div>
            <div className="flex items-center gap-2 sm:col-span-2">
              <input
                id="hasDeviationsToggle"
                type="checkbox"
                checked={filterHasDeviations}
                onChange={e => setFilterHasDeviations(e.target.checked)}
                className="h-4 w-4 rounded border-zinc-300 text-primary focus:ring-primary"
              />
              <Label htmlFor="hasDeviationsToggle" className="text-xs text-muted-foreground cursor-pointer select-none">
                {t("hasDeviationsFilter")}
              </Label>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => {
              setFilterValueMin(""); setFilterValueMax("")
              setFilterStartFrom(""); setFilterStartTo("")
              setFilterEndFrom(""); setFilterEndTo("")
              setFilterType("")
              setFilterHasDeviations(false)
            }}>
              {t("advancedFiltersClear")}
            </Button>
            <Button size="sm" onClick={() => { setAdvancedOpen(false); fetchContracts() }}>
              {t("advancedFiltersApply")}
            </Button>
          </div>
        </div>
      )}

      {/* Tag management panel */}
      {!simple && tagManageOpen && canWriteContracts && (
        <div className="p-4 border rounded-lg bg-muted/20 space-y-3" data-testid="contract-tags-panel">
          <h3 className="text-sm font-semibold">{t("tagManageTitle")}</h3>
          <div className="flex flex-wrap gap-2">
            {orgTags.length === 0 && <p className="text-xs text-muted-foreground">{t("tagNone")}</p>}
            {orgTags.map(tag => (
              <div key={tag.id} className="flex items-center gap-1 text-xs px-2 py-1 rounded-full border bg-background">
                {tag.color && <span className="w-2.5 h-2.5 rounded-full inline-block shrink-0" style={{ backgroundColor: tag.color }} />}
                <span>{tag.name}</span>
                {canDeleteContracts && (
                  <button
                    onClick={() => setTagToDelete(tag)}
                    className="ml-1 text-muted-foreground hover:text-destructive"
                    aria-label={t("tagChipAriaRemove")}
                    data-testid={`contract-tag-delete-${tag.id}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="flex items-end gap-2 flex-wrap">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t("tagCreateLabel")}</Label>
              <Input
                value={newTagName}
                onChange={e => setNewTagName(e.target.value)}
                placeholder={t("tagCreatePlaceholder")}
                className="h-8 text-sm w-48"
                onKeyDown={e => { if (e.key === "Enter") handleCreateTag() }}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t("tagColorLabel")}</Label>
              <Input
                type="color"
                value={newTagColor || "#4f46e5"}
                onChange={e => setNewTagColor(e.target.value)}
                className="h-8 w-14 px-1 cursor-pointer"
              />
            </div>
            <Button size="sm" onClick={handleCreateTag} disabled={tagCreating || !newTagName.trim()}>
              {tagCreating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : t("tagCreateBtn")}
            </Button>
          </div>
          {tagError && <p role="alert" className="text-xs text-destructive">{tagError}</p>}
        </div>
      )}

      {/* CLM Slice 6c: AI Semantic Search — on a phone the toggle is in «More». */}
      <div className="hidden items-center gap-2 md:flex">
        <button
          onClick={() => {
            setSemanticMode(prev => !prev)
            if (semanticMode) { setSemanticResults(null); setSemanticQuery(""); setSemanticError(null) }
          }}
          className={cn(
            "text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-md border transition-colors",
            semanticMode
              ? "border-primary text-primary bg-primary/5"
              : "border-muted text-muted-foreground hover:border-muted-foreground"
          )}
        >
          <Sparkles className="h-3.5 w-3.5" />
          {t("semanticSearchToggle")}
        </button>
      </div>

      {semanticMode && (
        <div className="p-4 border rounded-lg bg-muted/10 space-y-3">
          <p className="text-xs text-muted-foreground">{t("semanticSearchDesc")}</p>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="pl-8 h-9 text-sm"
                placeholder={t("semanticSearchPlaceholder")}
                value={semanticQuery}
                onChange={e => setSemanticQuery(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") handleSemanticSearch() }}
              />
            </div>
            <Button size="sm" onClick={handleSemanticSearch} disabled={semanticLoading || !semanticQuery.trim()}>
              {semanticLoading
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : <><Sparkles className="h-3.5 w-3.5 mr-1" />{t("semanticSearchBtn")}</>
              }
            </Button>
          </div>
          {semanticError && (
            <p className="text-xs text-destructive" data-testid="semantic-search-error">
              {semanticError}
              {/* the AI settings are the AI add-on's page: without it the link would open «module off» */}
              {semanticOff && aiOn && (
                <>
                  {" "}
                  <Link href="/settings/ai-automation" className="font-medium underline">{t("semanticOpenSettings")}</Link>
                </>
              )}
            </p>
          )}
          {semanticFoundBy === "words" && <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="semantic-search-by-words">{t("semanticByWords")}</p>}
          {semanticResults !== null && (
            <div className="space-y-2">
              {semanticResults.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("semanticSearchEmpty")}</p>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">{t("semanticSearchResults", { count: semanticResults.length })}</p>
                  <div className="divide-y divide-border rounded-md border border-border bg-card text-card-foreground">
                    {semanticResults.map(r => (
                      <button
                        key={r.contractId}
                        className="w-full text-left flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-muted/30 transition-colors"
                        onClick={() => {
                          // A hit may be on another page of the list: then open its card by address.
                          const c = contracts.find(x => x.id === r.contractId)
                          if (c) openDetail(c)
                          else router.push(`/contracts/${encodeURIComponent(r.contractId)}`)
                        }}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{r.title}</p>
                          <p className="text-xs text-muted-foreground">{r.contractNumber} · {statusLabels[r.status] || r.status}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          {semanticFoundBy === "meaning" && (
                            <span className="text-xs font-medium text-primary">
                              {Math.round(r.similarity * 100)}% {t("semanticSearchSimilarity")}
                            </span>
                          )}
                          {r.valueAmount && (
                            <p className="text-xs text-muted-foreground">
                              {amountWithCurrency(cardAmount(Number(r.valueAmount), locale), r.currency)}
                            </p>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* A later read that failed keeps the rows already read — and says they may be out of date. */}
      {listFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="contracts-refresh-failed">
          <span className="min-w-0 flex-1">{t("listRefreshFailed")}</span>
          <Button variant="outline" size="sm" onClick={() => void fetchContracts()} data-testid="contracts-load-retry">{t("retry")}</Button>
        </div>
      )}

      <DataTable columns={shownColumns as any} data={filtered as any} searchPlaceholder={t("searchLabelExtended")} searchKey="title" onRowClick={(row: any) => router.push(`/contracts/${row.id}`)}
        searchValue={listSearch}
        onSearchChange={setListSearch}
        mobileToolbar={phoneToolbar}
        mobileCardRender={(item) => phoneCard(item as unknown as Contract)}
        emptyContent={
          contracts.length === 0 && !listNarrowed ? (
            // A new organization's first look at the module: what to do, not «No data» (prod walk 2026-12-04).
            <div className="mx-auto flex max-w-sm flex-col items-center gap-3" data-testid="contracts-first">
              <FileText className="h-8 w-8" aria-hidden />
              <div className="text-base font-semibold text-foreground">{ts("firstTitle")}</div>
              {/* the way to the first contract is for those who can make one */}
              {canWriteContracts && (
                <>
                  <p className="text-sm">{ts("firstText")}</p>
                  <Button asChild>
                    <Link href="/contracts/new">
                      <Plus className="h-4 w-4 mr-1" /> {ts("firstButton")}
                    </Link>
                  </Button>
                </>
              )}
            </div>
          ) : (
            // There ARE contracts — just none under these filters: say that and offer the way back
            // (it used to read as a new organization's «Создать первый договор»; audit 2026-12-05).
            <div className="mx-auto flex max-w-sm flex-col items-center gap-3" data-testid="contracts-none-found">
              <Search className="h-8 w-8" aria-hidden />
              <p className="text-sm">{t("listNoneFound")}</p>
              <Button variant="outline" onClick={resetFilters} data-testid="contracts-filters-reset">{t("listFiltersReset")}</Button>
            </div>
          )
        }
      />

      {/* «Простой вид договоров»: the organization's one switch, the administrator's to change. */}
      {canEditView && (
        <div className="hidden justify-end md:flex">
          <Button variant="ghost" size="sm" onClick={() => setViewOpen(true)} data-testid="contracts-view-open">
            <Layers className="h-4 w-4 mr-1.5" /> {ts("viewButton")}
          </Button>
        </div>
      )}
      <Dialog open={viewOpen} onOpenChange={setViewOpen} widthClassName="max-w-md">
        <DialogHeader>
          <DialogTitle>{ts("viewTitle")}</DialogTitle>
        </DialogHeader>
        <DialogContent className="space-y-3">
          <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <span className="font-medium">{ts("viewSwitch")}</span>
            <Switch
              checked={simple}
              disabled={viewSaving}
              data-testid="contracts-view-switch"
              onCheckedChange={async (checked) => {
                setViewSaving(true)
                const saved = await saveView(checked)
                setViewSaving(false)
                if (saved) toast.success(ts("viewSaved"))
                else toast.error(ts("viewSaveError"))
              }}
            />
          </label>
          <p className="text-sm text-muted-foreground">{ts("viewSimpleText")}</p>
          <p className="text-sm text-muted-foreground">{ts("viewFullText")}</p>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setViewOpen(false)}>{tc("close")}</Button>
        </DialogFooter>
      </Dialog>

      <DeleteConfirmDialog
        open={!!deleteId}
        onOpenChange={(open) => { if (!open) setDeleteId(null) }}
        onConfirm={handleDelete}
        title={t("deleteContract")}
        itemName={deleteName}
      />

      <ConfirmDialog
        open={!!tagToDelete}
        onOpenChange={(open) => { if (!open) setTagToDelete(null) }}
        onConfirm={handleDeleteTag}
        title={t("tagDeleteTitle")}
        description={tagToDelete ? t("tagDeleteConfirm", { name: tagToDelete.name }) : undefined}
      />

      {/* Submit-for-approval dialog */}
      <Dialog open={approvalOpen} onOpenChange={setApprovalOpen} widthClassName="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckSquare className="h-5 w-5" /> {t("submitForApprovalTitle")}
          </DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("submitForApprovalDesc")}</p>
            {approvalStages.map((stage, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <div className="flex-1 space-y-1">
                  <Label className="text-xs text-muted-foreground">{t("approvalStageLabel", { num: idx + 1 })}</Label>
                  <Input value={stage.label} onChange={e => updateStage(idx, "label", e.target.value)}
                    placeholder={t("approvalStagePlaceholder")} className="h-8 text-sm" />
                </div>
                <div className="flex-1 space-y-1">
                  <Label className="text-xs text-muted-foreground">{t("approvalStageRole")}</Label>
                  <ApproverRoleSelect value={stage.assigneeRole} onChange={(role) => updateStage(idx, "assigneeRole", role)} />
                </div>
                {approvalStages.length > 1 && (
                  <button type="button" onClick={() => removeStage(idx)}
                    className="mt-5 p-1 rounded hover:text-destructive text-muted-foreground">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
            {approvalStages.length < 5 && (
              <button type="button" onClick={addStage}
                className="text-xs text-muted-foreground flex items-center gap-1 hover:text-foreground">
                <Plus className="h-3 w-3" /> {t("addStage")}
              </button>
            )}
            {approvalError && <p role="alert" className="text-sm text-destructive" data-testid="approval-error">{approvalError}</p>}
          </div>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setApprovalOpen(false)} disabled={approvalLoading}>
            {tc("cancel")}
          </Button>
          <Button onClick={handleSubmitForApproval} disabled={approvalLoading}>
            {approvalLoading ? t("approvalSubmitting") : t("submitForApprovalTitle")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* New from template dialog */}
      <Dialog open={fromTemplateOpen} onOpenChange={setFromTemplateOpen} widthClassName="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-5 w-5" /> {t("newFromTemplate")}
          </DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-4">
            {/* Template picker */}
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t("fromTemplateSelectLabel")}</Label>
              {templatesLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</div>
              ) : (
                <Select
                  value={selectedTemplate?.id || ""}
                  onChange={e => {
                    const tmpl = templates.find(t => t.id === e.target.value) || null
                    setSelectedTemplate(tmpl)
                    setTemplateVarValues({})
                    setFromTemplateTitle(tmpl?.name || "")
                  }}
                  className="w-full"
                >
                  <option value="">{t("fromTemplatePlaceholder")}</option>
                  {templates.map(tmpl => (
                    <option key={tmpl.id} value={tmpl.id}>{tmpl.name}</option>
                  ))}
                </Select>
              )}
            </div>

            {/* Variables form — rendered when a template is selected */}
            {selectedTemplate && selectedTemplate.variables.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("fromTemplateVariables")}</p>
                {selectedTemplate.variables.map((v: any) => (
                  <div key={v.name} className="space-y-1">
                    <Label className="text-xs font-medium">
                      {v.label || v.name}{v.required ? " *" : ""}
                    </Label>
                    <p className="text-xs text-muted-foreground -mt-0.5">
                      {"{{"}{v.name}{"}}"}
                      {v.type !== "string" && <span className="ml-1">· {v.type}</span>}
                    </p>
                    <Input
                      type={v.type === "number" ? "number" : v.type === "date" ? "date" : "text"}
                      placeholder={v.placeholder || (v.default !== undefined ? String(v.default) : "")}
                      value={templateVarValues[v.name] || ""}
                      onChange={e => setTemplateVarValues(prev => ({ ...prev, [v.name]: e.target.value }))}
                      className="h-8 text-sm"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Optional fields */}
            {selectedTemplate && (
              <div className="space-y-3 border-t pt-3">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("fromTemplateOptionalFields")}</p>
                {/* Contract number */}
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t("fromTemplateContractNumber")}</Label>
                  <Input
                    value={fromTemplateContractNumber}
                    onChange={e => setFromTemplateContractNumber(e.target.value)}
                    placeholder={t("fromTemplateNumberPlaceholder")}
                    className="h-8 text-sm"
                  />
                  <p className="text-xs text-muted-foreground">{t("fromTemplateContractNumberHint")}</p>
                </div>
                {/* Title */}
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t("name")}</Label>
                  <Input
                    value={fromTemplateTitle}
                    onChange={e => setFromTemplateTitle(e.target.value)}
                    placeholder={selectedTemplate.name}
                    className="h-8 text-sm"
                  />
                </div>
                {/* Company + Deal */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t("company")}</Label>
                    <Select value={fromTemplateCompanyId} onChange={e => setFromTemplateCompanyId(e.target.value)} className="w-full">
                      <option value="">—</option>
                      {ftCompanies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </Select>
                  </div>
                  {ftDealsShown && (
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t("deal")}</Label>
                    <Select value={fromTemplateDealId} onChange={e => setFromTemplateDealId(e.target.value)} className="w-full">
                      <option value="">—</option>
                      {ftDeals.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </Select>
                  </div>
                  )}
                </div>
                {/* Contact */}
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t("fromTemplateContact")}</Label>
                  <Select value={fromTemplateContactId} onChange={e => setFromTemplateContactId(e.target.value)} className="w-full">
                    <option value="">—</option>
                    {ftContacts.map(c => <option key={c.id} value={c.id}>{c.fullName || c.id}</option>)}
                  </Select>
                </div>
                {/* Start + End date */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t("fromTemplateStartDate")}</Label>
                    <Input
                      type="date"
                      value={fromTemplateStartDate}
                      onChange={e => setFromTemplateStartDate(e.target.value)}
                      className="h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t("fromTemplateEndDate")}</Label>
                    <Input
                      type="date"
                      value={fromTemplateEndDate}
                      onChange={e => setFromTemplateEndDate(e.target.value)}
                      className="h-8 text-sm"
                    />
                  </div>
                </div>
                {/* Amount + Currency */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t("fromTemplateValue")}</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={fromTemplateValueAmount}
                      onChange={e => setFromTemplateValueAmount(e.target.value)}
                      placeholder={t("fromTemplateValuePlaceholder")}
                      className="h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t("fromTemplateCurrency")}</Label>
                    <Select value={fromTemplateCurrency} onChange={e => setFromTemplateCurrency(e.target.value)} className="w-full">
                      <option value="">—</option>
                      <option value="AZN">AZN</option>
                      <option value="USD">USD</option>
                      <option value="EUR">EUR</option>
                    </Select>
                  </div>
                </div>
              </div>
            )}

            {fromTemplateError && <p className="text-sm text-destructive">{fromTemplateError}</p>}
          </div>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setFromTemplateOpen(false)} disabled={fromTemplateGenerating}>
            {tc("cancel")}
          </Button>
          <Button onClick={handleFromTemplateGenerate} disabled={fromTemplateGenerating || !selectedTemplate}>
            {fromTemplateGenerating ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" />{t("generating")}</> : t("generateContract")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Detail Panel */}
      {detailContract && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={closeDetail}>
          <div data-crm-dialog="" data-testid="contract-quick-view" className="w-full max-w-lg border-l border-border bg-card text-card-foreground shadow-xl h-full overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div data-crm-dialog-content="" className="min-h-full p-6">
              <div data-crm-dialog-header="" className="flex items-center justify-between -mx-6 -mt-6 mb-4 px-6 py-4">
                <h2 className="text-lg font-bold">{t("title")} #{detailContract.contractNumber}</h2>
                <button onClick={closeDetail} className="p-1 hover:bg-muted rounded" aria-label={tc("close")} data-testid="contract-quick-view-close"><X className="h-5 w-5" /></button>
              </div>

              <div className="space-y-4">
                <div className="rounded-lg border border-border bg-card text-card-foreground p-4">
                  <h3 className="text-xl font-semibold">{detailContract.title}</h3>
                  {detailContract.company && (
                    <p className="text-sm text-muted-foreground flex items-center gap-1 mt-1">
                      <Building2 className="h-3.5 w-3.5" /> {detailContract.company.name}
                    </p>
                  )}
                  {detailContract.deal && (
                    <p className="text-sm text-muted-foreground flex items-center gap-1 mt-0.5">
                      <Handshake className="h-3.5 w-3.5" /> {t("linkedDeal")}: {detailContract.deal.name}
                    </p>
                  )}
                  {detailContract.contact && (
                    <p className="text-sm text-muted-foreground flex items-center gap-1 mt-0.5">
                      <User className="h-3.5 w-3.5" /> {t("linkedContact")}: {detailContract.contact.fullName || detailContract.contact.name}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div className="bg-card text-card-foreground border border-border rounded-lg p-3">
                    <div className="text-muted-foreground text-xs">{t("status")}</div>
                    <span className={cn("text-xs px-2 py-0.5 rounded-full font-medium mt-1 inline-block", statusColors[detailContract.status])}>
                      {statusLabels[detailContract.status] || detailContract.status}
                    </span>
                  </div>
                  <div className="bg-card text-card-foreground border border-border rounded-lg p-3">
                    <div className="text-muted-foreground text-xs">{t("type")}</div>
                    <div className="font-medium mt-1">{typeLabels[detailContract.type || ""] || detailContract.type || "—"}</div>
                  </div>
                  <div className="bg-card text-card-foreground border border-border rounded-lg p-3">
                    <div className="text-muted-foreground text-xs">{t("amount")}</div>
                    <div className="font-bold mt-1">{detailContract.valueAmount ? amountWithCurrency(cardAmount(Number(detailContract.valueAmount), locale), detailContract.currency) : "—"}</div>
                  </div>
                  <div className="bg-card text-card-foreground border border-border rounded-lg p-3">
                    <div className="text-muted-foreground text-xs">{t("startDate")} — {t("endDate")}</div>
                    <div className="font-medium mt-1">{formatDate(detailContract.startDate, locale)} — {formatDate(detailContract.endDate, locale)}</div>
                  </div>
                </div>

                {detailContract.notes && (
                  <div className="bg-card text-card-foreground border border-border rounded-lg p-3 text-sm">
                    <div className="text-muted-foreground text-xs mb-1">{t("notes")}</div>
                    <div>{detailContract.notes}</div>
                  </div>
                )}

                {/* Invoices — Finance's: an organization with Contracts alone has none to list (audit 2026-12-03) */}
                {financeOn && (
                  <div className="rounded-lg border border-border bg-card text-card-foreground p-4">
                    <h4 className="text-sm font-semibold flex items-center gap-1.5 mb-3">
                      <Receipt className="h-4 w-4" /> {t("invoices")} ({detailInvoices.length})
                    </h4>
                    {detailLoading ? (
                      <div className="text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-label={t("loading")} /></div>
                    ) : detailInvoicesFailed ? (
                      <p role="alert" className="text-sm text-destructive" data-testid="quick-view-invoices-failed">{t("invoicesLoadFailed")}</p>
                    ) : detailInvoices.length > 0 ? (
                      <div className="space-y-2">
                        {detailInvoices.map((inv: any) => (
                          <div key={inv.id} className="flex items-center gap-2 bg-muted/50 rounded-lg p-2.5 text-sm">
                            <Receipt className="h-4 w-4 text-muted-foreground shrink-0" />
                            <div className="flex-1 min-w-0">
                              <div className="font-medium">{inv.invoiceNumber || inv.number || "—"}</div>
                              <div className="text-xs text-muted-foreground">
                                {inv.totalAmount ? amountWithCurrency(cardAmount(Number(inv.totalAmount), locale), inv.currency) : "—"}
                                {inv.issueDate && ` · ${formatDate(inv.issueDate, locale)}`}
                              </div>
                            </div>
                            {/* the status in words, as the documents chain says it — not the code from the base */}
                            {(!inv.status || INVOICE_STATUSES.has(inv.status)) && (
                              <span className={cn(
                                "text-[10px] px-2 py-0.5 rounded-full font-medium",
                                inv.status === "paid" ? "bg-green-100 text-green-700" :
                                inv.status === "overdue" ? "bg-red-100 text-red-600" :
                                inv.status === "sent" ? "bg-blue-100 text-blue-700" :
                                "bg-muted text-muted-foreground"
                              )} data-testid={`quick-view-invoice-status-${inv.id}`}>
                                {tInvoices(`status.${inv.status || "draft"}` as never)}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-4">
                        <p className="text-sm text-muted-foreground">{t("noInvoices")}</p>
                        <p className="text-xs text-muted-foreground/70 mt-1">{t("noInvoicesHint")}</p>
                      </div>
                    )}
                  </div>
                )}

                {/* History — the contract's facts in words, the same component the card uses; the audit log's
                    «update» and field names are not shown (audit 2026-12-05). */}
                <div className="rounded-lg border border-border bg-card text-card-foreground p-4" data-testid="quick-view-history">
                  <h4 className="text-sm font-semibold flex items-center gap-1.5 mb-3">
                    <History className="h-4 w-4" /> {t("history")}
                  </h4>
                  <ContractHistory key={detailContract.id} contractId={detailContract.id} />
                </div>

                {/* Files — the card's own block: a heading in words, «Добавить файл» with words, download and
                    delete always in sight, a refusal said in words. */}
                <div className="rounded-lg border border-border bg-card text-card-foreground p-4" data-testid="quick-view-files">
                  <h4 className="text-sm font-semibold flex items-center gap-1.5 mb-3">
                    <File className="h-4 w-4" /> {tFiles("sectionTitle")}{detailFileCount === null ? "" : ` (${detailFileCount})`}
                  </h4>
                  <ContractFiles key={detailContract.id} contractId={detailContract.id} canWrite={canWriteContracts} canDelete={canDeleteContracts} onCount={setDetailFileCount} />
                </div>

                <div className="flex flex-col gap-2 rounded-lg border border-border bg-card text-card-foreground p-4">
                  {canWriteContracts && detailContract.status === "draft" && (
                    <Button
                      className="w-full"
                      onClick={() => { setApprovalError(null); setApprovalStages([defaultApprovalStage()]); setApprovalOpen(true) }}
                      data-testid="quick-view-submit"
                    >
                      <CheckSquare className="h-4 w-4 mr-1" /> {t("submitForApproval")}
                    </Button>
                  )}
                  <a
                    href={`/api/v1/contracts/${detailContract.id}/pdf`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full"
                  >
                    <Button variant="outline" className="w-full">
                      <FileDown className="h-4 w-4 mr-1" /> {t("downloadPdf")}
                    </Button>
                  </a>
                  {(canWriteContracts || canDeleteContracts) && (
                    <div className="flex gap-2">
                      {canWriteContracts && (
                        <Button variant="outline" className="flex-1" onClick={() => { closeDetail(); router.push(contractEditHref(detailContract)) }} data-testid="quick-view-edit">
                          <Pencil className="h-4 w-4 mr-1" /> {t("editContract")}
                        </Button>
                      )}
                      {canDeleteContracts && (
                        <Button variant="destructive" className="flex-1" onClick={() => { setDeleteId(detailContract.id); setDeleteName(detailContract.title); closeDetail() }} data-testid="quick-view-delete">
                          <Trash2 className="h-4 w-4 mr-1" /> {t("deleteContract")}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
