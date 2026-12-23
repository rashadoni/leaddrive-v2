"use client"

/**
 * «Как прошли мероприятия» — the events' report. Every number comes from
 * GET /api/v1/events/report (src/lib/events/report.ts); the screen only words it.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { eventDay, eventMoney, eventNumber } from "@/components/events/event-format"
import { REPORT_PERIODS, type EventsReport, type ReportPeriod, type ReportRow } from "@/lib/events/report"

function Tile({ label, value, note, testId }: { label: string; value: string; note: string; testId: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4" data-testid={testId}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{note}</p>
    </div>
  )
}

export function EventsReportPanel() {
  const t = useTranslations("events.report")
  const locale = useLocale()
  const [days, setDays] = useState<ReportPeriod>(365)
  const [report, setReport] = useState<EventsReport | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async (period: ReportPeriod) => {
    setFailed(false)
    try {
      const res = await fetch(`/api/v1/events/report?days=${period}`, { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setReport(json.data as EventsReport)
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => { void load(days) }, [load, days])

  const number = (value: number) => eventNumber(value, locale)
  const money = (value: number) => eventMoney(value, locale)
  const cost = (row: ReportRow) => (row.cost > 0 ? money(row.cost) : "—")
  const revenue = (row: ReportRow) => (row.revenue > 0 ? money(row.revenue) : "—")
  const outcome = (row: ReportRow) => (row.cost === 0 && row.revenue === 0 ? "—" : money(row.revenue - row.cost))
  const attended = (row: ReportRow) => (row.attended === null ? t("notMarked") : number(row.attended))

  return (
    <div className="space-y-4" data-testid="events-report">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <div role="group" aria-label={t("periodLabel")} className="flex rounded-lg border border-border bg-muted/40 p-0.5">
          {REPORT_PERIODS.map((period) => (
            <button
              key={period}
              type="button"
              aria-pressed={days === period}
              onClick={() => setDays(period)}
              className={`h-8 rounded-md px-3 text-sm font-medium ${days === period ? "bg-background shadow-sm" : "text-muted-foreground"}`}
            >
              {t(`period${period}`)}
            </button>
          ))}
        </div>
      </div>

      {!report && !failed && (
        <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>
      )}
      {failed && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-red-700 dark:text-red-300" role="alert">
          {t("loadFailed")}
          <Button size="sm" variant="outline" onClick={() => void load(days)}>{t("retry")}</Button>
        </div>
      )}

      {report && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Tile testId="report-held" label={t("tileHeld")} value={number(report.totals.held)} note={t("tileHeldNote", { count: report.upcoming.length })} />
            <Tile testId="report-signed-up" label={t("tileSignedUp")} value={number(report.totals.signedUp)} note={t("tileSignedUpNote", { count: report.totals.invited })} />
            <Tile
              testId="report-attended"
              label={t("tileAttended")}
              value={report.totals.attendancePercent === null ? "—" : number(report.totals.attended)}
              note={report.totals.attendancePercent === null
                ? t("tileAttendedNone")
                : [
                    t("tileAttendedNote", { percent: report.totals.attendancePercent }),
                    report.totals.unmarked > 0 ? t("tileAttendedUnmarked", { count: report.totals.unmarked }) : "",
                  ].filter(Boolean).join(" · ")}
            />
            <Tile
              testId="report-money"
              label={t("tileMoney")}
              value={report.totals.cost === 0 && report.totals.revenue === 0 ? "—" : money(report.totals.revenue - report.totals.cost)}
              note={report.totals.cost === 0 && report.totals.revenue === 0
                ? t("tileMoneyNone")
                : t("tileMoneyNote", { revenue: money(report.totals.revenue), cost: money(report.totals.cost) })}
            />
          </div>

          <section className="rounded-xl border border-border bg-card p-4" data-testid="report-upcoming">
            <h3 className="text-sm font-semibold">{t("upcomingTitle")}</h3>
            {report.upcoming.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t("upcomingNone")}</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {report.upcoming.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2.5 text-sm">
                    <span className="min-w-0">
                      <Link href={`/events/${row.id}`} className="font-medium hover:underline">{row.name}</Link>
                      <span className="block text-xs text-muted-foreground">{eventDay(row.startDate, locale)}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="tabular-nums">
                        {row.maxParticipants ? t("signedUpOf", { count: row.signedUp, max: row.maxParticipants }) : t("signedUp", { count: row.signedUp })}
                      </span>
                      {row.notInvited > 0 && <span className="text-xs text-amber-700 dark:text-amber-300">{t("notInvited", { count: row.notInvited })}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-border bg-card p-4" data-testid="report-held-list">
            <h3 className="text-sm font-semibold">{t("heldTitle")}</h3>
            {report.held.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t("heldNone")}</p>
            ) : (
              <>
                <table className="mt-2 hidden w-full text-sm md:table">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="py-1.5 pr-3 font-medium">{t("colEvent")}</th>
                      <th className="py-1.5 pr-3 text-right font-medium">{t("colInvited")}</th>
                      <th className="py-1.5 pr-3 text-right font-medium">{t("colSignedUp")}</th>
                      <th className="py-1.5 pr-3 text-right font-medium">{t("colAttended")}</th>
                      <th className="py-1.5 pr-3 text-right font-medium">{t("colCost")}</th>
                      <th className="py-1.5 pr-3 text-right font-medium">{t("colRevenue")}</th>
                      <th className="py-1.5 text-right font-medium">{t("colOutcome")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.held.map((row) => (
                      <tr key={row.id} className="border-t border-border">
                        <td className="py-2 pr-3">
                          <Link href={`/events/${row.id}`} className="font-medium hover:underline">{row.name}</Link>
                          <span className="block text-xs text-muted-foreground">{eventDay(row.startDate, locale)}</span>
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">{number(row.invited)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{number(row.signedUp)}</td>
                        <td className={`py-2 pr-3 text-right tabular-nums ${row.attended === null ? "text-xs text-muted-foreground" : ""}`}>{attended(row)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{cost(row)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{revenue(row)}</td>
                        <td className="py-2 text-right font-medium tabular-nums">{outcome(row)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ul className="mt-2 divide-y divide-border md:hidden">
                  {report.held.map((row) => (
                    <li key={row.id} className="py-3 text-sm">
                      <Link href={`/events/${row.id}`} className="font-medium hover:underline">{row.name}</Link>
                      <span className="block text-xs text-muted-foreground">{eventDay(row.startDate, locale)}</span>
                      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
                        {([["colInvited", number(row.invited)], ["colSignedUp", number(row.signedUp)], ["colAttended", attended(row)], ["colCost", cost(row)], ["colRevenue", revenue(row)], ["colOutcome", outcome(row)]] as const).map(([key, value]) => (
                          <div key={key} className="flex items-baseline justify-between gap-2">
                            <dt className="text-xs text-muted-foreground">{t(key)}</dt>
                            <dd className="tabular-nums">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    </li>
                  ))}
                </ul>
                {report.totals.withoutMoney > 0 && (
                  <p className="mt-3 text-xs text-muted-foreground">{t("moneyHint", { count: report.totals.withoutMoney })}</p>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  )
}
