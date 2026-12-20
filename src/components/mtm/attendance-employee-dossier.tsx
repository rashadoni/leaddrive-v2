"use client"

/**
 * Personnel → an employee's card → the personal file (src/lib/mtm/employee-dossier.ts; owner 2026-12-20, mock
 * «Панель, карточка сотрудника, SİMA» — «Давай»): four tabs of the card — the document and address, family,
 * education and military registration, the labour contract.
 *
 * One file, one «Save»: the tabs are views of the same draft, so moving between them loses nothing. The FİN,
 * the document's number and the insurance number are shown as `••••567`; «Show» asks the server for the whole
 * numbers (and the server writes who asked), «Change» types a new one over the kept one. What is wrong is
 * said at the field itself, on whichever tab it is.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { BookOpen, FileSignature, GraduationCap, HeartHandshake, Home, IdCard, Plus, ShieldCheck, Trash2, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import {
  DOSSIER_CONTRACT_TERMS, DOSSIER_DOC_KINDS, DOSSIER_EDUCATION_LEVELS, DOSSIER_GENDERS, DOSSIER_MARITAL, DOSSIER_MAX_EDUCATION, DOSSIER_MAX_MEMBERS,
  DOSSIER_MAX_PROBATION_MONTHS, DOSSIER_MILITARY, DOSSIER_REGIMES, DOSSIER_RELATIONS, DOSSIER_WORKPLACES, childrenUnder, dossierBody, dossierParseProblem,
  dossierProblem, employeeDossierInput, type DossierGap, type DossierProblem, type DossierSecret, type DossierSecrets, type EmployeeDossier, type EmployeeDossierView,
} from "@/lib/mtm/employee-dossier"

const ENDPOINT = "/api/v1/mtm/attendance/employees"
const SELECT = "min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60"
export const DOSSIER_TABS = ["person", "family", "education", "contract"] as const
export type DossierTab = (typeof DOSSIER_TABS)[number]

/** The tab a field of the file is on: military registration shares the education tab. */
export function dossierTabOf(field: string): DossierTab {
  const section = field.split(".")[0]
  return section === "family" ? "family" : section === "education" || section === "military" ? "education" : section === "contract" ? "contract" : "person"
}
/** Where a missing part of the file is filled. */
const GAP_FIELD: Record<DossierGap, string> = {
  legalName: "person.legalName", birthDate: "person.birthDate", fin: "person.fin", docNumber: "person.docNumber", registeredAddress: "person.registeredAddress",
  maritalStatus: "family.maritalStatus", education: "education.add", contractNumber: "contract.number", contractSignedOn: "contract.signedOn",
}
const fieldId = (field: string) => `dossier-${field.replace(/\./g, "-")}`

type Status = "loading" | "ready" | "failed"
export interface DossierState {
  status: Status
  view: EmployeeDossierView | null
  draft: EmployeeDossier | null
  typed: Partial<Record<DossierSecret, string>>
  revealed: DossierSecrets | null
  problem: DossierProblem | null
  /** A message key of `personnelDossier`: what the last save or «Show» came to. */
  notice: { tone: "ok" | "bad"; key: string } | null
  busy: boolean
  dirty: boolean
  today: string
  reload: () => void
  change: (next: EmployeeDossier) => void
  type: (key: DossierSecret, value: string | undefined) => void
  reveal: () => void
  hide: () => void
  /** Saves; a refused field comes back, so the page can open its tab and bring it into view. */
  save: () => Promise<DossierProblem | null>
}

