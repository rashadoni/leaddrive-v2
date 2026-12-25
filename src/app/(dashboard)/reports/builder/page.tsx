"use client"

/**
 * The report builder (owner 2026-12-25, mock-up docs/mockups/report-builder — «Давай»): the first screen, the steps, and the
 * table form for what the steps cannot say. All three write one kind of report (lib/reports/fields); which one opens a saved
 * report is decided by lib/reports/steps.
 */
import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { BuilderStart } from "@/components/reports/builder-start"
import { BuilderSteps } from "@/components/reports/builder-steps"
import { BuilderTable, type ReportConfig, type SavedReport } from "@/components/reports/builder-table"
import { Button } from "@/components/ui/button"
import type { ReportSection } from "@/lib/reports/sections"
import { STEP_PLANS, definitionOfSteps, firstChoice, readyChoice, stepsOf, type StepChoice, type StepView } from "@/lib/reports/steps"

type Making =
  | { as: "steps"; key: number; choice: StepChoice; view: StepView; step: number; report: SavedReport | null }
  | { as: "table"; key: number; report?: SavedReport; config?: ReportConfig }

const read = async <T,>(url: string, pick: (body: Record<string, unknown>) => T): Promise<T> => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(String(response.status))
  return pick(await response.json())
}

export default function ReportBuilderPage() {
  const t = useTranslations("reportSteps")
  const words = useTranslations("reportBuilder")
  const { data: session } = useSession()
  const person = session?.user?.id
  const client = useQueryClient()
  // «Back» of the browser returns to the first screen: a report being made is an entry of the history.
  const open = useSearchParams().get("make") !== null
  const [making, setMaking] = useState<Making | null>(null)
  const sections = useQuery({ queryKey: ["report-sections", person], enabled: Boolean(person), retry: false, queryFn: () => read("/api/v1/reports/builder/sections", (body) => body.sections as ReportSection[]) })
  // Read again on every return to the first screen: the table form saves on its own.
  const savedKey = ["saved-reports", person]
  const saved = useQuery({ queryKey: savedKey, enabled: Boolean(person) && !open, retry: false, queryFn: () => read("/api/v1/reports/builder?limit=100", (body) => (body.data ?? []) as SavedReport[]) })

  type Start = { as: "steps"; choice: StepChoice; view: StepView; step: number; report: SavedReport | null } | { as: "table"; report?: SavedReport; config?: ReportConfig }
  const make = (next: Start) => {
    setMaking((before) => ({ ...next, key: (before?.key ?? 0) + 1 }))
    if (!open) window.history.pushState(null, "", "?make=report")
    window.scrollTo?.(0, 0)
  }
  const back = () => { window.history.pushState(null, "", window.location.pathname) }
  const steps = (choice: StepChoice | null, step: number) => { if (choice) make({ as: "steps", choice, step, view: choice.by === "month" ? "columns" : "bars", report: null }) }
  const openSaved = (report: SavedReport) => {
    if (!report.config) return
    const { chartType, filters, ...rest } = report.config
    const choice = stepsOf({ ...rest, filters: filters.map(({ field, operator, value }) => ({ field, op: operator as never, value })) }, sections.data?.find((section) => section.entity === rest.entity))
    if (choice) make({ as: "steps", choice, step: 2, view: chartType === "columns" ? "columns" : chartType === "table" ? "table" : "bars", report })
    else make({ as: "table", report })
  }
  const remove = async (report: SavedReport) => {
    const response = await fetch(`/api/v1/reports/builder/${report.id}`, { method: "DELETE" }).catch(() => null)
    if (!response?.ok) { toast.error(words("problems.FAILED")); return }
    client.setQueryData<SavedReport[]>(savedKey, (list) => list?.filter((row) => row.id !== report.id))
  }

  if (open && making?.as === "table") return <BuilderTable key={making.key} report={making.report} config={making.config} onBack={back} />
  if (open && making?.as === "steps" && sections.data) {
    return (
      <BuilderSteps
        key={making.key} sections={sections.data.filter((section) => STEP_PLANS[section.entity])} initial={making.choice} view={making.view} step={making.step} report={making.report}
        onBack={back}
        onTable={(choice, section, report) => {
          const { filters, ...definition } = definitionOfSteps(choice, section)
          const config: ReportConfig = { ...definition, chartType: "table", filters: filters.map(({ field, op, value }, index) => ({ id: `step-${index}`, field, operator: op, value })) }
          make({ as: "table", config, ...(report ? { report: { ...report, config } } : {}) })
        }}
        onSaved={(report) => client.setQueryData<SavedReport[]>(savedKey, (list) => [report, ...(list ?? []).filter((row) => row.id !== report.id)])}
      />
    )
  }
  return (
    <div className="space-y-5">
      <header><h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">{words("title")} <HelpButton slug="report-builder" variant="label" /></h1><p className="text-sm text-muted-foreground">{t("subtitle")}</p></header>
      {sections.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-5"><p>{t("sectionsFailed")}</p><Button variant="outline" onClick={() => void sections.refetch()}>{t("retry")}</Button></div>
        : !sections.data ? <p role="status" className="rounded-xl border border-border bg-card p-6 text-muted-foreground">{t("loading")}</p>
        : <BuilderStart sections={sections.data} saved={saved.data ?? null} onReady={(ready) => steps(readyChoice(ready, sections.data), 2)} onSection={(section) => steps(firstChoice(section), 1)} onTable={() => make({ as: "table" })} onOpen={openSaved} onDelete={remove} />}
    </div>
  )
}
