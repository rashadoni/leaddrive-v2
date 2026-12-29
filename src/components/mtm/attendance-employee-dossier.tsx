"use client"

/**
 * Personnel → an employee's card → the personal file (src/lib/mtm/employee-dossier.ts; owner 2026-12-20, mock
 * «Панель, карточка сотрудника, SİMA» — «Давай»): five sections of the card — the document, the address, family,
 * education and military registration, the labour contract.
 *
 * Since 2026-12-22 a section opens as plain text and turns into fields on «Dəyiş» (owner on the card in tabs: «как же
 * запутаны тут карточки»; mock `docs/mockups/personnel-card` — «Давай»), and what is missing is asked for one
 * question at a time (`DossierGuide`).
 *
 * One file, one draft: the sections are views of it, so moving between them loses nothing. The FİN, the document's
 * number and the insurance number are shown as `••••567`; «Show» asks the server for the whole numbers (and the
 * server writes who asked), «Change» types a new one over the kept one. What is wrong is said at the field itself,
 * in whichever section it is.
 */
import Link from "next/link"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CheckCircle2, Plus, ShieldCheck, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { createDateFormatter } from "@/lib/format-date"
import {
  DOSSIER_CONTRACT_TERMS, DOSSIER_DOC_KINDS, DOSSIER_EDUCATION_LEVELS, DOSSIER_ESSENTIALS, DOSSIER_GENDERS, DOSSIER_MARITAL, DOSSIER_MAX_EDUCATION, DOSSIER_MAX_MEMBERS,
  DOSSIER_MAX_PROBATION_MONTHS, DOSSIER_MILITARY, DOSSIER_REGIMES, DOSSIER_RELATIONS, DOSSIER_WORKPLACES, childrenUnder, dossierBody, dossierParseProblem,
  dossierProblem, employeeDossierInput, type DossierGap, type DossierProblem, type DossierSecret, type DossierSecrets, type EmployeeDossier, type EmployeeDossierView,
} from "@/lib/mtm/employee-dossier"

const ENDPOINT = "/api/v1/mtm/attendance/employees"
const SELECT = "min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60"
export const DOSSIER_TABS = ["person", "address", "family", "education", "contract"] as const
export type DossierTab = (typeof DOSSIER_TABS)[number]