/** The file of one employee as the card holds it: what the server keeps, the draft over it, and what «Save» came to. */
export function useEmployeeDossier(agentId: string, today: string): DossierState {
  const [status, setStatus] = useState<Status>("loading"), [view, setView] = useState<EmployeeDossierView | null>(null), [draft, setDraft] = useState<EmployeeDossier | null>(null)
  const [typed, setTyped] = useState<Partial<Record<DossierSecret, string>>>({}), [revealed, setRevealed] = useState<DossierSecrets | null>(null)
  const [problem, setProblem] = useState<DossierProblem | null>(null), [notice, setNotice] = useState<DossierState["notice"]>(null), [busy, setBusy] = useState(false)
  const reads = useRef(0)
  const url = `${ENDPOINT}/${encodeURIComponent(agentId)}/dossier`

  const take = useCallback((next: EmployeeDossierView) => { setView(next); setDraft(next.dossier); setTyped({}); setRevealed(null); setProblem(null); setStatus("ready") }, [])
  const load = useCallback(async () => {
    const read = ++reads.current
    setStatus("loading")
    try {
      const response = await fetch(url, { cache: "no-store" })
      const body = await response.json().catch(() => null)
      if (read !== reads.current) return
      if (!response.ok || body?.success !== true || !body.data?.dossier || !body.data?.masked) { setStatus("failed"); return }
      take(body.data as EmployeeDossierView); setNotice(null)
    } catch { if (read === reads.current) setStatus("failed") }
  }, [url, take])
  useEffect(() => { void load(); return () => { reads.current += 1 } }, [load])

  const dirty = useMemo(() => !!view && !!draft && (Object.keys(typed).length > 0 || JSON.stringify(draft) !== JSON.stringify(view.dossier)), [view, draft, typed])
  useEffect(() => {
    if (!dirty) return
    const ask = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener("beforeunload", ask)
    return () => window.removeEventListener("beforeunload", ask)
  }, [dirty])
  const change = useCallback((next: EmployeeDossier) => { setDraft(next); setProblem(null); setNotice(null) }, [])
  const type = useCallback((key: DossierSecret, value: string | undefined) => {
    setTyped((current) => { const next = { ...current }; if (value === undefined) delete next[key]; else next[key] = value; return next })
    setProblem(null); setNotice(null)
  }, [])
  const reveal = useCallback(async () => {
    setBusy(true)
    try {
      const response = await fetch(`${url}/reveal`, { method: "POST" })
      const body = await response.json().catch(() => null)
      if (response.ok && body?.success === true && body.data) setRevealed(body.data as DossierSecrets)
      else setNotice({ tone: "bad", key: "revealFailed" })
    } catch { setNotice({ tone: "bad", key: "revealFailed" }) }
    finally { setBusy(false) }
  }, [url])
  const save = useCallback(async (): Promise<DossierProblem | null> => {
    if (!view || !draft || busy) return null
    const body = dossierBody(draft, typed, view.version)
    const parsed = employeeDossierInput.safeParse(body)
    const wrong = parsed.success ? dossierProblem(parsed.data, today) : dossierParseProblem(parsed.error)
    if (wrong) { setProblem(wrong); setNotice(null); return wrong }
    setBusy(true); setNotice(null)
    try {
      const response = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      const result = await response.json().catch(() => null)
      if (response.ok && result?.success === true && result.data?.dossier) { take(result.data as EmployeeDossierView); setNotice({ tone: "ok", key: "saved" }); return null }
      if (result?.code === "MTM_ATTENDANCE_DOSSIER_INVALID" && typeof result.field === "string" && result.field) {
        const refused: DossierProblem = { field: result.field, code: result.problem ?? "INVALID" }
        setProblem(refused); return refused
      }
      setNotice({ tone: "bad", key: result?.code === "MTM_ATTENDANCE_DOSSIER_STALE" ? "stale" : result?.code === "MTM_ATTENDANCE_DOSSIER_OWN" ? "own" : "saveFailed" })
    } catch { setNotice({ tone: "bad", key: "saveFailed" }) }
    finally { setBusy(false) }
    return null
  }, [view, draft, typed, busy, today, url, take])

  return { status, view, draft, typed, revealed, problem, notice, busy, dirty, today, reload: () => void load(), change, type, reveal: () => void reveal(), hide: () => setRevealed(null), save }
}

