"use client"

/**
 * Personnel → «Analitika» (owner 2026-12-27, mock-up docs/mockups/people-analytics — «Давай, строй»): one sentence, six
 * figures, and under them the chart of the pressed one with the people it is made of. What is counted and for whom —
 * lib/mtm/people-analytics and its store; nothing is counted here.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { Face, Notice, useDay } from "@/components/mtm/attendance-document-parts"
import { getCurrencySymbol } from "@/lib/constants"
import { createDateFormatter } from "@/lib/format-date"
import type { PeopleAnalytics, UnitCount } from "@/lib/mtm/people-analytics"
import { HOME_PERIODS, isHomePeriod, type HomePeriod } from "@/lib/reports/home/period"
import { cn } from "@/lib/utils"

const VIEWS = ["people", "moves", "late", "absent", "leave", "pay"] as const
type View = (typeof VIEWS)[number]
const PICTURES: Record<View, string> = { people: "kabinet/team", moves: "documents/hire", late: "kabinet/clock", absent: "documents/waiting", leave: "kabinet/leave", pay: "kabinet/pay" }
const CARD = "rounded-3xl border border-border bg-card"
const SHOWN = 6
type Row = { id: string; name: string; note: ReactNode; value?: ReactNode; key?: string }

function useWords() {
  const t = useTranslations("peopleAnalytics"), locale = useLocale(), when = useDay()
  const number = (value: number) => String(Math.round(value)).replace(/\B(?=(\d{3})+$)/g, locale === "en" ? "," : "\u00a0")
  const short = createDateFormatter(locale, { timeZone: "UTC", month: "short" }), at = (month: string) => new Date(`${month}-01T00:00:00Z`)
  const share10 = (value: number) => Math.abs(value).toFixed(1).replace(".", locale === "en" ? "." : ",")
  return { t, number, share10, unit: (name: string | null) => name ?? t("noUnit"), monthShort: (month: string) => short.format(at(month)), month: (month: string) => when.month(month), day: (day: string) => when.plain(day) }
}

/** Columns that stand on one line; a value above each, the whole of it under the pointer. */
function Columns({ rows, quiet }: { rows: Array<{ key: string; label: string; value: number; text: string; hint: string }>; quiet?: boolean }) {
  const most = Math.max(...rows.map((row) => row.value), 1)
  return <ul className="m-0 mt-5 flex list-none items-end gap-1.5 p-0 @[34rem]:gap-3">
    {rows.map((row) => <li key={row.key} className="min-w-0 flex-1 text-center">
      <Hint text={row.hint}><span tabIndex={0} aria-label={row.hint} className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex h-44 flex-col items-center justify-end" aria-hidden="true">
          <b className={cn("mb-1 whitespace-nowrap tabular-nums", quiet ? "text-xs @[34rem]:text-sm" : "text-sm")}>{row.text}</b>
          <span className="block w-full max-w-10 rounded-t bg-primary transition-opacity hover:opacity-80" style={{ height: `${Math.max(row.value > 0 ? 2 : 0, (row.value / most) * 82)}%` }} />
        </span>
        <span className="block border-t border-border pt-1.5 text-xs text-muted-foreground" aria-hidden="true">{row.label}</span>
      </span></Hint>
    </li>)}
  </ul>
}

function UnitBars({ units, picked, text, name, onPick }: { units: UnitCount[]; picked?: string | null; text: (value: number) => string; name: (unit: string | null) => string; onPick?: (unit: string | null) => void }) {
  const most = Math.max(...units.map((row) => row.count), 1)
  return <ul className="m-0 mt-3 list-none space-y-1 p-0">{units.map((row) => {
    const inside = <><span className="min-w-0 break-words text-left">{name(row.unit)}</span><span className="block h-4 min-w-0.5 rounded-r bg-primary" style={{ width: `${(row.count / most) * 100}%` }} /><b className="whitespace-nowrap text-right tabular-nums">{text(row.count)}</b></>
    const line = "grid min-h-11 w-full grid-cols-[minmax(5rem,28%)_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-2"
    return <li key={row.unit ?? "—"}>{onPick
      ? <button type="button" aria-pressed={picked === row.unit} onClick={() => onPick(row.unit)} className={cn(line, "hover:bg-muted aria-pressed:bg-muted aria-pressed:ring-2 aria-pressed:ring-primary")}>{inside}</button>
      : <div className={line}>{inside}</div>}</li>
  })}</ul>
}

