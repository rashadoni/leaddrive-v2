"use client"

/** How the workshop did in a period: on time or not, planned against actual time, the planned profit. */
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { BarChart3, Download, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Chip, StatusChip, useWorkshopText, workshopRequest } from "@/components/manufacturing/workshop"
import type { ProductionReport } from "@/lib/manufacturing/reports"
import { checkPermission, type Role } from "@/lib/permissions"
import { cn } from "@/lib/utils"

export default function ProductionReportsPage() {
  const t = useTranslations("manufacturing.reports")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  const locale = useLocale()
  const role = (useSession().data?.user as { role?: string } | undefined)?.role ?? ""
  const [period, setPeriod] = useState<{ from: string; to: string } | null>(null)
  const [report, setReport] = useState<ProductionReport | null>(null)
  const [failed, setFailed] = useState(false)
  const reads = useRef(0)

  const query = period ? `?from=${period.from}&to=${period.to}` : ""
  useEffect(() => {
    const read = ++reads.current
    workshopRequest<ProductionReport>(`/reports${query}`).then((data) => {
      if (read !== reads.current) return
      setReport(data)
      setFailed(false)
    }).catch(() => { if (read === reads.current) setFailed(true) })
  }, [query])
  const shown = period ?? report?.period
  const change = (patch: Partial<{ from: string; to: string }>) => {
    if (!shown) return
    const next = { ...shown, ...patch }
    if (next.from && next.to && next.from <= next.to) setPeriod(next)
  }

  return (
    <div className="mx-auto w-full max-w-[1280px] flex-1 space-y-5 p-4 pb-16 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <BarChart3 className="mt-1 h-7 w-7 shrink-0 text-orange-600" aria-hidden />
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">{t("title")} <HelpButton slug="manufacturing-reports" variant="label" /></h1>
            <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
        </div>
        {shown && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1"><Label htmlFor="report-from" className="text-[13px]">{t("from")}</Label><Input id="report-from" type="date" className="h-9 w-40" value={shown.from} max={shown.to} onChange={(event) => change({ from: event.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="report-to" className="text-[13px]">{t("to")}</Label><Input id="report-to" type="date" className="h-9 w-40" value={shown.to} min={shown.from} onChange={(event) => change({ to: event.target.value })} /></div>
            {checkPermission(role as Role, "manufacturing", "export") && <Button asChild variant="outline"><a href={`/api/v1/manufacturing/reports/export?from=${shown.from}&to=${shown.to}&lang=${locale}`}><Download />{t("excel")}</a></Button>}
          </div>
        )}
      </div>

      {!report ? (
        failed ? <p className="rounded-xl border border-dashed p-10 text-center text-sm">{tc("loadFailed")}</p> : <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : report.orders.length === 0 ? (
        <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <>
          {report.capped && <p className="rounded-lg bg-muted px-4 py-3 text-sm">{t("capped")}</p>}
          <dl className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 min-[68.75rem]:grid-cols-4">
            <Figure label={t("orders")} value={say.amount(report.totals.orders)} />
            <Figure label={t("onTime")} value={report.totals.judged > 0 ? `${Math.round((report.totals.onTime / report.totals.judged) * 100)} %` : "—"} hint={report.totals.judged > 0 ? t("onTimeOf", { count: report.totals.onTime, judged: report.totals.judged }) : undefined} />
            <Figure label={t("lateNow")} value={say.amount(report.totals.lateNow)} bad={report.totals.lateNow > 0} />
            {report.money && (report.money.length === 0
              ? <Figure label={t("profit")} value="—" />
              : <Figure label={t("profit")} value={report.money.map((row) => say.money(row.profit, row.currency)).join(" · ")} hint={t("profitOf", { count: report.money.reduce((sum, row) => sum + row.orders, 0) })} />)}
          </dl>

          <section className="rounded-xl border bg-card">
            <h2 className="px-4 pt-4 text-[17px] font-bold">{t("stages")}</h2>
            <p className="px-4 pb-3 text-[13px] text-muted-foreground">{report.stages.length > 0 ? t("stagesHint") : t("stagesEmpty")}</p>
            {report.stages.length > 0 && (
              <table className="w-full text-sm">
                <thead><tr className="border-t text-muted-foreground"><th className="px-2 py-2 sm:px-4 text-left font-medium">{t("stage")}</th><th className="px-2 py-2 sm:px-4 text-right font-medium">{t("count")}</th><th className="px-2 py-2 sm:px-4 text-right font-medium">{t("plan")}</th><th className="px-2 py-2 sm:px-4 text-right font-medium">{t("fact")}</th></tr></thead>
                <tbody>
                  {report.stages.map((stage) => (
                    <tr key={stage.name} className="border-t"><th scope="row" className="px-2 py-2.5 sm:px-4 text-left font-semibold">{stage.name}</th><td className="px-2 py-2.5 sm:px-4 text-right tabular-nums">{stage.count}</td><td className="px-2 py-2.5 sm:px-4 text-right tabular-nums">{say.time(stage.planned)}</td><td className={cn("px-2 py-2.5 sm:px-4 text-right font-semibold tabular-nums", stage.actual > stage.planned && stage.planned > 0 && "text-amber-800 dark:text-amber-300")}>{say.time(stage.actual)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {report.orders.map((order) => (
              <li key={order.id}>
                <Link href={`/manufacturing/orders/${order.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-sm hover:bg-muted/40 lg:grid-cols-[minmax(0,1fr)_150px_130px_190px_150px]">
                  <span className="min-w-0"><b>{order.name}, {say.pieces(order.quantity, order.unit)}</b><span className="block text-[13px] text-muted-foreground">{[order.number, order.customerName].filter(Boolean).join(" · ")}</span></span>
                  <span className="text-right lg:text-left"><StatusChip status={order.status} /></span>
                  <span className="text-[13px] tabular-nums text-muted-foreground lg:text-sm">{t("due")}: {say.shortDay(order.dueDate)}{order.late > 0 && <Chip tint="bad" className="mt-1">{tc("late", { count: order.late })}</Chip>}</span>
                  <span className="text-right text-[13px] tabular-nums text-muted-foreground lg:text-left">{t("plan")} {say.time(order.plannedMinutes)}{order.actualMinutes > 0 && <span className="block">{t("fact")} {say.time(order.actualMinutes)}</span>}</span>
                  {report.money && <span className="col-span-2 text-right font-semibold tabular-nums lg:col-span-1">{order.profit !== null ? say.money(order.profit, order.currency) : ""}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function Figure({ label, value, hint, bad }: { label: string; value: string; hint?: string; bad?: boolean }) {
  return (
    <div className="bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 text-2xl font-bold tabular-nums tracking-tight", bad && "text-red-700 dark:text-red-300")}>{value}</dd>
      {hint && <dd className="text-[13px] text-muted-foreground">{hint}</dd>}
    </div>
  )
}