const ADDRESS_KEYS = ["registeredAddress", "livingAddress", "emergencyName", "emergencyRelation", "emergencyPhone"] as const
/** The section a field of the file is in: military registration shares the education one. */
export function dossierTabOf(field: string): DossierTab {
  const [section, key] = field.split(".")
  return section === "person" && (ADDRESS_KEYS as readonly string[]).includes(key ?? "") ? "address" : section === "family" ? "family" : section === "education" || section === "military" ? "education" : section === "contract" ? "contract" : "person"
}
/** The numbers kept behind dots that a section shows. */
const TAB_SECRETS: Record<DossierTab, readonly DossierSecret[]> = { person: ["fin", "docNumber"], address: [], family: [], education: [], contract: ["ssn"] }
/** What one section holds of the file. */
function tabPart(dossier: EmployeeDossier, tab: DossierTab): Partial<EmployeeDossier> {
  if (tab === "family") return { family: dossier.family }
  if (tab === "education") return { education: dossier.education, military: dossier.military }
  if (tab === "contract") return { contract: dossier.contract }
  const address = tab === "address"
  return { person: Object.fromEntries(Object.entries(dossier.person).filter(([key]) => (ADDRESS_KEYS as readonly string[]).includes(key) === address)) as unknown as EmployeeDossier["person"] }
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
  /** Saves; a refused field comes back, so the page can open its section and bring it into view. */
  save: () => Promise<DossierProblem | "failed" | null>
  /** Saves one missing part, asked for on its own; a refusal comes back and nothing of it is kept. */
  fill: (gap: DossierGap, answer: DossierAnswer) => Promise<DossierProblem | "failed" | null>
  /** Whether a section holds changes that are not saved. */
  changed: (tab: DossierTab) => boolean
  /** Puts a section back as the server keeps it. */
  revert: (tab: DossierTab) => void
}
/** What the guide's question was answered with; `level` — only for the education question. */
export type DossierAnswer = { value: string; level?: EmployeeDossier["education"][number]["level"] }
/** The file with one missing part answered. */
function answered(dossier: EmployeeDossier, gap: DossierGap, { value, level }: DossierAnswer): EmployeeDossier {
  if (gap === "maritalStatus") return { ...dossier, family: { ...dossier.family, maritalStatus: value as EmployeeDossier["family"]["maritalStatus"] } }
  if (gap === "education") return { ...dossier, education: [...dossier.education, { level: level ?? "bachelor", institution: value, speciality: null, graduatedYear: null }] }
  if (gap === "contractNumber" || gap === "contractSignedOn") return { ...dossier, contract: { ...dossier.contract, [gap === "contractNumber" ? "number" : "signedOn"]: value } }
  return gap === "fin" || gap === "docNumber" ? dossier : { ...dossier, person: { ...dossier.person, [gap]: value } }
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
  // `keep`: a refusal stays on the draft's field. The guide shows its own refusal and keeps nothing of the answer.
  const put = useCallback(async (nextDraft: EmployeeDossier, nextTyped: Partial<Record<DossierSecret, string>>, keep: boolean): Promise<DossierProblem | "failed" | null> => {
    if (!view || busy) return "failed"
    const body = dossierBody(nextDraft, nextTyped, view.version)
    const parsed = employeeDossierInput.safeParse(body)
    const wrong = parsed.success ? dossierProblem(parsed.data, today) : dossierParseProblem(parsed.error)
    if (wrong) { if (keep) setProblem(wrong); setNotice(null); return wrong }
    setBusy(true); setNotice(null)
    try {
      const response = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      const result = await response.json().catch(() => null)
      if (response.ok && result?.success === true && result.data?.dossier) { take(result.data as EmployeeDossierView); setNotice({ tone: "ok", key: "saved" }); return null }
      if (result?.code === "MTM_ATTENDANCE_DOSSIER_INVALID" && typeof result.field === "string" && result.field) {
        const refused: DossierProblem = { field: result.field, code: result.problem ?? "INVALID" }
        if (keep) setProblem(refused)
        return refused
      }
      setNotice({ tone: "bad", key: result?.code === "MTM_ATTENDANCE_DOSSIER_STALE" ? "stale" : result?.code === "MTM_ATTENDANCE_DOSSIER_OWN" ? "own" : "saveFailed" })
    } catch { setNotice({ tone: "bad", key: "saveFailed" }) }
    finally { setBusy(false) }
    return "failed"
  }, [view, busy, today, url, take])
  const save = useCallback(async () => (draft ? put(draft, typed, true) : "failed" as const), [draft, typed, put])
  const fill = useCallback(async (gap: DossierGap, answer: DossierAnswer) => {
    if (!draft) return "failed" as const
    return put(answered(draft, gap, answer), gap === "fin" || gap === "docNumber" ? { ...typed, [gap]: answer.value } : typed, false)
  }, [draft, typed, put])
  const changed = useCallback((tab: DossierTab) => !!view && !!draft
    && (TAB_SECRETS[tab].some((key) => typed[key] !== undefined) || JSON.stringify(tabPart(draft, tab)) !== JSON.stringify(tabPart(view.dossier, tab))), [view, draft, typed])
  const revert = useCallback((tab: DossierTab) => {
    if (!view || !draft) return
    const part = tabPart(view.dossier, tab)
    setDraft({ ...draft, ...part, person: { ...draft.person, ...part.person } })
    setTyped((current) => { const next = { ...current }; for (const key of TAB_SECRETS[tab]) delete next[key]; return next })
    setProblem(null); setNotice(null)
  }, [view, draft])

  return { status, view, draft, typed, revealed, problem, notice, busy, dirty, today, reload: () => void load(), change, type, reveal: () => void reveal(), hide: () => setRevealed(null), save, fill, changed, revert }
}

const isDay = (gap: DossierGap) => gap === "birthDate" || gap === "contractSignedOn"
/**
 * What the file still lacks, and one button that asks for it: a question at a time, where to look for the answer,
 * saved at once. Nobody has to know which section a field lives in.
 */
