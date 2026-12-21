"use client"

/**
 * «Kabinetim», step 3b — the sections that open under «Tabelim», «Əməkdaşlar», «Təsdiq gözləyənlər» and «Komandam bu
 * gün», and «Komandanın təqvimi» under «Məzuniyyət». Each reads its own route (src/lib/mtm/kabinet/team.ts, lead.ts)
 * and says a refusal in words. The mock: docs/module-plans/mockups/employee-portal-card-sima.html.
 */
import { useMemo, useState, type CSSProperties } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ChevronLeft, ChevronRight, Phone, Search } from "lucide-react"
import { formatDate, formatTime } from "@/lib/format-date"
import {
  foldText, hoursText, initials, kabinetCall, namesIn,
  type KabinetApproval, type KabinetColleague, type KabinetMonth, type KabinetMonthDay, type KabinetTeamLeave, type KabinetTeamPerson, type KabinetTeamToday,
} from "@/components/kabinet/kabinet-api"
import { dayText, useLoad, Waiting } from "@/components/kabinet/kabinet-sections"
import { useRefusal } from "@/components/kabinet/use-refusal"

const WORKED_KINDS = new Set(["WORKED", "OPEN", "MISSING_FINISH"])
const minutesText = (seconds: number) => Math.max(1, Math.round(seconds / 60))
const monthName = (month: string, locale: string) => formatDate(`${month}-15T12:00:00.000Z`, locale, { month: "long", year: "numeric", timeZone: "UTC" })

// ── Tabelim ────────────────────────────────────────────────────────────────────────────────────────────────

/** Monday first, as the company's timesheet is read. */
function calendarCells(days: readonly KabinetMonthDay[]): Array<KabinetMonthDay | null> {
  if (!days.length) return []
  const first = new Date(`${days[0]!.date}T12:00:00.000Z`).getUTCDay()
  return [...Array.from({ length: (first + 6) % 7 }, () => null), ...days]
}

function weekdayNames(locale: string): string[] {
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, index) => formatDate(`2024-01-0${index + 1}T12:00:00.000Z`, locale, { weekday: "short", timeZone: "UTC" }))
}

function DayCell({ day, today, picked, onPick }: { day: KabinetMonthDay; today: string; picked: boolean; onPick: () => void }) {
  const t = useTranslations("kabinet"), locale = useLocale()
  const worked = WORKED_KINDS.has(day.kind) && day.startedAt
  const chip = !worked && day.dayKind && !["UPCOMING", "WEEKEND"].includes(day.kind) ? day.dayKind : null
  const name = namesIn(day.dayKind?.names, locale)
  return (
    <button type="button" className="kb-day" data-kind={day.kind} data-today={day.date === today || undefined} aria-pressed={picked} onClick={onPick}
      title={name ?? undefined} aria-label={`${dayText(day.date, locale)}${name ? ` · ${name}` : ""}`} data-testid={`kabinet-day-${day.date}`}>
      <span className="kb-day-n">{Number(day.date.slice(8))}</span>
      {worked ? <span className="kb-day-h">{hoursText(day.workedSeconds ?? 0)}</span>
        : chip ? <span className="kb-day-code" style={{ "--kb-code": chip.color } as CSSProperties}>{chip.code}</span> : null}
      {day.lateSeconds > 0 && <span className="kb-day-late" aria-label={t("tabel.late")} />}
    </button>
  )
}

