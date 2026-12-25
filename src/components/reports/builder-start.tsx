"use client"

/** The first screen of the builder: ready questions, the sections open to this person, and what is saved. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Activity, Building2, CheckSquare, FileSignature, FileText, Handshake, Inbox, MapPin, Phone, ReceiptText, ShoppingCart, Table2, Trash2, Truck, UserPlus, Users, type LucideIcon } from "lucide-react"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { Button } from "@/components/ui/button"
import { PROBLEMS, dayText, type SavedReport } from "@/components/reports/builder-table"
import type { ReportSection } from "@/lib/reports/sections"
import { READY, STEP_PLANS, readyChoice, type ReadyReport } from "@/lib/reports/steps"
import { cn } from "@/lib/utils"

const ICONS: Record<string, [LucideIcon, string]> = {
  deals: [Handshake, "bg-orange-500/10 text-orange-700 dark:text-orange-300"], contacts: [Users, "bg-violet-500/10 text-violet-700 dark:text-violet-300"],
  companies: [Building2, "bg-sky-500/10 text-sky-700 dark:text-sky-300"], leads: [UserPlus, "bg-pink-500/10 text-pink-700 dark:text-pink-300"],
  quotes: [FileText, "bg-amber-500/10 text-amber-700 dark:text-amber-300"], contracts: [FileSignature, "bg-teal-500/10 text-teal-700 dark:text-teal-300"],
  invoices: [ReceiptText, "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"], bills: [Truck, "bg-red-500/10 text-red-700 dark:text-red-300"],
  receipts: [ShoppingCart, "bg-lime-500/10 text-lime-700 dark:text-lime-300"], calls: [Phone, "bg-blue-500/10 text-blue-700 dark:text-blue-300"],
  visits: [MapPin, "bg-rose-500/10 text-rose-700 dark:text-rose-300"], tickets: [Inbox, "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"],
  tasks: [CheckSquare, "bg-slate-500/10 text-slate-700 dark:text-slate-300"], activities: [Activity, "bg-purple-500/10 text-purple-700 dark:text-purple-300"],
}
const GRID = "grid gap-2.5 @[480px]:grid-cols-2 @[800px]:grid-cols-3 @[1080px]:grid-cols-4"
const CARD = "@container rounded-xl border border-border bg-card p-5"

function Tile({ entity, title, note, on, onPress }: { entity: string; title: string; note: string; on?: boolean; onPress: () => void }) {
  const [Icon, tone] = ICONS[entity] ?? [Table2, "bg-muted text-foreground"]
  return (
    <button type="button" data-tile={entity} aria-pressed={on} onClick={onPress} className="flex items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/10">
      <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-lg", tone)}><Icon aria-hidden="true" className="h-5 w-5" /></span>
      <span className="min-w-0"><span className="block break-words font-semibold leading-snug">{title}</span><span className="block break-words text-sm text-muted-foreground">{note}</span></span>
    </button>
  )
}

export function SectionTiles({ sections, chosen, onPick }: { sections: readonly ReportSection[]; chosen?: string; onPick: (section: ReportSection) => void }) {
  const t = useTranslations("reportSteps")
  const words = useTranslations("reportBuilder")
  return (["sales", "money", "work"] as const).map((part) => {
    const here = sections.filter((section) => STEP_PLANS[section.entity]?.part === part)
    return here.length > 0 && (
      <div key={part} className="@container space-y-2">
        <h3 className="text-sm font-medium text-muted-foreground">{t(part)}</h3>
        <div className={GRID}>{here.map((section) => (
          <Tile key={section.entity} entity={section.entity} title={words(`entity${section.entity[0].toUpperCase()}${section.entity.slice(1)}`)} note={t(`hint.${section.entity}`)} on={chosen === undefined ? undefined : chosen === section.entity} onPress={() => onPick(section)} />
        ))}</div>
      </div>
    )
  })
}

export function BuilderStart({ sections, saved, onReady, onSection, onTable, onOpen, onDelete }: {
  sections: ReportSection[]
  saved: SavedReport[] | null
  onReady: (ready: ReadyReport) => void
  onSection: (section: ReportSection) => void
  onTable: () => void
  onOpen: (report: SavedReport) => void
  onDelete: (report: SavedReport) => Promise<void>
}) {
  const t = useTranslations("reportSteps")
  const words = useTranslations("reportBuilder")
  const [deleting, setDeleting] = useState<SavedReport | null>(null)
  const ready = READY.flatMap((key) => { const choice = readyChoice(key, sections); return choice ? [{ key, entity: choice.entity }] : [] })
  const mailing = (report: SavedReport) => {
    if (!report.config) return words("unreadable")
    if (report.mailing === "off") return t("notMailed")
    if (report.mailing === "needs_saving") return words("mailingNeedsSaving")
    if (report.scheduleProblem) return words("mailingFailed", { reason: words(`problems.${(PROBLEMS as readonly string[]).includes(report.scheduleProblem) ? report.scheduleProblem : "FAILED"}`, { field: "" }) })
    return `${(["daily", "weekly", "monthly"] as string[]).includes(report.scheduleFreq ?? "") ? `${t(report.scheduleFreq!)}. ` : ""}${report.lastRunAt ? words("mailingLast", { day: dayText(report.lastRunAt) }) : words("mailingOn")}`
  }
  return (
    <div className="space-y-5">
      {ready.length > 0 && (
        <section className={cn(CARD, "space-y-3")}><h2 className="text-lg font-semibold">{t("ready")}</h2><div className={GRID}>{ready.map(({ key, entity }) => (
          <Tile key={key} entity={entity} title={t(key)} note={words(`entity${entity[0].toUpperCase()}${entity.slice(1)}`)} onPress={() => onReady(key)} />
        ))}</div></section>
      )}
      <section className={cn(CARD, "space-y-4")}>
        <h2 className="text-lg font-semibold">{t("about")}</h2>
        <SectionTiles sections={sections} onPick={onSection} />
        <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-4"><Button variant="outline" onClick={onTable}><Table2 aria-hidden="true" className="h-4 w-4" />{t("ownTable")}</Button><span className="text-sm text-muted-foreground">{t("ownTableHint")}</span></div>
      </section>
      <section className={CARD} data-testid="saved-reports">
        <h2 className="text-lg font-semibold">{t("saved")}</h2>
        {saved?.length === 0 && <p className="pt-2 text-sm text-muted-foreground">{t("savedNone")}</p>}
        <ul className="divide-y divide-border/60">{(saved ?? []).map((report) => (
          <li key={report.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0"><p className="break-words font-semibold">{report.name}</p><p className={cn("text-sm", report.mailing === "needs_saving" || report.scheduleProblem ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>{mailing(report)}</p></div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={!report.config} onClick={() => onOpen(report)}>{t("openReport")}</Button>
              <Button variant="outline" size="sm" aria-label={words("deleteReport", { name: report.name })} title={words("deleteReport", { name: report.name })} onClick={() => setDeleting(report)}><Trash2 aria-hidden="true" className="h-4 w-4" /></Button>
            </div>
          </li>
        ))}</ul>
      </section>
      <ConfirmDialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null) }} onConfirm={async () => { if (deleting) await onDelete(deleting); setDeleting(null) }} title={deleting ? words("deleteReport", { name: deleting.name }) : ""} description={words("deleteReportNote")} />
    </div>
  )
}