export function DossierGuide({ state, agentId, onOpen }: { state: DossierState; agentId: string; onOpen: (tab: DossierTab, field: string) => void }) {
  const t = useTranslations("personnelDossier"), a = useTranslations("personnelFiles")
  const [asking, setAsking] = useState<DossierGap | null>(null), [value, setValue] = useState(""), [level, setLevel] = useState<NonNullable<DossierAnswer["level"]>>("bachelor")
  const [wrong, setWrong] = useState<string | null>(null)
  const input = useRef<HTMLInputElement & HTMLSelectElement>(null), view = state.view
  useEffect(() => { if (asking) input.current?.focus() }, [asking])
  if (!view) return null
  const { missing, percent } = view.completeness, asked = view.fileRequest ?? null
  const gap = asking && missing.includes(asking) ? asking : null
  const ask = (next: DossierGap | null) => { setAsking(next); setValue(""); setWrong(null) }
  const after = (current: DossierGap) => { const at = DOSSIER_ESSENTIALS.indexOf(current); return missing.find((item) => DOSSIER_ESSENTIALS.indexOf(item) > at) ?? null }
  async function answer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!gap || state.busy) return
    if (!value.trim()) { setWrong(t("askEmpty")); return }
    const next = after(gap) ?? missing.find((item) => item !== gap) ?? null
    const refused = await state.fill(gap, { value: value.trim(), level })
    if (!refused) { setWrong(null); setValue(""); setAsking(next); return }
    if (refused === "failed") return
    // Something else in the file, changed earlier and not saved, is what is refused: that field says it.
    const own = gap === "education" ? refused.field.startsWith("education.") : refused.field === GAP_FIELD[gap]
    if (own) { setWrong(t(`problem.${refused.code}`)); return }
    ask(null); onOpen(dossierTabOf(refused.field), refused.field); void state.save()
  }
  const bits = <span aria-hidden="true" className="mt-3 flex max-w-md gap-1.5">{DOSSIER_ESSENTIALS.map((key, at) => <i key={key} className={`h-2 flex-1 rounded-full ${at >= DOSSIER_ESSENTIALS.length - missing.length ? "bg-zinc-200 dark:bg-zinc-700" : missing.length ? "bg-orange-600" : "bg-emerald-600"}`} />)}</span>
  const failed = state.notice?.tone === "bad" && gap ? <p role="alert" className="mt-2 text-sm font-medium text-destructive">{t(state.notice.key)}</p> : null
  if (!missing.length) return <div className="rounded-2xl border border-l-4 border-l-emerald-600 px-5 py-4" data-testid="dossier-summary">
    <b className="flex items-center gap-2 text-base"><CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />{t("complete")}</b><p className="text-sm text-muted-foreground">{t("completeHint")}</p>{bits}</div>
  if (gap) return <form onSubmit={(event) => void answer(event)} className="rounded-2xl border border-l-4 border-l-orange-600 px-5 py-4" data-testid="dossier-ask" noValidate>
    <p className="text-sm text-muted-foreground">{t("askLeft", { count: missing.length })}</p>
    <label htmlFor="dossier-answer" className="mt-1 block text-xl font-bold">{t(`ask.${gap}`)}</label><p className="text-sm text-muted-foreground">{t(`askHint.${gap}`)}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2.5">
      {gap === "education" ? <select aria-label={t("educationLevel")} className={`${SELECT} min-h-12 flex-[1_1_10rem] sm:max-w-52`} value={level} onChange={(event) => setLevel(event.target.value as typeof level)}>
        {DOSSIER_EDUCATION_LEVELS.map((item) => <option key={item} value={item}>{t(`educationLevels.${item}`)}</option>)}</select> : null}
      {gap === "maritalStatus" ? <select ref={input} id="dossier-answer" className={`${SELECT} min-h-12 flex-[1_1_14rem] text-base ${wrong ? PROBLEM_FIELD : ""}`} value={value} onChange={(event) => { setValue(event.target.value); setWrong(null) }}>
        <option value="">{t("notChosen")}</option>{DOSSIER_MARITAL.map((item) => <option key={item} value={item}>{t(`marital.${item}`)}</option>)}</select>
        : <Input ref={input} id="dossier-answer" type={isDay(gap) ? "date" : "text"} maxLength={isDay(gap) ? undefined : gap === "registeredAddress" ? 500 : gap === "docNumber" ? 40 : gap === "contractNumber" ? 60 : 200} autoComplete={NO_AUTOFILL}
          className={`min-h-12 min-w-0 flex-[1_1_14rem] bg-background text-base ${wrong ? PROBLEM_FIELD : ""}`} value={value} onChange={(event) => { setValue(event.target.value); setWrong(null) }} />}
      <Button type="submit" className="min-h-12 rounded-full px-6" disabled={state.busy} data-testid="dossier-answer-save">{t(state.busy ? "saving" : "askSave")}</Button>
      <Button type="button" variant="ghost" className="min-h-12 rounded-full px-4" disabled={state.busy} onClick={() => ask(after(gap))} data-testid="dossier-answer-later">{t("askLater")}</Button></div>
    {wrong ? <FieldProblem text={wrong} testId="dossier-answer-problem" /> : null}{failed}{bits}
  </form>
  return <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border border-l-4 border-l-orange-600 px-5 py-4" data-testid="dossier-summary" data-percent={percent}>
    <div className="min-w-0 flex-[1_1_18rem]"><b className="text-lg">{t("missingCount", { count: missing.length })}</b>
      <p className="flex flex-wrap gap-x-1.5 text-sm text-muted-foreground">{missing.map((item, at) => <span key={item}><button type="button" className="min-h-6 underline decoration-dotted underline-offset-4 hover:text-foreground"
        data-testid={`dossier-gap-${item}`} onClick={() => onOpen(dossierTabOf(GAP_FIELD[item]), GAP_FIELD[item])}>{t(`gap.${item}`)}</button>{at < missing.length - 1 ? "," : ""}</span>)}</p>{bits}</div>
    {/* The person knows it better and types it themselves; HR fill in what is under their hand (docs/mockups/personnel-self-file). */}
    {view.editable ? <div className="flex flex-wrap items-center gap-2.5 max-sm:w-full">{asked && !asked.sent ? <span className="text-sm font-semibold text-muted-foreground" data-testid="dossier-asked">{a("cardWaiting", { answered: asked.answered, total: asked.total })}</span>
      : <Button asChild className="min-h-12 rounded-full px-6 max-sm:w-full"><Link href={`/mtm/attendance/people?tab=files&${asked ? `request=${encodeURIComponent(asked.id)}` : `ask=${encodeURIComponent(agentId)}`}`} prefetch={false} data-testid="dossier-ask-person">{a(asked ? "cardCheck" : "cardAsk")}</Link></Button>}
      <Button type="button" variant="outline" className="min-h-12 rounded-full px-6 max-sm:w-full" onClick={() => ask(missing[0]!)} data-testid="dossier-ask-start">{t("askStart")}</Button></div> : null}
  </div>
}