/** One line over the card's tabs: how much of the file is there and what is not — each missing part opens its field. */
export function DossierSummary({ state, onOpen }: { state: DossierState; onOpen: (tab: DossierTab, field: string) => void }) {
  const t = useTranslations("personnelDossier")
  const view = state.view
  if (!view) return null
  const { percent, missing } = view.completeness
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border bg-card px-4 py-3 text-sm" data-testid="dossier-summary">
    <span aria-hidden="true" className="h-2 w-24 shrink-0 overflow-hidden rounded-full bg-muted"><i className={`block h-full rounded-full ${missing.length ? "bg-amber-500" : "bg-emerald-600"}`} style={{ width: `${percent}%` }} /></span>
    <b>{missing.length ? t("filled", { percent }) : t("complete")}</b>
    {missing.length ? <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">{t("missingLead")}
      {missing.map((gap) => <button key={gap} type="button" className="min-h-8 rounded-full border border-border px-3 text-xs font-semibold text-amber-700 hover:border-foreground hover:text-foreground dark:text-amber-400"
        data-testid={`dossier-gap-${gap}`} onClick={() => onOpen(dossierTabOf(GAP_FIELD[gap]), GAP_FIELD[gap])}>{t(`gap.${gap}`)}</button>)}</span> : null}
  </div>
}

function Section({ title, icon, children, testId, wide }: { title: string; icon: ReactNode; children: ReactNode; testId: string; wide?: boolean }) {
  return <section className={`flex flex-col gap-4 rounded-2xl border bg-card p-5 ${wide ? "lg:col-span-2" : ""}`} data-testid={testId}>
    <h2 className="flex items-center gap-2 text-base font-semibold"><span className="flex h-8 w-8 items-center justify-center rounded-lg text-orange-700 dark:text-orange-300" aria-hidden="true">{icon}</span>{title}</h2>
    {children}
  </section>
}

type Words = ReturnType<typeof useTranslations>
const label = (field: string, text: string) => <label htmlFor={fieldId(field)} className="text-sm font-medium">{text}</label>
/** How a field says what is wrong with it: the outline and the line under it. */
function fieldMarks(problem: DossierProblem | null, t: Words) {
  const wrong = (field: string) => (problem?.field === field ? problem : null)
  return {
    outline: (field: string) => (wrong(field) ? PROBLEM_FIELD : ""),
    said: (field: string) => (wrong(field) ? <FieldProblem text={t(`problem.${wrong(field)!.code}`)} testId="dossier-problem" /> : null),
  }
}
// The fields are components of the module, not of the panel's render: a component made anew on every
// keystroke is a new input each time, and the cursor leaves it.
const PanelContext = createContext<{ state: DossierState; locked: boolean } | null>(null)
function usePanelField() {
  const { state, locked } = useContext(PanelContext)!, t = useTranslations("personnelDossier")
  return { state, locked, t, ...fieldMarks(state.problem, t) }
}
function Text({ field, text, value, onChange, hint, max = 200, type = "text", wide }: { field: string; text: string; value: string | null; onChange: (value: string | null) => void; hint?: string; max?: number; type?: "text" | "date" | "tel"; wide?: boolean }) {
  const { locked, outline, said } = usePanelField()
  return <div className={`space-y-1.5 ${wide ? "sm:col-span-2" : ""}`}>{label(field, text)}
    <Input id={fieldId(field)} type={type} maxLength={type === "date" ? undefined : max} autoComplete={NO_AUTOFILL} className={`min-h-11 ${outline(field)}`} disabled={locked} value={value ?? ""} onChange={(event) => onChange(event.target.value || null)} />
    {said(field)}{hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}</div>
}
function Choice<V extends string>({ field, text, value, options, name, onChange }: { field: string; text: string; value: V | null; options: readonly V[]; name: (value: V) => string; onChange: (value: V | null) => void }) {
  const { locked, outline, said, t } = usePanelField()
  return <div className="space-y-1.5">{label(field, text)}
    <select id={fieldId(field)} className={`${SELECT} ${outline(field)}`} disabled={locked} value={value ?? ""} onChange={(event) => onChange((event.target.value || null) as V | null)}>
      <option value="">{t("notChosen")}</option>{options.map((option) => <option key={option} value={option}>{name(option)}</option>)}</select>{said(field)}</div>
}
/** A number that is kept is shown as dots until someone asks for it or types a new one over it. */
function Secret({ field, secret, text, hint }: { field: string; secret: DossierSecret; text: string; hint?: string }) {
  const { state, locked, outline, said, t } = usePanelField()
  const { typed, revealed, busy } = state, view = state.view!
  const kept = view.masked[secret], typing = typed[secret] !== undefined
  if (kept && !typing) return <div className="space-y-1.5" data-testid={`dossier-secret-${secret}`}><span className="block text-sm font-medium">{text}</span>
    <div className={`flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-muted/50 px-3 text-sm ${outline(field)}`}><span id={fieldId(field)} tabIndex={-1} className="font-mono tabular-nums tracking-wide" data-testid={`dossier-secret-${secret}-value`}>{revealed ? revealed[secret] ?? kept : kept}</span>
      <button type="button" className="min-h-9 font-semibold text-primary hover:underline disabled:opacity-60" disabled={busy} onClick={revealed ? state.hide : state.reveal}>{t(revealed ? "hide" : "show")}</button>
      {view.editable ? <button type="button" className="min-h-9 font-semibold text-primary hover:underline disabled:opacity-60" disabled={busy} onClick={() => state.type(secret, revealed?.[secret] ?? "")}>{t("change")}</button> : null}</div>
    {said(field)}</div>
  return <div className="space-y-1.5" data-testid={`dossier-secret-${secret}`}>{label(field, text)}
    <Input id={fieldId(field)} maxLength={40} autoComplete={NO_AUTOFILL} className={`min-h-11 font-mono ${outline(field)}`} disabled={locked} value={typed[secret] ?? ""} onChange={(event) => state.type(secret, event.target.value)} />
    {said(field)}
    {kept ? <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">{t("clearHint")}<button type="button" className="min-h-8 font-semibold text-primary hover:underline" onClick={() => state.type(secret, undefined)}>{t("keep")}</button></p>
      : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}</div>
}

