"use client"

/**
 * What every report shares (ERP card 019, rule B-801): the period, «Организация», «Сформировать», «Показать настройки»,
 * «Печать» and the file; under them the sheet, or the words of the program that the report is not formed yet.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { FileSpreadsheet, Loader2, Play, Printer, SlidersHorizontal } from "lucide-react"
import { toast } from "sonner"
import { printHtml } from "@/components/erp/chart-print"
import { SettingsPage } from "@/components/erp/settings-page"
import { Button } from "@/components/ui/button"
import { BOOK_PAGES } from "@/lib/erp/documents"
import { cellText, headings, isNegative, sheetHtml, type Sheet, type SheetRow } from "@/lib/erp/report-sheet"
import { cn } from "@/lib/utils"

/** A long sheet is drawn by parts; the print and the file always hold all of it. */
export const ROWS_AT_ONCE = 200

export function ReportFrame<R extends SheetRow>({ title, back, period, settings, sheet, stale, busy, failed, onForm, fileHref, above, actions, looks, ready = true, figure }: {
  title: ReactNode
  back: { href: string; label: string }
  /** «Период» or «На дату», and «Организация». */
  period: ReactNode
  /** The choice behind «Показать настройки»; none — the button is not there. */
  settings?: ReactNode
  /** null — not formed yet. */
  sheet: (Omit<Sheet, "rows"> & { rows: R[] }) | null
  /** Something was changed after the report was formed: what is on the screen is of the earlier choice. */
  stale: boolean
  busy: boolean
  failed: string
  onForm: () => void
  /** The address of the file of the report on the screen. */
  fileHref: string | null
  above?: ReactNode
  /** Beside the buttons: «Выбрать настройки…», «Сохранить настройки…». */
  actions?: ReactNode
  /** «Просто / Таблица» of a page with two looks. */
  looks?: ReactNode
  /** Something the report cannot do without is not chosen yet. */
  ready?: boolean
  figure?: (row: R, text: string) => ReactNode
}) {
  const t = useTranslations("erpReports")
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(ROWS_AT_ONCE)
  const print = () => {
    if (sheet && !printHtml(sheet.title, sheetHtml(sheet))) toast.error(t("printBlocked"))
  }
  return (
    <SettingsPage title={title} back={back} actions={looks}>
      <form className="space-y-4 rounded-xl border bg-card p-4 md:p-5" onSubmit={(event) => { event.preventDefault(); setShown(ROWS_AT_ONCE); onForm() }} data-testid="report-head">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">{period}</div>
        {open && settings && <div className="flex flex-wrap items-end gap-x-5 gap-y-3 rounded-lg border bg-muted/30 p-3" id="report-settings" data-testid="report-settings">{settings}</div>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || !ready} data-testid="report-form">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />} {t("form")}
          </Button>
          {settings && (
            <Button type="button" variant="outline" aria-expanded={open} aria-controls="report-settings" onClick={() => setOpen((before) => !before)} data-testid="report-settings-open">
              <SlidersHorizontal className="size-4" aria-hidden /> {t(open ? "hideSettings" : "showSettings")}
            </Button>
          )}
          {actions}
          <Button type="button" variant="outline" disabled={!sheet} onClick={print} data-testid="report-print"><Printer className="size-4" aria-hidden /> {t("print")}</Button>
          {sheet && fileHref ? (
            <Button asChild variant="outline"><a href={fileHref} data-testid="report-file"><FileSpreadsheet className="size-4" aria-hidden /> {t("file")}</a></Button>
          ) : <Button type="button" variant="outline" disabled data-testid="report-file"><FileSpreadsheet className="size-4" aria-hidden /> {t("file")}</Button>}
        </div>
      </form>
      {above}
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert" data-testid="report-failed">{failed}</p>}
      {sheet && stale && <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="report-stale">{t("stale")}</p>}
      {!sheet ? (
        <p className="rounded-xl border border-dashed px-6 py-14 text-center text-sm text-muted-foreground" data-testid="report-not-formed">{busy ? t("forming") : t("notFormed")}</p>
      ) : (
        <ReportSheet sheet={sheet} busy={busy} shown={shown} onMore={() => setShown(shown + ROWS_AT_ONCE)} figure={figure} />
      )}
    </SettingsPage>
  )
}