/** What a tile says of its section: what is missing first, else what is inside. */
export function dossierTile(state: DossierState, tab: DossierTab, t: Words): { text: string; missing: boolean } | null {
  const view = state.view
  if (!view) return null
  const gaps = view.completeness.missing.filter((gap) => dossierTabOf(GAP_FIELD[gap]) === tab)
  if (gaps.length) return { text: t("tileMissing", { fields: gaps.map((gap) => t(`gap.${gap}`)).join(", ") }), missing: true }
  const { person, family, education, contract } = view.dossier
  const text = tab === "person" ? [person.docKind ? t(`docKinds.${person.docKind}`) : null, view.masked.docNumber]
    : tab === "address" ? [person.livingAddress ?? person.registeredAddress]
      : tab === "family" ? [family.maritalStatus ? t(`marital.${family.maritalStatus}`) : null, view.childrenUnder14 ? t("childrenUnder14", { count: view.childrenUnder14 }) : null]
        : tab === "education" ? [t(`educationLevels.${education[0]!.level}`), education[0]!.speciality ?? education[0]!.institution]
          : [contract.number ? `№ ${contract.number}` : null, contract.term ? t(`terms.${contract.term}`) : null]
  return { text: text.filter(Boolean).join(" · "), missing: false }
}

/** A part of a section with a name of its own. */
function Part({ title, children, testId }: { title?: string; children: ReactNode; testId: string }) {
  return <section className="space-y-4 border-t pt-5 first:border-t-0 first:pt-0" data-testid={testId}>{title ? <h3 className="text-base font-semibold">{title}</h3> : null}{children}</section>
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

type Fact = { field: string; label: string; value: ReactNode; gap?: DossierGap; wide?: boolean }
/** A section as text: what is known, and in place of a missing essential — the button that writes it. */
function DossierFacts({ state, tab, onEdit }: { state: DossierState; tab: DossierTab; onEdit: (field?: string) => void }) {
  const t = useTranslations("personnelDossier"), locale = useLocale()
  const view = state.view!, { person, family, education, military, contract } = view.dossier, { missing } = view.completeness
  const day = (value: string | null) => (value ? createDateFormatter(locale, { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" }).format(new Date(`${value}T00:00:00Z`)) : null)
  const secret = (key: DossierSecret) => { const kept = view.masked[key]; return kept ? <span className="font-mono tracking-wide" data-testid={`dossier-fact-${key}`}>{state.revealed?.[key] ?? kept}</span> : null }
  const facts = (list: Fact[]) => <dl className="grid gap-x-7 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">{list.map(({ field, label: name, value, gap, wide }) => <div key={field} className={`min-w-0 ${wide ? "sm:col-span-2" : ""}`}>
    <dt className="text-sm text-muted-foreground">{name}</dt><dd className="mt-0.5 break-words text-base font-semibold">{value || (gap && missing.includes(gap) && view.editable
      ? <button type="button" className="min-h-10 rounded-xl border border-dashed border-orange-500 px-3.5 text-sm font-semibold text-orange-700 hover:border-solid dark:text-orange-300" data-testid={`dossier-need-${gap}`} onClick={() => onEdit(field)}>{t("write")}</button>
      : <span className="font-normal text-muted-foreground">—</span>)}</dd></div>)}</dl>
  const numbers = TAB_SECRETS[tab].some((key) => view.masked[key]) ? <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"><ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
    <button type="button" className="min-h-10 font-semibold text-primary hover:underline disabled:opacity-60" disabled={state.busy} onClick={state.revealed ? state.hide : state.reveal} data-testid="dossier-reveal">{t(state.revealed ? "hideNumbers" : "showNumbers")}</button>{t("revealShort")}</p> : null
  const row = "flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-xl bg-muted/50 px-4 py-3"
  return <div className="space-y-5" data-testid={`dossier-view-${tab}`}>
    {tab === "person" ? facts([
      { field: "person.legalName", label: t("legalName"), value: person.legalName, gap: "legalName" }, { field: "person.birthDate", label: t("birthDate"), value: day(person.birthDate), gap: "birthDate" },
      { field: "person.gender", label: t("gender"), value: person.gender && t(`genders.${person.gender}`) }, { field: "person.citizenship", label: t("citizenship"), value: person.citizenship },
      { field: "person.docKind", label: t("docKind"), value: person.docKind && t(`docKinds.${person.docKind}`) }, { field: "person.fin", label: t("fin"), value: secret("fin"), gap: "fin" },
      { field: "person.docNumber", label: t("docNumber"), value: secret("docNumber"), gap: "docNumber" }, { field: "person.docIssuedOn", label: t("docIssuedOn"), value: day(person.docIssuedOn) }, { field: "person.docIssuedBy", label: t("docIssuedBy"), value: person.docIssuedBy }, { field: "person.docExpiresOn", label: t("docExpiresOn"), value: day(person.docExpiresOn) },
    ]) : tab === "address" ? <><Part testId="dossier-facts-address">{facts([
      { field: "person.registeredAddress", label: t("registeredAddress"), value: person.registeredAddress, gap: "registeredAddress" }, { field: "person.livingAddress", label: t("livingAddress"), value: person.livingAddress }])}</Part>
      <Part title={t("emergencyTitle")} testId="dossier-facts-emergency">{facts([{ field: "person.emergencyName", label: t("emergencyName"), value: person.emergencyName }, { field: "person.emergencyRelation", label: t("emergencyRelation"), value: person.emergencyRelation },
        { field: "person.emergencyPhone", label: t("emergencyPhone"), value: person.emergencyPhone }])}</Part></>
    : tab === "family" ? <>{facts([{ field: "family.maritalStatus", label: t("maritalStatus"), value: family.maritalStatus && t(`marital.${family.maritalStatus}`), gap: "maritalStatus" }])}
      {family.members.length ? <ul className="space-y-2" aria-label={t("sectionMembers")}>{family.members.map((member, at) => <li key={at} className={row}><b>{member.name}</b><span className="text-sm text-muted-foreground">{[t(`relations.${member.relation}`), day(member.birthDate)].filter(Boolean).join(", ")}</span></li>)}</ul>
        : <p className="text-sm text-muted-foreground">{t("noMembers")}</p>}
      <p className="text-sm" data-testid="dossier-children"><b className="tabular-nums">{t("childrenUnder14", { count: view.childrenUnder14 })}</b> <span className="text-muted-foreground">{t("childrenNote")}</span></p></>
    : tab === "education" ? <><Part testId="dossier-facts-education">{education.length ? <ul className="space-y-2" aria-label={t("sectionEducation")}>{education.map((entry, at) => <li key={at} className={row}><b>{entry.institution}</b>
        <span className="text-sm text-muted-foreground">{[t(`educationLevels.${entry.level}`), entry.speciality, entry.graduatedYear].filter(Boolean).join(", ")}</span></li>)}</ul> : facts([{ field: "education.add", label: t("sectionEducation"), value: null, gap: "education" }])}</Part>
      <Part title={t("sectionMilitary")} testId="dossier-facts-military">{facts([{ field: "military.status", label: t("militaryStatus"), value: military.status && t(`military.${military.status}`) }, { field: "military.ticketNumber", label: t("ticketNumber"), value: military.ticketNumber }, { field: "military.rank", label: t("rank"), value: military.rank }])}</Part></>
    : facts([{ field: "contract.number", label: t("contractNumber"), value: contract.number, gap: "contractNumber" }, { field: "contract.signedOn", label: t("signedOn"), value: day(contract.signedOn), gap: "contractSignedOn" },
      { field: "contract.term", label: t("term"), value: contract.term && t(`terms.${contract.term}`) }, ...(contract.term === "fixed" ? [{ field: "contract.endsOn", label: t("endsOn"), value: day(contract.endsOn) }] : []),
      { field: "contract.probationMonths", label: t("probationMonths"), value: contract.probationMonths === null ? null : String(contract.probationMonths) }, { field: "contract.regime", label: t("regime"), value: contract.regime && t(`regimes.${contract.regime}`) },
      { field: "contract.workplace", label: t("workplace"), value: contract.workplace && t(`workplaces.${contract.workplace}`) }, { field: "contract.ssn", label: t("ssn"), value: secret("ssn") }])}
    {numbers}
  </div>
}

/** One section of the file: its text, or its fields while it is being changed. The draft stays when it is closed. */
export function DossierPanel({ state, tab, editing, onEdit }: { state: DossierState; tab: DossierTab; editing: boolean; onEdit: (field?: string) => void }) {
  const t = useTranslations("personnelDossier")
  const { draft, view, problem, busy } = state
  if (!draft || !view) return <div className="text-sm" data-testid="dossier-panel">
    {state.status === "failed" ? <p role="alert" className="flex flex-wrap items-center gap-3 text-destructive">{t("loadFailed")}<Button type="button" variant="outline" className="min-h-10 rounded-full" onClick={state.reload}>{t("retry")}</Button></p>
      : <p role="status" className="text-muted-foreground">{t("loading")}</p>}</div>
  if (!editing) return <div className="space-y-5" data-testid="dossier-panel">
    {!view.editable ? <p className="rounded-xl border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm" data-testid="dossier-own">{t("own")}</p> : null}
    <DossierFacts state={state} tab={tab} onEdit={onEdit} /></div>

  const locked = !view.editable || busy
  const { outline, said } = fieldMarks(problem, t)
  const patch = <S extends keyof EmployeeDossier>(section: S, values: Partial<EmployeeDossier[S]>) => state.change({ ...draft, [section]: { ...(draft[section] as object), ...values } })

  const { person, family, education, military, contract } = draft

  return <PanelContext.Provider value={{ state, locked }}><div className="space-y-5" data-testid="dossier-panel">
    {tab === "person" ? <Part testId="dossier-section-document">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Text field="person.legalName" text={t("legalName")} hint={t("legalNameHint")} wide value={person.legalName} onChange={(legalName) => patch("person", { legalName })} />
          <Text field="person.birthDate" text={t("birthDate")} type="date" value={person.birthDate} onChange={(birthDate) => patch("person", { birthDate })} />
          <Choice field="person.gender" text={t("gender")} value={person.gender} options={DOSSIER_GENDERS} name={(value) => t(`genders.${value}`)} onChange={(gender) => patch("person", { gender })} />
          <Text field="person.citizenship" text={t("citizenship")} max={80} value={person.citizenship} onChange={(citizenship) => patch("person", { citizenship })} />
          <Choice field="person.docKind" text={t("docKind")} value={person.docKind} options={DOSSIER_DOC_KINDS} name={(value) => t(`docKinds.${value}`)} onChange={(docKind) => patch("person", { docKind })} />
          <Secret field="person.fin" secret="fin" text={t("fin")} hint={t("finHint")} />
          <Secret field="person.docNumber" secret="docNumber" text={t("docNumber")} />
          <Text field="person.docIssuedOn" text={t("docIssuedOn")} type="date" value={person.docIssuedOn} onChange={(docIssuedOn) => patch("person", { docIssuedOn })} />
          <Text field="person.docIssuedBy" text={t("docIssuedBy")} value={person.docIssuedBy} onChange={(docIssuedBy) => patch("person", { docIssuedBy })} />
          <Text field="person.docExpiresOn" text={t("docExpiresOn")} hint={t("docExpiresHint")} type="date" value={person.docExpiresOn} onChange={(docExpiresOn) => patch("person", { docExpiresOn })} />
        </div>
        <p className="flex items-start gap-2 text-xs text-muted-foreground"><ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("revealNote")}</p>
      </Part> : null}

    {tab === "address" ? <><Part testId="dossier-section-address">
        <div className="grid gap-4 sm:grid-cols-2">
          <Text field="person.registeredAddress" text={t("registeredAddress")} max={500} value={person.registeredAddress} onChange={(registeredAddress) => patch("person", { registeredAddress })} />
          <Text field="person.livingAddress" text={t("livingAddress")} hint={t("livingAddressHint")} max={500} value={person.livingAddress} onChange={(livingAddress) => patch("person", { livingAddress })} />
        </div>
      </Part>
      <Part title={t("emergencyTitle")} testId="dossier-section-emergency">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Text field="person.emergencyName" text={t("emergencyName")} value={person.emergencyName} onChange={(emergencyName) => patch("person", { emergencyName })} />
          <Text field="person.emergencyRelation" text={t("emergencyRelation")} max={80} value={person.emergencyRelation} onChange={(emergencyRelation) => patch("person", { emergencyRelation })} />
          <Text field="person.emergencyPhone" text={t("emergencyPhone")} type="tel" max={40} value={person.emergencyPhone} onChange={(emergencyPhone) => patch("person", { emergencyPhone })} />
        </div>
      </Part></> : null}

    {tab === "family" ? <Part testId="dossier-section-family">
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
      </Part> : null}

    {tab === "education" ? <><Part testId="dossier-section-education">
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
      </Part>
      <Part title={t("sectionMilitary")} testId="dossier-section-military">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Choice field="military.status" text={t("militaryStatus")} value={military.status} options={DOSSIER_MILITARY} name={(value) => t(`military.${value}`)} onChange={(status) => patch("military", { status })} />
          <Text field="military.ticketNumber" text={t("ticketNumber")} max={60} value={military.ticketNumber} onChange={(ticketNumber) => patch("military", { ticketNumber })} />
          <Text field="military.rank" text={t("rank")} max={80} value={military.rank} onChange={(rank) => patch("military", { rank })} />
        </div>
      </Part></> : null}

    {tab === "contract" ? <Part testId="dossier-section-contract">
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
      </Part> : null}
  </div></PanelContext.Provider>
}

/** Bring a field of the file into view once its section is drawn. */
export function jumpToDossierField(field: string) {
  window.setTimeout(() => { jumpToProblem(fieldId(field)) }, 60)
}