/** The line of the headcount. Its scale does not begin at zero, so the lowest and the highest month carry their number. */
function PeopleLine({ page }: { page: PeopleAnalytics }) {
  const { t, monthShort, month } = useWords()
  const counts = page.months.map((row) => row.count), low = Math.min(...counts), high = Math.max(...counts), spread = Math.max(high - low, 4)
  const x = (index: number) => ((index + 0.5) / counts.length) * 100, y = (count: number) => 84 - ((count - low) / spread) * 62
  return <div className="mt-5">
    <div className="relative h-48">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full text-primary" aria-hidden="true"><polyline points={counts.map((count, index) => `${x(index)},${y(count)}`).join(" ")} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" /></svg>
      {page.months.map((row, index) => {
        const said = `${month(row.month)}: ${t("persons", { count: row.count })}. ${t("cameLeft", { came: row.joined, left: row.left })}`
        const named = index === counts.length - 1 || index === counts.indexOf(low) || index === counts.indexOf(high)
        return <Hint key={row.month} text={said}><span tabIndex={0} aria-label={said} className="absolute inset-y-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring" style={{ left: `${(index / counts.length) * 100}%`, width: `${100 / counts.length}%` }}>
          <span className="absolute left-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-primary" style={{ top: `${y(row.count)}%` }} />
          {named ? <b className="absolute left-1/2 -translate-x-1/2 -translate-y-8 text-sm tabular-nums" style={{ top: `${y(row.count)}%` }}>{row.count}</b> : null}
        </span></Hint>
      })}
    </div>
    <div className="flex border-t border-border pt-1.5 text-center text-xs text-muted-foreground" aria-hidden="true">{page.months.map((row, index) => <span key={row.month} className={cn("min-w-0 flex-1 whitespace-nowrap", index % 2 === 0 && "invisible @[34rem]:visible")}>{monthShort(row.month)}</span>)}</div>
  </div>
}

/** Who came above the line, who left under it. */
function Moves({ page }: { page: PeopleAnalytics }) {
  const { t, monthShort, month } = useWords(), most = Math.max(...page.months.flatMap((row) => [row.joined, row.left]), 1)
  return <><div className="mt-5 flex gap-1 @[34rem]:gap-2">{page.months.map((row, index) => {
    const said = `${month(row.month)}: ${t("cameLeft", { came: row.joined, left: row.left })}`
    return <Hint key={row.month} text={said}><div tabIndex={0} aria-label={said} className="min-w-0 flex-1 rounded-md text-center outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex h-28 flex-col items-center justify-end" aria-hidden="true">{row.joined ? <><b className="text-sm tabular-nums">{row.joined}</b><span className="block w-full max-w-7 rounded-t bg-blue-600" style={{ height: `${(row.joined / most) * 76}%` }} /></> : null}</div>
      <div className="flex h-24 flex-col items-center border-t border-foreground/40 pt-px" aria-hidden="true">{row.left ? <><span className="block w-full max-w-7 rounded-b bg-primary" style={{ height: `${(row.left / most) * 74}%` }} /><b className="text-sm tabular-nums">{row.left}</b></> : null}</div>
      <span className={cn("block whitespace-nowrap text-xs text-muted-foreground", index % 2 === 0 && "invisible @[34rem]:visible")} aria-hidden="true">{monthShort(row.month)}</span>
    </div></Hint>
  })}</div>
  <Legend rows={[["bg-blue-600", t("came")], ["bg-primary", t("gone")]]} /></>
}
const Legend = ({ rows }: { rows: Array<[string, string]> }) => <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">{rows.map(([tone, name]) => <span key={name} className="flex items-center gap-2"><span className={cn("h-3 w-3 rounded-sm", tone)} />{name}</span>)}</div>

