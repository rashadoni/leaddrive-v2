"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Select } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Loader2,
  Plus,
  Trash2,
  Download,
  Save,
  FileSpreadsheet,
  BarChart3,
  Check,
  FolderOpen,
} from "lucide-react"
import { PageDescription } from "@/components/page-description"
import { HelpButton } from "@/components/help/help-button"
import { PageHeader } from "@/components/page-header"
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  AreaChart,
  Area,
} from "recharts"
import type { XAxisProps } from "recharts"
import { REPORT_ENTITIES, isOwnColumn } from "@/lib/reports/fields"
import type { ReportSection } from "@/lib/reports/sections"

const ENTITY_KEYS = Object.keys(REPORT_ENTITIES)
/** The sections as a person looks for them; one added to the list and not here stands in the last group. */
const ENTITY_GROUPS: Array<{ tKey: string; keys: string[] }> = [
  { tKey: "groupSales", keys: ["deals", "contacts", "companies", "leads", "quotes", "contracts"] },
  { tKey: "groupMoney", keys: ["invoices", "bills", "receipts"] },
]
const GROUPED = ENTITY_GROUPS.flatMap((group) => group.keys)
interface BuilderField { name: string; label: string; type: string; values: Array<{ value: string; label: string }> | null; exact?: boolean }

const CHART_COLORS = [
  "#6366f1", // indigo
  "#06b6d4", // cyan
  "#f59e0b", // amber
  "#10b981", // emerald
  "#ec4899", // pink
  "#8b5cf6", // violet
  "#f97316", // orange
  "#14b8a6", // teal
  "#e11d48", // rose
  "#3b82f6", // blue
  "#84cc16", // lime
  "#a855f7", // purple
]

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Filter {
  id: string
  field: string
  operator: string
  value: string
}

export interface ReportConfig {
  entity: string
  columns: string[]
  filters: Filter[]
  groupBy: string
  sortBy: string
  sortOrder: "asc" | "desc"
  chartType: string
}

export interface SavedReport {
  id: string
  name: string
  /** Null: saved by an earlier version in a way this one cannot read. */
  config: ReportConfig | null
  createdAt: string
  scheduleFreq: string | null
  scheduleEmails: string[]
  scheduleProblem: string | null
  lastRunAt: string | null
  mailing: "off" | "on" | "needs_saving"
}

interface PreviewData {
  rows: Record<string, unknown>[]
  total: number
  columns: { key: string; type: string }[]
  grouped: boolean
}

/** The steps draw bars and columns of their own; here both are the bar chart. */
const chartOf = (type: string | undefined) => (["table", "bar", "line", "pie", "area"].includes(type ?? "table") ? type ?? "table" : "bar")

