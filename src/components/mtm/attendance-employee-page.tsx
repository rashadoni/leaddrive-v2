"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { CalendarPlus, ChevronLeft, History, LogOut, Send, SlidersHorizontal, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PhoneInput } from "@/components/ui/phone-input"
import { HomePill, type HomeTone } from "@/components/mtm/home-parts"
import { MoreActions } from "@/components/record-actions/record-actions"
import { MtmAttendanceEmployeeRemove } from "@/components/mtm/attendance-employee-remove"
import { MtmAttendanceDepartmentField, applyAttendanceUnitRename, departmentPayload, emptyDepartmentValue, type DepartmentValue } from "@/components/mtm/attendance-department-field"
import { LeaveEmployeeSection } from "@/components/mtm/leave/leave-employee"
import { MtmAttendanceEmployeePreparation } from "@/components/mtm/attendance-employee-preparation"
import { DOSSIER_TABS, DossierGuide, DossierPanel, dossierTabOf, dossierTile, jumpToDossierField, useEmployeeDossier, type DossierTab } from "@/components/mtm/attendance-employee-dossier"
import { EmployeeDocumentsPanel } from "@/components/mtm/attendance-employee-documents"
import { EmployeeExitBand, EmployeeExitPanel } from "@/components/mtm/attendance-employee-exit"
import { EmployeePropertyPanel } from "@/components/mtm/attendance-employee-property"
import { PersonnelDeadlines } from "@/components/mtm/attendance-deadlines"
import { EmployeePayPanel } from "@/components/mtm/attendance-employee-pay"
import { jumpToProblem } from "@/components/contracts/field-problem"
import { leaveNumber } from "@/components/mtm/leave/leave-format"
import { createDateFormatter, formatTime } from "@/lib/format-date"
import { formatAttendanceMinutes } from "@/lib/mtm/attendance-presentation"
import { mtmStatusLabel } from "@/lib/mtm/status-labels"
import { ATTENDANCE_EMPLOYEE_POSITION_MAX, ATTENDANCE_WORK_PHONE_MAX, AttendanceEmploymentInputSchema, AttendanceParticipationInputSchema, type AttendanceEmployeeDetail } from "@/lib/mtm/attendance-employee-contract"

const ENDPOINT = "/api/v1/mtm/attendance/employees"
const SELECT = "min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
const SAVE_ERRORS: Record<string, string> = {
  MTM_ATTENDANCE_EMPLOYEE_EMAIL_TAKEN: "addEmployeeEmailTaken", MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN: "addEmployeePhoneTaken",
  MTM_ATTENDANCE_EMPLOYEE_PHONE_INVALID: "addEmployeePhoneInvalid", MTM_ATTENDANCE_EMPLOYEE_LOGIN_LOCKED: "employeeLoginLocked",
  MTM_ATTENDANCE_EMPLOYEE_MANAGER_INVALID: "employeeManagerInvalid", MTM_ATTENDANCE_EMPLOYEE_SECTION_ELSEWHERE: "employeeSectionElsewhere",
  MTM_ATTENDANCE_EMPLOYEE_WORK_PHONE_INVALID: "employeeWorkPhoneInvalid",
}
/** The two blocks of tiles, and what «Daha çox» opens. */
const PERSONAL = ["person", "address", "family", "education"] as const, WORK = ["main", "pay", "contract", "leave", "documents", "property"] as const, RARE = ["exit", "setup", "history", "remove"] as const
type TileTab = (typeof PERSONAL)[number] | (typeof WORK)[number]
type CardTab = TileTab | (typeof RARE)[number]
const CARD_TABS: readonly CardTab[] = [...PERSONAL, ...WORK, ...RARE]
/** The drawings are the ones of «Kabinetim»: an employee sees the same sections under the same pictures. */
const ICON: Record<TileTab, string> = { person: "me", address: "home", family: "colleagues", education: "education", main: "account", pay: "pay", contract: "sign", leave: "leave", documents: "docs", property: "property" }
const isDossierTab = (tab: CardTab | null): tab is DossierTab => (DOSSIER_TABS as readonly (string | null)[]).includes(tab)
type Employee = AttendanceEmployeeDetail["employee"]
type Form = { name: string; phone: string; email: string; position: string; workPhone: string; department: DepartmentValue; managerId: string; hireDate: string }
type Change = { kind: "HIRE" | "TERMINATION" | "REHIRE"; date: string; reason: string }
const formOf = (employee: Employee): Form => ({ name: employee.name, phone: employee.phone ?? "", email: employee.email ?? "", position: employee.position ?? "", workPhone: employee.workPhone ?? "",
  department: emptyDepartmentValue(employee.departmentId, employee.teamId), managerId: employee.managerId ?? "", hireDate: "" })
