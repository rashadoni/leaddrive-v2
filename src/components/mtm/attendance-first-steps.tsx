"use client"

/**
 * Personnel → «Bu gün» of a company that is only beginning: five questions on one page, each with what comes of the
 * answer beside it (owner, 2026-12-27, mock `docs/mockups/staffdrive-first-steps` — «Давай, строй»).
 *
 * No step has a store of its own: the company's details go to «Настройки → Счета», the hours to the attendance rules,
 * an employee to the same route as «Əməkdaş əlavə et», the office to «Filiallar». What is done is read back from there.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { Check, MapPin, Minus, Plus, Search } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { MtmAttendanceEmployeeImport } from "@/components/mtm/attendance-employee-import"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PhoneInput } from "@/components/ui/phone-input"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import { formatDate } from "@/lib/format-date"
import { isWholePhoneNumber } from "@/lib/phone-countries"
import { TIME_APP_ORIGIN } from "@/lib/mtm/time-app-release"
import type { MtmAttendanceRule } from "@/lib/mtm/attendance-rules"
import type { AttendanceFirstStep, AttendanceMarking, AttendanceSetup } from "@/lib/mtm/attendance-setup"

const LocationPickerDialog = dynamic(() => import("@/components/mtm/location-picker-map").then(module => module.LocationPickerDialog), { ssr: false })

const API = "/api/v1/mtm/attendance"
const COMPANY = "/api/v1/settings/invoice"
const RADIUS_METERS = 150
export const FIRST_STEP_PICTURE: Record<AttendanceFirstStep, string> = {
  company: "/icons/modules/contracts.svg", hours: "/icons/kabinet/clock.svg", employees: "/icons/kabinet/team.svg",
  marking: "/icons/modules/field.svg", app: "/icons/documents/whatsapp.svg",
}
const CARD = "rounded-2xl border border-border bg-card p-5 sm:p-6"
const TILE = "flex min-h-14 flex-col justify-start rounded-xl border bg-card p-3.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
const tile = (picked: boolean) => `${TILE} ${picked ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border hover:bg-muted"}`

async function ask(url: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(url, { method, cache: "no-store", ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  return { ok: response.ok, status: response.status, body: await response.json().catch(() => null) as { data?: Record<string, unknown>; code?: string } | null }
}
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase()

type StepProps = { setup: AttendanceSetup; reload: () => Promise<void>; onDone: () => Promise<void>; onSkip: () => void }

function Question({ title, text, live, liveTitle, children }: { title: string; text: string; live: ReactNode; liveTitle: string; children: ReactNode }) {
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
    <section className={`${CARD} space-y-5`} aria-labelledby="first-step-title">
      <div><h2 id="first-step-title" className="text-balance text-xl font-semibold tracking-tight">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{text}</p></div>
      {children}
    </section>
    <section className="space-y-3 rounded-2xl bg-zinc-200/60 p-5 dark:bg-zinc-800/60" aria-label={liveTitle} data-testid="first-step-live">
      <h3 className="text-sm font-semibold text-muted-foreground">{liveTitle}</h3>{live}
    </section>
  </div>
}

function Actions({ busy, label, onNext, onSkip, disabled = false }: { busy: boolean; label?: string; onNext: () => void; onSkip: () => void; disabled?: boolean }) {
  const t = useTranslations("attendanceFirst")
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
    <Button type="button" className="min-h-12 w-full rounded-full px-6 sm:w-auto" disabled={busy || disabled} onClick={onNext} data-testid="first-step-next">{busy ? t("saving") : label ?? t("next")}</Button>
    <Button type="button" variant="ghost" className="min-h-11 rounded-full text-muted-foreground" disabled={busy} onClick={onSkip} data-testid="first-step-skip">{t("skip")}</Button>
  </div>
}

function People({ rows }: { rows: ReadonlyArray<{ name: string; note?: string; mark?: string; good?: boolean }> }) {
  return <ul className="space-y-2">{rows.map((row, index) => <li key={`${row.name}-${index}`} className="flex items-center gap-3 rounded-xl bg-card px-3 py-2.5">
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-zinc-800 text-xs font-bold text-white dark:bg-zinc-600" aria-hidden="true">{initials(row.name)}</span>
    <span className="min-w-0 flex-1"><span className="block break-words font-medium">{row.name}</span>{row.note && <span className="block text-sm text-muted-foreground">{row.note}</span>}</span>
    {row.mark && <span className={`shrink-0 text-sm font-semibold ${row.good ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}`}>{row.mark}</span>}
  </li>)}</ul>
}

// ─── 1. The company ──────────────────────────────────────────────────────────
type Company = { companyVoen: string; companyName: string; companyAddress: string; signerName: string }
const COMPANY_FIELDS = ["companyVoen", "companyName", "companyAddress", "signerName"] as const
const REFUSALS: Record<string, string> = { INVALID_VOEN: "needVoen", NOT_FOUND: "notFound", RATE_LIMITED: "busy" }
const companyOf = (data: Record<string, unknown> | undefined): Company =>
  Object.fromEntries(COMPANY_FIELDS.map(key => [key, typeof data?.[key] === "string" ? data[key] : ""])) as Company

function CompanyStep({ onDone, onSkip }: StepProps) {
  const t = useTranslations("attendanceFirst"), c = useTranslations("attendanceFirst.company"), tax = useTranslations("setupHelper.company")
  const [kept, setKept] = useState<Company | null>(null), [values, setValues] = useState<Company>(companyOf(undefined))
  const [busy, setBusy] = useState<"find" | "save" | null>(null), [typing, setTyping] = useState(false)
  const [problem, setProblem] = useState<{ at: "voen" | "name" | "save"; text: string } | null>(null)

  useEffect(() => {
    let gone = false
    void ask(COMPANY).then(answer => { if (gone || !answer.ok) return; const read = companyOf(answer.body?.data); setKept(read); setValues(read) }, () => {})
    return () => { gone = true }
  }, [])

  const set = (changes: Partial<Company>) => { setProblem(null); setValues(current => ({ ...current, ...changes })) }
  const voen = values.companyVoen.replace(/\D/g, "")
  const find = async () => {
    if (voen.length !== 10) { setProblem({ at: "voen", text: tax("needVoen") }); return }
    setBusy("find"); setProblem(null)
    try {
      const answer = await ask("/api/v1/settings/setup-helper/taxpayer", { voen }), card = answer.body?.data as { voen: string; name: string; address: string | null; director: string | null } | undefined
      if (!answer.ok || !card) { setProblem({ at: "voen", text: tax(REFUSALS[answer.body?.code ?? ""] ?? "unavailable") }); setTyping(true); return }
      set({ companyVoen: card.voen, companyName: card.name, ...(card.address ? { companyAddress: card.address } : {}), ...(card.director ? { signerName: card.director } : {}) })
      setTyping(false)
    } catch { setProblem({ at: "voen", text: tax("unavailable") }); setTyping(true) }
    finally { setBusy(null) }
  }
  const save = async () => {
    if (voen.length !== 10) { setProblem({ at: "voen", text: tax("needVoen") }); return }
    if (!values.companyName.trim()) { setTyping(true); setProblem({ at: "name", text: c("needName") }); return }
    const next = { ...values, companyVoen: voen }, changed = COMPANY_FIELDS.filter(key => next[key].trim() !== (kept?.[key] ?? "").trim())
    setBusy("save"); setProblem(null)
    try {
      if (changed.length && !(await ask(COMPANY, Object.fromEntries(changed.map(key => [key, next[key].trim()])), "PUT")).ok) { setProblem({ at: "save", text: t("failed") }); return }
      await onDone()
    } catch { setProblem({ at: "save", text: t("failed") }) }
    finally { setBusy(null) }
  }

  const known = values.companyName.trim() !== ""
  const blank = <span className="inline-block h-4 w-32 border-b-2 border-zinc-300 align-bottom dark:border-zinc-600" />
  const rows = [["companyName", "name"], ["companyAddress", "address"], ["signerName", "director"]] as const
  return <Question title={c("title")} text={c("text")} liveTitle={c("live")} live={<>
    <div className="space-y-3 rounded-md bg-white p-6 text-sm text-zinc-900 shadow-sm">
      <p>{known ? <b>{values.companyName}</b> : blank}<br />VÖEN {voen.length === 10 && known ? voen : blank}{known && values.companyAddress ? <><br />{values.companyAddress}</> : null}</p>
      <p className="text-center text-base font-bold">{c("order")}</p><p>{c("orderText")}</p>
      <p className="flex items-end justify-between gap-3 pt-3"><span>{c("director")}</span>{values.signerName.trim() ? <b>{values.signerName}</b> : blank}</p>
    </div>
    <p className="text-sm text-muted-foreground">{c(known && values.signerName.trim() ? "full" : "blank")}</p></>}>
    <div><Label htmlFor="first-voen">VÖEN</Label>
      <div className="mt-1.5 flex flex-wrap gap-2"><Input id="first-voen" inputMode="numeric" autoComplete={NO_AUTOFILL} maxLength={14} value={values.companyVoen} disabled={busy !== null}
        className={`min-h-12 min-w-0 flex-1 basis-44 text-base ${problem?.at === "voen" ? PROBLEM_FIELD : ""}`} onChange={event => set({ companyVoen: event.target.value })} onKeyDown={event => { if (event.key === "Enter") void find() }} />
        <Button type="button" variant={known ? "outline" : "default"} className="min-h-12 rounded-full px-5" disabled={busy !== null} onClick={() => void find()} data-testid="first-company-find"><Search className="mr-2 h-4 w-4" aria-hidden="true" />{c(busy === "find" ? "finding" : "find")}</Button></div>
      {problem?.at === "voen" && <FieldProblem text={problem.text} testId="first-voen-problem" />}</div>
    {typing ? <div className="grid gap-3"><p className="text-sm text-muted-foreground">{c("byHand")}</p>{rows.map(([key, label]) => <div key={key} className="space-y-1.5"><Label htmlFor={`first-${key}`}>{c(label)}</Label>
      <Input id={`first-${key}`} className={`min-h-12 ${key === "companyName" && problem?.at === "name" ? PROBLEM_FIELD : ""}`} autoComplete={NO_AUTOFILL} maxLength={key === "companyAddress" ? 500 : 200} value={values[key]} disabled={busy !== null} onChange={event => set({ [key]: event.target.value })} />
      {key === "companyName" && problem?.at === "name" && <FieldProblem text={problem.text} testId="first-name-problem" />}</div>)}</div>
      : known ? <div className="rounded-xl border border-l-4 border-border border-l-emerald-600 p-4" data-testid="first-company-card"><dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([key, label]) => <div key={key} className="contents"><dt className="text-muted-foreground">{c(label)}</dt><dd className="break-words font-medium">{values[key].trim() || "—"}</dd></div>)}</dl>
        <Button type="button" variant="link" className="mt-1 h-auto p-0" onClick={() => setTyping(true)}>{c("edit")}</Button></div> : null}
    {problem?.at === "save" && <p role="alert" className="text-sm text-destructive">{problem.text}</p>}
    {known || typing ? <Actions busy={busy === "save"} disabled={busy !== null} label={known ? c("confirm") : undefined} onNext={() => void save()} onSkip={onSkip} />
      : <Button type="button" variant="ghost" className="min-h-11 rounded-full text-muted-foreground" onClick={onSkip} data-testid="first-step-skip">{t("skip")}</Button>}
  </Question>
}

// ─── 2. The hours ────────────────────────────────────────────────────────────
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
const WEEKENDS: Record<5 | 6 | 7, number[]> = { 5: [0, 6], 6: [0], 7: [] }
const GRACES = [0, 10, 15, 30] as const
/** An hour at 13:00 where the day has room for it on both sides; a short day has none. */
export function lunchOfDay(start: number, end: number) { return start <= 720 && end >= 900 ? { from: 780, minutes: 60 } : null }

