"use client"

import { useMemo, useState, type CSSProperties } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { MtmWord } from "@/components/mtm/button-word"
import { Hint } from "@/components/hint"
import { addDateKeyDays } from "@/lib/mtm/mobile-week"
import { LEAVE_SPAN_TONES, type LeaveOverview, type LeavePerson, type LeaveSpan } from "@/lib/mtm/leave-contract"
import { LEAVE_TONE_COLOR, leaveDay, leaveFigureClass, leaveKindName, leaveMonth, leaveNumber, leaveRange, leaveStripes } from "./leave-format"

const WEEKEND = "bg-zinc-100 dark:bg-zinc-800/60", HOLIDAY = "bg-[color-mix(in_srgb,#f59e0b_22%,hsl(var(--card)))]"
/** Above this many people the calendar opens on those who are away; the rest are one click away. */
const FULL_ROSTER = 60
const capital = (text: string, locale: string) => text ? text[0]!.toLocaleUpperCase(locale) + text.slice(1) : text
const count = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** Where two or more people of a department are away on the same day: [first day, last day, most at once]. */
export function leaveOverlaps(spans: readonly Pick<LeaveSpan, "agentId" | "from" | "to">[], from: string, to: string): Array<{ from: string; to: string; people: number }> {
  const result: Array<{ from: string; to: string; people: number }> = []
  for (let date = from; date <= to; date = addDateKeyDays(date, 1)) {
    const people = new Set(spans.filter(span => span.from <= date && span.to >= date).map(span => span.agentId)).size
    const last = result.at(-1)
    if (people < 2) continue
    if (last && last.to === addDateKeyDays(date, -1)) { last.to = date; last.people = Math.max(last.people, people) }
    else result.push({ from: date, to: date, people })
  }
  return result
}