function DayDetails({ day, timezone, onAskFix }: { day: KabinetMonthDay; timezone: string; onAskFix: () => void }) {
  const t = useTranslations("kabinet"), locale = useLocale()
  const time = (iso: string | null) => iso ? formatTime(iso, locale, { hour: "2-digit", minute: "2-digit", timeZone: timezone }) : "—"
  const worked = WORKED_KINDS.has(day.kind) && day.startedAt
  const name = namesIn(day.dayKind?.names, locale)
  return (
    <div className="kb-card kb-day-detail" data-testid="kabinet-day-detail">
      <h4 className="kb-h">{dayText(day.date, locale)}</h4>
      <p className="kb-day-kind">{day.dayKind && <span className="kb-day-code" style={{ "--kb-code": day.dayKind.color } as CSSProperties}>{day.dayKind.code}</span>}
        <b>{name ?? t(`tabel.kinds.${day.kind}` as never)}</b>{day.calendarName ? <span className="kb-quiet"> · {day.calendarName}</span> : null}</p>
      {worked ? <dl className="kb-facts kb-facts-tight">
        <div><dt>{t("clock.came")}</dt><dd>{time(day.startedAt)}</dd></div>
        <div><dt>{t("clock.left")}</dt><dd>{day.completedAt ? time(day.completedAt) : t("clock.stillAtWork")}</dd></div>
        <div data-strong="true"><dt>{t("clock.worked")}</dt><dd>{hoursText(day.workedSeconds ?? 0)}</dd></div>
        {day.expectedSeconds > 0 && <div><dt>{t("tabel.planned")}</dt><dd>{hoursText(day.expectedSeconds)}</dd></div>}
      </dl> : null}
      {day.lateSeconds > 0 && <p className="kb-note" data-tone="amber">{t("tabel.lateBy", { minutes: minutesText(day.lateSeconds) })}</p>}
      {day.earlyLeaveSeconds > 0 && <p className="kb-note" data-tone="amber">{t("tabel.earlyBy", { minutes: minutesText(day.earlyLeaveSeconds) })}</p>}
      {day.corrected && <p className="kb-note">{t("tabel.corrected")}</p>}
      {day.kind === "MISSING_FINISH" && <p className="kb-note" data-tone="amber">{t("tabel.missingFinish")}</p>}
      {(worked || day.kind === "ABSENT" || day.kind === "MISSING_FINISH") && <button type="button" className="kb-link" onClick={onAskFix}>{t("tabel.askFix")}</button>}
    </div>
  )
}

export function TabelSection({ onAskFix }: { onAskFix: () => void }) {
  const t = useTranslations("kabinet"), locale = useLocale()
  const [month, setMonth] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [load] = useLoad<KabinetMonth>(month ? `/month?month=${month}` : "/month")
  const weekdays = useMemo(() => weekdayNames(locale), [locale])
  return (
    <Waiting load={load}>{(view) => {
      const index = view.months.indexOf(view.month)
      const shown = view.days.find((day) => day.date === picked) ?? view.days.find((day) => day.date === view.today) ?? null
      const go = (next: string | undefined) => { if (next) { setMonth(next); setPicked(null) } }
      const totals = view.totals
      return (
        <div className="kb-tabel" data-testid="kabinet-tabel">
          <div className="kb-month-bar">
            <button type="button" className="mw-btn kb-icon-btn" disabled={index >= view.months.length - 1} onClick={() => go(view.months[index + 1])} aria-label={t("tabel.previous")}><ChevronLeft aria-hidden="true" /></button>
            <select className="kb-input kb-month-pick" aria-label={t("tabel.month")} value={view.month} onChange={(event) => go(event.target.value)} data-testid="kabinet-tabel-month">
              {view.months.map((item) => <option key={item} value={item}>{monthName(item, locale)}</option>)}
            </select>
            <button type="button" className="mw-btn kb-icon-btn" disabled={index <= 0} onClick={() => go(view.months[index - 1])} aria-label={t("tabel.next")}><ChevronRight aria-hidden="true" /></button>
            {view.closed && <span className="kb-badge" data-tone="green">{t("tabel.closed")}</span>}
          </div>
          <dl className="kb-facts" data-testid="kabinet-tabel-totals">
            <div data-strong="true"><dt>{t("tabel.worked")}</dt><dd>{t("tabel.workedValue", { days: totals.workedDays, hours: hoursText(totals.workedSeconds) })}</dd></div>
            <div><dt>{t("tabel.lateCount")}</dt><dd>{totals.lateCount ? t("tabel.lateValue", { count: totals.lateCount, minutes: minutesText(totals.lateSeconds) }) : t("tabel.none")}</dd></div>
            <div><dt>{t("tabel.absent")}</dt><dd>{totals.absentCount ? t("leave.days", { count: totals.absentCount }) : t("tabel.none")}</dd></div>
            <div><dt>{t("tabel.leave")}</dt><dd>{t("tabel.leaveValue", { leave: totals.leaveDays, sick: totals.sickDays })}</dd></div>
          </dl>
          <div className="kb-split kb-split-tabel">
            <div className="kb-cal" role="group" aria-label={monthName(view.month, locale)}>
              {weekdays.map((name) => <span key={name} className="kb-cal-head">{name}</span>)}
              {calendarCells(view.days).map((day, position) => day
                ? <DayCell key={day.date} day={day} today={view.today} picked={shown?.date === day.date} onPick={() => setPicked(day.date)} />
                : <span key={`gap-${position}`} aria-hidden="true" />)}
            </div>
            {shown ? <DayDetails day={shown} timezone={view.timezone} onAskFix={onAskFix} /> : <p className="kb-note">{t("tabel.pick")}</p>}
          </div>
          <p className="kb-note">{t("tabel.howCounted")}</p>
        </div>
      )
    }}</Waiting>
  )
}