function HoursStep({ onDone, onSkip }: StepProps) {
  const t = useTranslations("attendanceFirst"), h = useTranslations("attendanceFirst.hours"), locale = useLocale()
  const [rule, setRule] = useState<{ latest: MtmAttendanceRule | null; from: string; today: string } | null>(null)
  const [days, setDays] = useState<5 | 6 | 7>(5), [start, setStart] = useState(540), [end, setEnd] = useState(1080), [grace, setGrace] = useState(10)
  const [holidays, setHolidays] = useState(true), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  // The hours are kept and only the holidays were refused: the next press goes on instead of writing the hours again.
  const hoursKept = useRef(false)

  useEffect(() => {
    let gone = false
    void ask(`${API}/rules`).then(answer => {
      const data = answer.body?.data as { current: MtmAttendanceRule; versions: MtmAttendanceRule[]; minEffectiveFrom: string; today: string } | undefined
      if (gone) return
      if (!answer.ok || !data) { setProblem(t("failed")); return }
      const latest = [...data.versions].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null, shown = latest ?? data.current
      setRule({ latest, from: data.minEffectiveFrom, today: data.today })
      setStart(minutesOf(shown.startTime)); setEnd(minutesOf(shown.endTime)); setGrace(shown.lateGraceMinutes)
      setDays(shown.weekendDays.length === 0 ? 7 : shown.weekendDays.length === 1 ? 6 : 5)
    }, () => { if (!gone) setProblem(t("failed")) })
    return () => { gone = true }
  }, [t])

  // In December the year that matters is the next one.
  const year = Number((rule?.today ?? "2027-01").slice(0, 4)), december = rule?.today.slice(5, 7) === "12", years = december ? [year, year + 1] : [year]
  const lunch = lunchOfDay(start, end)
  const save = async () => {
    if (!rule) return
    setBusy(true); setProblem(null)
    try {
      const wanted = { startTime: timeOf(start), endTime: timeOf(end), lateGraceMinutes: grace, weekendDays: WEEKENDS[days] }, was = rule.latest
      const same = was && was.startTime === wanted.startTime && was.endTime === wanted.endTime && was.lateGraceMinutes === grace && was.weekendDays.length === wanted.weekendDays.length
      if (!same && !hoursKept.current) {
        const answer = await ask(`${API}/rules`, { effectiveFrom: rule.from, ...wanted, lunchMinutes: lunch?.minutes ?? 0, lunchStart: lunch ? timeOf(lunch.from) : null })
        if (!answer.ok) { setProblem(t("failed")); return }
      }
      if (holidays && !hoursKept.current) {
        hoursKept.current = true
        for (const one of years) if (!(await ask(`${API}/calendar/official`, { year: one })).ok) { setProblem(h("holidaysFailed")); return }
      }
      await onDone()
    } catch { setProblem(t("failed")) }
    finally { setBusy(false) }
  }
  const change = (setter: (value: number) => void, value: number, ok: (value: number) => boolean) => () => { hoursKept.current = false; if (ok(value)) setter(value) }
  const clock = (what: string, value: number, setter: (value: number) => void, ok: (value: number) => boolean, id: string) => <div className="flex items-center gap-1.5">
    <span className="min-w-20 font-medium">{what}</span>
    <Button type="button" variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label={h("earlier", { what })} disabled={!ok(value - 30)} onClick={change(setter, value - 30, ok)} data-testid={`first-${id}-less`}><Minus className="h-4 w-4" aria-hidden="true" /></Button>
    <output className="w-20 text-center text-xl font-bold tabular-nums">{timeOf(value)}</output>
    <Button type="button" variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label={h("later", { what })} disabled={!ok(value + 30)} onClick={change(setter, value + 30, ok)} data-testid={`first-${id}-more`}><Plus className="h-4 w-4" aria-hidden="true" /></Button>
  </div>
  const week = Array.from({ length: 7 }, (_, index) => formatDate(`2027-02-0${index + 1}T12:00:00.000Z`, locale, { weekday: "short", timeZone: "UTC" }))
  return <Question title={h("title")} text={h("text")} liveTitle={h("live")} live={<>
    <div className="grid grid-cols-7 gap-1.5">{week.map((day, index) => <span key={index} className={`rounded-lg py-2 text-center text-xs font-semibold ${index < days ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-card text-muted-foreground"}`}>{day}</span>)}</div>
    <People rows={[["Aysel Nümunəvi", 7], ["Orxan Nümunəvi", 14]].map(([name, late]) => ({ name: name as string, note: h("came", { time: timeOf(start + (late as number)) }), good: (late as number) <= grace, mark: h((late as number) <= grace ? "onTime" : "lateWord") }))} />
    <p className="text-sm text-muted-foreground">{lunch ? `${h("lunch", { from: timeOf(lunch.from), to: timeOf(lunch.from + lunch.minutes) })} ` : ""}{rule ? h("from", { date: formatDate(`${rule.from}T12:00:00.000Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" }) }) : ""}</p></>}>
    <fieldset className="space-y-2"><legend className="mb-2 font-medium">{h("days")}</legend><div className="grid gap-2 sm:grid-cols-3">{([5, 6, 7] as const).map(count => <button key={count} type="button" className={tile(days === count)} aria-pressed={days === count} onClick={() => { hoursKept.current = false; setDays(count) }} data-testid={`first-days-${count}`}>
      <span className="font-semibold">{h(`d${count}`)}</span><span className="text-sm text-muted-foreground">{h(`d${count}t`)}</span></button>)}</div></fieldset>
    <div className="flex flex-wrap gap-x-6 gap-y-2">{clock(h("start"), start, setStart, value => value >= 0 && value <= end - 120, "start")}{clock(h("end"), end, setEnd, value => value <= 1410 && value >= start + 120, "end")}</div>
    <fieldset><legend className="mb-2 font-medium">{h("grace")}</legend><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{GRACES.map(minutes => <button key={minutes} type="button" className={`${tile(grace === minutes)} justify-center`} aria-pressed={grace === minutes} onClick={() => { hoursKept.current = false; setGrace(minutes) }} data-testid={`first-grace-${minutes}`}>
      <span className="font-semibold">{minutes ? h("minutes", { count: minutes }) : h("none")}</span></button>)}</div></fieldset>
    <button type="button" role="switch" aria-checked={holidays} data-crm-color-role="toggle" className="flex w-full items-center gap-3 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setHolidays(value => !value)} data-testid="first-holidays">
      <span aria-hidden="true" className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors motion-reduce:transition-none ${holidays ? "bg-green-700" : "bg-zinc-400 dark:bg-zinc-600"}`}>
        <span className={`absolute left-[3px] top-[3px] h-6 w-6 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${holidays ? "translate-x-5" : ""}`} /></span><span><span className="block font-medium">{h("holidays", { year: december ? year + 1 : year })}</span><span className="block text-sm text-muted-foreground">{h("holidaysText")}</span></span></button>
    {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    <Actions busy={busy} disabled={!rule} onNext={() => void save()} onSkip={onSkip} />
  </Question>
}

// ─── 3. The people ───────────────────────────────────────────────────────────
const ADD_ERRORS: Record<string, string> = { MTM_ATTENDANCE_EMPLOYEE_PHONE_INVALID: "addEmployeePhoneInvalid", MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN: "addEmployeePhoneTaken",
  IDENTITY_CANONICAL_PHONE_RESERVED: "addEmployeePhoneTaken", MTM_ATTENDANCE_EMPLOYEE_USER_LIMIT: "addEmployeeUserLimit" }

function EmployeesStep({ setup, reload, onDone, onSkip }: StepProps) {
  const e = useTranslations("attendanceFirst.employees"), p = useTranslations("personnel")
  const [name, setName] = useState(""), [phone, setPhone] = useState("+994"), [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ at: "name" | "phone" | "save"; text: string; elsewhere?: boolean } | null>(null)
  const first = useRef<HTMLInputElement>(null)
  async function add(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!name.trim()) { setProblem({ at: "name", text: e("needName") }); return }
    if (!isWholePhoneNumber(phone.replace(/[\s\-()]/g, ""))) { setProblem({ at: "phone", text: p("addEmployeePhoneInvalid") }); return }
    setBusy(true); setProblem(null)
    try {
      const answer = await ask(`${API}/employees/new`, { name: name.trim(), phone: phone.trim() })
      if (answer.status !== 201) { const key = ADD_ERRORS[answer.body?.code ?? ""]; setProblem({ at: key?.includes("Phone") ? "phone" : "save", text: p(key ?? (answer.status === 400 ? "addEmployeeInvalid" : "addEmployeeFailed")), elsewhere: answer.status === 409 }); return }
      setName(""); setPhone("+994"); await reload(); first.current?.focus()
    } catch { setProblem({ at: "save", text: p("addEmployeeFailed") }) }
    finally { setBusy(false) }
  }
  return <Question title={e("title")} text={e("text")} liveTitle={e("live", { count: setup.employees })} live={<>
    {setup.people.length ? <People rows={setup.people} /> : <p className="text-sm text-muted-foreground">{e("empty")}</p>}
    {setup.employees > setup.people.length && <p className="text-sm text-muted-foreground">{e("more", { count: setup.employees - setup.people.length })}</p>}
    <p className="text-sm text-muted-foreground">{e("seats")}</p></>}>
    <form onSubmit={add} className="grid gap-3 sm:grid-cols-2" noValidate>
      <div className="min-w-0 space-y-1.5"><Label htmlFor="first-person">{e("name")}</Label><Input ref={first} id="first-person" className={`min-h-12 ${problem?.at === "name" ? PROBLEM_FIELD : ""}`} autoComplete="off" maxLength={200} value={name} onChange={event => { setName(event.target.value); setProblem(null) }} />
        {problem?.at === "name" && <FieldProblem text={problem.text} testId="first-person-problem" />}</div>
      <div className="min-w-0 space-y-1.5"><Label htmlFor="first-phone">{e("phone")}</Label><PhoneInput id="first-phone" className="min-h-12" autoComplete="off" placeholder="+994501234567" value={phone} onValueChange={value => { setPhone(value); setProblem(null) }} data-testid="first-phone" />
        {problem?.at === "phone" && <FieldProblem text={problem.text} testId="first-phone-problem" />}</div>
      {problem?.at === "save" && <p role="alert" className="text-sm text-destructive sm:col-span-2">{problem.text}</p>}
      {problem?.elsewhere && <Link href="/mtm/attendance/people" prefetch={false} className="text-sm font-medium underline underline-offset-4 sm:col-span-2">{e("open")}</Link>}
      <div className="sm:col-span-2"><Button type="submit" variant={setup.employees ? "outline" : "default"} className="min-h-12 rounded-full px-5" disabled={busy} data-testid="first-person-add"><Plus className="mr-2 h-4 w-4" aria-hidden="true" />{e(busy ? "adding" : "add")}</Button></div>
    </form>
    <div className="space-y-2 border-t pt-4"><p className="font-medium">{e("excel")}</p><MtmAttendanceEmployeeImport disabled={busy} onLoaded={() => void reload()} /></div>
    <Actions busy={false} disabled={busy || !setup.employees} onNext={() => void onDone()} onSkip={onSkip} />
  </Question>
}

// ─── 4. How they mark ────────────────────────────────────────────────────────
function MarkingStep({ setup, onDone, onSkip }: StepProps) {
  const t = useTranslations("attendanceFirst"), m = useTranslations("attendanceFirst.marking")
  const [way, setWay] = useState<AttendanceMarking>(setup.marking ?? "button"), [point, setPoint] = useState<{ latitude: number; longitude: number } | null>(null), [address, setAddress] = useState("")
  const [map, setMap] = useState(false), [busy, setBusy] = useState(false), [pressed, setPressed] = useState(false), [problem, setProblem] = useState<string | null>(null)
  // The office is written once, whatever is refused after it.
  const office = useRef<{ requestId: string; written: boolean }>({ requestId: "", written: setup.hasBranch })
  const needsPlace = way !== "button" && !setup.hasBranch
  const save = async () => {
    if (needsPlace && !point) { setProblem(m("needPlace")); return }
    setBusy(true); setProblem(null)
    try {
      if (needsPlace && point && !office.current.written) {
        office.current.requestId ||= crypto.randomUUID()
        const answer = await ask(`${API}/branches`, { requestId: office.current.requestId, branchId: null, expectedRevisionId: null, name: m("office"), address: address || m("pointOnly"), ...point, radiusMeters: RADIUS_METERS, active: true })
        if (!answer.ok) { setProblem(t("failed")); return }
        office.current.written = true
      }
      if (!(await ask(`${API}/policy`, { attendanceBranchQrEnabled: way !== "button" }, "PUT")).ok || !(await ask(`${API}/setup`, { marking: way })).ok) { setProblem(t("failed")); return }
      await onDone()
    } catch { setProblem(t("failed")) }
    finally { setBusy(false) }
  }
  return <Question title={m("title")} text={m("text")} liveTitle={m("live")} live={<div className="mx-auto w-56 rounded-[2rem] bg-zinc-900 p-2.5">
    <div className="flex min-h-72 flex-col items-center justify-center gap-4 rounded-[1.5rem] bg-white p-4 text-center text-zinc-900"><b>LeadDrive Time</b>
      <button type="button" className={`h-32 w-32 rounded-full px-3 text-lg font-bold text-white outline-none focus-visible:ring-4 focus-visible:ring-ring ${pressed ? "bg-emerald-700" : "bg-orange-700"}`} data-crm-color-role="status" onClick={() => setPressed(value => !value)} data-testid="first-phone-demo">{m(pressed ? "marked" : way === "button" ? "came" : "scan")}</button>
      <span className="text-sm text-zinc-600">{pressed ? `09:02 · ${m(way === "button" ? "noPlace" : "inOffice")}` : m("idle")}</span></div></div>}>
    <div className="grid gap-2 sm:grid-cols-3">{(["button", "qr", "double"] as const).map(one => <button key={one} type="button" className={tile(way === one)} aria-pressed={way === one} onClick={() => { setWay(one); setPressed(false); setProblem(null) }} data-testid={`first-marking-${one}`}>
      <span className="font-semibold">{m(one)}</span><span className="text-sm text-muted-foreground">{m(`${one}Text`)}</span></button>)}</div>
    {way !== "button" && <div className="space-y-2">
      {setup.hasBranch ? <p className="flex items-center gap-2 text-sm"><Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />{m("onMap")}</p> : <>
        <p className="font-medium">{m("where")}</p>
        {point && <p className="flex items-start gap-2 text-sm" data-testid="first-office"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span><b className="block">{address || m("pointOnly")}</b><span className="text-muted-foreground">{m("radius", { meters: RADIUS_METERS })}</span></span></p>}
        <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={() => setMap(true)} data-testid="first-office-pick"><MapPin className="mr-2 h-4 w-4" aria-hidden="true" />{m(point ? "change" : "pick")}</Button></>}
      <p className="text-sm text-muted-foreground">{m("afterQr")}{way === "double" ? ` ${m("afterDouble")}` : ""}</p>
    </div>}
    {map && <LocationPickerDialog latitude={point?.latitude ?? null} longitude={point?.longitude ?? null} search={`${API}/geocode`} onClose={() => setMap(false)}
      onChange={(latitude, longitude) => { setPoint({ latitude, longitude }); setAddress(""); setProblem(null) }} onAddress={place => setAddress(place.label)} />}
    {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    <Actions busy={busy} onNext={() => void save()} onSkip={onSkip} />
  </Question>
}

// ─── 5. The app ──────────────────────────────────────────────────────────────
function AppStep({ setup, reload, onDone, onSkip }: StepProps) {
  const t = useTranslations("attendanceFirst"), a = useTranslations("attendanceFirst.app")
  const [shared, setShared] = useState(setup.steps.some(step => step.key === "app" && step.done)), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const latest = useRef(reload)
  useEffect(() => { latest.current = reload })
  useEffect(() => startVisibleInterval(() => void latest.current(), 30_000), [])
  const message = a("message", { url: `${TIME_APP_ORIGIN}/time` })
  const finish = async () => {
    setBusy(true); setProblem(null)
    try { if (!(await ask(`${API}/setup`, { shared: true })).ok) { setProblem(t("failed")); return } await onDone() }
    catch { setProblem(t("failed")) }
    finally { setBusy(false) }
  }
  return <Question title={a("title")} text={a("text")} liveTitle={a("live", { count: setup.inApp, total: setup.employees })} live={<>
    {setup.people.length ? <People rows={setup.people.map(person => ({ name: person.name, good: person.inApp, mark: a(person.inApp ? "in" : "wait") }))} /> : <p className="text-sm text-muted-foreground">{a("nobody")}</p>}
    <p className="text-sm text-muted-foreground">{a("self")}</p></>}>
    <p className="whitespace-pre-line break-words rounded-xl rounded-bl-sm border border-border p-4 text-sm" data-testid="first-app-message">{message}</p>
    <div className="grid gap-2 sm:grid-cols-2">
      <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" className={tile(false)} onClick={() => setShared(true)} data-testid="first-app-whatsapp"><span className="font-semibold">{a("send")}</span><span className="text-sm text-muted-foreground">{a("sendText")}</span></a>
      <a href={`${API}/employees/leaflet`} download className={tile(false)} onClick={() => setShared(true)} data-testid="first-app-leaflet"><span className="font-semibold">{a("print")}</span><span className="text-sm text-muted-foreground">{a("printText")}</span></a></div>
    {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    <Actions busy={busy} disabled={!shared} label={a("finish")} onNext={() => void finish()} onSkip={onSkip} />
  </Question>
}

const STEP: Record<AttendanceFirstStep, (props: StepProps) => ReactNode> = { company: CompanyStep, hours: HoursStep, employees: EmployeesStep, marking: MarkingStep, app: AppStep }

/** The page of the first day. `reload` reads the setup again; `onClose` leaves it for «Bu gün». */
export function MtmAttendanceFirstSteps({ setup, reload, onClose }: { setup: AttendanceSetup; reload: () => Promise<AttendanceSetup | null>; onClose: () => void }) {
  const t = useTranslations("attendanceFirst"), { data: session } = useSession()
  const keys = setup.steps.map(step => step.key)
  const [at, setAt] = useState<AttendanceFirstStep>(() => setup.steps.find(step => !step.done)?.key ?? keys[0])
  const top = useRef<HTMLDivElement>(null)
  const go = (key: AttendanceFirstStep) => { setAt(key); top.current?.scrollIntoView?.({ block: "start" }) }
  const after = keys.slice(keys.indexOf(at) + 1)
  const done = async () => {
    const steps = (await reload())?.steps ?? setup.steps
    const next = after.find(key => !steps.find(step => step.key === key)?.done) ?? steps.find(step => !step.done && step.key !== at)?.key
    if (next) go(next); else onClose()
  }
  const name = session?.user?.name?.trim().split(/\s+/)[0]
  const Step = STEP[at]
  return <div ref={top} className="scroll-mt-20 space-y-4" data-first-steps="" data-testid="attendance-first-steps">
    <h1 className="text-balance text-2xl font-bold tracking-tight">{name ? t("welcome", { name }) : t("welcomeNoName")} {t("promise", { count: keys.length })}</h1>
    <ol className="grid gap-2" style={{ gridTemplateColumns: `repeat(${keys.length}, minmax(0, 1fr))` }}>{setup.steps.map(step => <li key={step.key}>
      <button type="button" onClick={() => go(step.key)} aria-current={at === step.key ? "step" : undefined} aria-label={`${t(`steps.${step.key}`)}: ${t(step.done ? "done" : at === step.key ? "now" : "then")}`} data-testid={`first-step-${step.key}`} data-done={step.done || undefined}
        className={`flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl border bg-card p-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring lg:justify-start lg:px-3 ${at === step.key ? "border-primary ring-2 ring-primary/20" : "border-border hover:bg-muted"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={FIRST_STEP_PICTURE[step.key]} alt="" className="h-9 w-9 shrink-0" />
        <span className="hidden min-w-0 lg:block"><span className="block font-semibold leading-tight">{t(`steps.${step.key}`)}</span>
          <span className={`flex items-center gap-1 text-sm ${step.done ? "font-medium text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}>{step.done && <Check className="h-3.5 w-3.5" aria-hidden="true" />}{t(step.done ? "done" : at === step.key ? "now" : "then")}</span></span>
      </button></li>)}</ol>
    <Step key={at} setup={setup} reload={async () => { await reload() }} onDone={done} onSkip={() => { if (after.length) go(after[0]); else onClose() }} />
  </div>
}