/** The four tabs' fields. `tab` null — another tab of the card is open: nothing is drawn, the draft stays. */
export function DossierPanel({ state, tab }: { state: DossierState; tab: DossierTab | null }) {
  const t = useTranslations("personnelDossier")
  const { draft, view, problem, busy } = state
  if (!tab) return null
  if (!draft || !view) return <div className="rounded-2xl border bg-card p-5 text-sm" data-testid="dossier-panel">
    {state.status === "failed" ? <p role="alert" className="flex flex-wrap items-center gap-3 text-destructive">{t("loadFailed")}<Button type="button" variant="outline" className="min-h-10 rounded-full" onClick={state.reload}>{t("retry")}</Button></p>
      : <p role="status" className="text-muted-foreground">{t("loading")}</p>}</div>

  const locked = !view.editable || busy
  const { outline, said } = fieldMarks(problem, t)
  const patch = <S extends keyof EmployeeDossier>(section: S, values: Partial<EmployeeDossier[S]>) => state.change({ ...draft, [section]: { ...(draft[section] as object), ...values } })

  const own = !view.editable ? <p className="rounded-xl border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm" data-testid="dossier-own">{t("own")}</p> : null
  const shown = (name: DossierTab) => (tab === name ? "grid items-start gap-5 lg:grid-cols-2" : "hidden")
  const { person, family, education, military, contract } = draft

  return <PanelContext.Provider value={{ state, locked }}><div className="space-y-5" data-testid="dossier-panel">
    {own}
    <div className={shown("person")} data-testid="dossier-tab-person">
      <Section title={t("sectionDocument")} icon={<IdCard className="h-4 w-4" />} testId="dossier-section-document">
        <div className="grid gap-4 sm:grid-cols-2">
          <Text field="person.legalName" text={t("legalName")} hint={t("legalNameHint")} wide value={person.legalName} onChange={(legalName) => patch("person", { legalName })} />
          <Text field="person.birthDate" text={t("birthDate")} type="date" value={person.birthDate} onChange={(birthDate) => patch("person", { birthDate })} />
          <Choice field="person.gender" text={t("gender")} value={person.gender} options={DOSSIER_GENDERS} name={(value) => t(`genders.${value}`)} onChange={(gender) => patch("person", { gender })} />
          <Text field="person.citizenship" text={t("citizenship")} max={80} value={person.citizenship} onChange={(citizenship) => patch("person", { citizenship })} />
          <Choice field="person.docKind" text={t("docKind")} value={person.docKind} options={DOSSIER_DOC_KINDS} name={(value) => t(`docKinds.${value}`)} onChange={(docKind) => patch("person", { docKind })} />
          <Secret field="person.fin" secret="fin" text={t("fin")} hint={t("finHint")} />
          <Secret field="person.docNumber" secret="docNumber" text={t("docNumber")} />
          <Text field="person.docIssuedOn" text={t("docIssuedOn")} type="date" value={person.docIssuedOn} onChange={(docIssuedOn) => patch("person", { docIssuedOn })} />
          <Text field="person.docIssuedBy" text={t("docIssuedBy")} value={person.docIssuedBy} onChange={(docIssuedBy) => patch("person", { docIssuedBy })} />
        </div>
        <p className="flex items-start gap-2 text-xs text-muted-foreground"><ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("revealNote")}</p>
      </Section>
      <Section title={t("sectionAddress")} icon={<Home className="h-4 w-4" />} testId="dossier-section-address">
        <div className="grid gap-4 sm:grid-cols-2">
          <Text field="person.registeredAddress" text={t("registeredAddress")} max={500} wide value={person.registeredAddress} onChange={(registeredAddress) => patch("person", { registeredAddress })} />
          <Text field="person.livingAddress" text={t("livingAddress")} hint={t("livingAddressHint")} max={500} wide value={person.livingAddress} onChange={(livingAddress) => patch("person", { livingAddress })} />
        </div>
        <h3 className="flex items-center gap-2 border-t pt-4 text-sm font-semibold"><HeartHandshake className="h-4 w-4 text-orange-700 dark:text-orange-300" aria-hidden="true" />{t("emergencyTitle")}</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Text field="person.emergencyName" text={t("emergencyName")} value={person.emergencyName} onChange={(emergencyName) => patch("person", { emergencyName })} />
          <Text field="person.emergencyRelation" text={t("emergencyRelation")} max={80} value={person.emergencyRelation} onChange={(emergencyRelation) => patch("person", { emergencyRelation })} />
          <Text field="person.emergencyPhone" text={t("emergencyPhone")} type="tel" max={40} value={person.emergencyPhone} onChange={(emergencyPhone) => patch("person", { emergencyPhone })} />
        </div>
      </Section>
    </div>

    <div className={shown("family")} data-testid="dossier-tab-family">
      <Section title={t("sectionFamily")} icon={<Users className="h-4 w-4" />} testId="dossier-section-family" wide>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Choice field="family.maritalStatus" text={t("maritalStatus")} value={family.maritalStatus} options={DOSSIER_MARITAL} name={(value) => t(`marital.${value}`)} onChange={(maritalStatus) => patch("family", { maritalStatus })} />
        </div>
        {family.members.length ? <ul className="space-y-3" aria-label={t("sectionMembers")}>{family.members.map((member, index) => {
          const set = (values: Partial<typeof member>) => patch("family", { members: family.members.map((item, at) => (at === index ? { ...item, ...values } : item)) })
          return <li key={index} className="grid items-end gap-3 rounded-xl bg-muted/40 p-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,11rem)_auto]" data-testid="dossier-member">
            <div className="space-y-1.5">{label(`family.members.${index}.relation`, t("memberRelation"))}
              <select id={fieldId(`family.members.${index}.relation`)} className={SELECT} disabled={locked} value={member.relation} onChange={(event) => set({ relation: event.target.value as typeof member.relation })}>
                {DOSSIER_RELATIONS.map((relation) => <option key={relation} value={relation}>{t(`relations.${relation}`)}</option>)}</select></div>
            <div className="space-y-1.5">{label(`family.members.${index}.name`, t("memberName"))}
              <Input id={fieldId(`family.members.${index}.name`)} maxLength={200} autoComplete={NO_AUTOFILL} className={`min-h-11 ${outline(`family.members.${index}.name`)}`} disabled={locked} value={member.name} onChange={(event) => set({ name: event.target.value })} />{said(`family.members.${index}.name`)}</div>
            <div className="space-y-1.5">{label(`family.members.${index}.birthDate`, t("memberBirthDate"))}
              <Input id={fieldId(`family.members.${index}.birthDate`)} type="date" className={`min-h-11 ${outline(`family.members.${index}.birthDate`)}`} disabled={locked} value={member.birthDate ?? ""} onChange={(event) => set({ birthDate: event.target.value || null })} />{said(`family.members.${index}.birthDate`)}</div>
            <Button type="button" variant="ghost" className="min-h-11 gap-1.5 text-destructive hover:text-destructive" disabled={locked} aria-label={t("removeNamed", { name: member.name || t(`relations.${member.relation}`) })}
              onClick={() => patch("family", { members: family.members.filter((_, at) => at !== index) })}><Trash2 className="h-4 w-4" aria-hidden="true" />{t("remove")}</Button>
          </li>
        })}</ul> : <p className="text-sm text-muted-foreground">{t("noMembers")}</p>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button id={fieldId("family.add")} type="button" variant="outline" className="min-h-11 gap-1.5 rounded-full" disabled={locked || family.members.length >= DOSSIER_MAX_MEMBERS}
            onClick={() => patch("family", { members: [...family.members, { relation: "child", name: "", birthDate: null }] })}><Plus className="h-4 w-4" aria-hidden="true" />{t("addMember")}</Button>
          <p className="text-sm" data-testid="dossier-children"><b className="tabular-nums">{t("childrenUnder14", { count: childrenUnder(draft, state.today) })}</b> <span className="text-muted-foreground">{t("childrenNote")}</span></p>
        </div>
      </Section>
    </div>

    <div className={shown("education")} data-testid="dossier-tab-education">
      <Section title={t("sectionEducation")} icon={<GraduationCap className="h-4 w-4" />} testId="dossier-section-education" wide>
        {education.length ? <ul className="space-y-3" aria-label={t("sectionEducation")}>{education.map((entry, index) => {
          const set = (values: Partial<typeof entry>) => state.change({ ...draft, education: education.map((item, at) => (at === index ? { ...item, ...values } : item)) })
          return <li key={index} className="grid items-end gap-3 rounded-xl bg-muted/40 p-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,7rem)_auto]" data-testid="dossier-education">
            <div className="space-y-1.5">{label(`education.${index}.level`, t("educationLevel"))}
              <select id={fieldId(`education.${index}.level`)} className={SELECT} disabled={locked} value={entry.level} onChange={(event) => set({ level: event.target.value as typeof entry.level })}>
                {DOSSIER_EDUCATION_LEVELS.map((level) => <option key={level} value={level}>{t(`educationLevels.${level}`)}</option>)}</select></div>
            <div className="space-y-1.5">{label(`education.${index}.institution`, t("institution"))}
              <Input id={fieldId(`education.${index}.institution`)} maxLength={200} autoComplete={NO_AUTOFILL} className={`min-h-11 ${outline(`education.${index}.institution`)}`} disabled={locked} value={entry.institution} onChange={(event) => set({ institution: event.target.value })} />{said(`education.${index}.institution`)}</div>
            <div className="space-y-1.5">{label(`education.${index}.speciality`, t("speciality"))}
              <Input id={fieldId(`education.${index}.speciality`)} maxLength={200} autoComplete={NO_AUTOFILL} className="min-h-11" disabled={locked} value={entry.speciality ?? ""} onChange={(event) => set({ speciality: event.target.value || null })} /></div>
            <div className="space-y-1.5">{label(`education.${index}.graduatedYear`, t("graduatedYear"))}
              <Input id={fieldId(`education.${index}.graduatedYear`)} inputMode="numeric" maxLength={4} className={`min-h-11 tabular-nums ${outline(`education.${index}.graduatedYear`)}`} disabled={locked} value={entry.graduatedYear ?? ""}
                onChange={(event) => { const digits = event.target.value.replace(/\D/g, "").slice(0, 4); set({ graduatedYear: digits ? Number(digits) : null }) }} />{said(`education.${index}.graduatedYear`)}</div>
            <Button type="button" variant="ghost" className="min-h-11 gap-1.5 text-destructive hover:text-destructive" disabled={locked} aria-label={t("removeNamed", { name: entry.institution || t(`educationLevels.${entry.level}`) })}
              onClick={() => state.change({ ...draft, education: education.filter((_, at) => at !== index) })}><Trash2 className="h-4 w-4" aria-hidden="true" />{t("remove")}</Button>
          </li>
        })}</ul> : <p className="text-sm text-muted-foreground">{t("noEducation")}</p>}
        <div><Button id={fieldId("education.add")} type="button" variant="outline" className="min-h-11 gap-1.5 rounded-full" disabled={locked || education.length >= DOSSIER_MAX_EDUCATION}
          onClick={() => state.change({ ...draft, education: [...education, { level: "bachelor", institution: "", speciality: null, graduatedYear: null }] })}><Plus className="h-4 w-4" aria-hidden="true" />{t("addEducation")}</Button></div>
      </Section>
      <Section title={t("sectionMilitary")} icon={<BookOpen className="h-4 w-4" />} testId="dossier-section-military" wide>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Choice field="military.status" text={t("militaryStatus")} value={military.status} options={DOSSIER_MILITARY} name={(value) => t(`military.${value}`)} onChange={(status) => patch("military", { status })} />
          <Text field="military.ticketNumber" text={t("ticketNumber")} max={60} value={military.ticketNumber} onChange={(ticketNumber) => patch("military", { ticketNumber })} />
          <Text field="military.rank" text={t("rank")} max={80} value={military.rank} onChange={(rank) => patch("military", { rank })} />
        </div>
      </Section>
    </div>

    <div className={shown("contract")} data-testid="dossier-tab-contract">
      <Section title={t("sectionContract")} icon={<FileSignature className="h-4 w-4" />} testId="dossier-section-contract" wide>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Text field="contract.number" text={t("contractNumber")} max={60} value={contract.number} onChange={(number) => patch("contract", { number })} />
          <Text field="contract.signedOn" text={t("signedOn")} type="date" value={contract.signedOn} onChange={(signedOn) => patch("contract", { signedOn })} />
          <Choice field="contract.term" text={t("term")} value={contract.term} options={DOSSIER_CONTRACT_TERMS} name={(value) => t(`terms.${value}`)} onChange={(term) => patch("contract", { term })} />
          {contract.term === "fixed" ? <Text field="contract.endsOn" text={t("endsOn")} type="date" value={contract.endsOn} onChange={(endsOn) => patch("contract", { endsOn })} /> : null}
          <div className="space-y-1.5">{label("contract.probationMonths", t("probationMonths"))}
            <Input id={fieldId("contract.probationMonths")} inputMode="numeric" maxLength={2} className={`min-h-11 tabular-nums ${outline("contract.probationMonths")}`} disabled={locked} value={contract.probationMonths ?? ""}
              onChange={(event) => { const digits = event.target.value.replace(/\D/g, "").slice(0, 2); patch("contract", { probationMonths: digits ? Number(digits) : null }) }} />
            {said("contract.probationMonths")}<p className="text-xs text-muted-foreground">{t("probationHint", { max: DOSSIER_MAX_PROBATION_MONTHS })}</p></div>
          <Choice field="contract.regime" text={t("regime")} value={contract.regime} options={DOSSIER_REGIMES} name={(value) => t(`regimes.${value}`)} onChange={(regime) => patch("contract", { regime })} />
          <Choice field="contract.workplace" text={t("workplace")} value={contract.workplace} options={DOSSIER_WORKPLACES} name={(value) => t(`workplaces.${value}`)} onChange={(workplace) => patch("contract", { workplace })} />
          <Secret field="contract.ssn" secret="ssn" text={t("ssn")} />
        </div>
      </Section>
    </div>
  </div></PanelContext.Provider>
}

/** Bring a field of the file into view once its tab is drawn. */
export function jumpToDossierField(field: string) {
  window.setTimeout(() => { jumpToProblem(fieldId(field)) }, 60)
}