// ── Əməkdaşlar ─────────────────────────────────────────────────────────────────────────────────────────────

const NO_DEPARTMENT = "\u0000"

/** What a phone dials: the number at the front of what HR wrote — «+994 12 555 10 10, daxili 105» dials the line, not the extension glued on. */
export function dialOf(workPhone: string): string | null {
  const number = /^\s*\+?[\d\s().-]+/.exec(workPhone)?.[0].replace(/[^\d+]/g, "") ?? ""
  return number.replace(/\D/g, "").length >= 3 ? number : null
}

export function ColleaguesSection() {
  const t = useTranslations("kabinet"), locale = useLocale()
  const [load] = useLoad<{ today: string; people: KabinetColleague[]; capped: boolean }>("/colleagues")
  const [query, setQuery] = useState("")
  const [department, setDepartment] = useState("")
  return (
    <Waiting load={load}>{({ people, capped }) => {
      const departments = [...new Set(people.map((person) => person.department ?? NO_DEPARTMENT))].sort((a, b) => a === NO_DEPARTMENT ? 1 : b === NO_DEPARTMENT ? -1 : a.localeCompare(b, locale))
      const words = foldText(query.trim())
      const shown = people.filter((person) => (!department || (person.department ?? NO_DEPARTMENT) === department)
        && (!words || foldText(`${person.name} ${person.position ?? ""} ${person.department ?? ""} ${person.team ?? ""} ${person.workPhone ?? ""}`).includes(words)))
      const groups = departments.map((name) => ({ name, people: shown.filter((person) => (person.department ?? NO_DEPARTMENT) === name) })).filter((group) => group.people.length)
      return (
        <div className="kb-people" data-testid="kabinet-colleagues">
          <div className="kb-filter-bar">
            <label className="kb-search"><Search aria-hidden="true" />
              <input type="search" className="kb-input" placeholder={t("colleagues.search")} aria-label={t("colleagues.search")} value={query} onChange={(event) => setQuery(event.target.value)} data-testid="kabinet-colleagues-search" /></label>
            {departments.length > 1 && <select className="kb-input kb-filter-pick" aria-label={t("colleagues.department")} value={department} onChange={(event) => setDepartment(event.target.value)}>
              <option value="">{t("colleagues.allDepartments")}</option>
              {departments.map((name) => <option key={name} value={name}>{name === NO_DEPARTMENT ? t("colleagues.noDepartment") : name}</option>)}
            </select>}
          </div>
          {groups.length === 0 ? <p className="kb-empty">{t("nothingFound")}</p> : groups.map((group) => (
            <section key={group.name}>
              <h4 className="kb-h">{group.name === NO_DEPARTMENT ? t("colleagues.noDepartment") : group.name} <span className="kb-quiet">· {t("colleagues.count", { count: group.people.length })}</span></h4>
              <ul className="kb-list kb-grid-list">{group.people.map((person) => (
                <li key={person.id} className="kb-row kb-person" data-me={person.me || undefined}>
                  <span className="kb-avatar" aria-hidden="true">{initials(person.name)}</span>
                  <div className="kb-row-main">
                    <b>{person.name}{person.me && <span className="kb-quiet"> · {t("colleagues.you")}</span>}</b>
                    <small>{[person.position, person.team].filter(Boolean).join(" · ") || "—"}</small>
                    {person.onLeaveUntil && <small><span className="kb-badge" data-tone="amber">{t("colleagues.onLeave", { date: formatDate(`${person.onLeaveUntil}T12:00:00.000Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" }) })}</span></small>}
                  </div>
                  {person.workPhone ? (dialOf(person.workPhone)
                    ? <a className="kb-phone" href={`tel:${dialOf(person.workPhone)}`}><Phone aria-hidden="true" />{person.workPhone}</a>
                    : <span className="kb-phone"><Phone aria-hidden="true" />{person.workPhone}</span>)
                    : <span className="kb-quiet kb-phone-none">{t("colleagues.noPhone")}</span>}
                </li>
              ))}</ul>
            </section>
          ))}
          <p className="kb-note">{capped ? t("colleagues.capped") : t("colleagues.phoneNote")}</p>
        </div>
      )
    }}</Waiting>
  )
}

// ── Komandanın təqvimi ─────────────────────────────────────────────────────────────────────────────────────

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

export function TeamLeaveCalendar() {
  const t = useTranslations("kabinet"), locale = useLocale()
  const [load] = useLoad<KabinetTeamLeave>("/team-leave")
  const short = (key: string) => formatDate(`${key}T12:00:00.000Z`, locale, { day: "numeric", month: "short", timeZone: "UTC" })
  return (
    <section className="kb-team-leave" data-testid="kabinet-team-leave">
      <h4 className="kb-h">{t("teamLeave.title")}</h4>
      <Waiting load={load}>{(view) => {
        const span = daysBetween(view.today, view.to) + 1
        const who = view.unit.kind === "company" ? t("teamLeave.company") : t("teamLeave.unit", { name: view.unit.name ?? "—" })
        return <>
          <p className="kb-note kb-note-top">{t("teamLeave.lead", { who, until: dayText(view.to, locale) })}</p>
          {view.spans.length === 0 ? <p className="kb-empty">{t("teamLeave.none")}</p> : <>
            <div className="kb-track-scale" aria-hidden="true"><span>{short(view.today)}</span><span>{short(view.to)}</span></div>
            <ul className="kb-list">{view.spans.map((item) => {
              const start = Math.max(0, daysBetween(view.today, item.from)), end = Math.min(span, daysBetween(view.today, item.to) + 1)
              const now = item.from <= view.today
              return (
                <li key={item.id} className="kb-row kb-leave-row" data-me={item.me || undefined}>
                  <div className="kb-row-main">
                    <b>{item.name}{item.me && <span className="kb-quiet"> · {t("colleagues.you")}</span>}</b>
                    <small>{item.from === item.to ? dayText(item.from, locale) : `${dayText(item.from, locale)} – ${dayText(item.to, locale)}`} · {t("leave.days", { count: item.days })}</small>
                  </div>
                  <div className="kb-track" role="img" aria-label={`${short(item.from)} – ${short(item.to)}`}>
                    <span className="kb-track-bar" data-now={now || undefined} style={{ left: `${(start / span) * 100}%`, width: `${Math.max(2, ((end - start) / span) * 100)}%` }} />
                  </div>
                  {now && <span className="kb-badge" data-tone="amber">{t("teamLeave.now")}</span>}
                </li>
              )
            })}</ul>
          </>}
          <p className="kb-note">{t("teamLeave.onlyLeave")}</p>
        </>
      }}</Waiting>
    </section>
  )
}

// ── Rəhbərlər üçün: Təsdiq gözləyənlər ─────────────────────────────────────────────────────────────────────

function ApprovalRow({ item, onDone }: { item: KabinetApproval; onDone: (text: string) => void }) {
  const t = useTranslations("kabinet"), locale = useLocale(), refusal = useRefusal()
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const name = item.kind === "TIME_CORRECTION" ? t("ask.kinds.TIME_CORRECTION") : namesIn(item.names, locale) ?? item.kind
  const span = item.startDate === item.endDate ? dayText(item.startDate, locale) : `${dayText(item.startDate, locale)} – ${dayText(item.endDate, locale)}`
  const hours = item.unit === "HOURS" && item.startTime && item.endTime ? ` · ${t("ask.hours", { from: item.startTime, to: item.endTime })}` : ""
  const decide = async (decision: "APPROVED" | "REJECTED") => {
    setBusy(true); setProblem(null)
    try {
      const result = await kabinetCall<{ status: string; passedToHr: boolean }>(`/team/approvals/${item.id}`, { method: "POST",
        body: { decision, version: item.version, note: decision === "REJECTED" ? note.trim() : null } })
      onDone(result.passedToHr ? t("approvals.passedToHr", { name: item.employeeName }) : decision === "APPROVED" ? t("approvals.approved", { name: item.employeeName }) : t("approvals.rejected", { name: item.employeeName }))
    } catch (error) { setProblem(refusal(error)) } finally { setBusy(false) }
  }
  return (
    <li className="kb-row kb-approval" data-testid={`kabinet-approval-${item.id}`}>
      <div className="kb-row-main">
        <b>{item.employeeName}{item.teamName ? <span className="kb-quiet"> · {item.teamName}</span> : null}</b>
        <small><b className="kb-kind">{name}</b> · {span}{hours}</small>
        <small>{item.reason}</small>
        {item.attachments > 0 && <small>{t("approvals.attachments", { count: item.attachments })}</small>}
        {item.passesToHr && <small className="kb-quiet">{t("approvals.twoStep")}</small>}
        {rejecting && <label className="kb-field"><span className="kb-label">{t("approvals.why")}</span>
          <input className="kb-input" value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} autoFocus data-testid={`kabinet-reject-note-${item.id}`} /></label>}
        {problem && <p className="kb-error" role="alert">{problem}</p>}
      </div>
      <div className="kb-row-side kb-actions">
        {rejecting ? <>
          <button type="button" className="mw-btn" disabled={busy} onClick={() => { setRejecting(false); setNote("") }}>{t("approvals.cancel")}</button>
          <button type="button" className="mw-btn kb-danger" disabled={busy || note.trim().length < 3} onClick={() => void decide("REJECTED")} data-testid={`kabinet-reject-send-${item.id}`}>{t("approvals.reject")}</button>
        </> : <>
          <button type="button" className="mw-btn" disabled={busy} onClick={() => setRejecting(true)} data-testid={`kabinet-reject-${item.id}`}>{t("approvals.reject")}</button>
          <button type="button" className="mw-btn mw-btn-main" disabled={busy} onClick={() => void decide("APPROVED")} data-testid={`kabinet-approve-${item.id}`}>{busy ? t("approvals.saving") : t("approvals.approve")}</button>
        </>}
      </div>
    </li>
  )
}

export function ApprovalsSection({ onChanged }: { onChanged: () => void }) {
  const t = useTranslations("kabinet")
  const [version, setVersion] = useState(0)
  const [said, setSaid] = useState<string | null>(null)
  const [load] = useLoad<{ items: KabinetApproval[]; more: boolean }>("/team/approvals", version)
  return (
    <div data-testid="kabinet-approvals">
      {said && <p className="kb-ok" role="status">{said}</p>}
      <Waiting load={load}>{({ items, more }) => items.length === 0 ? <p className="kb-empty">{t("approvals.none")}</p> : <>
        <ul className="kb-list">{items.map((item) => <ApprovalRow key={item.id} item={item} onDone={(text) => { setSaid(text); setVersion((value) => value + 1); onChanged() }} />)}</ul>
        {more && <p className="kb-note">{t("approvals.more")}</p>}
      </>}</Waiting>
    </div>
  )
}

// ── Rəhbərlər üçün: Komandam bu gün ────────────────────────────────────────────────────────────────────────

const STATUS_TONE: Record<KabinetTeamPerson["status"], string> = { working: "green", paused: "amber", left: "grey", absent: "red", notYet: "grey", away: "blue", check: "amber" }

export function TeamTodaySection() {
  const t = useTranslations("kabinet"), locale = useLocale()
  const [load] = useLoad<KabinetTeamToday>("/team/today")
  const [filter, setFilter] = useState<"all" | "late" | "absent" | "notYet" | "away">("all")
  return (
    <Waiting load={load}>{(view) => {
      const time = (iso: string | null) => iso ? formatTime(iso, locale, { hour: "2-digit", minute: "2-digit", timeZone: view.timezone }) : ""
      const chips = [
        { id: "all" as const, text: t("team.arrived", { arrived: view.arrived, expected: view.expected }) },
        { id: "late" as const, text: t("team.late", { count: view.late }) },
        { id: "absent" as const, text: t("team.absent", { count: view.absent }) },
        { id: "notYet" as const, text: t("team.notYet", { count: view.notYet }) },
        { id: "away" as const, text: t("team.away", { count: view.away }) },
      ]
      const shown = view.people.filter((person) => filter === "all" || (filter === "late" ? person.late : person.status === filter))
      return (
        <div data-testid="kabinet-team-today">
          <div className="kb-chips" role="group" aria-label={t("team.filter")}>
            {chips.map((chip) => <button key={chip.id} type="button" className="kb-chip" aria-pressed={filter === chip.id} onClick={() => setFilter(chip.id)}>{chip.text}</button>)}
          </div>
          {view.people.length === 0 ? <p className="kb-empty">{t("team.nobody")}</p> : shown.length === 0 ? <p className="kb-empty">{t("nothingFound")}</p>
            : <ul className="kb-list kb-grid-list">{shown.map((person) => (
              <li key={person.id} className="kb-row kb-person">
                <span className="kb-avatar" aria-hidden="true">{initials(person.name)}</span>
                <div className="kb-row-main">
                  <b>{person.name}</b>
                  <small>{[person.position, person.department ?? person.team].filter(Boolean).join(" · ") || "—"}</small>
                  {person.late && <small data-tone="amber">{t("team.lateBy", { minutes: minutesText(person.lateSeconds) })}</small>}
                </div>
                <span className="kb-badge" data-tone={STATUS_TONE[person.status]}>
                  {person.status === "away" ? namesIn(person.away, locale) ?? t("team.status.away") : t(`team.status.${person.status}`, { time: time(person.since) })}
                </span>
              </li>
            ))}</ul>}
          <p className="kb-note">{t("team.howCounted")}</p>
        </div>
      )
    }}</Waiting>
  )
}
