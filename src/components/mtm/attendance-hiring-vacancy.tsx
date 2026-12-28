"use client"

/**
 * A vacancy in five questions, one at a time (docs/mockups/personnel-hiring): whom, how many, the pay, what matters, who talks
 * to the candidates. Beside them stands the advertisement as a candidate will see it. The positions and their empty places come
 * from the staffing table; a refusal takes the person back to the question it is about. The same questions change it later.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { Notice } from "@/components/mtm/attendance-document-parts"
import { VacancyAdvertCard } from "@/components/mtm/hiring-advert"
import { HIRING_API, HiringTile, QUIET_LINK, TILES, useHiringRefusal } from "@/components/mtm/hiring-parts"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { payField, readPay } from "@/lib/mtm/positions"
import { READY_WANTS, VACANCY_ABOUT_MAX, VACANCY_HEADCOUNT_MAX, VACANCY_PLACE_MAX, VACANCY_TITLE_MAX, VACANCY_WANT_MAX, vacancyPicture } from "@/lib/mtm/hiring"
import type { VacancyBoard, VacancyChoices } from "@/lib/mtm/hiring-store"

type Draft = { positionId: string | null; own: boolean; title: string; headcount: string; showPay: boolean | null; from: string; to: string; wants: string[]; want: string; place: string; about: string; leadUserId: string | null }
const EMPTY: Draft = { positionId: null, own: false, title: "", headcount: "1", showPay: null, from: "", to: "", wants: [], want: "", place: "", about: "", leadUserId: null }
const STEPS = 5
/** The question a field is asked in. */
const STEP_OF: Record<string, number> = { title: 0, position: 0, headcount: 1, pay: 2, wants: 3, place: 3, about: 3, lead: 4 }
const SHOWN = 7

