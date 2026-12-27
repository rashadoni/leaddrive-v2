"use client"

import { useEffect, useState, useCallback } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { useRouter, useSearchParams } from "next/navigation"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import {
  ArrowLeft,
  Plus,
  RefreshCw,
  Calendar,
  Trash2,
  Play,
  Pause,
} from "lucide-react"
import { CURRENCY_SYMBOLS } from "@/lib/constants"
import { useCurrencyField } from "@/lib/use-org-default-currency"
import { HelpButton } from "@/components/help/help-button"
import { CompanyPicker, type PickedCompany } from "@/components/companies/company-picker"
import { FieldProblem } from "@/components/contracts/field-problem"
import { normalPaymentTerms } from "@/lib/invoices/payment-terms"
import { useInvoiceAccess } from "@/lib/invoices/use-invoice-access"
import { normalizeTaxRate } from "@/lib/validation/numeric"
import { toast } from "sonner"

interface RecurringInvoice {
  id: string
  title: string
  titleTemplate?: string | null
  frequency: string
  intervalCount: number
  isActive: boolean
  startDate: string | null
  endDate: string | null
  nextRunDate: string | null
  lastRunDate: string | null
  totalGenerated: number
  maxOccurrences: number | null
  currency: string
  includeVat: boolean
  taxRate: number
  paymentTerms: string | null
  recipientEmail: string | null
  /** Each day's invoice goes to the customer by itself (src/lib/invoices/recurring-issue.ts). */
  autoSend?: boolean
  notes: string | null
  companyId: string | null
  company?: { id: string; name: string } | null
  items: RecurringInvoiceItem[]
}

interface RecurringInvoiceItem {
  id?: string
  productId?: string | null
  name: string
  description?: string | null
  quantity: number
  unitPrice: number
  discount: number
}

const emptyItem = (): RecurringInvoiceItem => ({
  name: "",
  quantity: 1,
  unitPrice: 0,
  discount: 0,
})

const defaultForm = {
  title: "",
  titleTemplate: "",
  companyId: "",
  frequency: "monthly",
  intervalCount: 1,
  startDate: "",
  endDate: "",
  maxOccurrences: "",
  includeVat: false,
  taxRate: "0.18",
  paymentTerms: "",
  recipientEmail: "",
  autoSend: false,
  notes: "",
}