function LeaveBars({ leave }: { leave: NonNullable<PeopleAnalytics["leave"]> }) {
  const { t, day, unit } = useWords(), start = Date.parse(leave.range.from), days = Math.round((Date.parse(leave.range.to) - start) / 86_400_000) + 1
  const place = (value: string) => Math.min(days, Math.max(0, Math.round((Date.parse(value) - start) / 86_400_000)))
  return <><div className="mt-5 grid grid-cols-[minmax(5.5rem,26%)_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
    <span /><span className="flex justify-between text-xs text-muted-foreground"><span>{day(leave.range.from)}</span><span>{day(leave.range.to)}</span></span>
    {leave.bars.map((bar) => {
      const from = place(bar.from), to = place(bar.to) + (bar.to > leave.range.to ? 0 : 1), said = `${bar.name}, ${unit(bar.unit)}: ${day(bar.from)} – ${day(bar.to)}`, hot = leave.clash?.unit === bar.unit
      return [<span key={`${bar.id}${bar.from}n`} className="min-w-0 break-words text-sm leading-tight">{bar.name}</span>,
        <Hint key={`${bar.id}${bar.from}`} text={said}><span tabIndex={0} aria-label={said} className="relative block h-7 rounded-lg bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className={cn("absolute inset-y-1 rounded-md", hot ? "bg-primary" : "bg-blue-600")} style={{ left: `${(from / days) * 100}%`, width: `${(Math.max(1, to - from) / days) * 100}%` }} /></span></Hint>]
    })}
  </div>
  {leave.clash ? <><Legend rows={leave.bars.some((bar) => bar.unit !== leave.clash!.unit) ? [["bg-primary", leave.clash.unit], ["bg-blue-600", t("otherUnits")]] : [["bg-primary", leave.clash.unit]]} />
    <div className="mt-4"><Notice tone="warn" testId="leave-clash">{t("clash", { unit: leave.clash.unit, people: leave.clash.people, of: leave.clash.of, from: day(leave.clash.from), to: day(leave.clash.to) })}</Notice></div></> : null}</>
}

function People({ title, rows, cards, empty }: { title: string; rows: Row[]; cards: boolean; empty: string }) {
  const { t } = useWords(), [all, setAll] = useState(false)
  return <section className={cn(CARD, "min-w-0 p-5")} data-testid="people-behind">
    <h2 className="text-lg font-bold leading-snug">{title}</h2>
    {rows.length ? <ul className="m-0 mt-3 list-none space-y-2 p-0">{(all ? rows : rows.slice(0, SHOWN)).map((row) => {
      const inside = <><Face name={row.name} className="h-10 w-10" /><span className="min-w-0 flex-1"><b className="block break-words leading-snug">{row.name}</b><span className="block break-words text-sm text-muted-foreground">{row.note}</span></span>{row.value ? <b className="whitespace-nowrap text-sm tabular-nums">{row.value}</b> : null}</>
      const line = "flex min-h-14 items-center gap-3 rounded-xl bg-muted/60 px-3 py-2"
      return <li key={row.key ?? row.id}>{cards ? <Link href={`/mtm/attendance/people/${encodeURIComponent(row.id)}`} prefetch={false} className={cn(line, "hover:bg-muted")}>{inside}</Link> : <div className={line}>{inside}</div>}</li>
    })}</ul> : <p className="mt-3 text-muted-foreground">{empty}</p>}
    {rows.length > SHOWN ? <Button type="button" variant="outline" className="mt-3 min-h-11 w-full rounded-full" onClick={() => setAll(!all)}>{all ? t("less") : t("more", { count: rows.length })}</Button> : null}
  </section>
}

export function MtmAttendanceAnalyticsPage() {
  const words = useWords(), { t, number, share10, unit, month, monthShort, day } = words, why = useTranslations("personnelExit.reasons"), when = useDay()
  const [period, setPeriod] = useState<HomePeriod>("month"), [page, setPage] = useState<PeopleAnalytics | null>(null), [state, setState] = useState<"loading" | "ready" | "failed">("loading")
  const [view, setView] = useState<View>("late"), [picked, setPicked] = useState<string | null | undefined>(undefined), [question, setQuestion] = useState<string | null>(null), [ready, setReady] = useState(false)
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search), wanted = asked.get("period"), show = asked.get("show")
    if (isHomePeriod(wanted)) setPeriod(wanted)
    if (VIEWS.includes(show as View)) setView(show as View)
    setReady(true)
  }, [])
  const load = useCallback(async (signal: { gone: boolean }) => {
    setState("loading")
    const answer = await askJson(`/api/v1/mtm/attendance/analytics?period=${period}`)
    if (signal.gone) return
    if (answer.ok) { setPage(answer.data as PeopleAnalytics); setState("ready") } else setState("failed")
  }, [period])
  useEffect(() => {
    if (!ready) return
    const signal = { gone: false }
    void load(signal)
    return () => { signal.gone = true }
  }, [load, ready])
  const keep = (next: { period?: HomePeriod; show?: View }) => window.history.replaceState(null, "", `?${new URLSearchParams({ period: next.period ?? period, show: next.show ?? view })}`)
  const open = (next: View) => { setView(next); setPicked(undefined); keep({ show: next }) }

  const head = <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
    <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{t("title")}</h1>
    <div role="group" aria-label={t("period.label")} className="flex max-w-full rounded-full bg-muted p-1">{HOME_PERIODS.map((value) => <button key={value} type="button" aria-pressed={period === value} onClick={() => { setPeriod(value); setPicked(undefined); keep({ period: value }) }}
      className="min-h-10 rounded-full px-3 text-sm font-semibold text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm @[40rem]:px-5">{t(`period.${value}`)}</button>)}</div>
  </header>
  if (!page) return <div className="@container space-y-5" data-testid="people-analytics">{head}{state === "failed" ? <Notice tone="error">{t("failed")} <button type="button" className="font-semibold underline" onClick={() => void load({ gone: false })}>{t("retry")}</button></Notice> : <p role="status" className="text-muted-foreground">{t("loading")}</p>}</div>

  const { marks, leave, pay } = page, sum = (value: number) => `${number(value)}\u00a0${getCurrencySymbol(pay?.currency ?? "")}`, times = (count: number) => t("times", { count })
  const change = (now: number, before: number | null) => before === null ? { text: t("noBefore"), tone: "text-muted-foreground" }
    : { text: before > 0 && now !== before ? t("beforePercent", { before, percent: `${now > before ? "+" : "−"}${Math.abs(Math.round(((now - before) / before) * 100))}` }) : t("before", { before }), tone: now < before ? "text-emerald-700 dark:text-emerald-400" : now > before ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground" }
  const lastPay = pay?.months.at(-1), priorPay = pay?.months.at(-2), grown = lastPay && priorPay && priorPay.gross > 0 ? ((lastPay.gross - priorPay.gross) / priorPay.gross) * 100 : null
  const moved = (came: number, gone: number) => `${came ? `+${came}` : "0"} / ${gone ? `−${gone}` : "0"}`
  const grew = page.staff.length - page.yearAgo
  const tiles: Array<{ view: View; value: string; note: string; tone?: string }> = [
    { view: "people", value: number(page.staff.length), note: grew ? t("yearChange", { change: `${grew > 0 ? "+" : "−"}${Math.abs(grew)}` }) : t("yearSame") },
    { view: "moves", value: moved(page.joined.now, page.left.now), note: t("before", { before: moved(page.joined.before, page.left.before) }) },
    ...(marks ? [{ view: "late" as const, value: number(marks.late.now), note: change(marks.late.now, marks.late.before).text, tone: change(marks.late.now, marks.late.before).tone },
      { view: "absent" as const, value: number(marks.absent.now), note: change(marks.absent.now, marks.absent.before).text, tone: change(marks.absent.now, marks.absent.before).tone }] : []),
    ...(leave ? [{ view: "leave" as const, value: number(leave.people), note: leave.clash ? t("clashShort", { unit: leave.clash.unit, people: leave.clash.people }) : t("noClash"), tone: leave.clash ? "text-amber-700 dark:text-amber-400" : undefined }] : []),
    ...(pay ? [{ view: "pay" as const, value: lastPay ? sum(lastPay.gross) : "—", note: lastPay ? `${month(lastPay.month)}${grown === null ? "" : `, ${grown > 0 ? "+" : grown < 0 ? "−" : ""}${share10(grown)}%`}` : t("payNone") }] : []),
  ]
  const shown = tiles.some((tile) => tile.view === view) ? view : "people"
  const topLate = marks?.late.units[0], lateMoved = marks && marks.late.before !== null && marks.late.now !== marks.late.before ? (marks.late.now < marks.late.before ? "less" : "more") : null
  const share = topLate?.unit && marks!.late.units.length > 1 && marks!.late.now >= 5 ? Math.round((topLate.count / marks!.late.now) * 100) : 0
  const pick = (name: string | null) => setPicked(picked === name ? undefined : name), of = <T extends { unit: string | null }>(rows: T[]) => (picked === undefined ? rows : rows.filter((row) => row.unit === picked))
  const section = ({ title, hint, children }: { title: string; hint: string; children: ReactNode }) => <section className={cn(CARD, "min-w-0 p-5 @[60rem]:p-6")} data-testid={`chart-${shown}`}><h2 className="text-balance text-xl font-bold leading-snug">{title}</h2><p className="mt-0.5 text-muted-foreground">{hint}</p>{children}</section>
  const heading = "mt-6 font-bold"

  const chart = (): [ReactNode, ReactNode] => {
    if (shown === "moves") return [section({ title: t("movesTitle", { came: page.months.reduce((all, row) => all + row.joined, 0), left: page.months.reduce((all, row) => all + row.left, 0) }), hint: t("lastYear"), children: <Moves page={page} /> }),
      <div key="who" className="min-w-0 space-y-4"><People title={t("whoLeft")} cards={page.manages} empty={t("nobodyLeft")} rows={page.left.people.map((one) => ({ id: one.id, key: `${one.id}${one.on}`, name: one.name, note: one.reason && why.has(`${one.reason}.name`) ? why(`${one.reason}.name`) : unit(one.unit), value: day(one.on) }))} />
        <People title={t("whoCame")} cards={page.manages} empty={t("nobodyCame")} rows={page.joined.people.map((one) => ({ id: one.id, key: `${one.id}${one.on}`, name: one.name, note: unit(one.unit), value: day(one.on) }))} /></div>]
    if (shown === "late" && marks) return [section({ title: marks.late.now === 0 ? t("lateNone") : share ? t("lateShare", { percent: share, unit: topLate!.unit! }) : t("lateTitle", { count: marks.late.now }), hint: marks.late.now ? t("pressUnit") : t("lateNoneHint"), children: marks.late.now ? <>
      <UnitBars units={marks.late.units} picked={picked} onPick={pick} text={number} name={unit} /><h3 className={heading}>{t("weekday")}</h3>
      <Columns rows={marks.late.weekdays.map((value, index) => ({ key: String(index), label: t(`days.${index}`), value, text: String(value), hint: `${t(`days.${index}`)}: ${times(value)}` })).filter((row, index) => index < 5 || row.value > 0)} /></> : null }),
      <People key={String(picked)} title={picked === undefined ? t("whoLate") : t("whoLateIn", { unit: unit(picked) })} cards={page.manages} empty={t("nobody")} rows={of(marks.late.people).map((one) => ({ id: one.id, name: one.name, note: unit(one.unit), value: times(one.count) }))} />]
    if (shown === "absent" && marks) return [section({ title: marks.absent.now ? t("absentTitle", { count: marks.absent.now }) : t("absentNone"), hint: t("absentHint"), children: <Columns rows={marks.absent.months.map((row) => ({ key: row.month, label: monthShort(row.month), value: row.days, text: String(row.days), hint: `${month(row.month)}: ${t("daysCount", { count: row.days })}` }))} /> }),
      <People key="absent" title={t("whoAbsent")} cards={page.manages} empty={t("nobody")} rows={marks.absent.people.map((one) => ({ id: one.id, name: one.name, note: unit(one.unit), value: t("daysCount", { count: one.count }) }))} />]
    if (shown === "leave" && leave) return [section({ title: leave.clash ? t("clashTitle", { unit: leave.clash.unit, people: leave.clash.people }) : leave.people ? t("leaveTitle", { count: leave.people }) : t("leaveNone"), hint: t("leaveHint"), children: leave.bars.length ? <LeaveBars leave={leave} /> : null }),
      <People key="saved" title={t("whoSaved")} cards={page.manages} empty={t("nobodySaved")} rows={leave.saved.map((one) => ({ id: one.id, name: one.name, note: unit(one.unit), value: t("daysCount", { count: Math.floor(one.days) }) }))} />]
    if (shown === "pay" && pay) return [section({ title: t("payTitle"), hint: t("payHint"), children: lastPay ? <><Columns quiet rows={pay.months.slice(period === "year" ? -12 : -6).map((row) => ({ key: row.month, label: monthShort(row.month), value: row.gross, text: number(row.gross), hint: `${month(row.month)}: ${sum(row.gross)}, ${t("persons", { count: row.people })}` }))} />
      <h3 className={heading}>{t("payUnits", { month: month(lastPay.month) })}</h3><UnitBars units={lastPay.units.map((row) => ({ unit: row.unit, count: row.gross }))} text={sum} name={unit} />{pay.other ? <p className="mt-3 text-sm text-muted-foreground">{t("payOther", { currency: pay.currency })}</p> : null}</> : <p className="mt-4">{t("payNoneHint")} <Link href="/mtm/attendance/payroll" className="font-semibold underline">{t("payOpen")}</Link></p> }),
      <section key="pay" className={cn(CARD, "min-w-0 space-y-3 p-5")}><h2 className="text-lg font-bold leading-snug">{t("payChanged")}</h2>{lastPay && priorPay ? <ul className="m-0 list-none space-y-2 p-0">{(["joined", "left", "raised"] as const).filter((key) => lastPay[key] > 0).map((key) => <li key={key} className="rounded-xl bg-muted/60 px-3.5 py-2.5">{t(`payChange.${key}`, { count: lastPay[key] })}</li>)}{lastPay.joined + lastPay.left + lastPay.raised === 0 ? <li>{t("payChange.none")}</li> : null}</ul> : <p className="text-muted-foreground">{t("payChange.first")}</p>}<p className="text-sm text-muted-foreground">{t("payWho")}</p></section>]
    return [section({ title: grew ? t("peopleTitle", { from: page.yearAgo, to: page.staff.length }) : t("peopleSame", { count: page.staff.length }), hint: t("peopleHint"), children: <><PeopleLine page={page} />{page.noHireDate ? <p className="mt-3 text-sm text-muted-foreground">{t("noHireDate", { count: page.noHireDate })}</p> : null}
      <h3 className={heading}>{t("byUnits")}</h3><UnitBars units={[...page.staff.reduce((all, one) => all.set(one.unit, (all.get(one.unit) ?? 0) + 1), new Map<string | null, number>())].map(([name, count]) => ({ unit: name, count })).sort((a, b) => b.count - a.count)} picked={picked} onPick={pick} text={number} name={unit} /></> }),
      picked === undefined ? <People key="new" title={t("lastCame")} cards={page.manages} empty={t("nobodyCame")} rows={page.joined.people.map((one) => ({ id: one.id, key: `${one.id}${one.on}`, name: one.name, note: unit(one.unit), value: day(one.on) }))} />
        : <People key={String(picked)} title={unit(picked)} cards={page.manages} empty={t("nobody")} rows={of(page.staff).map((one) => ({ id: one.id, name: one.name, note: t("works") }))} />]
  }
  const [figure, people] = chart()
  const often = marks?.late.people.filter((one) => one.count > 3) ?? [], own = page.left.people.filter((one) => one.reason === "own").length
  const questions: Array<[string, string]> = [
    ...(marks ? [["often", often.length ? often.map((one) => `${one.name} (${one.count})`).join(", ") : t("nobody")] as [string, string]] : []),
    ...(page.probation ? [["probation", page.probation.length ? page.probation.map((one) => `${one.name} (${when.plain(one.on)})`).join(", ") : t("nobody")] as [string, string]] : []),
    ...(page.manages ? [["own", t("answers.own", { own, all: page.left.people.length })] as [string, string]] : []),
  ]
  const answer = questions.find(([key]) => key === question)

  return <div className={cn("@container space-y-4", state === "loading" && "opacity-60")} data-testid="people-analytics" aria-busy={state === "loading"}>
    {head}
    {state === "failed" ? <Notice tone="error">{t("failed")} <button type="button" className="font-semibold underline" onClick={() => void load({ gone: false })}>{t("retry")}</button></Notice> : null}
    <section className={cn(CARD, "p-5 @[60rem]:p-6")} data-testid="people-headline"><p className="max-w-[60ch] text-pretty text-lg font-medium leading-snug @[40rem]:text-xl"><b>{t(`headline.${page.joined.now + page.left.now ? "moved" : "still"}`, { period: t(`during.${period}`), came: page.joined.now, left: page.left.now })}</b>{marks && lateMoved ? ` ${t(`headline.${lateMoved}`)}` : ""}{share >= 50 ? ` ${t("headline.share", { percent: share, unit: topLate!.unit! })}` : ""}</p>
      <p className="mt-1 text-sm text-muted-foreground">{t("facts")}{marks ? "" : ` ${t("noMarks")}`}</p></section>
    <div className="grid grid-cols-2 gap-2.5 @[48rem]:grid-cols-3 @[48rem]:gap-3">{tiles.map((tile) => <button key={tile.view} type="button" data-tile={tile.view} aria-pressed={shown === tile.view} onClick={() => open(tile.view)}
      className={cn(CARD, "grid min-w-0 content-start gap-x-3.5 gap-y-0.5 p-3.5 text-left hover:bg-muted/50 aria-pressed:border-primary aria-pressed:ring-2 aria-pressed:ring-primary/30 @[48rem]:grid-cols-[2.75rem_minmax(0,1fr)] @[48rem]:p-4")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/icons/${PICTURES[tile.view]}.svg`} alt="" className="h-9 w-9 @[48rem]:row-span-3 @[48rem]:h-11 @[48rem]:w-11 @[48rem]:self-center" />
      <span className="text-sm font-semibold leading-snug">{t(`tiles.${tile.view}`)}</span><b className="break-words text-2xl font-extrabold leading-tight tracking-tight tabular-nums">{tile.value}</b><span className={cn("text-sm leading-snug", tile.tone ?? "text-muted-foreground")}>{tile.note}</span></button>)}</div>
    <div className="grid items-start gap-4 @[56rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">{figure}{people}</div>
    {questions.length ? <section className={cn(CARD, "p-5 @[60rem]:p-6")} data-testid="people-questions"><h2 className="text-lg font-bold">{t("questionsTitle")}</h2>
      <div className="mt-3 flex flex-wrap gap-2">{questions.map(([key]) => <button key={key} type="button" aria-pressed={question === key} onClick={() => setQuestion(question === key ? null : key)} className="min-h-11 rounded-full border border-border px-4 py-2 text-left text-sm font-medium leading-snug hover:bg-muted aria-pressed:border-foreground">{t(`questions.${key}`)}</button>)}</div>
      {answer ? <p role="status" className="mt-3 rounded-xl bg-muted/60 px-4 py-3">{answer[1]}</p> : null}</section> : null}
    <p className="text-sm"><Link href="/mtm/attendance/reports" className="font-semibold underline">{t("reports")}</Link></p>
  </div>
}