const nextKind = (history: Employee["history"]): Change["kind"] => !history.length ? "HIRE" : history.at(-1)!.kind === "TERMINATION" ? "REHIRE" : "TERMINATION"

function Field({ id, label, hint, children }: { id: string; label: string; hint?: ReactNode; children: ReactNode }) {
  return <div className="space-y-1.5"><label htmlFor={id} className="block text-sm font-medium">{label}</label>{children}
    {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}</div>
}
const Picture = ({ name, className }: { name: string; className: string }) => <span className={`grid shrink-0 place-items-center rounded-2xl bg-white shadow-sm ring-1 ring-black/5 ${className}`} aria-hidden="true">
  {/* eslint-disable-next-line @next/next/no-img-element */}
  <img src={`/icons/kabinet/${name}.svg`} alt="" className="h-[70%] w-[70%]" /></span>

/** What the leave and documents tiles say; null — not read yet or not readable here, and the tile says what is inside. */
type Counts = { leaveLeft: number | null; waiting: number | null; /** «Maaş və keçirilmə»: no salary written, a change nobody has signed, or neither; never the sum. */ pay: "missing" | "waiting" | null; positions: string[]; /** Things of the company the person has now. */ things: number | null }
function useCardCounts(agentId: string, revision: unknown): Counts {
  const [counts, setCounts] = useState<Counts>({ leaveLeft: null, waiting: null, pay: null, positions: [], things: null })
  useEffect(() => {
    const controller = new AbortController(), id = encodeURIComponent(agentId)
    const read = (url: string) => fetch(url, { cache: "no-store", signal: controller.signal }).then(async response => response.ok ? (await response.json())?.data : null).catch(() => null)
    void Promise.all([read(`/api/v1/mtm/attendance/leave/employees/${id}`), read(`${ENDPOINT}/${id}/documents`), read(`${ENDPOINT}/${id}/changes`), read(`${ENDPOINT}/${id}/property`)]).then(([leave, sent, terms, property]) => {
      if (controller.signal.aborted) return
      const balance = leave?.person?.balance
      setCounts({ leaveLeft: balance?.state === "READY" && typeof balance.remainingDays === "number" ? balance.remainingDays : null,
        waiting: Array.isArray(sent?.documents) ? sent.documents.filter((row: { status?: string }) => row.status === "waiting").length : null,
        pay: !terms?.seesPay ? null : terms.changes?.some((row: { state?: string }) => row.state === "unsigned" || row.state === "late") ? "waiting" : terms.current?.pay ? null : "missing",
        positions: Array.isArray(terms?.positions) ? [...new Set(terms.positions.map((row: { name: string }) => row.name) as string[])] : [], things: Array.isArray(property?.held) ? property.held.length : null })
    })
    return () => controller.abort()
  }, [agentId, revision])
  return counts
}

/**
 * Personnel → Employees → one employee (owner, 2026-10-16: «просил редактируемыми сделать сотрудников»): everything
 * about the person on one page.
 *
 * Since 2026-12-22 the page is a wall of tiles in place of eight tabs of fields (owner: «как же запутаны тут карточки…
 * должно быть легко понятным»; mock `docs/mockups/personnel-card` — «Давай»): a tile says what is in its section or
 * what it lacks, opens under its pair of blocks as text, and becomes fields on «Dəyiş». What the personal file lacks is
 * asked for one question at a time. The rare things — the employment history, tracking, removal — are under «Daha çox».
 * What was typed in a section that is closed or left stays, and its tile says it is not saved.
 */