export default function RecurringInvoicesPage() {
  const { data: session } = useSession()
  // The server asks the role of every request here (with-rls, `invoices`); a button it would refuse is not drawn.
  const { canWrite, canDelete } = useInvoiceAccess()
  const t = useTranslations("invoices")
  const tc = useTranslations("common")
  const router = useRouter()

  const orgId = (session?.user as { organizationId?: string })?.organizationId

  const [rules, setRules] = useState<RecurringInvoice[]>([])
  const [loading, setLoading] = useState(true)
  // The company is searched for, not picked from the first 500 (src/components/companies/company-picker.tsx).
  const [picked, setPicked] = useState<PickedCompany | null>(null)
  const [companyText, setCompanyText] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState(defaultForm)
  // A new rule starts in the organisation's currency, not the browser's "USD".
  const { currency, setCurrency, resetCurrency } = useCurrencyField()
  const [items, setItems] = useState<RecurringInvoiceItem[]>([emptyItem()])
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [emailProblem, setEmailProblem] = useState<string | null>(null)
  const [startProblem, setStartProblem] = useState<string | null>(null)
  /** The schedule being corrected; null — the window makes a new one. */
  const [editing, setEditing] = useState<RecurringInvoice | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteName, setDeleteName] = useState("")
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [generateReport, setGenerateReport] = useState<Array<{ invoiceNumber: string; company?: string; status: string; error?: string }> | null>(null)

  const headers = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { "Content-Type": "application/json" }
    if (orgId) h["x-organization-id"] = String(orgId)
    return h
  }, [orgId])

  const fetchRules = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/v1/recurring-invoices", {
        headers: headers(),
      })
      const json = await res.json()
      if (json.success) {
        setRules(json.data ?? json.data?.recurringInvoices ?? [])
      }
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }, [headers])

  useEffect(() => {
    if (session) {
      fetchRules()
    }
  }, [session?.user?.id, session?.user?.organizationId, fetchRules])

  const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : "")
  const openNew = () => {
    setEditing(null)
    setForm({ ...defaultForm, startDate: new Date().toLocaleDateString("en-CA") })
    setPicked(null)
    setCompanyText("")
    resetCurrency()
    setItems([emptyItem()])
    setEmailProblem(null)
    setStartProblem(null)
    setDialogOpen(true)
  }
  const openEdit = (rule: RecurringInvoice) => {
    setEditing(rule)
    setForm({
      title: rule.title, titleTemplate: rule.titleTemplate ?? "", companyId: rule.companyId ?? "", frequency: rule.frequency, intervalCount: rule.intervalCount,
      startDate: day(rule.startDate), endDate: day(rule.endDate), maxOccurrences: rule.maxOccurrences ? String(rule.maxOccurrences) : "", includeVat: rule.includeVat,
      taxRate: String(normalizeTaxRate(Number(rule.taxRate) || 0) || 0.18), paymentTerms: normalPaymentTerms(rule.paymentTerms ?? ""), recipientEmail: rule.recipientEmail ?? "",
      autoSend: rule.autoSend === true, notes: rule.notes ?? "",
    })
    setPicked(rule.company ? { id: rule.company.id, name: rule.company.name } : null)
    setCompanyText("")
    setCurrency(rule.currency)
    setItems(rule.items.length > 0 ? rule.items.map((item) => ({ productId: item.productId, name: item.name, description: item.description, quantity: Number(item.quantity) || 1, unitPrice: Number(item.unitPrice) || 0, discount: Number(item.discount) || 0 })) : [emptyItem()])
    setEmailProblem(null)
    setStartProblem(null)
    setDialogOpen(true)
  }

  // «Hər ay» of the invoices opens this page on one schedule, or on a new one; asked once, then the address forgets it.
  const params = useSearchParams()
  const [asked, setAsked] = useState(() => ({ id: params?.get("edit") ?? null, fresh: params?.get("new") === "1" }))
  useEffect(() => {
    if (loading || !canWrite || (!asked.id && !asked.fresh)) return
    const rule = rules.find((one) => one.id === asked.id)
    if (rule) openEdit(rule)
    else if (asked.fresh) openNew()
    setAsked({ id: null, fresh: false })
    window.history.replaceState(null, "", window.location.pathname)
  }, [loading, rules, asked, canWrite]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSave = async () => {
    // The server needs the first day; without it the press did nothing and said nothing.
    if (!form.startDate) {
      setStartProblem(t("startDateNeeded"))
      return
    }
    setStartProblem(null)
    // Sending by itself needs somebody to send to: said at the field, not discovered on the day.
    if (form.autoSend && !form.recipientEmail.trim()) {
      setEmailProblem(t("autoSendNeedsEmail"))
      return
    }
    setEmailProblem(null)
    setSaving(true)
    try {
      const body: Record<string, unknown> = {
        title: form.title,
        titleTemplate: form.titleTemplate || `${form.title} — {month} {year}`,
        frequency: form.frequency,
        intervalCount: Number(form.intervalCount) || 1,
        currency,
        includeVat: form.includeVat,
        taxRate: parseFloat(form.taxRate) || 0,
        items: items.filter((i) => i.name.trim() !== ""),
      }
      // null, not «not sent»: a field emptied in a correction is emptied in the schedule.
      body.companyId = form.companyId || null
      body.endDate = form.endDate || null
      body.maxOccurrences = form.maxOccurrences ? Number(form.maxOccurrences) : null
      body.recipientEmail = form.recipientEmail.trim() || null
      body.notes = form.notes || null
      if (form.paymentTerms) body.paymentTerms = form.paymentTerms
      body.autoSend = form.autoSend
      // The first day moves the next one: it is sent only when the person has changed it.
      if (!editing || form.startDate !== day(editing.startDate)) body.startDate = form.startDate
      if (editing && form.frequency === editing.frequency) delete body.frequency
      if (editing && Number(form.intervalCount) === editing.intervalCount) delete body.intervalCount

      const res = await fetch(editing ? `/api/v1/recurring-invoices/${editing.id}` : "/api/v1/recurring-invoices", {
        method: editing ? "PUT" : "POST",
        headers: headers(),
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const refused = await res.json().catch(() => null)
        if (refused?.code === "AUTO_SEND_NEEDS_EMAIL") setEmailProblem(t("autoSendNeedsEmail"))
        else toast.error(t("recurringSaveFailed"))
        return
      }
      setDialogOpen(false)
      fetchRules()
    } catch {
      toast.error(t("recurringSaveFailed"))
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActive = async (rule: RecurringInvoice) => {
    try {
      const res = await fetch(`/api/v1/recurring-invoices/${rule.id}`, {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify({ isActive: !rule.isActive }),
      })
      if (!res.ok) toast.error(t("recurringSaveFailed"))
      fetchRules()
    } catch {
      toast.error(t("recurringSaveFailed"))
    }
  }

  const handleDelete = async () => {
    if (!deleteId) return
    const res = await fetch(`/api/v1/recurring-invoices/${deleteId}`, {
      method: "DELETE",
      headers: headers(),
    })
    if (!res.ok) throw new Error(tc("errorDeleteFailed"))
    fetchRules()
  }

  const handleGenerateNow = async () => {
    setGenerating(true)
    setGenerateReport(null)
    try {
      const res = await fetch("/api/v1/recurring-invoices/generate", {
        method: "POST",
        headers: headers(),
      })
      const json = await res.json()
      if (json.data?.report) {
        setGenerateReport(json.data.report)
      }
      fetchRules()
    } catch {
      // ignore
    } finally {
      setGenerating(false)
    }
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (selectedIds.size === rules.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(rules.map((r) => r.id)))
    }
  }

  const handleBulkToggle = async (activate: boolean) => {
    for (const id of selectedIds) {
      await fetch(`/api/v1/recurring-invoices/${id}`, {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify({ isActive: activate }),
      })
    }
    setSelectedIds(new Set())
    fetchRules()
  }

  const updateItem = (
    index: number,
    field: keyof RecurringInvoiceItem,
    value: string | number
  ) => {
    setItems((prev) => {
      const next = [...prev]
      next[index] = { ...next[index], [field]: value }
      return next
    })
  }

  const removeItem = (index: number) => {
    setItems((prev) => {
      if (prev.length <= 1) return prev
      return prev.filter((_, i) => i !== index)
    })
  }

  const addItem = () => {
    setItems((prev) => [...prev, emptyItem()])
  }

  const frequencyLabel = (freq: string) => {
    switch (freq) {
      case "daily":
        return t("freqDaily")
      case "weekly":
        return t("freqWeekly")
      case "monthly":
        return t("freqMonthly")
      case "quarterly":
        return t("freqQuarterly")
      case "yearly":
        return t("freqYearly")
      default:
        return freq
    }
  }

  const formatDate = (d: string | null) => {
    if (!d) return "—"
    return new Date(d).toLocaleDateString()
  }

  const activeCount = rules.filter((r) => r.isActive).length
  const pausedCount = rules.length - activeCount
  const [search, setSearch] = useState("")
  const filteredRules = rules.filter((r) => {
    if (!search) return true
    const q = search.toLowerCase()
    return r.title.toLowerCase().includes(q) || (r.company?.name || "").toLowerCase().includes(q) || (r.recipientEmail || "").toLowerCase().includes(q)
  })

  if (loading) {
    return (
      <div className="-mx-6 -mt-6 min-h-screen bg-muted/30">
        <div className="border-b border-border bg-card px-6 py-6">
          <div className="animate-pulse h-12 bg-muted rounded-lg w-64" />
        </div>
        <div className="px-6 pt-6">
          <div className="animate-pulse h-96 bg-muted rounded-lg" />
        </div>
      </div>
    )
  }

  return (
    <div className="-mx-6 -mt-6 min-h-screen bg-muted/30 pb-20">
      {/* Workspace header */}
      <div className="border-b border-border bg-card px-6 py-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="sm" onClick={() => router.push("/invoices?view=monthly")} className="text-muted-foreground hover:text-foreground hover:bg-muted">
              <ArrowLeft className="h-4 w-4 mr-1" /> {t("backToList")}
            </Button>
            <div>
              <h1 className="text-xl font-bold text-foreground flex items-center gap-2">{t("recurringInvoices")} <HelpButton slug="invoices-recurring" variant="label" className="border-border bg-card text-foreground hover:bg-muted" /></h1>
              <p className="text-muted-foreground text-xs mt-0.5">{rules.length} {t("recurring").toLowerCase()}</p>
            </div>
          </div>
          {canWrite ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="bg-card border-border text-foreground hover:bg-muted" onClick={handleGenerateNow} disabled={generating}>
                <RefreshCw className={`h-4 w-4 mr-1 ${generating ? "animate-spin" : ""}`} /> {t("makeNowBtn")}
              </Button>
              <Button size="sm" onClick={openNew}>
                <Plus className="h-4 w-4 mr-1" /> {t("newRecurring")}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground" data-testid="recurring-read-only">{t("recurringReadOnly")}</p>
          )}
        </div>
      </div>

      <div className="px-6 pt-5 space-y-4">

        {/* Stats row */}
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-border bg-card p-4 flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-muted flex items-center justify-center">
              <RefreshCw className="h-5 w-5 text-muted-foreground" />
            </div>
            <div>
              <p className="text-2xl font-bold">{rules.length}</p>
              <p className="text-xs text-muted-foreground">{t("totalRules")}</p>
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-4 flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-green-100 dark:bg-green-900 flex items-center justify-center">
              <Play className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-2xl font-bold text-green-600">{activeCount}</p>
              <p className="text-xs text-muted-foreground">{t("active")}</p>
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-4 flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-orange-100 dark:bg-orange-900 flex items-center justify-center">
              <Pause className="h-5 w-5 text-orange-600" />
            </div>
            <div>
              <p className="text-2xl font-bold text-orange-600">{pausedCount}</p>
              <p className="text-xs text-muted-foreground">{t("pausedLabel")}</p>
            </div>
          </div>
        </div>

        <p className="rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground" data-testid="recurring-auto-info">{t("autoInfo")}</p>

        {/* Bulk actions bar */}
        {canWrite && selectedIds.size > 0 && (
          <div className="rounded-xl border border-border bg-card p-3 flex items-center justify-between">
            <span className="text-sm font-semibold text-foreground">{t("selectedCount", { count: selectedIds.size })}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="h-8 text-green-700 border-green-300 hover:bg-green-50" onClick={() => handleBulkToggle(true)}>
                <Play className="h-3.5 w-3.5 mr-1" /> {t("activateBtn")}
              </Button>
              <Button size="sm" variant="outline" className="h-8 text-orange-700 border-orange-300 hover:bg-orange-50" onClick={() => handleBulkToggle(false)}>
                <Pause className="h-3.5 w-3.5 mr-1" /> {t("pauseBtn")}
              </Button>
              <Button size="sm" className="h-8" onClick={handleGenerateNow} disabled={generating}>
                <RefreshCw className={`h-3.5 w-3.5 mr-1 ${generating ? "animate-spin" : ""}`} /> {t("generateBtn")}
              </Button>
            </div>
          </div>
        )}

        {/* Generate report */}
        {generateReport && generateReport.length > 0 && (
          <div className="rounded-xl border border-green-300 bg-green-50 dark:bg-green-950 p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-green-800">{t("lastResult", { sent: generateReport.filter(r => r.status === "sent").length, errors: generateReport.filter(r => r.status === "send_failed").length })}</h3>
              <Button variant="ghost" size="sm" onClick={() => setGenerateReport(null)} className="h-6 text-xs text-green-700">{t("closeBtn")}</Button>
            </div>
            <div className="max-h-48 overflow-y-auto space-y-1">
              {generateReport.map((r, i) => (
                <div key={i} className={`flex justify-between py-1.5 px-3 rounded-lg text-xs ${r.status === "sent" ? "bg-green-100 text-green-800" : r.status === "send_failed" ? "bg-red-100 text-red-800" : "bg-card"}`}>
                  <span className="font-medium">{r.invoiceNumber} — {r.company || "?"}</span>
                  <span>{r.status === "sent" ? t("statusSent") : r.status === "send_failed" ? (t("statusSendFailed") + ": " + (r.error && t.has(`sendProblem.${r.error}`) ? t(`sendProblem.${r.error}`) : (r.error || "").slice(0, 40))) : t("statusDraft")}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Search + Select All */}
        <div className="flex items-center gap-3">
          <div className="relative flex-1 max-w-sm">
            <input
              className="w-full h-9 pl-9 pr-3 text-sm border border-input rounded-lg bg-card focus:ring-2 focus:ring-ring focus:border-ring outline-none"
              placeholder={t("recurringSearch")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          </div>
          {canWrite && <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={selectedIds.size === filteredRules.length && filteredRules.length > 0}
              onChange={toggleSelectAll}
              className="h-4 w-4 rounded border-input accent-primary"
            />
            <span className="text-xs text-muted-foreground">{t("recurringAll", { count: filteredRules.length })}</span>
          </label>}
        </div>

        {/* Table */}
        <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                {canWrite && <th className="w-10 px-3 py-2.5"></th>}
                <th className="px-3 py-2.5 text-left">{t("colCompanyTitle")}</th>
                <th className="hidden px-3 py-2.5 text-left md:table-cell">Email</th>
                <th className="hidden px-3 py-2.5 text-center sm:table-cell">{t("colStatus")}</th>
                <th className="px-3 py-2.5 text-center">{t("nextRun")}</th>
                <th className="hidden px-3 py-2.5 text-center md:table-cell">{t("generated")}</th>
                {(canWrite || canDelete) && <th className="px-3 py-2.5 text-right"></th>}
              </tr>
            </thead>
            <tbody>
              {filteredRules.map((rule, i) => (
                <tr key={rule.id}
                  className={`border-b transition-colors hover:bg-muted/50 ${i % 2 === 1 ? "bg-muted/20" : ""} ${selectedIds.has(rule.id) ? "bg-muted" : ""}`}
                >
                  {canWrite && <td className="px-3 py-2.5">
                    <input type="checkbox" checked={selectedIds.has(rule.id)} onChange={() => toggleSelect(rule.id)} className="h-4 w-4 rounded accent-primary" />
                  </td>}
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-sm">{rule.company?.name || rule.title}</div>
                    {rule.company && <div className="text-xs text-muted-foreground truncate max-w-[250px]">{rule.title}</div>}
                    {/* On a phone the e-mail and a paused schedule's word stand here, under its name. */}
                    {rule.recipientEmail && <div className="break-all text-xs text-muted-foreground md:hidden">{rule.recipientEmail}</div>}
                    {!rule.isActive && <div className="text-xs font-medium text-orange-700 sm:hidden">{t("pausedLabel")}</div>}
                  </td>
                  <td className="hidden px-3 py-2.5 md:table-cell">
                    <span className="text-xs text-muted-foreground">{rule.recipientEmail || "—"}</span>
                  </td>
                  <td className="hidden px-3 py-2.5 text-center sm:table-cell">
                    {rule.isActive ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700 bg-green-100 dark:bg-green-900 dark:text-green-300 px-2 py-0.5 rounded-full">
                        <span className="h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" /> {t("active")}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-orange-700 bg-orange-100 dark:bg-orange-900 dark:text-orange-300 px-2 py-0.5 rounded-full">
                        <span className="h-1.5 w-1.5 rounded-full bg-orange-500" /> {t("pausedLabel")}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <span className="block text-xs font-mono">{formatDate(rule.nextRunDate)}</span>
                    {rule.isActive && rule.nextRunDate && (
                      <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] ${rule.autoSend ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200" : "bg-muted text-muted-foreground"}`} data-testid="recurring-next-kind">
                        {rule.autoSend ? t("sendsItself") : t("staysDraft")}
                      </span>
                    )}
                  </td>
                  <td className="hidden px-3 py-2.5 text-center md:table-cell">
                    <span className="text-xs tabular-nums">{rule.totalGenerated}</span>
                  </td>
                  {(canWrite || canDelete) && <td className="px-3 py-2.5 text-right">
                    <div className="flex items-center justify-end gap-0.5">
                      {canWrite && <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => openEdit(rule)} data-testid="recurring-edit">{tc("edit")}</Button>}
                      {canWrite && <button onClick={() => handleToggleActive(rule)} className={`p-1.5 rounded-md transition-colors ${rule.isActive ? "hover:bg-orange-100 text-orange-600" : "hover:bg-green-100 text-green-600"}`} title={rule.isActive ? t("stopTooltip") : t("activateTooltip")}>
                        {rule.isActive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </button>}
                      {canDelete && <button onClick={() => { setDeleteId(rule.id); setDeleteName(rule.title) }} className="p-1.5 rounded-md hover:bg-red-100 text-red-500 transition-colors" title={t("deleteTooltip")}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>}
                    </div>
                  </td>}
                </tr>
              ))}
              {filteredRules.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground text-sm">{t("recurringNone")}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} widthClassName="max-w-5xl" maxHeightClassName="max-h-[94vh]" mobileFullscreen>
        <DialogHeader>
          <DialogTitle>{t(editing ? "editRecurring" : "newRecurring")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          {/* Two columns on a wide screen — what is invoiced, and when and to whom — so the form fits without a
              scroll of its own (owner: no inner scroll). */}
          <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
            <div className="space-y-4">
              {/* Title */}
              <div className="space-y-1">
                <Label>{t("titleField")} *</Label>
                <Input
                  value={form.title}
                  onChange={(e) => {
                    const val = e.target.value
                    setForm((f) => ({
                      ...f,
                      title: val,
                      // Auto-fill template if user hasn't manually edited it
                      titleTemplate: !f.titleTemplate || f.titleTemplate === `${f.title} — {month} {year}`
                        ? `${val} — {month} {year}`
                        : f.titleTemplate,
                    }))
                  }}
                  placeholder={t("recurringTitlePlaceholder")}
                />
              </div>

              {/* Title Template */}
              <div className="space-y-1">
                <Label>{t("titleTemplateLabel")}</Label>
                <Input
                  value={form.titleTemplate}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, titleTemplate: e.target.value }))
                  }
                  placeholder="{title} — {month} {year}"
                />
                <p className="text-xs text-muted-foreground">
                  {t("titleTemplateHint", { vars: "{month}, {year}, {number}" })}
                </p>
              </div>

              {/* Company */}
              <div className="space-y-1">
                <Label htmlFor="recurring-company">{t("company")}</Label>
                <CompanyPicker
                  id="recurring-company"
                  orgId={orgId}
                  selected={picked}
                  onSelect={(next) => { setPicked(next); setForm((f) => ({ ...f, companyId: next?.id ?? "" })) }}
                  text={companyText}
                  onTextChange={setCompanyText}
                  // The company's own address goes in «E-mail» unless one is already written there.
                  onDetails={(card) => setForm((f) => (f.recipientEmail || typeof card.email !== "string" ? f : { ...f, recipientEmail: card.email as string }))}
                  allowCreate
                />
              </div>

              {/* Notes */}
              <div className="space-y-1">
                <Label>{t("notes")}</Label>
                <Textarea
                  value={form.notes}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, notes: e.target.value }))
                  }
                  rows={3}
                />
              </div>

              {/* Items */}
              <div className="space-y-2">
                <Label>{t("items")}</Label>
                <div className="border border-border rounded-md overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-muted">
                      <tr>
                        <th className="text-left p-2 font-medium">
                          {t("itemName")}
                        </th>
                        <th className="text-right p-2 font-medium w-20">
                          {t("qty")}
                        </th>
                        <th className="text-right p-2 font-medium w-28">
                          {t("unitPrice")}
                        </th>
                        <th className="text-right p-2 font-medium w-24">
                          {t("discount")}
                        </th>
                        <th className="p-2 w-10" />
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item, idx) => (
                        <tr key={idx} className="border-t">
                          <td className="p-1">
                            <Input
                              value={item.name}
                              onChange={(e) =>
                                updateItem(idx, "name", e.target.value)
                              }
                              className="h-8"
                            />
                          </td>
                          <td className="p-1">
                            <Input
                              type="number"
                              min={1}
                              value={item.quantity}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  "quantity",
                                  Number(e.target.value) || 1
                                )
                              }
                              className="h-8 text-right"
                            />
                          </td>
                          <td className="p-1">
                            <Input
                              type="number"
                              min={0}
                              step="0.01"
                              value={item.unitPrice}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  "unitPrice",
                                  Number(e.target.value) || 0
                                )
                              }
                              className="h-8 text-right"
                            />
                          </td>
                          <td className="p-1">
                            <Input
                              type="number"
                              min={0}
                              step="0.01"
                              value={item.discount}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  "discount",
                                  Number(e.target.value) || 0
                                )
                              }
                              className="h-8 text-right"
                            />
                          </td>
                          <td className="p-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-destructive"
                              onClick={() => removeItem(idx)}
                              disabled={items.length <= 1}
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={addItem}
                  type="button"
                >
                  <Plus className="h-3 w-3 mr-1" /> {t("addItem")}
                </Button>
              </div>
            </div>
            <div className="space-y-4">
              {/* Frequency + Interval */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label>{t("frequency")}</Label>
                  <Select
                    value={form.frequency}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, frequency: e.target.value }))
                    }
                  >
                    <option value="daily">{t("freqDaily")}</option>
                    <option value="weekly">{t("freqWeekly")}</option>
                    <option value="monthly">{t("freqMonthly")}</option>
                    <option value="quarterly">
                      {t("freqQuarterly")}
                    </option>
                    <option value="yearly">{t("freqYearly")}</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>{t("intervalCount")}</Label>
                  <Input
                    type="number"
                    min={1}
                    value={form.intervalCount}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        intervalCount: Number(e.target.value) || 1,
                      }))
                    }
                  />
                </div>
              </div>

              {/* Dates */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label>{t("startDate")} *</Label>
                  <Input
                    type="date"
                    value={form.startDate}
                    aria-invalid={!!startProblem}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, startDate: e.target.value }))
                      setStartProblem(null)
                    }}
                  />
                  {startProblem && <FieldProblem text={startProblem} testId="recurring-start-problem" />}
                </div>
                <div className="space-y-1">
                  <Label>{t("endDate")}</Label>
                  <Input
                    type="date"
                    value={form.endDate}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, endDate: e.target.value }))
                    }
                  />
                </div>
              </div>

              {/* Max Occurrences */}
              <div className="space-y-1">
                <Label>{t("maxOccurrences")}</Label>
                <Input
                  type="number"
                  min={0}
                  value={form.maxOccurrences}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, maxOccurrences: e.target.value }))
                  }
                  placeholder={t("unlimited")}
                />
              </div>

              {/* Currency + VAT */}
              <div className="grid grid-cols-3 gap-4">
                <div className="space-y-1">
                  <Label>{t("currency")}</Label>
                  <Select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    {Object.entries(CURRENCY_SYMBOLS).map(([code, sym]) => (
                      <option key={code} value={code}>{code} {sym}</option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={form.includeVat}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, includeVat: e.target.checked }))
                      }
                      className="rounded border-input"
                    />
                    {t("includeVat")}
                  </Label>
                </div>
                {form.includeVat && (
                  <div className="space-y-1">
                    <Label>{t("taxRate")}</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      max={1}
                      value={form.taxRate}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, taxRate: e.target.value }))
                      }
                    />
                  </div>
                )}
              </div>

              {/* Payment Terms */}
              <div className="space-y-1">
                <Label>{t("paymentTerms")}</Label>
                <Select
                  value={form.paymentTerms}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      paymentTerms: e.target.value,
                    }))
                  }
                >
                  <option value="">{t("selectPaymentTerms")}</option>
                  {/* The spelling every invoice reads (invoice-calculations): «net_15» fell to 30 days. */}
                  <option value="due_on_receipt">{t("dueOnReceipt")}</option>
                  <option value="net15">{t("net15")}</option>
                  <option value="net30">{t("net30")}</option>
                  <option value="net45">{t("net45")}</option>
                  <option value="net60">{t("net60")}</option>
                </Select>
              </div>

              {/* Recipient Email */}
              <div className="space-y-1">
                <Label>{t("recipientEmail")}</Label>
                <Input
                  type="email"
                  value={form.recipientEmail}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, recipientEmail: e.target.value }))
                  }
                  placeholder="email@example.com"
                  aria-invalid={!!emailProblem}
                />
                {emailProblem && <FieldProblem text={emailProblem} testId="recurring-email-problem" />}
              </div>

              {/* Send each invoice at once, or leave it a draft (owner 2026-12-15: a choice of the schedule, off by default) */}
              <label className="flex items-start gap-2 rounded-md border border-border p-3 text-sm" data-testid="recurring-auto-send">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-primary"
                  checked={form.autoSend}
                  onChange={(e) => { setForm((f) => ({ ...f, autoSend: e.target.checked })); setEmailProblem(null) }}
                />
                <span>
                  <span className="font-medium">{t("autoSendLabel")}</span>
                  <span className="block text-xs text-muted-foreground">{form.autoSend ? t("autoSendOnHint") : t("autoSendOffHint")}</span>
                </span>
              </label>

            </div>
          </div>
        </DialogContent>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => setDialogOpen(false)}
            disabled={saving}
          >
            {t("cancel")}
          </Button>
          <Button
            onClick={handleSave}
            disabled={saving || !form.title.trim()}
          >
            {saving ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin mr-1" />
                {t("saving")}
              </>
            ) : (
              editing ? tc("save") : t("create")
            )}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Delete Confirmation */}
      <DeleteConfirmDialog
        open={!!deleteId}
        onOpenChange={(open) => {
          if (!open) setDeleteId(null)
        }}
        onConfirm={handleDelete}
        title={t("deleteRecurring")}
        itemName={deleteName}
      />
    </div>
  )
}