/** Codes of the server that the screen has words for: `reportBuilder.problems.<code>`. */
export const PROBLEMS = [
  "FORBIDDEN", "FIELD_HIDDEN", "BAD_FILTER", "PHONES_HIDDEN", "OWNER_GONE", "MAIL_FAILED", "BAD_RECIPIENTS", "RECIPIENTS_REQUIRED", "NO_COLUMNS", "TOO_MANY", "UNKNOWN_FIELD",
] as const

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/** The report as a table: columns to choose, typed conditions, a chart. The steps (builder-steps.tsx) open it for what they cannot say. */
export function BuilderTable({ report, config, onBack }: { report?: SavedReport; config?: ReportConfig; onBack: () => void }) {
  const started = report?.config ?? config
  const tr = useTranslations("reportBuilder")

  // Translated operators, chart types, entities
  const operators = [
    { value: "eq", label: tr("opEquals") },
    { value: "neq", label: tr("opNotEquals") },
    { value: "gt", label: tr("opGreaterThan") },
    { value: "lt", label: tr("opLessThan") },
    { value: "contains", label: tr("opContains") },
    { value: "in", label: tr("opIn") },
    { value: "between", label: tr("opBetween") },
  ]
  const chartTypes = [
    { value: "table", label: tr("chartTable") },
    { value: "bar", label: tr("chartBar") },
    { value: "line", label: tr("chartLine") },
    { value: "pie", label: tr("chartPie") },
    { value: "area", label: tr("chartArea") },
  ]
  // What is open to this person, with the company's own fields; until it is known, everything is offered and the server decides.
  const [sections, setSections] = useState<ReportSection[] | null>(null)
  useEffect(() => {
    void fetch("/api/v1/reports/builder/sections")
      .then(async (res) => { if (res.ok) setSections((await res.json()).sections ?? null) })
      .catch(() => {})
  }, [])
  const entityLabel = (key: string) => tr(`entity${key.charAt(0).toUpperCase() + key.slice(1)}`)
  const offered = ENTITY_KEYS.filter((key) => !sections || sections.some((section) => section.entity === key))
  const entityGroups = [...ENTITY_GROUPS, { tKey: "groupWork", keys: ENTITY_KEYS.filter((key) => !GROUPED.includes(key)) }]
    .map((group) => ({ label: tr(group.tKey), keys: group.keys.filter((key) => offered.includes(key)) })).filter((group) => group.keys.length > 0)

  // Every field by its label: the section's, then the company's own.
  const ENTITY_FIELDS = useMemo(() => {
    const result: Record<string, BuilderField[]> = {}
    for (const [entityKey, def] of Object.entries(REPORT_ENTITIES)) {
      const section = sections?.find((row) => row.entity === entityKey)
      result[entityKey] = [
        ...def.fields.filter((f) => !section?.hidden.includes(f.name)).map((f) => ({
          name: f.name, label: tr(f.tKey), type: f.type as string, exact: f.exact,
          values: f.values ? f.values.map((value) => ({ value, label: tr(`v.${value}`) })) : null,
        })),
        ...(section?.own ?? []).map((f) => ({
          name: f.name, label: f.label, type: f.type as string, exact: f.yesNo,
          values: f.yesNo ? [{ value: "true", label: tr("v.yes") }, { value: "false", label: tr("v.no") }] : f.values?.map((value) => ({ value, label: value })) ?? null,
        })),
      ]
    }
    return result
  }, [tr, sections])

  // -- Config state --
  const [entity, setEntity] = useState(started?.entity ?? "deals")
  const [columns, setColumns] = useState<string[]>(started?.columns ?? ["name", "stage", "valueAmount"])
  const [filters, setFilters] = useState<Filter[]>(started?.filters ?? [])
  const [groupBy, setGroupBy] = useState(started?.groupBy ?? "")
  const [sortBy, setSortBy] = useState(started?.sortBy ?? "")
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(started?.sortOrder ?? "asc")
  const [chartType, setChartType] = useState(chartOf(started?.chartType))

  // -- UI state --
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [previewData, setPreviewData] = useState<PreviewData | null>(null)
  const [savedReports, setSavedReports] = useState<SavedReport[]>([])
  const [savedReportsLoading, setSavedReportsLoading] = useState(false)
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [reportName, setReportName] = useState(report?.name ?? "")
  const [editingReportId, setEditingReportId] = useState<string | null>(report?.id ?? null)
  const [scheduleFreq, setScheduleFreq] = useState(report?.scheduleFreq ?? "")
  const [scheduleEmails, setScheduleEmails] = useState(report?.scheduleEmails.join(", ") ?? "")

  const [deleting, setDeleting] = useState<SavedReport | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const problemText = (code: unknown, field?: string) => {
    const known = PROBLEMS.find((name) => name === code)
    return known ? tr(`problems.${known}`, { field: field ? fieldLabel(field) : "" }) : tr("problems.FAILED")
  }

  const previewRun = useRef(0)
  const debounceRef = useRef<NodeJS.Timeout | null>(null)

  const fields = useMemo(() => ENTITY_FIELDS[entity] || [], [entity, ENTITY_FIELDS])

  // Another entity starts with columns of its own (2 text + 1 number, for charts). Opening a saved report does not
  // come through here: it used to, and the defaults raced the report's own columns.
  const chooseEntity = (next: string) => {
    setEntity(next)
    const f = ENTITY_FIELDS[next] || []
    const stringFields = f.filter(fd => fd.type === "string")
    const numericFields = f.filter(fd => fd.type === "number")
    const defaults: string[] = []
    // Pick first 2 string fields
    for (const sf of stringFields) {
      if (defaults.length >= 2) break
      defaults.push(sf.name)
    }
    // Pick first numeric field (important for charts)
    if (numericFields.length > 0) {
      defaults.push(numericFields[0].name)
    }
    // If still < 3, fill from remaining fields
    for (const fd of f) {
      if (defaults.length >= 3) break
      if (!defaults.includes(fd.name)) defaults.push(fd.name)
    }
    setColumns(defaults)
    setGroupBy("")
    setSortBy("")
    setFilters([])
  }

  // -- Build config object --
  const buildConfig = useCallback(
    (): ReportConfig => ({
      entity,
      columns,
      filters,
      groupBy,
      sortBy,
      sortOrder,
      chartType,
    }),
    [entity, columns, filters, groupBy, sortBy, sortOrder, chartType],
  )

  // -- Debounced preview fetch --
  const fetchPreview = (cfg: ReportConfig) => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      const run = ++previewRun.current
      setLoading(true)
      try {
        // A chart is of groups, and the groups are counted by the server over every record — not over the hundred rows
        // of the preview, as they were.
        const type = (name: string) => ENTITY_FIELDS[cfg.entity]?.find((f) => f.name === name)?.type
        const number = cfg.columns.find((name) => type(name) === "number")
        const category = cfg.columns.find((name) => type(name) === "string") ?? cfg.columns.find((name) => type(name) === "date")
        const asked = cfg.chartType === "table" || !number ? cfg : {
          ...cfg,
          groupBy: cfg.groupBy || category || "",
          ...(type(cfg.groupBy || category || "") === "date" ? { sortBy: "" } : { sortBy: number, sortOrder: "desc" }),
        }
        const res = await fetch("/api/v1/reports/builder/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(asked),
        })
        const data = await res.json().catch(() => null)
        // Only the answer to the latest question is shown.
        if (run !== previewRun.current) return
        setPreviewData(res.ok ? data : null)
        setProblem(res.ok ? null : problemText(data?.code, data?.field))
      } catch {
        setPreviewData(null)
        setProblem(tr("problems.FAILED"))
      } finally {
        setLoading(false)
      }
    }, 600)
  }

  // Trigger preview on config changes
  useEffect(() => {
    if (columns.length > 0) {
      fetchPreview(buildConfig())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, columns, filters, groupBy, sortBy, sortOrder, chartType])

  // -- Load saved reports --
  useEffect(() => {
    void (async () => {
      setSavedReportsLoading(true)
      try {
        const res = await fetch("/api/v1/reports/builder?limit=100")
        if (res.ok) {
          const data = await res.json()
          setSavedReports(data.data ?? [])
        }
      } catch {
        // silent
      } finally {
        setSavedReportsLoading(false)
      }
    })()
  }, [])

  // -- Column toggle --
  const toggleColumn = (name: string) => {
    setColumns((prev) =>
      prev.includes(name) ? prev.filter((c) => c !== name) : [...prev, name],
    )
  }

  // -- Filter helpers --
  const addFilter = () => {
    setFilters((prev) => [
      ...prev,
      { id: crypto.randomUUID(), field: fields[0]?.name ?? "", operator: "eq", value: "" },
    ])
  }

  const updateFilter = (id: string, patch: Partial<Filter>) => {
    setFilters((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)))
  }

  const removeFilter = (id: string) => {
    setFilters((prev) => prev.filter((f) => f.id !== id))
  }

  // -- Save report --
  const handleSave = async () => {
    if (!reportName.trim()) return
    setSaving(true)
    try {
      const res = await fetch("/api/v1/reports/builder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: reportName,
          config: buildConfig(),
          ...(editingReportId ? { id: editingReportId } : {}),
          // Always named, the empty one too: a mailing left out of the request could never be switched off.
          scheduleFreq: scheduleFreq || null,
          scheduleEmails: scheduleEmails.split(/[,;\s]+/).filter(Boolean),
        }),
      })
      const answer = await res.json().catch(() => null)
      if (!res.ok) {
        toast.error(problemText(answer?.code, answer?.field))
        return
      }
      const saved: SavedReport = answer.data
      setSavedReports((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)])
      setSaveDialogOpen(false)
      setEditingReportId(saved.id)
      toast.success(saved.mailing === "on" ? tr("savedWithMailing") : tr("savedToast"))
    } catch {
      toast.error(tr("problems.FAILED"))
    } finally {
      setSaving(false)
    }
  }

  // -- Load report --
  const loadReport = (report: SavedReport) => {
    const c = report.config
    if (!c) return
    setEntity(c.entity)
    setColumns(c.columns)
    setFilters(c.filters)
    setGroupBy(c.groupBy)
    setSortBy(c.sortBy)
    setSortOrder(c.sortOrder)
    setChartType(chartOf(c.chartType))
    setEditingReportId(report.id)
    setReportName(report.name)
    setScheduleFreq(report.scheduleFreq || "")
    setScheduleEmails(report.scheduleEmails.join(", "))
  }

  const startNewReport = () => {
    setEditingReportId(null)
    setReportName("")
    setScheduleFreq("")
    setScheduleEmails("")
    chooseEntity("deals")
    setChartType("table")
  }

  const deleteReport = async (report: SavedReport) => {
    const res = await fetch(`/api/v1/reports/builder/${report.id}`, { method: "DELETE" }).catch(() => null)
    if (!res?.ok) {
      toast.error(tr("problems.FAILED"))
      return
    }
    setSavedReports((prev) => prev.filter((r) => r.id !== report.id))
    if (editingReportId === report.id) startNewReport()
  }

  // -- Export --
  const handleExport = async (format: "csv" | "xlsx") => {
    try {
      const res = await fetch("/api/v1/reports/builder/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: buildConfig(), format }),
      })
      // A failed export used to do NOTHING: no else branch, and the catch was
      // empty. That is how a 400 on every single export survived unnoticed —
      // the button looked like it worked and the file just never appeared.
      if (!res.ok) {
        toast.error(tr("exportFailed"))
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `report.${format === "xlsx" ? "xlsx" : "csv"}`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error(tr("exportFailed"))
    }
    setExportDialogOpen(false)
  }

  // -- Get label for a field name --
  const fieldLabel = (name: string) =>
    name === "_count" ? tr("recordCount")
      : fields.find((f) => f.name === name)?.label ?? (name === "currency" ? tr("fieldCurrency") : name)

  const optionLabel = (f: BuilderField) => (isOwnColumn(f.name) ? tr("ownField", { name: f.label }) : f.label)

  /** What a filter compares with: one of the field's own values where there are such, a day from a calendar, else typed. */
  const renderValue = (filter: Filter) => {
    const field = fields.find((f) => f.name === filter.field)
    const set = (value: string) => updateFilter(filter.id, { value })
    const whole = filter.operator === "eq" || filter.operator === "neq"
    if (field?.values && whole) {
      const known = field.values.some((option) => option.value === filter.value)
      return (
        <Select className="h-8 text-xs" aria-label={tr("valuePlaceholder")} value={filter.value} onChange={(e) => set(e.target.value)}>
          <option value="">{tr("chooseValue")}</option>
          {filter.value && !known && <option value={filter.value}>{filter.value}</option>}
          {field.values.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      )
    }
    const day = field?.type === "date" && (whole || filter.operator === "gt" || filter.operator === "lt") && /^(\d{4}-\d{2}-\d{2})?$/.test(filter.value)
    return <Input type={day ? "date" : "text"} className="h-8 text-xs" aria-label={tr("valuePlaceholder")} placeholder={tr("valuePlaceholder")} value={filter.value} onChange={(e) => set(e.target.value)} />
  }

  // -- Render chart preview --
  const renderChart = () => {
    if (!previewData || previewData.rows.length === 0) {
      return (
        <div className="flex items-center justify-center h-64 text-muted-foreground">
          {loading ? (
            <Loader2 className="h-6 w-6 animate-spin" />
          ) : (
            problem ?? tr("noData")
          )}
        </div>
      )
    }

    const rows = previewData.rows

    if (chartType === "table") {
      return renderDataTable(rows, previewData.columns.map((c) => c.key), fieldLabel)
    }

    // ----- Smart data preparation for charts -----
    const numericColFound = columns.find((c) => {
      const f = fields.find((fd) => fd.name === c)
      return f?.type === "number"
    })

    // If no numeric column selected, show hint
    if (!numericColFound) {
      const availableNumeric = fields.filter(f => f.type === "number")
      return (
        <div className="flex flex-col items-center justify-center h-64 text-muted-foreground gap-2">
          <BarChart3 className="h-10 w-10 opacity-30" />
          <p className="text-sm">{tr("noNumericColumn" as any) || "Qrafik üçün ədədi sütun seçin"}</p>
          {availableNumeric.length > 0 && (
            <div className="flex gap-1.5 mt-1">
              {availableNumeric.map(f => (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => setColumns(prev => [...prev, f.name])}
                  className="px-2.5 py-1 text-xs rounded-md border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 transition-colors"
                >
                  + {f.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )
    }

    const numericCol = numericColFound

    // The server sent groups: the first column names one, and deals of several currencies are a group per currency.
    const categoryCol = previewData.columns[0].key
    const inCurrencies = new Set(rows.map((row) => row.currency)).size > 1 && previewData.columns.some((c) => c.key === "currency") && categoryCol !== "currency"
    const truncate = (s: string, max = 18) => s.length > max ? s.slice(0, max) + "…" : s
    let chartData = rows.map((row) => {
      const fullName = `${row[categoryCol] ?? tr("notSet")}${inCurrencies ? ` · ${row.currency}` : ""}`
      return { name: truncate(fullName), fullName, value: Number(row[numericCol] ?? 0) }
    })
    if (chartType === "pie" && chartData.length > 8) {
      const rest = chartData.slice(7).reduce((sum, d) => sum + d.value, 0)
      chartData = [...chartData.slice(0, 7), { name: tr("other"), fullName: tr("other"), value: rest }]
    }

    // Limit bar/line/area to 15 items max for readability
    if (chartType !== "pie" && chartData.length > 15) {
      chartData = chartData.slice(0, 15)
    }

    const tooltipStyle = {
      backgroundColor: "hsl(var(--popover))",
      border: "1px solid hsl(var(--border))",
      borderRadius: "8px",
      color: "hsl(var(--popover-foreground))",
    }

    const CustomTooltip = ({ active, payload }: any) => {
      if (!active || !payload?.length) return null
      const data = payload[0].payload
      return (
        <div style={tooltipStyle} className="px-3 py-2 shadow-lg">
          <p className="text-xs font-medium">{data.fullName}</p>
          <p className="text-sm font-bold">{Number(data.value).toLocaleString()}</p>
        </div>
      )
    }

    const needsAngle = chartData.length > 5
    const xAxisProps: XAxisProps = {
      dataKey: "name",
      className: "text-xs",
      angle: needsAngle ? -40 : 0,
      textAnchor: needsAngle ? "end" : "middle",
      height: needsAngle ? 90 : 35,
      interval: 0,
      tick: { fontSize: 10 },
    }

    if (chartType === "bar") {
      return (
        <ResponsiveContainer width="100%" height={400}>
          <BarChart data={chartData} margin={{ bottom: needsAngle ? 10 : 5, left: 10, right: 10 }}>
            <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
            <XAxis {...xAxisProps} />
            <YAxis className="text-xs" tick={{ fontSize: 10 }} />
            <Tooltip content={<CustomTooltip />} />
            <Bar dataKey="value" radius={[6, 6, 0, 0]}>
              {chartData.map((_, idx) => (
                <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )
    }

    if (chartType === "line") {
      return (
        <ResponsiveContainer width="100%" height={400}>
          <LineChart data={chartData} margin={{ bottom: needsAngle ? 10 : 5, left: 10, right: 10 }}>
            <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
            <XAxis {...xAxisProps} />
            <YAxis className="text-xs" tick={{ fontSize: 10 }} />
            <Tooltip content={<CustomTooltip />} />
            <Line
              type="monotone"
              dataKey="value"
              stroke="#6366f1"
              strokeWidth={2.5}
              dot={{ r: 5, fill: "#6366f1", stroke: "#fff", strokeWidth: 2 }}
              activeDot={{ r: 7, fill: "#6366f1" }}
            />
          </LineChart>
        </ResponsiveContainer>
      )
    }

    if (chartType === "area") {
      return (
        <ResponsiveContainer width="100%" height={400}>
          <AreaChart data={chartData} margin={{ bottom: needsAngle ? 10 : 5, left: 10, right: 10 }}>
            <defs>
              <linearGradient id="areaGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#6366f1" stopOpacity={0.3} />
                <stop offset="100%" stopColor="#6366f1" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
            <XAxis {...xAxisProps} />
            <YAxis className="text-xs" tick={{ fontSize: 10 }} />
            <Tooltip content={<CustomTooltip />} />
            <Area
              type="monotone"
              dataKey="value"
              stroke="#6366f1"
              fill="url(#areaGradient)"
              strokeWidth={2.5}
            />
          </AreaChart>
        </ResponsiveContainer>
      )
    }

    if (chartType === "pie") {
      const total = chartData.reduce((s, d) => s + d.value, 0)
      return (
        <ResponsiveContainer width="100%" height={400}>
          <PieChart>
            <Pie
              data={chartData}
              cx="50%"
              cy="50%"
              outerRadius={150}
              innerRadius={60}
              dataKey="value"
              nameKey="name"
              paddingAngle={3}
              label={({ name, percent }: { name?: string; percent?: number }) => {
                const p = (percent ?? 0) * 100
                if (p < 4) return "" // hide tiny slices
                return `${name ?? ""} ${p.toFixed(0)}%`
              }}
              labelLine={false}
            >
              {chartData.map((_, idx) => (
                <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
              ))}
            </Pie>
            <Tooltip content={<CustomTooltip />} />
          </PieChart>
        </ResponsiveContainer>
      )
    }

    return null
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <PageHeader
        title={<>{tr("title")}<HelpButton slug="report-builder" variant="label" /></>}
        description={<PageDescription text={tr("subtitle")} />}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={onBack}>{tr("allReports")}</Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setExportDialogOpen(true)}
              disabled={!previewData || previewData.rows.length === 0}
            >
              <Download className="h-4 w-4 mr-1" />
              {tr("export")}
            </Button>
            {editingReportId && (
              <Button variant="outline" size="sm" onClick={startNewReport}>
                <Plus className="h-4 w-4 mr-1" />
                {tr("newReport")}
              </Button>
            )}
            <Button size="sm" onClick={() => setSaveDialogOpen(true)}>
              <Save className="h-4 w-4 mr-1" />
              {tr("saveReport")}
            </Button>
          </>
        }
      />

      {/* Main layout: left config + right preview */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {/* ============== LEFT PANEL ============== */}
        <div
          className="w-full shrink-0 space-y-4 scrollbar-thin lg:sticky lg:top-4 lg:max-h-[calc(100vh-80px)] lg:w-[350px] lg:overflow-y-auto lg:pb-8 lg:pr-1"
        >
          {/* Entity Selector */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium">{tr("entity")}</CardTitle>
            </CardHeader>
            <CardContent>
              <Select
                value={entity}
                onChange={(e) => chooseEntity(e.target.value)}
              >
                {entityGroups.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.keys.map((key) => <option key={key} value={key}>{entityLabel(key)}</option>)}
                  </optgroup>
                ))}
              </Select>
            </CardContent>
          </Card>

          {/* Column Picker */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium">
                {tr("columns")}{" "}
                <span className="text-muted-foreground font-normal">
                  ({columns.length} {tr("selected")})
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {[fields.filter((f) => !isOwnColumn(f.name)), fields.filter((f) => isOwnColumn(f.name))].map((part, index) => part.length > 0 && (
              <div key={index} className={index === 1 ? "mt-3" : undefined}>
              {index === 1 && <p className="mb-1.5 text-xs text-muted-foreground">{tr("ownFields")}</p>}
              <div className="flex flex-wrap gap-1.5">
                {part.map((f) => {
                  const selected = columns.includes(f.name)
                  return (
                    <button
                      key={f.name}
                      type="button"
                      onClick={() => toggleColumn(f.name)}
                      className={`inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs font-medium transition-colors ${
                        selected
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      {selected && <Check className="h-3 w-3" />}
                      {f.label}
                    </button>
                  )
                })}
              </div>
              </div>
              ))}
            </CardContent>
          </Card>

          {/* Filters */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-medium">{tr("filters")}</CardTitle>
                <Button variant="ghost" size="sm" className="h-7 px-2" onClick={addFilter}>
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  {tr("add")}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {filters.length === 0 && (
                <p className="text-xs text-muted-foreground">{tr("noFilters")}</p>
              )}
              <div className="space-y-2">
                {filters.map((filter) => (
                  <div key={filter.id} className="space-y-1.5 border-t border-border/60 pt-2 first:border-t-0 first:pt-0">
                    <div className="flex items-center gap-1.5">
                    {/* Field */}
                    <div className="flex-1 min-w-0">
                      <Select
                        className="h-8 text-xs"
                        value={filter.field}
                        onChange={(e) =>
                          updateFilter(filter.id, { field: e.target.value, operator: "eq", value: "" })
                        }
                      >
                        {fields.map((f) => (
                          <option key={f.name} value={f.name}>
                            {optionLabel(f)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={tr("removeFilter")}
                      title={tr("removeFilter")}
                      className="h-8 w-8 p-0 shrink-0 text-destructive hover:text-destructive"
                      onClick={() => removeFilter(filter.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                    </div>
                    <div className="flex gap-1.5">
                    {/* Operator */}
                    <div className="w-[45%] shrink-0">
                      <Select
                        className="h-8 text-xs"
                        value={filter.operator}
                        onChange={(e) =>
                          updateFilter(filter.id, { operator: e.target.value })
                        }
                      >
                        {operators.filter((op) => !fields.find((f) => f.name === filter.field)?.exact || op.value === "eq" || op.value === "neq").map((op) => (
                          <option key={op.value} value={op.value}>
                            {op.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    {/* Value */}
                    <div className="flex-1 min-w-0">{renderValue(filter)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Group By */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium">{tr("groupBy")}</CardTitle>
            </CardHeader>
            <CardContent>
              <Select
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value)}
              >
                <option value="">{tr("none")}</option>
                {fields.map((f) => (
                  <option key={f.name} value={f.name}>
                    {optionLabel(f)}
                  </option>
                ))}
              </Select>
            </CardContent>
          </Card>

          {/* Sort By */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium">{tr("sortBy")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
              >
                <option value="">{tr("none")}</option>
                {fields.map((f) => (
                  <option key={f.name} value={f.name}>
                    {optionLabel(f)}
                  </option>
                ))}
              </Select>
              {sortBy && (
                <Select
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as "asc" | "desc")}
                >
                  <option value="asc">{tr("ascending")}</option>
                  <option value="desc">{tr("descending")}</option>
                </Select>
              )}
            </CardContent>
          </Card>

          {/* Chart Type */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium">{tr("chartType")}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-3 gap-1.5">
                {chartTypes.map((ct) => (
                  <button
                    key={ct.value}
                    type="button"
                    onClick={() => setChartType(ct.value)}
                    className={`rounded-md border border-border px-2 py-1.5 text-xs font-medium transition-colors ${
                      chartType === ct.value
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-background text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {ct.label}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Saved Reports */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-medium">{tr("savedReports")}</CardTitle>
                {savedReportsLoading && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                )}
              </div>
            </CardHeader>
            <CardContent>
              {savedReports.length === 0 && !savedReportsLoading && (
                <p className="text-xs text-muted-foreground">{tr("noSavedReports")}</p>
              )}
              <div className="space-y-1.5">
                {savedReports.map((r) => (
                  <div key={r.id} className="rounded-md border border-border text-xs">
                    <div className="flex items-center">
                      <button
                        type="button"
                        disabled={!r.config}
                        onClick={() => loadReport(r)}
                        className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-muted disabled:opacity-60"
                      >
                        <FolderOpen className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{r.name}</span>
                          <span className="block text-muted-foreground">
                            {r.config ? entityLabel(r.config.entity) : tr("unreadable")} &middot; {dayText(r.createdAt)}
                          </span>
                        </span>
                      </button>
                      <Button variant="ghost" size="sm" className="h-8 w-8 shrink-0 p-0 text-destructive hover:text-destructive" aria-label={tr("deleteReport", { name: r.name })} title={tr("deleteReport", { name: r.name })} onClick={() => setDeleting(r)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    {r.mailing !== "off" && (
                      <p className={`border-t border-border px-3 py-1.5 ${r.mailing === "needs_saving" || r.scheduleProblem ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>
                        {r.mailing === "needs_saving" ? tr("mailingNeedsSaving")
                          : r.scheduleProblem ? tr("mailingFailed", { reason: problemText(r.scheduleProblem) })
                          : r.lastRunAt ? tr("mailingLast", { day: dayText(r.lastRunAt) }) : tr("mailingOn")}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* ============== RIGHT PANEL ============== */}
        <div className="w-full min-w-0 flex-1 space-y-4">
          {/* Summary stats */}
          <div className="grid grid-cols-3 gap-3">
            <Card>
              <CardContent className="pt-4 pb-3 px-4">
                <div className="text-xs text-muted-foreground">{tr("totalRecords")}</div>
                <div className="text-2xl font-bold">
                  {loading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    (previewData?.total ?? 0)
                  )}
                </div>
              </CardContent>
            </Card>
                <Card>
                  <CardContent className="pt-4 pb-3 px-4">
                    <div className="text-xs text-muted-foreground">{tr("columns")}</div>
                    <div className="text-2xl font-bold">{columns.length}</div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-3 px-4">
                    <div className="text-xs text-muted-foreground">{tr("filters")}</div>
                    <div className="text-2xl font-bold">{filters.length}</div>
                  </CardContent>
                </Card>
          </div>

          {/* Chart / Table */}
          <Card className="flex-1">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <BarChart3 className="h-4 w-4" />
                  {tr("preview")}
                  {loading && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                  )}
                </CardTitle>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline" className="text-xs">
                    {entityLabel(entity)}
                  </Badge>
                  <Badge variant="outline" className="text-xs">
                    {chartTypes.find((c) => c.value === chartType)?.label}
                  </Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent>{renderChart()}</CardContent>
          </Card>

          {/* Data table below chart (when chart type is not "table") */}
          {chartType !== "table" && previewData && previewData.rows.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium">
                  {tr("dataTable")} ({previewData.rows.length} {tr("rows")})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {renderDataTable(previewData.rows, previewData.columns.map((c) => c.key), fieldLabel, 300)}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* ============== SAVE DIALOG ============== */}
      <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
        <DialogHeader>
          <DialogTitle>
            {editingReportId ? tr("updateReport") : tr("saveReport")}
          </DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3">
            <div>
              <Label htmlFor="report-name">{tr("reportName")}</Label>
              <Input
                id="report-name"
                placeholder="e.g. Monthly Deals Overview"
                value={reportName}
                onChange={(e) => setReportName(e.target.value)}
                className="mt-1"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="outline">
                {entityLabel(entity)}
              </Badge>
              <Badge variant="outline">{columns.length} {tr("columnsLower")}</Badge>
              <Badge variant="outline">{filters.length} {tr("filtersLower")}</Badge>
              <Badge variant="outline">
                {chartTypes.find((c) => c.value === chartType)?.label}
              </Badge>
            </div>
            {/* Schedule section */}
            <div className="border-t pt-3 mt-1 space-y-2">
              <p className="text-xs font-medium text-muted-foreground">{tr("emailSchedule")}</p>
              <div>
                <Label htmlFor="schedule-freq" className="text-xs">{tr("frequency")}</Label>
                <Select
                  id="schedule-freq"
                  value={scheduleFreq}
                  onChange={(e) => setScheduleFreq(e.target.value)}
                  className="mt-1 h-8 text-xs"
                >
                  <option value="">{tr("noSchedule")}</option>
                  <option value="daily">{tr("daily")}</option>
                  <option value="weekly">{tr("weekly")}</option>
                  <option value="monthly">{tr("monthly")}</option>
                </Select>
              </div>
              {scheduleFreq && (
                <div>
                  <Label htmlFor="schedule-emails" className="text-xs">{tr("recipients")}</Label>
                  <Input
                    id="schedule-emails"
                    placeholder="user@example.com, team@company.com"
                    value={scheduleEmails}
                    onChange={(e) => setScheduleEmails(e.target.value)}
                    className="mt-1 h-8 text-xs"
                  />
                  <p className="mt-2 text-xs text-muted-foreground">{tr("mailingHow")}</p>
                </div>
              )}
            </div>
          </div>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setSaveDialogOpen(false)}>
            {tr("cancel")}
          </Button>
          <Button onClick={handleSave} disabled={saving || !reportName.trim()}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            {editingReportId ? tr("update") : tr("save")}
          </Button>
        </DialogFooter>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        onConfirm={async () => { if (deleting) await deleteReport(deleting) }}
        title={tr("deleteReport", { name: deleting?.name ?? "" })}
        description={tr("deleteReportNote")}
      />

      {/* ============== EXPORT DIALOG ============== */}
      <Dialog open={exportDialogOpen} onOpenChange={setExportDialogOpen}>
        <DialogHeader>
          <DialogTitle>{tr("exportReport")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => handleExport("csv")}
              className="flex flex-col items-center gap-2 rounded-lg border border-border p-4 hover:bg-muted transition-colors"
            >
              <FileSpreadsheet className="h-8 w-8 text-green-600" />
              <span className="text-sm font-medium">CSV</span>
              <span className="text-xs text-muted-foreground">
                {tr("csvDesc")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleExport("xlsx")}
              className="flex flex-col items-center gap-2 rounded-lg border border-border p-4 hover:bg-muted transition-colors"
            >
              <FileSpreadsheet className="h-8 w-8 text-blue-600" />
              <span className="text-sm font-medium">Excel</span>
              <span className="text-xs text-muted-foreground">{tr("xlsxDesc")}</span>
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** «25.12.2026»: digits — Chromium has no Azerbaijani dates. */
export function dayText(value: string): string {
  const date = new Date(value)
  return `${String(date.getDate()).padStart(2, "0")}.${String(date.getMonth() + 1).padStart(2, "0")}.${date.getFullYear()}`
}

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined || val === "") return "—"
  if (typeof val === "number") return val.toLocaleString()
  if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}T/.test(val)) return dayText(val)
  return String(val)
}

function renderDataTable(
  rows: Record<string, unknown>[],
  columns: string[],
  fieldLabel: (name: string) => string,
  maxHeight = 500,
) {
  return (
    <div className="overflow-auto border border-border rounded-lg" style={{ maxHeight }}>
      <table className="w-full text-sm">
        <thead className="bg-muted/50 sticky top-0">
          <tr>
            {columns.map((col) => (
              <th
                key={col}
                className="text-left px-3 py-2 font-medium text-muted-foreground border-b"
              >
                {fieldLabel(col)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
              {columns.map((col) => (
                <td key={col} className="px-3 py-2">
                  {formatCellValue(row[col])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