export function VacancyForm({ id, onDone }: { id: string | null; onDone: (id: string) => void }) {
  const t = useTranslations("personnelHiring"), v = useTranslations("vacancyPage"), refusal = useHiringRefusal()
  const [choices, setChoices] = useState<VacancyChoices | null>(null), [failed, setFailed] = useState(false), [step, setStep] = useState(0), [draft, setDraft] = useState<Draft>(EMPTY)
  const [all, setAll] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string | null; text: string } | null>(null)
  const load = useCallback(async () => {
    const [offered, kept] = await Promise.all([askJson(`${HIRING_API}/choices`), id ? askJson(`${HIRING_API}/vacancies/${encodeURIComponent(id)}`) : null])
    if (!offered.ok || (kept && !kept.ok)) { setFailed(true); return }
    const from = offered.data as VacancyChoices
    if (kept?.ok) {
      const { vacancy } = kept.data as VacancyBoard
      setDraft({ ...EMPTY, positionId: vacancy.positionId, own: !vacancy.positionId || from.positions.every((one) => one.id !== vacancy.positionId || one.name !== vacancy.title), title: vacancy.title, headcount: String(vacancy.headcount), showPay: vacancy.pay !== null, from: payField(vacancy.pay?.fromCents ?? null), to: payField(vacancy.pay?.toCents ?? null), wants: vacancy.wants, place: vacancy.place ?? "", about: vacancy.about ?? "", leadUserId: vacancy.lead?.id ?? null })
    } else setDraft({ ...EMPTY, leadUserId: from.leads.some((one) => one.id === from.me) ? from.me : null })
    setChoices(from); setFailed(false)
  }, [id])
  useEffect(() => { void load() }, [load])
  const set = (next: Partial<Draft>) => { setDraft((current) => ({ ...current, ...next })); setProblem(null) }
  const at = (field: string) => (problem?.field === field ? problem.text : null)
  const advert = useMemo(() => {
    const cents = (text: string) => { const read = readPay(text); return read.ok ? read.cents || null : null }, from = cents(draft.from), to = cents(draft.to)
    return { company: choices?.company ?? "", title: draft.title.trim() || t("form.nameless"), pay: draft.showPay && (from || to) ? { fromCents: from, toCents: to, currency: choices?.currency ?? "AZN" } : null, wants: draft.wants, about: draft.about.trim() || null, place: draft.place.trim() || null }
  }, [choices, draft, t])

  if (failed) return <Notice tone="error" testId="hiring-form-failed">{t("loadFailed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice>
  if (!choices) return <p role="status" className="text-muted-foreground">{t("loading")}</p>

  const save = async () => {
    setBusy(true); setProblem(null)
    const answer = await askJson(id ? `${HIRING_API}/vacancies/${encodeURIComponent(id)}` : HIRING_API, id ? "PUT" : "POST", {
      title: draft.title, positionId: draft.positionId, headcount: /^\d+$/.test(draft.headcount.trim()) ? Number(draft.headcount) : 0,
      pay: draft.showPay ? { from: draft.from, to: draft.to } : null, wants: draft.wants, about: draft.about, place: draft.place, leadUserId: draft.leadUserId,
    })
    if (answer.ok) { onDone((answer.data as { id: string }).id); return }
    const said = refusal(answer.body)
    setBusy(false); setProblem(said)
    if (said.field && said.field in STEP_OF) setStep(STEP_OF[said.field])
  }
  /** What this question still lacks, said at its field before the next one is asked. */
  const lacks = (): { field: string; text: string } | null => {
    if (step === 0 && !draft.title.trim()) return { field: "title", text: t(draft.own ? "problems.title.required" : "problems.title.choose") }
    if (step === 1 && !(/^\d+$/.test(draft.headcount.trim()) && Number(draft.headcount) >= 1 && Number(draft.headcount) <= VACANCY_HEADCOUNT_MAX)) return { field: "headcount", text: t("problems.headcount.range") }
    if (step === 2 && draft.showPay === null) return { field: "pay", text: t("problems.pay.choose") }
    if (step === 2 && draft.showPay) {
      const from = readPay(draft.from), to = readPay(draft.to)
      if (!from.ok) return { field: "pay", text: t(`problems.pay.${from.problem}`) }
      if (!to.ok) return { field: "pay", text: t(`problems.pay.${to.problem}`) }
      if (!from.cents && !to.cents) return { field: "pay", text: t("problems.pay.required") }
      if (from.cents && to.cents && from.cents > to.cents) return { field: "pay", text: t("problems.pay.order") }
    }
    return null
  }
  const next = () => { const lack = lacks(); if (lack) { setProblem(lack); return } setProblem(null); if (step < STEPS - 1) setStep(step + 1); else void save() }
  const addWant = () => { const want = draft.want.replace(/\s+/g, " ").trim(); if (want) set({ wants: draft.wants.includes(want) ? draft.wants : [...draft.wants, want], want: "" }) }

  const places = all ? choices.positions : choices.positions.slice(0, SHOWN), leads = all ? choices.leads : [...choices.leads].sort((a, b) => Number(b.id === choices.me) - Number(a.id === choices.me)).slice(0, SHOWN)
  const more = (count: number) => !all && count > SHOWN ? <button type="button" className={cn(QUIET_LINK, "mt-2")} data-testid="hiring-form-all" onClick={() => setAll(true)}>{t("form.showAll", { count })}</button> : null
  const symbol = getCurrencySymbol(choices.currency)
  const money = (key: "from" | "to") => <div className="min-w-0 flex-[1_1_9rem] space-y-1"><label htmlFor={`hiring-pay-${key}`} className="block text-sm font-semibold">{t(`form.pay.${key}`)}</label><div className="relative"><Input id={`hiring-pay-${key}`} data-testid={`hiring-pay-${key}`} inputMode="decimal" autoComplete="off" className={cn("min-h-12 rounded-xl pr-10 text-base", at("pay") && PROBLEM_FIELD)} value={draft[key]} onChange={(event) => set({ [key]: event.target.value })} /><span className="pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm text-muted-foreground" aria-hidden="true">{symbol}</span></div></div>
  const questions: Array<{ body: ReactNode }> = [
    { body: <><div className={TILES}>{places.map((one) => <HiringTile key={one.id} picture={vacancyPicture(one.name)} title={one.name} text={[one.unit, one.vacant ? t("form.whom.vacant", { count: one.vacant }) : t("form.whom.noVacant")].filter(Boolean).join(" · ")} pressed={!draft.own && draft.positionId === one.id} testId="hiring-position"
        onClick={() => set({ positionId: one.id, own: false, title: one.name.slice(0, VACANCY_TITLE_MAX), ...(id ? {} : { headcount: String(Math.max(1, one.vacant)), from: payField(one.payCents), to: "" }) })} />)}
        <HiringTile picture="add" title={t("form.whom.other")} text={t("form.whom.otherText")} pressed={draft.own} testId="hiring-position-other" onClick={() => set({ own: true, ...(draft.own ? {} : { positionId: null, title: "" }) })} /></div>{more(choices.positions.length)}
      {draft.own ? <div className="mt-4 max-w-md space-y-1"><label htmlFor="hiring-title" className="block text-sm font-semibold">{t("form.whom.title")}</label><Input id="hiring-title" data-testid="hiring-title" autoFocus autoComplete="off" maxLength={VACANCY_TITLE_MAX} placeholder={t("form.whom.titleExample")} className={cn("min-h-12 rounded-xl text-base", at("title") && PROBLEM_FIELD)} value={draft.title} onChange={(event) => set({ title: event.target.value })} /></div> : null}
      {at("title") || at("position") ? <FieldProblem text={(at("title") ?? at("position"))!} /> : null}</> },
    { body: <><div className="flex flex-wrap items-center gap-2">{["1", "2", "3", "5"].map((count) => <button data-crm-color-role="toggle" key={count} type="button" aria-pressed={draft.headcount === count} data-testid={`hiring-count-${count}`} className={cn("min-h-12 min-w-14 rounded-2xl border-2 px-4 text-lg font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring", draft.headcount === count ? "border-foreground bg-foreground text-background" : "border-border bg-card hover:border-foreground/40")} onClick={() => set({ headcount: count })}>{count}</button>)}
      <Input inputMode="numeric" autoComplete="off" aria-label={t("form.count.own")} placeholder={t("form.count.own")} data-testid="hiring-count" className={cn("min-h-12 w-40 rounded-2xl text-base", at("headcount") && PROBLEM_FIELD)} value={["1", "2", "3", "5"].includes(draft.headcount) ? "" : draft.headcount} onChange={(event) => set({ headcount: event.target.value.replace(/\D/g, "").slice(0, 3) || "1" })} /></div>
      {at("headcount") ? <FieldProblem text={at("headcount")!} /> : null}</> },
    { body: <><div className={TILES}><HiringTile picture="salary" title={t("form.pay.show")} text={t("form.pay.showText")} pressed={draft.showPay === true} testId="hiring-pay-show" onClick={() => set({ showPay: true })} /><HiringTile picture="talk" title={t("form.pay.hide")} text={t("form.pay.hideText")} pressed={draft.showPay === false} testId="hiring-pay-hide" onClick={() => set({ showPay: false })} /></div>
      {draft.showPay ? <div className="mt-4 flex max-w-md flex-wrap gap-3">{money("from")}{money("to")}</div> : null}{at("pay") ? <FieldProblem text={at("pay")!} /> : draft.showPay ? <p className="mt-1.5 text-sm text-muted-foreground">{t("form.pay.hint")}</p> : null}</> },
    { body: <div className="space-y-4"><div className="flex flex-wrap gap-2">{READY_WANTS.map((one) => { const key = `ready:${one}`, on = draft.wants.includes(key); return <button data-crm-color-role="toggle" key={one} type="button" aria-pressed={on} data-testid={`hiring-want-${one}`} className={cn("min-h-11 rounded-2xl border-2 px-4 text-[15px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-foreground bg-foreground text-background" : "border-border bg-card hover:border-foreground/40")} onClick={() => set({ wants: on ? draft.wants.filter((want) => want !== key) : [...draft.wants, key] })}>{v(`wants.${one}`)}</button> })}
        {draft.wants.filter((want) => !want.startsWith("ready:")).map((want) => <span key={want} className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-2xl border-2 border-foreground bg-foreground pl-4 pr-1.5 text-[15px] font-semibold text-background" data-testid="hiring-want-own"><span className="min-w-0 break-words">{want}</span><button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-background/20" aria-label={t("form.wants.remove", { want })} onClick={() => set({ wants: draft.wants.filter((one) => one !== want) })}><X className="h-4 w-4" aria-hidden="true" /></button></span>)}</div>
      <form className="flex max-w-xl flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); addWant() }}><div className="min-w-0 flex-[1_1_14rem] space-y-1"><label htmlFor="hiring-want" className="block text-sm font-semibold">{t("form.wants.own")}</label><Input id="hiring-want" data-testid="hiring-want" autoComplete="off" maxLength={VACANCY_WANT_MAX} placeholder={t("form.wants.ownExample")} className="min-h-12 rounded-xl text-base" value={draft.want} onChange={(event) => set({ want: event.target.value })} onBlur={addWant} /></div><Button type="submit" variant="outline" className="min-h-12 rounded-full px-5" disabled={!draft.want.trim()}>{t("form.wants.add")}</Button></form>
      {at("wants") ? <FieldProblem text={at("wants")!} /> : null}
      <div className="grid max-w-xl gap-4"><div className="space-y-1"><label htmlFor="hiring-place" className="block text-sm font-semibold">{t("form.place")}</label><Input id="hiring-place" data-testid="hiring-place" autoComplete="off" maxLength={VACANCY_PLACE_MAX} placeholder={t("form.placeExample")} className={cn("min-h-12 rounded-xl text-base", at("place") && PROBLEM_FIELD)} value={draft.place} onChange={(event) => set({ place: event.target.value })} />{at("place") ? <FieldProblem text={at("place")!} /> : null}</div>
        <div className="space-y-1"><label htmlFor="hiring-about" className="block text-sm font-semibold">{t("form.about")}</label><Textarea id="hiring-about" data-testid="hiring-about" maxLength={VACANCY_ABOUT_MAX} rows={3} placeholder={t("form.aboutExample")} className={cn("rounded-xl text-base", at("about") && PROBLEM_FIELD)} value={draft.about} onChange={(event) => set({ about: event.target.value })} />{at("about") ? <FieldProblem text={at("about")!} /> : null}</div></div></div> },
    { body: <><div className={TILES}>{leads.map((one) => <HiringTile key={one.id} picture={one.id === choices.me ? "me" : "team"} title={one.id === choices.me ? t("form.lead.me", { name: one.name }) : one.name} pressed={draft.leadUserId === one.id} testId="hiring-lead" onClick={() => set({ leadUserId: one.id })} />)}
        <HiringTile picture="dept" title={t("form.lead.nobody")} text={t("form.lead.nobodyText")} pressed={draft.leadUserId === null} testId="hiring-lead-nobody" onClick={() => set({ leadUserId: null })} /></div>{more(choices.leads.length)}{at("lead") ? <FieldProblem text={at("lead")!} /> : null}</> },
  ]
  const names = ["whom", "count", "pay", "wants", "lead"] as const, last = step === STEPS - 1
  return <section className="@container rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-form"><div className="grid items-start gap-8 @[60rem]:grid-cols-[minmax(0,1fr)_21rem]">
    <div className="min-w-0"><div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true"><span className="block h-full rounded-full bg-orange-600 transition-[width]" style={{ width: `${((step + 1) / STEPS) * 100}%` }} /></div>
      <p className="mt-4 text-[15px] font-semibold text-orange-700 dark:text-orange-300" data-testid="hiring-form-step">{t("form.step", { step: step + 1, of: STEPS })}</p>
      <h1 className="mt-1 text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{t(`form.asks.${names[step]}`)}</h1><p className="mt-1.5 max-w-prose text-muted-foreground">{t(`form.hints.${names[step]}`)}</p>
      <div className="mt-5">{questions[step].body}</div>
      {problem && !problem.field ? <div className="mt-4"><Notice tone="error" testId="hiring-form-error">{problem.text}</Notice></div> : null}
      <div className="mt-6 flex flex-wrap gap-2.5">{step ? <Button type="button" variant="outline" className="min-h-12 rounded-full px-6 text-[15px]" disabled={busy} data-testid="hiring-form-back" onClick={() => { setProblem(null); setAll(false); setStep(step - 1) }}>{t("back")}</Button> : null}
        <Button type="button" className="min-h-12 rounded-full px-7 text-[15px]" disabled={busy} data-testid="hiring-form-next" onClick={() => { setAll(false); next() }}>{last ? t(id ? "save" : "form.open") : t("form.next")}</Button>
        {id && !last ? <Button type="button" variant="ghost" className="min-h-12 rounded-full px-5 text-[15px]" disabled={busy} data-testid="hiring-form-save" onClick={() => { const lack = lacks(); if (lack) setProblem(lack); else void save() }}>{t("save")}</Button> : null}</div></div>
    <figure className="m-0 mx-auto w-full max-w-[21rem]" data-testid="hiring-preview"><div className="min-h-[26rem] rounded-[2.4rem] border-[9px] border-zinc-900 bg-stone-100 p-3 dark:border-zinc-700 dark:bg-stone-950"><VacancyAdvertCard advert={advert} payUnsaid={draft.showPay === null} /><span className="mt-3 grid min-h-12 place-items-center rounded-2xl bg-foreground font-bold text-background" aria-hidden="true">{v("apply")}</span></div>
      <figcaption className="mt-3 text-center text-sm text-muted-foreground">{t("form.preview")}</figcaption></figure>
  </div></section>
}
