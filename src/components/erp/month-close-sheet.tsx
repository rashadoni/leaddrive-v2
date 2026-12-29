"use client"

/** «Закрытие месяца» as the program has it (ERP card 044, rules D-5.1, D-5.2, D-5.8, D-7.16, D-7.17): the month, the organization, «Состояние», the operations in their order with the menu of each, the counts, the report. */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, FileText, Loader2, LockKeyhole, NotebookText, Play, Printer, Undo2 } from "lucide-react"
import { wearAddress } from "@/components/erp/asset-parts"
import { BAN_PAGE } from "@/components/erp/change-ban"
import { ChecksSheet } from "@/components/erp/month-checks"
import { Bar, Failed, Problems } from "@/components/erp/month-close-parts"
import { outputAddress, reportAddress, type MonthAnswer, type MonthWork } from "@/components/erp/month-close-state"
import { entriesAddress } from "@/components/erp/document-entries"
import { MonthField, useMonthName } from "@/components/erp/month-field"
import { GO } from "@/components/erp/payment-parts"
import { SettingsPage } from "@/components/erp/settings-page"
import { useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { OPERATION_STATES, type MonthOperation, type OperationState } from "@/lib/erp/month-close"
import type { MonthClose, MonthOperationRow } from "@/lib/erp/month-close-store"
import { cn } from "@/lib/utils"

const DOT: Record<OperationState, string> = { done: "bg-emerald-600", repeat: "bg-primary", failed: "bg-destructive", skipped: "bg-muted-foreground/40", none: "bg-muted-foreground/25" }
const Dot = ({ state }: { state: OperationState }) => <span className={cn("inline-block size-2.5 shrink-0 rounded-full", DOT[state])} aria-hidden />

export function MonthCloseSheet({ work, answer, month, looks }: { work: MonthWork; answer: MonthAnswer; month: MonthClose; looks: ReactNode }) {
  const t = useTranslations("erpWork.monthClose")
  const s = useTranslations("erpWork.monthClose.sheet")
  const monthName = useMonthName()
  const [open, setOpen] = useState<MonthOperation | null>(null)
  const [calculations, setCalculations] = useState(false)
  const held = work.busy || Boolean(month.run && !month.run.mine)
  return (
    <SettingsPage
      back={{ href: "/accounting", label: t("back") }}
      title={t("title")}
      actions={(
        <div className="flex flex-wrap gap-2" data-testid="month-commands">
          {answer.mayClose && <Button disabled={held || !month.toClose.includes(month.month)} onClick={work.close} data-testid="command-close">{work.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {s("close")}</Button>}
          {answer.mayClose && <Button variant="outline" disabled={held || !month.operations.some((one) => one.operation !== "repost" && one.state !== "none")} onClick={work.cancelMonth} data-testid="command-cancel"><Undo2 className="size-4" aria-hidden /> {s("cancelMonth")}</Button>}
          <Button asChild variant="outline"><a href={reportAddress(month)} target="_blank" rel="noreferrer" data-testid="command-report"><Printer className="size-4" aria-hidden /> {s("report")}</a></Button>
          <Button asChild variant="outline"><Link href={`${BAN_PAGE}?${new URLSearchParams({ [ORGANIZATION_PARAM]: month.legalEntityId })}`} data-testid="command-ban"><LockKeyhole className="size-4" aria-hidden /> {s("ban")}</Link></Button>
          <Button variant="outline" aria-expanded={calculations} onClick={() => setCalculations((before) => !before)} data-testid="command-calculations"><FileText className="size-4" aria-hidden /> {s("calculations")}</Button>
        </div>
      )}
    >
      <div className="flex justify-end">{looks}</div>
      <Failed text={work.failed} />
      {calculations && <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm leading-snug" data-testid="month-calculations">{month.operations.some((one) => one.operation === "output_cost") && <><Link href={outputAddress(month)} className={cn("font-semibold hover:underline", GO)} data-testid="calculations-output">{s("outputCalculations")}</Link><br /></>}{month.operations.some((one) => one.operation === "wear") && <><Link href={wearAddress(month.month, month.legalEntityId)} className={cn("font-semibold hover:underline", GO)} data-testid="calculations-wear">{s("operations.wear")}</Link><br /></>}{s("noCalculations")}</p>}
      <section className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="month-sheet">
        <div className="min-w-0"><Label>{s("month")}</Label><div className="mt-1.5"><MonthField value={month.month} onChange={(next) => work.choose({ month: next })} label={s("month")} testId="sheet-month" disabled={work.busy} /></div></div>
        <div className="min-w-0"><Label htmlFor="month-organization">{t("organization")}</Label><select id="month-organization" value={month.legalEntityId} disabled={work.busy} onChange={(event) => work.choose({ organization: event.target.value })} className="mt-1.5 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" data-testid="sheet-organization">{answer.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></div>
        <div className="min-w-0"><Label>{s("state")}</Label><p className="mt-1.5 flex min-h-10 items-center gap-2 font-semibold" data-testid="sheet-state" data-state={month.state}><Dot state={month.state} /> {s(`states.${month.state}`)}</p></div>
      </section>
      {month.recountFrom && <p className="rounded-xl bg-primary/10 px-4 py-3 text-sm font-semibold leading-snug" data-testid="sheet-recount">{s("recount", { month: monthName(month.recountFrom) })}</p>}
      {(work.progress || month.run) && <div className="rounded-xl border bg-card px-4 py-3 text-sm" role="status" data-testid="sheet-progress">{t("progress", { done: (work.progress ?? month.run!).done, total: (work.progress ?? month.run!).total })}{!work.busy && month.run ? ` · ${month.run.authorName}` : ""}<Bar {...(work.progress ?? month.run!)} /></div>}
      {month.checks && <ChecksSheet checks={month.checks} month={month} now={answer.now} />}
      <section className="rounded-xl border bg-card">
        <ol className="divide-y" data-testid="sheet-operations">
          {month.operations.map((one, no) => <Row key={one.operation} one={one} no={no + 1} now={answer.now} open={open === one.operation} onOpen={() => setOpen((before) => (before === one.operation ? null : one.operation))} may={answer.mayClose && !held} work={work} />)}
        </ol>
      </section>
      <p className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm" data-testid="sheet-counts">{OPERATION_STATES.map((state) => <span key={state} className="inline-flex items-center gap-1.5"><Dot state={state} /> {s(`states.${state}`)}: <b className="tabular-nums" data-testid={`count-${state}`}>{month.counts[state]}</b></span>)}</p>
      {!month.countsProfit && <p className="text-sm leading-snug text-muted-foreground" data-testid="sheet-elsewhere">{s("elsewhere")}</p>}
    </SettingsPage>
  )
}

/** One operation; pressed, it opens its menu: what is not carried out can only be carried out (rule D-5.8). */
function Row({ one, no, now, open, onOpen, may, work }: { one: MonthOperationRow; no: number; now: string; open: boolean; onOpen: () => void; may: boolean; work: MonthWork }) {
  const s = useTranslations("erpWork.monthClose.sheet")
  const { moment } = useDays(now.slice(0, 10), true)
  const posted = one.document && one.state !== "none"
  return (
    <li data-testid={`sheet-operation-${one.operation}`} data-state={one.state}>
      <button type="button" aria-expanded={open} onClick={onOpen} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="w-5 shrink-0 tabular-nums text-muted-foreground">{no}</span><Dot state={one.state} />
        <span className={cn("min-w-0 flex-1 basis-52 font-semibold leading-snug", one.state !== "none" && "underline-offset-4 hover:underline", one.state === "repeat" && GO)}>{s(`operations.${one.operation}`)}</span>
        <span className="text-sm text-muted-foreground max-sm:basis-full max-sm:pl-8">{s(`states.${one.state}`)}{one.executedAt ? ` · ${moment(one.executedAt)}${one.authorName ? ` · ${one.authorName}` : ""}` : ""}</span>
      </button>
      {open && (
        <div className="flex flex-wrap gap-2 bg-muted/40 px-4 py-3 pl-12 max-sm:pl-4" data-testid={`menu-${one.operation}`}>
          {posted && <Button asChild variant="outline" size="sm" className="bg-card"><Link href={entriesAddress(one.document!.id)} data-testid="menu-entries"><NotebookText className="size-4" aria-hidden /> {s("entries")}</Link></Button>}
          {may && <Button variant="outline" size="sm" className="bg-card" onClick={() => work.run(one.operation)} data-testid="menu-run"><Play className="size-4" aria-hidden /> {s("run")}</Button>}
          {may && posted && <Button variant="outline" size="sm" className="bg-card" onClick={() => work.cancel(one.operation)} data-testid="menu-cancel"><Undo2 className="size-4" aria-hidden /> {s("cancel")}</Button>}
          {!may && !posted && <span className="text-sm text-muted-foreground">{s("nothing")}</span>}
          {one.problems.length > 0 && <div className="basis-full"><Problems problems={one.problems} now={now} /></div>}
        </div>
      )}
    </li>
  )
}