/** The team's leave: people in rows, days across; approved bars are solid, waiting ones striped. */
export function LeaveCalendar({ data, months, narrow, busy, onMove, onMonths }: { data: LeaveOverview; months: 1 | 3; narrow: boolean; busy: boolean; onMove: (step: number) => void; onMonths: (months: 1 | 3) => void }) {
  const t = useTranslations("personnelLeave"), locale = useLocale(), router = useRouter()
  const [department, setDepartment] = useState(""), [everyone, setEveryone] = useState(false)
  const { from, to, today } = data, total = count(from, to) + 1
  const left = (date: string) => `${count(from, date) / total * 100}%`, width = (start: string, end: string) => `${(count(start, end) + 1) / total * 100}%`
  const groups = useMemo(() => {
    const byUnit = new Map<string, { id: string; name: string | null; people: LeavePerson[] }>()
    for (const person of data.people) {
      const id = person.departmentId ?? ""
      const group = byUnit.get(id) ?? { id, name: person.departmentName, people: [] }
      group.people.push(person); byUnit.set(id, group)
    }
    return [...byUnit.values()].sort((a, b) => Number(!a.name) - Number(!b.name) || (a.name ?? "").localeCompare(b.name ?? "", locale))
  }, [data.people, locale])
  const spansOf = useMemo(() => {
    const map = new Map<string, LeaveSpan[]>()
    for (const span of data.spans) map.set(span.agentId, [...map.get(span.agentId) ?? [], span])
    return map
  }, [data.spans])
  const compact = !everyone && (narrow || data.people.length > FULL_ROSTER)
  const shown = groups.filter(group => !department || group.id === department).map(group => ({ ...group, rows: compact ? group.people.filter(person => spansOf.has(person.id)) : group.people })).filter(group => group.rows.length)
  const hidden = groups.filter(group => !department || group.id === department).reduce((sum, group) => sum + group.people.length, 0) - shown.reduce((sum, group) => sum + group.rows.length, 0)
  const dates = Array.from({ length: total }, (_, index) => addDateKeyDays(from, index))
  const holidays = new Set(data.holidays)
  const backdrop = <>{dates.map(date => holidays.has(date) ? <i key={date} aria-hidden="true" className={`absolute inset-y-0 ${HOLIDAY}`} style={{ left: left(date), width: width(date, date) }} />
    : data.weekendDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) ? <i key={date} aria-hidden="true" className={`absolute inset-y-0 ${WEEKEND}`} style={{ left: left(date), width: width(date, date) }} /> : null)}
    {dates.filter(date => date.endsWith("-01") && date !== from).map(date => <i key={`m${date}`} aria-hidden="true" className="absolute inset-y-0 border-l border-border" style={{ left: left(date) }} />)}
    {today >= from && today <= to ? <i aria-hidden="true" className="absolute inset-y-0 z-[3] border-l-2 border-orange-600" style={{ left: `calc(${left(today)} + ${width(today, today)} / 2)` }} /> : null}</>
  const title = months === 1 ? capital(leaveMonth(from, locale), locale) : `${capital(leaveMonth(from, locale, from.slice(0, 4) !== to.slice(0, 4)), locale)} – ${leaveMonth(to, locale)}`
  // «13 gün» needs a wider bar on a phone.
  const tight = narrow ? 0.07 : 0
  const row = "grid grid-cols-[minmax(0,1fr)] border-b border-border/60 sm:grid-cols-[clamp(170px,22%,240px)_minmax(0,1fr)]"
  const nameCell = "flex min-h-8 min-w-0 items-center gap-2 px-4 pt-2 sm:min-h-11 sm:py-1.5 sm:pl-5 sm:pr-3"
  return <section aria-label={t("calendarTitle")} aria-busy={busy} className="overflow-hidden rounded-2xl border bg-card" data-testid="leave-calendar">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3 sm:px-5">
      <Button type="button" variant="ghost" size="sm" className="min-h-10 gap-1.5 max-sm:px-2" aria-label={t("previousMonth")} onClick={() => onMove(-1)}><ChevronLeft className="h-4 w-4" aria-hidden="true" /><MtmWord word="previous" /></Button>
      <h2 className="min-w-0 flex-1 text-center text-base font-semibold sm:min-w-52 sm:flex-none">{title}</h2>
      <Button type="button" variant="ghost" size="sm" className="min-h-10 gap-1.5 max-sm:px-2" aria-label={t("nextMonth")} onClick={() => onMove(1)}><MtmWord word="next" /><ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
      {narrow ? null : <div role="group" aria-label={t("period")} className="flex gap-1">{([1, 3] as const).map(value => <Button key={value} type="button" size="sm" variant={months === value ? "selected" : "outline"} aria-pressed={months === value} className="min-h-10 rounded-full px-4" onClick={() => onMonths(value)}>{t(value === 1 ? "oneMonth" : "threeMonths")}</Button>)}</div>}
      {groups.length > 1 ? <select aria-label={t("department")} value={department} onChange={event => setDepartment(event.target.value)} className="min-h-10 min-w-0 flex-1 basis-full rounded-lg border bg-background px-3 text-sm sm:flex-none sm:basis-auto">
        <option value="">{t("allDepartments")}</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name ?? t("noDepartment")}</option>)}</select> : null}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground sm:basis-full">{LEAVE_SPAN_TONES.map(tone => <li key={tone} className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="h-2.5 w-5 rounded-[3px]" style={{ background: LEAVE_TONE_COLOR[tone] }} />{t(`tones.${tone}`)}</li>)}
        <li className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="h-2.5 w-5 rounded-[3px] border" style={{ borderColor: LEAVE_TONE_COLOR.leave, background: leaveStripes("leave") }} />{t("pending")}</li>
        <li className="inline-flex items-center gap-1.5"><i aria-hidden="true" className={`h-2.5 w-5 rounded-[3px] ${HOLIDAY}`} />{t("holiday")}</li></ul>
    </div>
    <div className={row}>
      <div className="hidden items-center justify-between gap-2 px-5 pr-3 text-[13px] text-muted-foreground sm:flex">{t("employee")}<span>{t("balanceColumn")}</span></div>
      <div className="relative mx-2 h-9 sm:mx-0 sm:h-11">{backdrop}{months === 3 ? <>{dates.filter(date => date.endsWith("-01")).map(date => <span key={date} className="absolute top-2.5 pl-2 text-[13px] font-semibold" style={{ left: left(date) }}>{capital(leaveMonth(date, locale, false), locale)}</span>)}
        {today >= from && today <= to ? <span className="absolute top-2.5 z-[4] ml-1 whitespace-nowrap bg-card px-1.5 text-[13px] font-bold text-orange-700 dark:text-orange-300" style={count(from, today) / total > 0.8 ? { right: `calc(100% - ${left(today)})` } : { left: `calc(${left(today)} + ${width(today, today)})` }}>{t("today", { date: leaveDay(today, locale) })}</span> : null}</>
        : dates.filter(date => !narrow || Number(date.slice(8)) % 5 === 0 || date.endsWith("-01")).map(date => <span key={date} className={`absolute top-2.5 text-center text-[13px] tabular-nums ${date === today ? "font-extrabold text-orange-700 dark:text-orange-300" : "text-muted-foreground"}`} style={{ left: left(date), width: width(date, date), overflow: "visible" }}>{Number(date.slice(8))}</span>)}</div>
    </div>
    <div className="-mb-px">{shown.map(group => { const overlaps = group.name ? leaveOverlaps(data.spans.filter(span => group.people.some(person => person.id === span.agentId)), from, to) : []; return <div key={group.id} role="group" aria-label={group.name ?? t("noDepartment")}>
      <div className={`${row} bg-muted/40`}><p className={`${nameCell} text-[13px] font-semibold text-muted-foreground max-sm:pb-1.5 sm:min-h-9`}>{group.name ?? t("noDepartment")} · {t("people", { count: group.people.length })}</p>
        <div className={`relative mx-2 h-7 sm:mx-0 sm:h-auto ${overlaps.length ? "" : "max-sm:hidden"}`}>{backdrop}{overlaps.map(overlap => {
          const wide = (count(overlap.from, overlap.to) + 1) / total > 0.06
          return <Hint key={overlap.from} text={t("overlapHint", { dates: leaveRange(overlap.from, overlap.to, locale), count: overlap.people })}><span tabIndex={0} className="absolute top-1 z-[1] h-[18px] overflow-hidden rounded-[5px] border border-amber-600 bg-card text-center text-[13px] font-bold leading-4 text-amber-700 sm:top-2 dark:text-amber-300" style={{ left: left(overlap.from), width: width(overlap.from, overlap.to) }}>{wide ? t("people", { count: overlap.people }) : overlap.people}</span></Hint>
        })}</div></div>
      {group.rows.map(person => <div key={person.id} className={row} data-testid={`leave-person-${person.id}`}>
        <p className={nameCell}><Link href={`/mtm/attendance/people/${encodeURIComponent(person.id)}`} prefetch={false} className="min-w-0 truncate text-sm font-medium hover:underline">{person.name}</Link>
          <Hint text={person.balance.remainingDays === null ? t(person.balance.state === "OPENING_MISSING" ? "requestOpeningMissing" : "requestHireMissing") : t("balanceHint")}><span tabIndex={0} className={`ml-auto shrink-0 text-sm font-bold tabular-nums ${person.balance.remainingDays === null ? "text-amber-700 dark:text-amber-300" : leaveFigureClass(person.balance.remainingDays)}`}>{person.balance.remainingDays === null ? "?" : leaveNumber(person.balance.remainingDays, locale)}</span></Hint></p>
        <div className="relative mx-2 h-10 sm:mx-0 sm:h-auto">{backdrop}{(spansOf.get(person.id) ?? []).map(span => {
          const start = span.from < from ? from : span.from, end = span.to > to ? to : span.to, share = (count(start, end) + 1) / total, name = leaveKindName(span.names, locale)
          const waiting = span.status === "PENDING", label = `${person.name}: ${name}, ${leaveRange(span.from, span.to, locale)}, ${t("days", { count: span.days, text: leaveNumber(span.days, locale) })}${waiting ? ` — ${t("pending")}` : ""}`
          const style: CSSProperties = { left: left(start), width: width(start, end), ...(waiting ? { color: LEAVE_TONE_COLOR[span.tone], border: `1.5px solid ${LEAVE_TONE_COLOR[span.tone]}`, background: leaveStripes(span.tone) } : { background: LEAVE_TONE_COLOR[span.tone], color: "#fff" }) }
          return <Hint key={span.id} text={label}><button type="button" aria-label={label} data-crm-color-role="status" data-testid={`leave-span-${span.id}`} onClick={() => router.push(`/mtm/attendance/requests?requestId=${encodeURIComponent(span.id)}`)}
            className="absolute top-1 z-[4] h-7 overflow-hidden whitespace-nowrap rounded-[7px] px-1.5 text-left text-[13px] font-bold outline-none transition-[filter] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring sm:top-2" style={style}>{waiting ? <span className="rounded bg-card px-1">{share > 0.14 + tight ? t("days", { count: span.days, text: leaveNumber(span.days, locale) }) : leaveNumber(span.days, locale)}</span> : share > 0.1 + tight ? t("days", { count: span.days, text: leaveNumber(span.days, locale) }) : leaveNumber(span.days, locale)}</button></Hint>
        })}</div></div>)}
    </div> })}</div>
    {!data.people.length ? <p className="p-5 text-sm text-muted-foreground">{t("noPeople")}</p> : null}
    {hidden > 0 || everyone ? <div className="flex flex-wrap items-center gap-x-3 px-4 py-2 text-sm text-muted-foreground sm:px-5">{hidden > 0 ? t("restAtWork", { count: hidden }) : null}<Button type="button" variant="ghost" className="min-h-10 px-2 font-semibold" onClick={() => setEveryone(value => !value)}>{t(everyone ? "showAway" : "showEveryone")}</Button></div> : null}
  </section>
}