export function MtmAttendanceEmployeePage({ agentId, back }: { agentId: string; back: string }) {
  const p = useTranslations("personnel"), t = useTranslations("mtmAttendance"), statusText = useTranslations("mtmStatus"), locale = useLocale()
  const [detail, setDetail] = useState<AttendanceEmployeeDetail | null>(null)
  const [form, setForm] = useState<Form | null>(null), [change, setChange] = useState<Change>({ kind: "HIRE", date: "", reason: "" })
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null), [saved, setSaved] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  const d = useTranslations("personnelDossier"), [tab, setTab] = useState<CardTab | null>(null), [editing, setEditing] = useState<ReadonlySet<CardTab>>(new Set())
  // Each press of «Sənəd göndər» opens the documents on a fresh send form.
  const [sends, setSends] = useState(0)
  // Read again when leave or the documents were open: that is where the figures change.
  // A salary written or a change signed says so at once: its tile stands in sight above the open section.
  const [payChanges, setPayChanges] = useState(0), [exitChanges, setExitChanges] = useState(0), [thingChanges, setThingChanges] = useState(0)
  const counts = useCardCounts(agentId, `${tab === "leave" || tab === "documents" || tab === "pay"}:${payChanges}:${thingChanges}`)
  const dossier = useEmployeeDossier(agentId, detail?.today ?? new Date().toISOString().slice(0, 10))
  // The address names the tab, so a reload or a link opens the same one.
  useEffect(() => { const named = new URLSearchParams(window.location.search).get("tab") as CardTab | null; if (named && CARD_TABS.includes(named)) setTab(named) }, [])
  const open = useCallback((next: CardTab | null) => {
    setTab(next)
    const url = new URL(window.location.href)
    if (next === null) url.searchParams.delete("tab"); else url.searchParams.set("tab", next)
    window.history.replaceState(null, "", url)
    // The panel may open below the fold: it comes into view, the tile that opened it stays where it was if both fit.
    if (next) window.setTimeout(() => document.getElementById("employee-panel")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), 40)
  }, [])
  const edit = useCallback((next: CardTab, on: boolean) => setEditing(current => { const set = new Set(current); if (on) set.add(next); else set.delete(next); return set }), [])
  const openField = useCallback((next: DossierTab, field: string) => { open(next); edit(next, true); jumpToDossierField(field) }, [open, edit])
  const openMain = (field?: string) => { open("main"); edit("main", true); setSaved(null); if (field) window.setTimeout(() => jumpToProblem(field), 60) }
  async function saveDossier() {
    const refused = await dossier.save()
    if (refused === "failed") return
    if (refused) { openField(dossierTabOf(refused.field), refused.field); return }
    // One file, one save: whatever section was being changed is saved with it.
    setEditing(current => new Set([...current].filter(name => !isDossierTab(name))))
  }

  const load = useCallback(async () => {
    request.current?.abort()
    const controller = new AbortController(); request.current = controller
    setLoading(true)
    try {
      const response = await fetch(`${ENDPOINT}/${encodeURIComponent(agentId)}`, { cache: "no-store", signal: controller.signal })
      const body = await response.json().catch(() => null)
      if (controller.signal.aborted) return
      if (!response.ok || body?.success !== true || !body.data?.employee) { setDetail(null); setError(response.status === 404 ? "employeeNotFound" : "employeeLoadFailed"); return }
      const next = body.data as AttendanceEmployeeDetail
      setDetail(next); setForm(formOf(next.employee)); setChange({ kind: nextKind(next.employee.history), date: "", reason: "" })
    } catch { if (!controller.signal.aborted) setError("employeeLoadFailed") }
    finally { if (!controller.signal.aborted) setLoading(false) }
  }, [agentId])
  useEffect(() => { void load(); return () => request.current?.abort() }, [load])

  async function post(url: string, body: unknown, done: string): Promise<boolean> {
    setBusy(true); setError(null); setSaved(null)
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      const result = await response.json().catch(() => null)
      if (!response.ok || result?.success !== true) { setError(SAVE_ERRORS[result?.code] ?? (result?.code === "MTM_ATTENDANCE_EMPLOYEE_DATE_INVALID" ? "employeeDateInvalid" : "employeeSaveFailed")); return false }
      await load(); setSaved(done); return true
    } catch { setError("employeeSaveFailed"); return false }
    finally { setBusy(false) }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!detail || !form || busy) return
    const login = detail.employee.loginEditable
    void post(`${ENDPOINT}/${encodeURIComponent(agentId)}`, { name: form.name, position: form.position.trim() || null, workPhone: form.workPhone.trim() || null, ...departmentPayload(form.department), managerId: form.managerId || null,
      // No number yet stays no number: an empty field is not sent (the number is the sign-in).
      ...(login ? { ...(form.phone.trim() ? { phone: form.phone } : {}), email: form.email.trim() || null } : {}), ...(form.hireDate ? { hireDate: form.hireDate } : {}) }, "employeeSaved").then(done => { if (done) edit("main", false) })
  }
  function recordChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!detail || busy) return
    const parsed = AttendanceEmploymentInputSchema.safeParse({ ...change, agentId, previousEventId: detail.employee.history.at(-1)?.id ?? null, clientRequestId: crypto.randomUUID() })
    if (!parsed.success) { setError("employeeChangeInvalid"); return }
    void post(`${ENDPOINT}/history`, parsed.data, "employeeChangeSaved")
  }
  function toggleParticipation() {
    if (!detail || busy) return
    const parsed = AttendanceParticipationInputSchema.safeParse({ clientRequestId: crypto.randomUUID(), agentId, included: !detail.employee.included, previousEventId: detail.employee.participationVersion })
    if (parsed.success) void post(`${ENDPOINT}/participation`, parsed.data, "employeeSaved")
  }

  const date = (value: string) => createDateFormatter(locale, { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" }).format(new Date(`${value}T00:00:00Z`))
  const backLink = <Link href={back} prefetch={false} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline" data-testid="attendance-employee-back">
    <ChevronLeft className="h-4 w-4" aria-hidden="true" />{p("employeeBack")}</Link>
  if (!detail || !form) return <div className="space-y-4">{backLink}
    {loading ? <p role="status" className="text-sm text-muted-foreground">{t("employeesLoading")}</p> : null}
    {error ? <p role="alert" className="text-sm text-destructive">{p(error)}</p> : null}</div>

  const employee = detail.employee, set = <K extends keyof Form>(key: K) => (value: Form[K]) => { setForm(current => current ? { ...current, [key]: value } : current); setSaved(null) }
  const hire = [...employee.history].reverse().find(event => event.kind !== "TERMINATION") ?? null
  const terminated = employee.history.at(-1)?.kind === "TERMINATION" ? employee.history.at(-1)! : null
  const initials = employee.name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join("")
  const mark = employee.todayMark, time = (value: string | null) => value ? formatTime(value, locale, { hour: "2-digit", minute: "2-digit", timeZone: detail.timezone }) : ""
  // The same words and colours as the list's «Today» column.
  const [today, todayTone]: [string, HomeTone] = !employee.included ? [p("todayExcluded"), "zinc"] : !mark ? [p("todayNone"), "zinc"] : mark.status === "PAUSED" ? [p("todayPaused"), "amber"]
    : mark.status === "COMPLETED" ? [p("todayLeft", { time: time(mark.completedAt) }), "blue"] : [p("todayAt", { time: time(mark.startedAt) }), "green"]
  const month = detail.month
  const tiles = month ? [[p("monthWorked"), p("monthWorkedValue", { days: month.workedDays, hours: formatAttendanceMinutes(month.workedSeconds) })], [p("monthLate"), String(month.lateCount)],
    [p("monthAbsent"), String(month.absentCount)], [p("monthLeave"), p("monthLeaveValue", { leave: month.leaveDays, sick: month.sickDays })]] : []

  const manager = detail.managers.find(item => item.id === employee.managerId)?.name ?? null, unit = [employee.departmentName, employee.teamName].filter(Boolean).join(", ")
  const lacking = [employee.phone ? null : ["employee-phone", p("employeeMissingPhone")], employee.position?.trim() ? null : ["employee-position", p("employeeMissingPosition")], hire ? null : ["employee-hire-date", p("employeeMissingHire")]].filter(item => item !== null)
  const mainChanged = JSON.stringify(form) !== JSON.stringify(formOf(employee))
  const tileOf = (name: TileTab): { text: string; missing: boolean } => isDossierTab(name) ? dossierTile(dossier, name, d) ?? { text: d(`tiles.${name}`), missing: false }
    : name === "main" ? lacking.length ? { text: d("tileMissing", { fields: lacking.map(item => item[1]).join(", ") }), missing: true } : { text: [unit, manager ? p("employeeTileManager", { name: manager }) : null].filter(Boolean).join(" · ") || d("tiles.main"), missing: false }
    : name === "pay" ? { text: counts.pay === "missing" ? d("tilePayMissing") : counts.pay === "waiting" ? d("tilePayWaiting") : d("tiles.pay"), missing: counts.pay !== null }
    : name === "leave" ? { text: counts.leaveLeft === null ? d("tiles.leave") : d("tileLeave", { count: counts.leaveLeft, days: leaveNumber(counts.leaveLeft, locale) }), missing: false }
    : name === "property" ? { text: counts.things ? d("tileThings", { count: counts.things }) : d("tiles.property"), missing: false }
    : { text: counts.waiting ? d("tileWaiting", { count: counts.waiting }) : d("tiles.documents"), missing: false }
  const unsaved = (name: TileTab) => isDossierTab(name) ? dossier.changed(name) : name === "main" && mainChanged

  const tile = (name: TileTab) => {
    const { text, missing } = tileOf(name), pending = unsaved(name)
    return <button key={name} type="button" id={`employee-tile-${name}`} data-testid={`employee-tile-${name}`} aria-expanded={tab === name} aria-controls="employee-panel" onClick={() => open(tab === name ? null : name)}
      className={`flex min-h-[5.5rem] w-full min-w-0 items-center gap-3.5 rounded-2xl border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${tab === name ? "border-primary bg-card" : "border-transparent bg-muted/60 hover:border-border hover:bg-card"}`}>
      <Picture name={ICON[name]} className="h-12 w-12" />
      <span className="min-w-0 flex-1"><b className="block text-base leading-snug">{d(`tabs.${name}`)}</b>
        <span className={`mt-0.5 line-clamp-2 text-sm leading-snug ${pending || missing ? "font-semibold text-orange-700 dark:text-orange-300" : "text-muted-foreground"}`} data-testid={pending ? `employee-tile-${name}-unsaved` : missing ? `employee-tile-${name}-missing` : undefined}>{pending ? d("tileUnsaved") : text}</span></span>
    </button>
  }
  const block = (heading: string, names: readonly TileTab[], order: string) => <section className={`rounded-3xl border bg-card p-4 sm:p-5 ${order}`} aria-label={heading}>
    <h2 className="mb-3.5 text-lg font-bold">{heading}</h2><div className="grid gap-2.5 @[30rem]:grid-cols-2">{names.map(tile)}</div></section>

  const editNow = tab !== null && editing.has(tab), closeButton = <Button type="button" variant="ghost" className="min-h-11 rounded-full px-4" onClick={() => { const from = tab; open(null); document.getElementById(`employee-tile-${from}`)?.focus() }} data-testid="employee-panel-close">{d("close")}</Button>
  const actions = !tab ? null : tab === "main" ? editNow
      ? <><Button type="button" variant="outline" className="min-h-11 rounded-full px-5" disabled={busy} onClick={() => { setForm(formOf(employee)); setError(null); edit("main", false) }} data-testid="employee-cancel">{d("cancel")}</Button><Button type="submit" className="min-h-11 rounded-full px-6" disabled={busy}>{p(busy ? "employeeCardSaving" : "employeeSave")}</Button></>
      : <Button type="button" variant="outline" className="min-h-11 rounded-full px-5" onClick={() => openMain()} data-testid="employee-edit">{d("edit")}</Button>
    : isDossierTab(tab) && dossier.view?.editable ? editNow
      ? <><Button type="button" variant="outline" className="min-h-11 rounded-full px-5" disabled={dossier.busy} onClick={() => { dossier.revert(tab); edit(tab, false) }} data-testid="employee-cancel">{d("cancel")}</Button>
        <Button type="button" className="min-h-11 rounded-full px-6" data-testid="dossier-save" disabled={dossier.busy || !dossier.dirty} onClick={() => void saveDossier()}>{d(dossier.busy ? "saving" : "save")}</Button></>
      : <Button type="button" variant="outline" className="min-h-11 rounded-full px-5" onClick={() => edit(tab, true)} data-testid="employee-edit">{d("edit")}</Button> : null
  const said = tab === "main" || tab === "history" || tab === "setup" || tab === "remove" ? saved ? <span role="status" className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">{p(saved)}</span> : null
    : isDossierTab(tab) && dossier.notice ? <span role={dossier.notice.tone === "ok" ? "status" : "alert"} data-testid="dossier-notice" className={`max-w-md text-sm font-semibold ${dossier.notice.tone === "ok" ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}`}>{d(dossier.notice.key)}
      {dossier.notice.key === "stale" ? <button type="button" className="ml-2 font-semibold underline" onClick={dossier.reload}>{d("reload")}</button> : null}</span> : null
  const text = "mt-0.5 break-words text-base font-semibold", need = (field: string) => <button type="button" className="min-h-10 rounded-xl border border-dashed border-orange-500 px-3.5 text-sm font-semibold text-orange-700 hover:border-solid dark:text-orange-300" data-testid="employee-field-missing" onClick={() => openMain(field)}>{d("write")}</button>
  const facts: Array<[string, ReactNode, string?]> = [[p("employeeCardPosition"), employee.position?.trim() || need("employee-position")], [p("employeeCardDepartment"), unit], [p("employeeCardManager"), manager],
    [p("employeeCardHired"), hire ? date(hire.date) : need("employee-hire-date"), "employee-hire"], [p("employeePhone"), employee.phone || need("employee-phone")], [p("employeeCardWorkPhone"), employee.workPhone],
    [p("addEmployeeEmail"), employee.email], [p("employeeCardPersonnelNumber"), employee.personnelNumber, "employee-personnel-number"]]

  const content = !tab ? null : isDossierTab(tab) ? <DossierPanel state={dossier} tab={tab} editing={editNow} onEdit={field => { if (field) openField(tab, field); else edit(tab, true) }} />
    : tab === "documents" ? <EmployeeDocumentsPanel key={sends} agentId={agentId} name={employee.name} sendNow={sends > 0} />
    : tab === "pay" ? <EmployeePayPanel agentId={agentId} name={employee.name} onChanged={() => { setPayChanges(count => count + 1); void load() }} />
    : tab === "property" ? <EmployeePropertyPanel agentId={agentId} name={employee.name} onChanged={() => { setThingChanges(count => count + 1); setExitChanges(count => count + 1) }} />
    : tab === "leave" ? <LeaveEmployeeSection agentId={agentId} revision={employee.history.length} />
    : tab === "exit" ? <EmployeeExitPanel agentId={agentId} name={employee.name} onChanged={() => { setExitChanges(count => count + 1); setThingChanges(count => count + 1); void load() }} onHireDate={() => openMain("employee-hire-date")} />
    : tab === "remove" ? <MtmAttendanceEmployeeRemove detail={detail} back={back} onExit={() => open("exit")} />
    : tab === "setup" ? <div className="space-y-5">
      <div id="employee-participation" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted/50 px-4 py-3">
        <span className="min-w-0 flex-[1_1_16rem] text-sm"><span className="block font-semibold">{t("employeesParticipation")}</span><span className="text-muted-foreground">{p("employeeParticipationHint")}</span></span>
        <Button type="button" variant="ghost" role="switch" aria-checked={employee.included} aria-label={t("employeesParticipationNamed", { name: employee.name })} disabled={busy} className="min-h-11 gap-2 px-0 hover:bg-transparent" onClick={toggleParticipation}>
          <span aria-hidden="true" className={`flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 ${employee.included ? "justify-end bg-primary" : "justify-start bg-zinc-400 dark:bg-zinc-600"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>{t(employee.included ? "employeesIncluded" : "employeesExcluded")}
        </Button></div>
      <MtmAttendanceEmployeePreparation detail={detail} onPhone={() => openMain("employee-phone")} /></div>
    : tab === "history" ? <div className="space-y-5" data-testid="employees-history">
      {employee.history.length ? <ol className="divide-y" aria-label={t("employeesHistoryList")}>{[...employee.history].reverse().map(event => <li key={event.id} className="py-2.5 text-sm" data-testid="employment-event">
        <strong>{t(`employees${event.kind === "HIRE" ? "Hire" : event.kind === "TERMINATION" ? "Termination" : "Rehire"}`)} · {date(event.date)}</strong>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("employeesAuthor", { name: event.byName ?? t("employeesAuthorUnknown") })}</p></li>)}</ol>
        : <p className="text-sm text-muted-foreground">{t("employeesNoHistory")}</p>}
      <form aria-label={t("employeesRecordChange")} className="space-y-3 border-t pt-4" onSubmit={recordChange}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1.5"><label htmlFor="employment-kind" className="text-sm font-medium">{t("employeesChange")}</label>
            <select id="employment-kind" className={SELECT} value={change.kind} disabled={busy} onChange={event => setChange(current => ({ ...current, kind: event.target.value as Change["kind"] }))}>
              <option value={nextKind(employee.history)}>{t(`employees${nextKind(employee.history) === "HIRE" ? "Hire" : nextKind(employee.history) === "TERMINATION" ? "Termination" : "Rehire"}`)}</option></select></div>
          <div className="space-y-1.5"><label htmlFor="employment-date" className="text-sm font-medium">{t(change.kind === "TERMINATION" ? "employeesLastWorkingDate" : "employeesHireDate")}</label>
            <Input id="employment-date" type="date" className="min-h-11" value={change.date} disabled={busy} onChange={event => setChange(current => ({ ...current, date: event.target.value }))} /></div>
          <div className="space-y-1.5"><label htmlFor="employment-reason" className="text-sm font-medium">{t("employeesReason")}</label>
            <Input id="employment-reason" maxLength={1000} className="min-h-11" value={change.reason} disabled={busy} onChange={event => setChange(current => ({ ...current, reason: event.target.value }))} /></div>
        </div>
        <Button type="submit" variant="outline" className="min-h-11 rounded-full" disabled={busy}>{t("employeesSaveChange")}</Button>
        {change.kind === "TERMINATION" ? <Button type="button" variant="ghost" className="min-h-11 rounded-full" onClick={() => open("exit")}>{p("removeToExit")}</Button> : null}
      </form></div>
    : !editNow ? <><dl className="grid gap-x-7 gap-y-5 sm:grid-cols-2 lg:grid-cols-3" data-testid="employee-view-main">{facts.map(([name, value, testId]) => <div key={name} className="min-w-0" data-testid={testId}><dt className="text-sm text-muted-foreground">{name}</dt>
        <dd className={text}>{value || <span className="font-normal text-muted-foreground">—</span>}</dd></div>)}</dl>
        {terminated ? <p className="mt-5 text-sm font-semibold text-destructive">{p("employeeCardTerminated", { date: date(terminated.date) })}</p> : null}</>
    : <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
      <Field id="employee-name" label={p("addEmployeeName")}><Input id="employee-name" required maxLength={200} className="min-h-11" value={form.name} onChange={event => set("name")(event.target.value)} /></Field>
      <Field id="employee-position" label={p("employeeCardPosition")} hint={employee.position?.trim() ? <>{p("employeePositionByOrder")} <button type="button" className="font-semibold underline" onClick={() => open("pay")}>{d("tabs.pay")}</button></> : null}>
        <datalist id="employee-positions">{counts.positions.map(name => <option key={name} value={name} />)}</datalist>
        <Input id="employee-position" list="employee-positions" maxLength={ATTENDANCE_EMPLOYEE_POSITION_MAX} className="min-h-11" placeholder={p("employeeCardPositionPlaceholder")} value={form.position} onChange={event => set("position")(event.target.value)} /></Field>
      <MtmAttendanceDepartmentField id="employee-department" teams={detail.teams} departments={detail.departments ?? []} value={form.department} onChange={set("department")}
        onRenamed={renamed => setDetail(current => current && { ...applyAttendanceUnitRename(current, renamed), employee: { ...current.employee,
          ...(renamed.kind === "DEPARTMENT" && current.employee.departmentId === renamed.id ? { departmentName: renamed.name } : {}),
          ...(renamed.kind === "SECTION" && current.employee.teamId === renamed.id ? { teamName: renamed.name } : {}) } })} />
      <Field id="employee-manager" label={p("employeeCardManager")} hint={p("employeeCardManagerHint")}>
        <select id="employee-manager" className={SELECT} value={form.managerId} onChange={event => set("managerId")(event.target.value)}>
          <option value="">{p("employeeCardNoManager")}</option>
          {form.managerId && !detail.managers.some(item => item.id === form.managerId) ? <option value={form.managerId}>{p("employeeCardManagerUnavailable")}</option> : null}
          {detail.managers.map(item => <option key={item.id} value={item.id}>{item.position ? `${item.name} · ${item.position}` : item.name}</option>)}</select></Field>
      <Field id="employee-phone" label={p("employeePhone")} hint={employee.loginEditable ? p("employeePhoneHint") : p("employeeLoginLocked")}>
        <PhoneInput id="employee-phone" placeholder="+994501234567" className="min-h-11" disabled={!employee.loginEditable} value={form.phone} onValueChange={set("phone")} /></Field>
      {/* Not the sign-in phone: the number colleagues see in «Kabinetim» → «Əməkdaşlar» (owner 2026-12-21, step 3b). */}
      <Field id="employee-work-phone" label={p("employeeCardWorkPhone")} hint={p("employeeCardWorkPhoneHint")}>
        <Input id="employee-work-phone" type="tel" maxLength={ATTENDANCE_WORK_PHONE_MAX} className="min-h-11" placeholder={p("employeeCardWorkPhonePlaceholder")} value={form.workPhone} onChange={event => set("workPhone")(event.target.value)} data-testid="employee-work-phone" /></Field>
      <Field id="employee-email" label={p("addEmployeeEmail")}>
        <Input id="employee-email" type="email" maxLength={320} className="min-h-11" disabled={!employee.loginEditable} value={form.email} onChange={event => set("email")(event.target.value)} /></Field>
      {hire ? <div className="space-y-1.5" data-testid="employee-hire"><span className="block text-sm font-medium">{p("employeeCardHired")}</span><p className="flex min-h-11 items-center rounded-md bg-muted/50 px-3 text-sm">{date(hire.date)}</p>
        <p className="text-xs text-muted-foreground">{p("employeeHireInHistory")}</p></div>
        : <Field id="employee-hire-date" label={p("employeeCardHired")} hint={p("employeeHireFirst")}><Input id="employee-hire-date" type="date" className="min-h-11" value={form.hireDate} onChange={event => set("hireDate")(event.target.value)} /></Field>}
      {/* Issued by the server, never typed (owner, 2026-11-03): text, not a field. */}
      <div className="space-y-1" data-testid="employee-personnel-number"><span className="block text-sm font-medium">{p("employeeCardPersonnelNumber")}</span><p className="text-xl font-semibold tabular-nums">{employee.personnelNumber ?? "—"}</p>
        <p className="text-xs text-muted-foreground">{p(employee.personnelNumber ? "employeeCardPersonnelNumberHint" : "employeeCardPersonnelNumberPending")}</p></div>
    </div>
  const picture = tab && tab in ICON ? <Picture name={ICON[tab as TileTab]} className="h-12 w-12" /> : null
  const panelHead = tab ? <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-3">{picture}<h2 className="min-w-0 flex-[1_1_12rem] text-xl font-bold">{d(`tabs.${tab}`)}</h2>{said}<div className="flex flex-wrap items-center gap-2">{actions}{editNow ? null : closeButton}</div></div> : null
  const shownError = error ? <p role="alert" className="mb-4 text-sm font-semibold text-destructive">{p(error)}</p> : null
  // On one column the panel stands under the block its tile is in, on two — under both.
  const panel = tab ? <section id="employee-panel" data-testid={`employee-panel-${tab}`} aria-label={d(`tabs.${tab}`)} className={`scroll-mt-20 rounded-3xl border bg-card p-4 sm:p-6 @[56rem]:order-3 @[56rem]:col-span-2 ${(PERSONAL as readonly string[]).includes(tab) ? "order-2" : "order-4"}`}>
    {tab === "main" && editNow ? <form onSubmit={save} aria-label={p("employeeTitle", { name: employee.name })}>{panelHead}{shownError}{content}</form> : <>{panelHead}{shownError}{content}</>}</section> : null

  return <div className="@container space-y-5" data-testid="attendance-employee-page">
    {backLink}
    <section className="rounded-3xl border bg-card p-4 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center gap-4"><span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-3xl border text-xl font-bold text-orange-700 dark:text-orange-300" aria-hidden="true">{initials}</span>
        <div className="min-w-0 flex-[1_1_12rem]"><h1 className="break-words text-2xl font-bold tracking-tight sm:text-3xl">{employee.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">{[employee.position, employee.departmentName, employee.teamName].filter(Boolean).join(" · ") || mtmStatusLabel(statusText, "role", employee.role)}<HomePill tone={todayTone}>{today}</HomePill></p></div>
        <div className="flex flex-wrap items-stretch gap-2 max-sm:w-full">
          <Button type="button" variant="outline" className="min-h-16 rounded-xl px-5 text-[15px] font-semibold max-sm:min-h-14 max-sm:flex-[1_1_45%] max-sm:px-3" onClick={() => { setSends(current => current + 1); open("documents") }} data-testid="employee-send-document"><Send className="mr-2 h-4 w-4 max-sm:hidden" aria-hidden="true" />{d("sendDocument")}</Button>
          {/* The same form as «Tabel» and «Bu gün» open, with this person already chosen. */}
          <Button asChild variant="outline" className="min-h-16 rounded-xl px-5 text-[15px] font-semibold max-sm:min-h-14 max-sm:flex-[1_1_45%] max-sm:px-3"><Link href={`/mtm/attendance/recordings?employeeId=${encodeURIComponent(agentId)}`} prefetch={false} data-testid="employee-write-leave"><CalendarPlus className="mr-2 h-4 w-4 max-sm:hidden" aria-hidden="true" />{d("writeLeave")}</Link></Button>
          <MoreActions testId="employee-more" items={[
            { id: "exit", label: d("tabs.exit"), sub: d("rare.exit"), icon: <LogOut />, onClick: () => open("exit"), testId: "employee-more-exit" },
            { id: "setup", label: d("tabs.setup"), sub: d("rare.setup"), icon: <SlidersHorizontal />, onClick: () => open("setup"), testId: "employee-more-setup" },
            { id: "history", label: d("tabs.history"), sub: d("rare.history"), icon: <History />, onClick: () => open("history"), testId: "employee-more-history" },
            { id: "remove", label: d("tabs.remove"), sub: d("rare.remove"), icon: <Trash2 />, onClick: () => open("remove"), testId: "employee-more-remove", danger: true },
          ]} /></div></div>
      {tab === "exit" ? null : <EmployeeExitBand agentId={agentId} revision={exitChanges} onOpen={() => open("exit")} />}
      <DossierGuide state={dossier} agentId={agentId} onOpen={openField} />
    </section>
    <PersonnelDeadlines agentId={agentId} revision={`${dossier.view?.updatedAt ?? ""}:${exitChanges}:${employee.history.length}`} onOpen={open} />
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 @[56rem]:grid-cols-[repeat(2,minmax(0,1fr))]">
      {block(p("sectionPersonal"), PERSONAL, "@container order-1")}{block(p("sectionWork"), WORK, "@container order-3 @[56rem]:order-2")}{panel}
    </div>
    <section className="rounded-3xl border bg-card p-4 sm:p-6" data-testid="employee-section-month">
      <div className="mb-4 flex flex-wrap items-center gap-3"><Picture name="tabel" className="h-11 w-11" /><div className="min-w-0 flex-[1_1_12rem]"><h2 className="text-lg font-bold">{p("sectionMonth")}</h2>
        {month ? <p className="text-sm text-muted-foreground">{p("monthPeriod", { from: date(month.from), to: date(month.to) })}</p> : null}</div>
        {month ? <Button asChild variant="outline" className="min-h-11 rounded-full px-5"><Link href={`/mtm/attendance/timesheet?date=${month.to}&employeeId=${encodeURIComponent(agentId)}`} prefetch={false}>{p("monthOpenTimesheet")}</Link></Button> : null}</div>
      {month ? <dl className="grid grid-cols-2 gap-2.5 @[48rem]:grid-cols-4">{tiles.map(([label, value]) => <div key={label} className="flex flex-col-reverse justify-end rounded-2xl bg-muted/60 px-4 py-3.5"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="text-xl font-bold tabular-nums">{value}</dd></div>)}</dl>
        : <p className="text-sm text-muted-foreground">{p("monthUnavailable")}</p>}
    </section>
  </div>
}