/**
 * The sheet itself: its title, the lines under it, the headings in one floor or two, the rows by parts. `figure` — a figure
 * that can be asked what it is made of (rule D-7.8) is drawn by the report it stands in.
 */
export function ReportSheet<R extends SheetRow>({ sheet, busy, shown, onMore, figure }: {
  sheet: Omit<Sheet, "rows"> & { rows: R[] }; busy: boolean; shown: number; onMore: () => void; figure?: (row: R, text: string) => ReactNode
}) {
  const t = useTranslations("erpReports")
  const deep = sheet.rows.some((row) => row.level === 0)
  const over = sheet.columns.some((column) => column.over)
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 md:p-5" data-testid="report-sheet" aria-busy={busy}>
      <div>
        <h2 className="text-base font-semibold" data-testid="report-title">{sheet.title}</h2>
        {sheet.lines.map((line) => <p key={line} className="text-sm text-muted-foreground">{line}</p>)}
      </div>
      <div className="relative overflow-x-auto rounded-lg border">
        <table className="w-full text-sm" data-testid="report-table">
          <thead className="bg-muted/40 text-left text-xs font-semibold text-muted-foreground">
            {over && <tr data-testid="report-headings">{headings(sheet.columns).map((one, index) => <th key={index} colSpan={one.span} className={cn("px-3 pt-2.5", one.span > 1 && "border-l text-center")}>{one.label}</th>)}</tr>}
            <tr className="border-b">
              {sheet.columns.map((column) => <th key={column.key} className={cn("px-3 py-2.5", column.right && "text-right")} data-column={column.key}>{column.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.length === 0 && <tr><td colSpan={sheet.columns.length} className="px-3 py-8 text-center text-muted-foreground" data-testid="report-empty">{t("empty")}</td></tr>}
            {sheet.rows.slice(0, shown).map((row) => (
              <tr key={row.key} data-row={row.key} data-level={row.level} data-late={row.late ? "" : undefined}
                className={cn("border-b align-top last:border-b-0", (row.level === 0 || row.total) && "bg-muted/30 font-semibold", !figure && row.level === 2 && "text-muted-foreground")}>
                {row.cells.map((cell, index) => (
                  <td key={sheet.columns[index].key} data-cell={sheet.columns[index].key} style={index === 0 && deep && row.level ? { paddingLeft: `${0.75 + Math.min(row.level, 6)}rem` } : undefined}
                    className={cn(
                      "whitespace-pre-line px-3 py-2", sheet.columns[index].right && "whitespace-nowrap text-right tabular-nums", isNegative(cell) && "font-medium text-destructive",
                      row.late && sheet.columns[index].key === "due" && "font-medium text-destructive",
                    )}>
                    {typeof cell !== "string" && "document" in cell
                      ? <Link href={`${BOOK_PAGES[cell.document.kind]}/${cell.document.id}`} className="hover:underline">{cell.text}</Link>
                      : figure && typeof cell !== "string" ? figure(row, cellText(cell)) : cellText(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheet.rows.length > shown && (
        <div className="text-center">
          <Button type="button" variant="outline" size="sm" onClick={onMore} data-testid="report-more">{t("more", { shown, all: sheet.rows.length })}</Button>
        </div>
      )}
    </section>
  )
}

/** A day of the head of a report. */
export function ReportDay({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (day: string) => void }) {
  return (
    <label htmlFor={id} className="inline-flex items-center gap-2 text-sm font-medium">
      {label}
      <input id={id} type="date" value={value} onChange={(event) => onChange(event.target.value)} data-testid={id}
        className="h-9 rounded-lg border border-input bg-card px-3 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20" />
    </label>
  )
}
