"use client"

/**
 * Personnel → «Əməkdaşlar» → «ƏMAS-dan gətir» (mock docs/mockups/personnel-emas-import, owner 2027-01-02 — «Давай, строй»):
 * the file → what matches → one question at a time → two lists, what is written here and what HR do in ƏMAS themselves.
 * Rules: src/lib/mtm/emas-check.ts. The file stays in this tab; the server reads it again each time and keeps nothing.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Check, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Face, Notice, firstName } from "@/components/mtm/attendance-document-parts"
import { HiringPicture, HiringTile, type HiringPictureName } from "@/components/mtm/hiring-parts"
import { cn } from "@/lib/utils"
import { EMAS_CHUNK, EMAS_QUESTIONS, emasOutcome, emasQuestionsOf, type EmasAnswer, type EmasCase, type EmasQuestion, type EmasQuestionKind } from "@/lib/mtm/emas-check"
import type { EmasApplyItem, EmasApplyResult, EmasLastCheck, EmasPreview } from "@/lib/mtm/emas-check-store"
import { emasDay, emasMoney, emasTodoLine, emasValue } from "@/lib/mtm/emas-check-words"

const API = "/api/v1/mtm/attendance/employees/emas", PEOPLE = "/mtm/attendance/people", PORTAL = "https://eroom.e-social.gov.az/"
const CARD = "rounded-3xl border bg-card p-4 sm:p-6", BIG = "min-h-11 rounded-xl px-5 text-[15px] font-semibold", SHOWN = 50
/** A question is answered «for the rest too» once this many like it are left. */
const ALIKE = 3
const PICTURE: Record<EmasQuestionKind | "new" | "fill", HiringPictureName> = { left: "leaving", missing: "contract", who: "me", pay: "salary", position: "change", leave: "leave", hired: "day", new: "hire", fill: "idCard" }
const STEPS = ["file", "compare", "questions", "result"] as const
type Step = (typeof STEPS)[number]
type Put = { case: EmasCase; question: EmasQuestion; key: string }
const FAILURES = ["MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN", "MTM_ATTENDANCE_EMPLOYEE_PHONE_INVALID", "MTM_ATTENDANCE_CHANGE_OPEN", "MTM_ATTENDANCE_CHANGE_INVALID", "MTM_ATTENDANCE_EMPLOYEE_HISTORY_CHANGED", "MTM_ATTENDANCE_DOSSIER_UNREADABLE"]

async function post(fields: Record<string, string>, file?: File): Promise<{ ok: boolean; status: number; data: never }> {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.set(key, value)
  if (file) body.set("file", file)
  try {
    const response = await fetch(API, { method: "POST", body }), json = await response.json().catch(() => null)
    return { ok: response.ok && json?.success === true, status: response.status, data: json?.data as never }
  } catch { return { ok: false, status: 0, data: null as never } }
}

async function fetchLast(): Promise<EmasLastCheck | null> {
  try { const json = await (await fetch(API, { cache: "no-store" })).json(); return json?.success ? json.data as EmasLastCheck | null : null } catch { return null /* the page works without it */ }
}

export function MtmAttendanceEmas() {
  const t = useTranslations("personnelEmas")
  const [step, setStep] = useState<Step>("file"), [file, setFile] = useState<File | null>(null), [preview, setPreview] = useState<EmasPreview | null>(null), [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState<"reading" | "writing" | "undoing" | null>(null), [progress, setProgress] = useState({ done: 0, total: 0 })
  const [links, setLinks] = useState<Record<string, string>>({}), [who, setWho] = useState<Put[]>([]), [answers, setAnswers] = useState<Record<string, EmasAnswer>>({})
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set()), [phones, setPhones] = useState<Record<string, string>>({}), [payFrom, setPayFrom] = useState<Record<string, string>>({})
  const [last, setLast] = useState<EmasLastCheck | null>(null), [done, setDone] = useState<{ missed: Array<{ name: string; why: string }>; undone: { restored: number; kept: number } | null } | null>(null)
  const reads = useRef(0), top = useRef<HTMLDivElement | null>(null)
  const go = useCallback((next: Step) => { setStep(next); window.setTimeout(() => top.current?.scrollIntoView?.({ block: "start" }), 0) }, [])
  const readLast = async () => setLast(await fetchLast())
  useEffect(() => {
    let here = true
    void fetchLast().then((check) => { if (here) setLast(check) })
    return () => { here = false }
  }, [])

  /** Only the newest answer counts: two questions answered at once must not leave the older comparison on the screen. */
  async function compare(of: File, nextLinks: Record<string, string>, first: boolean) {
    const mine = ++reads.current
    setBusy("reading"); setFailed(null)
    const answer = await post({ action: "preview", links: JSON.stringify(nextLinks) }, of)
    if (mine !== reads.current) return
    setBusy(null)
    if (!answer.ok) { setFailed(answer.status === 413 ? "tooLarge" : answer.status === 415 ? "notXlsx" : "readFailed"); return }
    const next = answer.data as EmasPreview
    if (next.error) { setPreview(null); setFailed(next.error); return }
    if (first) setSkipped(new Set(next.cases.filter((one) => one.namesake).map((one) => one.id)))
    setPreview(next)
    if (first) go("compare")
  }
  function choose(of: File | undefined) {
    if (!of) return
    setFile(of); setPreview(null); setLinks({}); setWho([]); setAnswers({}); setPhones({}); setPayFrom({}); setDone(null)
    if (!of.name.toLowerCase().endsWith(".xlsx")) { setFailed("notXlsx"); return }
    void compare(of, {}, true)
  }

  const cases = useMemo(() => preview?.cases ?? [], [preview])
  const asked = useMemo<Put[]>(() => { const open = emasQuestionsOf(cases), seen = new Set(open.map((one) => one.key)); return [...who.filter((one) => !seen.has(one.key)), ...open].sort((a, b) => order(a) - order(b)) }, [cases, who])
  const answerOf = (put: Put): string | undefined => (put.question.kind === "who" ? links[String(put.case.row)] : answers[put.key])
  const left = asked.filter((one) => answerOf(one) === undefined).length, fresh = cases.filter((one) => one.group === "new"), picked = fresh.filter((one) => !skipped.has(one.id)), fills = cases.filter((one) => one.group !== "new" && one.fills.length)
  const monthStart = preview ? `${preview.today.slice(0, 7)}-01` : ""

  function settle(puts: Put[], value: string) {
    const people = puts.filter((one) => one.question.kind === "who")
    if (people.length) {
      const next = { ...links }
      for (const one of people) next[String(one.case.row)] = value === "new" ? "new" : value === "same" ? (one.question as Extract<EmasQuestion, { kind: "who" }>).candidates[0].id : value
      setLinks(next); setWho((held) => [...held.filter((one) => !people.some((put) => put.key === one.key)), ...people])
      if (file) void compare(file, next, false)
    } else setAnswers((held) => ({ ...held, ...Object.fromEntries(puts.map((one) => [one.key, value as EmasAnswer])) }))
  }

  function items(): EmasApplyItem[] {
    return cases.flatMap((one): EmasApplyItem[] => {
      if (one.group === "new") return skipped.has(one.id) ? [] : [{ id: one.id, key: one.key, ...(phones[one.id]?.trim() ? { phone: phones[one.id].trim() } : {}) }]
      const said = Object.fromEntries(one.questions.flatMap((question) => { const value = answers[`${one.id}:${question.kind}`]; return value ? [[question.kind, value]] : [] })) as EmasApplyItem["answers"]
      // Somebody HR have not answered about yet is not touched at all.
      if (one.questions.length ? !Object.keys(said!).length : !one.fills.length) return []
      return [{ id: one.id, key: one.key, answers: said, ...(said!.pay === "emas" ? { payFrom: payFrom[one.id] ?? monthStart } : {}) }]
    })
  }
  async function write() {
    const list = items(), check = crypto.randomUUID(), names = new Map(cases.map((one) => [one.id, one.name])), missed: Array<{ name: string; why: string }> = []
    setBusy("writing"); setProgress({ done: 0, total: list.length })
    for (let at = 0; at < list.length; at += EMAS_CHUNK) {
      const part = list.slice(at, at + EMAS_CHUNK), answer = await post({ action: "apply", check, links: JSON.stringify(links), items: JSON.stringify(part) }, file!)
      if (!answer.ok) { for (const one of list.slice(at)) missed.push({ name: names.get(one.id) ?? "", why: "interrupted" }); break }
      for (const one of (answer.data as { results: EmasApplyResult[] }).results) if (one.outcome !== "WRITTEN") missed.push({ name: names.get(one.id) ?? "", why: one.outcome === "CHANGED" ? "changed" : FAILURES.includes(one.code ?? "") ? one.code! : "other" })
      setProgress({ done: Math.min(at + EMAS_CHUNK, list.length), total: list.length })
    }
    await readLast(); setBusy(null); setDone({ missed, undone: null }); go("result")
  }
  async function undo() {
    setBusy("undoing")
    const answer = await post({ action: "undo", check: last!.id })
    await readLast(); setBusy(null)
    if (answer.ok) setDone((held) => ({ missed: held?.missed ?? [], undone: answer.data as { restored: number; kept: number } })); else setFailed("undoFailed")
  }

  const open: Record<Step, boolean> = { file: true, compare: !!preview && !done, questions: !!preview && !done, result: !!preview || !!done }
  return <div ref={top} className="@container scroll-mt-20 space-y-4" data-testid="emas-page">
    <Link href={PEOPLE} className="inline-flex min-h-11 items-center gap-1.5 text-[15px] font-semibold text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden="true" />{t("back")}</Link>
    <nav aria-label={t("steps.label")} className="flex gap-2 overflow-x-auto pb-1">{STEPS.map((one) => <button key={one} type="button" disabled={!open[one] || busy === "writing"} aria-current={one === step ? "step" : undefined} data-testid={`emas-step-${one}`}
      className={cn("min-h-11 shrink-0 rounded-xl border-2 bg-card px-4 text-[15px] font-semibold disabled:opacity-50", one === step ? "border-orange-600" : "border-transparent hover:border-border")} onClick={() => go(one)}>{t(`steps.${one}`)}{one === "questions" && left ? ` · ${left}` : ""}</button>)}</nav>
    {step === "file" ? <FileStep busy={busy === "reading"} failed={failed} last={last} onFile={choose} />
      : step === "compare" && preview ? <CompareStep preview={preview} asked={asked.length} left={left} fills={fills.length} fresh={fresh} skipped={skipped} phones={phones} go={go}
        onPick={(id, on) => setSkipped((held) => { const next = new Set(held); if (on) next.delete(id); else next.add(id); return next })} onPhone={(id, value) => setPhones((held) => ({ ...held, [id]: value }))} />
      : step === "questions" && preview ? <QuestionsStep asked={asked} answerOf={answerOf} settle={settle} busy={busy === "reading"} payFrom={(id) => payFrom[id] ?? monthStart} today={preview.today} onPayFrom={(id, value) => setPayFrom((held) => ({ ...held, [id]: value }))} onDone={() => go("result")} />
      : done ? <DoneStep last={last} done={done} busy={busy === "undoing"} failed={failed === "undoFailed"} onUndo={() => void undo()} />
      : preview ? <ResultStep picked={picked} fills={fills.filter((one) => !one.questions.length || one.questions.some((question) => answers[`${one.id}:${question.kind}`])).length} asked={asked} answers={answers} payFrom={(id) => payFrom[id] ?? monthStart} left={left} count={items().length} busy={busy === "writing"} progress={progress} onWrite={() => void write()} onAnswer={() => go("questions")} />
      : null}
    {step !== "file" && failed && failed !== "undoFailed" ? <Notice tone="error" testId="emas-failed">{t(`failed.${failed}`)}</Notice> : null}
    <span className="sr-only" role="status">{busy === "writing" ? t("writing", progress) : ""}</span>
  </div>
}
const order = (one: Put) => EMAS_QUESTIONS.indexOf(one.question.kind)

// ── The file ─────────────────────────────────────────────────────────────────────────────────────────────────

const TAKEN = ["name", "birth", "position", "pay", "dates", "leave"] as const

function FileStep({ busy, failed, last, onFile }: { busy: boolean; failed: string | null; last: EmasLastCheck | null; onFile: (file: File | undefined) => void }) {
  const t = useTranslations("personnelEmas"), input = useRef<HTMLInputElement | null>(null), [over, setOver] = useState(false)
  return <div className="grid items-start gap-4 @[56rem]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
    <section className={CARD}>
      <h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{t("file.title")}</h1>
      <ol className="mt-4 space-y-2.5">{[1, 2, 3].map((one) => <li key={one} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3"><b className="grid h-8 w-8 place-items-center rounded-full bg-orange-600/10 text-orange-700 dark:text-orange-300">{one}</b><span className="pt-1">{t(`file.how${one}`)}</span></li>)}</ol>
      <Portal />
      <Button asChild variant="outline" className={cn(BIG, "mt-4")}><a href={PORTAL} target="_blank" rel="noopener noreferrer">{t("file.open")}</a></Button>
    </section>
    <div className="space-y-4">
      <section className={cn("grid justify-items-center gap-2.5 rounded-3xl border-2 border-dashed bg-orange-600/5 px-5 py-8 text-center", over ? "border-foreground" : "border-orange-600/60")} data-testid="emas-drop"
        onDragOver={(event) => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); if (!busy) onFile(event.dataTransfer.files[0]) }}>
        <HiringPicture name="emasFile" className="h-20 w-20" />
        <h2 className="text-xl font-extrabold">{t("file.drop")}</h2><p className="text-muted-foreground">{t("file.or")}</p>
        <input ref={input} type="file" accept=".xlsx" className="sr-only" tabIndex={-1} aria-label={t("file.choose")} data-testid="emas-file" disabled={busy} onChange={(event) => { onFile(event.target.files?.[0]); event.target.value = "" }} />
        <Button type="button" className={BIG} disabled={busy} onClick={() => input.current?.click()}><Upload className="mr-2 h-4 w-4" aria-hidden="true" />{t(busy ? "file.reading" : "file.choose")}</Button>
        {failed ? <Notice tone="error" testId="emas-failed">{t(`failed.${failed}`)}</Notice> : null}
      </section>
      <section className={CARD}><h2 className="text-lg font-bold">{t("file.takes")}</h2>
        <ul className="mt-3 grid gap-x-4 gap-y-1.5 @[24rem]:grid-cols-2">{TAKEN.map((one) => <li key={one} className="flex gap-2"><Check className="mt-1 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />{t(`file.take.${one}`)}</li>)}</ul>
        <p className="mt-3 text-sm text-muted-foreground">{t("file.noPhone")}</p><p className="mt-1.5 text-sm text-muted-foreground">{t("file.safe")}</p>
        {last ? <p className="mt-3 border-t pt-3 text-sm text-muted-foreground" data-testid="emas-last">{t("file.last", { date: emasDay(last.at.slice(0, 10)), name: last.by ?? "—" })}</p> : null}</section>
    </div>
  </div>
}
/** The register's page as HR see it, with the one button to press; its own words are not translated. */
function Portal() {
  const t = useTranslations("personnelEmas")
  return <div role="img" aria-label={t("file.picture")} className="mt-4 grid grid-cols-[7rem_minmax(0,1fr)] overflow-hidden rounded-2xl border bg-slate-50 text-[13px] leading-snug text-slate-800 @[36rem]:grid-cols-[9rem_minmax(0,1fr)]">
    <div className="space-y-2 bg-[#1746a2] p-2.5 text-white"><div>ƏMAS</div><div>Əmək müqaviləsi</div><div className="-mx-1 rounded-md bg-white/20 px-1.5 py-1 font-bold">Qüvvədə olan</div><div>Əmrlər</div></div>
    <div className="space-y-2.5 p-3"><b>Qüvvədə olan əmək müqavilələri</b><div className="h-2.5 rounded bg-slate-200" /><div className="h-2.5 w-3/5 rounded bg-slate-200" />
      <div className="flex items-center gap-2"><span className="rounded-md bg-slate-200 px-2.5 py-1.5">100</span><span className="rounded-md bg-slate-200 px-2.5 py-1.5">1. səhifə</span><span className="ml-2 grid h-8 w-10 place-items-center rounded-md bg-[#3f9f49] font-extrabold text-white outline outline-[3px] outline-offset-4 outline-orange-600">X</span></div>
      <div className="font-bold text-orange-700">↑ {t("file.thisButton")}</div><div className="h-2.5 rounded bg-slate-200" /></div></div>
}

// ── What matches ─────────────────────────────────────────────────────────────────────────────────────────────

function CompareStep({ preview, asked, left, fills, fresh, skipped, phones, go, onPick, onPhone }: { preview: EmasPreview; asked: number; left: number; fills: number; fresh: EmasCase[]; skipped: ReadonlySet<string>; phones: Record<string, string>; go: (step: Step) => void; onPick: (id: string, on: boolean) => void; onPhone: (id: string, value: string) => void }) {
  const t = useTranslations("personnelEmas"), locale = useLocale(), [all, setAll] = useState(false), list = useRef<HTMLElement | null>(null)
  const same = preview.cases.filter((one) => one.group === "same").length, ask = new Set(preview.cases.filter((one) => one.group === "ask").map((one) => one.id)).size, { notes, unread, absent } = preview
  const bars = [["bg-emerald-600", same], ["bg-sky-400", fresh.length], ["bg-orange-500", ask]] as const
  const said = [
    notes.partial && ["partial", 0], !preview.seesPay && ["payHidden", 0], absent.length && ["absent", absent.length], unread.fin && ["unreadFin", unread.fin], unread.pay && ["unreadPay", unread.pay], unread.dates && ["unreadDates", unread.dates], notes.doubled && ["doubled", notes.doubled], notes.payWaiting && ["payWaiting", notes.payWaiting],
  ].filter(Boolean) as Array<[string, number]>
  return <>
    <section className={CARD}>
      <p className="break-all text-[15px] font-semibold text-orange-700 dark:text-orange-300">{t("compare.read")} · {preview.fileName}</p>
      <h1 className="mt-1 text-balance text-3xl font-extrabold leading-[1.08] tracking-tight sm:text-4xl" data-testid="emas-headline">{!same && !ask ? t("compare.allNew", { count: fresh.length }) : ask ? t("compare.some", { same, ask }) : t("compare.allSame", { same })}</h1>
      <div className="mt-5 flex h-5 gap-1 overflow-hidden rounded-xl" aria-hidden="true">{bars.filter(([, n]) => n).map(([tone, n]) => <i key={tone} className={cn("block min-w-2", tone)} style={{ flex: n }} />)}</div>
      <div className="mt-3.5 grid gap-2.5 @[46rem]:grid-cols-3">
        <div className="flex min-h-[5.25rem] items-center gap-3.5 rounded-2xl bg-muted/60 p-3" data-testid="emas-same"><HiringPicture name="ok" /><span><b className="block text-2xl font-extrabold leading-none">{same}</b><span className="mt-1 block font-bold leading-snug">{t("compare.same")}</span><span className="block text-sm text-muted-foreground">{fills ? t("compare.fills", { count: fills }) : t("compare.sameHint")}</span></span></div>
        <HiringTile picture="hire" title={<><span className="block text-2xl font-extrabold leading-none">{fresh.length}</span>{t("compare.fresh")}</>} text={t("compare.freshHint")} disabled={!fresh.length} testId="emas-new" onClick={() => list.current?.scrollIntoView?.({ behavior: "smooth", block: "start" })} />
        <HiringTile picture="compare" title={<><span className="block text-2xl font-extrabold leading-none">{asked}</span>{t("compare.ask")}</>} text={t("compare.askHint")} loud={asked > 0} disabled={!asked} testId="emas-ask" onClick={() => go("questions")} />
      </div>
      {said.length ? <div className="mt-3.5 space-y-2" data-testid="emas-notes">{said.map(([key, count]) => <Notice key={key} tone="warn">{key === "absent" ? t("notes.absent", { columns: absent.map((one) => t(`columns.${one}`)).join(", ") }) : t(`notes.${key}`, { count })}</Notice>)}</div> : null}
      <div className="mt-5 flex flex-wrap gap-2.5"><Button type="button" className={BIG} data-testid="emas-next" onClick={() => go(left ? "questions" : "result")}>{t(left ? "compare.toQuestions" : "compare.toResult")}</Button>
        <Button type="button" variant="outline" className={BIG} onClick={() => go("file")}>{t("compare.other")}</Button></div>
    </section>
    {fresh.length ? <section ref={list} className={cn(CARD, "scroll-mt-20")}><h2 className="text-xl font-extrabold">{t("fresh.title")}</h2><p className="mt-1 max-w-prose text-muted-foreground">{t("fresh.hint")}</p>
      <ul className="mt-4 space-y-2">{(all ? fresh : fresh.slice(0, SHOWN)).map((one) => <li key={one.id} className="grid grid-cols-[1.5rem_2.75rem_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2 rounded-2xl bg-muted/60 px-3.5 py-2.5 @[46rem]:grid-cols-[1.5rem_2.75rem_minmax(0,1fr)_13rem]" data-testid="emas-person">
        <input type="checkbox" id={`pick-${one.id}`} className="h-5 w-5 accent-orange-600" checked={!skipped.has(one.id)} onChange={(event) => onPick(one.id, event.target.checked)} /><Face name={one.name} />
        <label htmlFor={`pick-${one.id}`} className="min-w-0"><b className="block break-words">{one.name}</b><span className="block break-words text-sm text-muted-foreground">{[one.position, one.unit, one.payCents ? emasMoney(one.payCents, locale) : null, one.startedOn ? t("fresh.since", { day: emasDay(one.startedOn) }) : null, `FİN ${one.fin}`].filter(Boolean).join(" · ")}</span>
          {one.namesake ? <span className="mt-0.5 block text-sm font-medium text-amber-700 dark:text-amber-400">{t("fresh.namesake")}</span> : null}</label>
        <Input type="tel" autoComplete="off" className="col-span-2 col-start-2 min-h-11 @[46rem]:col-span-1 @[46rem]:col-start-auto" placeholder="+994" aria-label={t("fresh.phone", { name: one.name })} value={phones[one.id] ?? ""} onChange={(event) => onPhone(one.id, event.target.value)} /></li>)}</ul>
      {!all && fresh.length > SHOWN ? <Button type="button" variant="outline" className={cn(BIG, "mt-3")} onClick={() => setAll(true)}>{t("fresh.more", { count: fresh.length - SHOWN })}</Button> : null}</section> : null}
  </>
}

// ── One question at a time ───────────────────────────────────────────────────────────────────────────────────

type Choice = { value: string; over: string; main: string; then: string }

function QuestionsStep({ asked, answerOf, settle, busy, payFrom, today, onPayFrom, onDone }: { asked: Put[]; answerOf: (put: Put) => string | undefined; settle: (puts: Put[], value: string) => void; busy: boolean; payFrom: (id: string) => string; today: string; onPayFrom: (id: string, value: string) => void; onDone: () => void }) {
  const t = useTranslations("personnelEmas"), locale = useLocale(), [at, setAt] = useState<string | null>(() => (asked.find((one) => answerOf(one) === undefined) ?? asked[0])?.key ?? null), [all, setAll] = useState(false)
  if (!asked.length) return <section className={CARD}><h1 className="text-2xl font-extrabold">{t("ask.none")}</h1><Button type="button" className={cn(BIG, "mt-4")} onClick={onDone}>{t("compare.toResult")}</Button></section>
  const index = Math.max(0, asked.findIndex((one) => one.key === at)), put = asked[index], { question } = put, name = firstName(put.case.name), said = answerOf(put), answered = asked.filter((one) => answerOf(one) !== undefined).length
  const say = (value: string | number) => emasValue(question.kind, value, locale), days = (value: number) => t("ask.days", { count: value })
  const choices = ((): Choice[] => {
    if (question.kind === "who") return [...question.candidates.map((one) => ({ value: one.id, over: t("ask.who.same"), main: one.name, then: t("ask.who.sameThen", { what: [one.position, one.hiredOn ? t("fresh.since", { day: emasDay(one.hiredOn) }) : null].filter(Boolean).join(", ") || "—" }) })), { value: "new", over: t("ask.who.other"), main: t("ask.who.otherMain"), then: t("ask.who.otherThen") }]
    if (question.kind === "left") return [{ value: "us", over: t("ask.usRight"), main: t("ask.left.us"), then: t("ask.left.usThen") }, { value: "emas", over: t("ask.emasRight"), main: t("ask.left.emas"), then: t("ask.emasThen.left") }]
    if (question.kind === "missing") return [{ value: "us", over: t("ask.missing.usOver"), main: t("ask.missing.us"), then: t("ask.missing.usThen") }, { value: "outside", over: t("ask.missing.outsideOver"), main: t("ask.missing.outside"), then: t("ask.missing.outsideThen") }]
    const show = (value: string | number) => (question.kind === "leave" ? days(Number(value)) : say(value))
    return [{ value: "emas", over: t("ask.inEmas"), main: show(question.emas), then: t(`ask.emasThen.${question.kind}`) }, { value: "us", over: t("ask.inUs"), main: show(question.ours), then: t("ask.usThen") }]
  })()
  const like = asked.filter((one) => one.question.kind === question.kind && answerOf(one) === undefined && (one.question.kind !== "who" || one.question.candidates.length === 1)), next = asked.find((one, i) => i > index && answerOf(one) === undefined) ?? asked.find((one) => one.key !== put.key && answerOf(one) === undefined)
  const forAll = question.kind === "who" ? (said === "new" ? "new" : "same") : said
  const hint = question.kind === "left" ? t("ask.hint.left", { day: question.leftOn ? emasDay(question.leftOn) : "—" }) : question.kind === "missing" ? t("ask.hint.missing", { day: question.hiredOn ? emasDay(question.hiredOn) : "—" })
    : question.kind === "who" ? t("ask.hint.who", { what: [`FİN ${put.case.fin}`, put.case.position, put.case.startedOn ? t("fresh.since", { day: emasDay(put.case.startedOn) }) : null].filter(Boolean).join(", ") }) : t(`ask.hint.${question.kind}`)
  return <div className="grid items-start gap-4 @[56rem]:grid-cols-[minmax(0,1fr)_20rem]">
    <section className={CARD} data-testid="emas-question" data-kind={question.kind}>
      <div className="mb-5 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-orange-600 transition-all motion-reduce:transition-none" style={{ width: `${(100 * answered) / asked.length}%` }} /></div>
      <div className="flex items-center gap-4"><Face name={put.case.name} className="h-16 w-16 text-xl" /><div className="min-w-0"><p className="text-[15px] font-semibold text-orange-700 dark:text-orange-300">{t("ask.of", { at: index + 1, total: asked.length })}</p><b className="block break-words text-lg">{put.case.name}</b><p className="break-words text-muted-foreground">{put.case.position ?? ""}</p></div></div>
      <h1 className="mt-5 text-balance text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{t(`ask.title.${question.kind}`, { name })}</h1><p className="mt-1.5 max-w-prose text-muted-foreground">{hint}</p>
      <div className="mt-5 grid gap-3 @[30rem]:grid-cols-2">{choices.map((one) => <button key={one.value} type="button" aria-pressed={said === one.value} disabled={busy} data-testid={`emas-answer-${one.value}`} onClick={() => settle([put], one.value)}
        className={cn("grid content-start gap-2 rounded-2xl border-2 p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70", said === one.value ? "border-emerald-600 bg-emerald-600/10" : "hover:border-orange-600")}>
        <span className="text-[15px] font-semibold text-muted-foreground">{one.over}</span><strong className="break-words text-2xl font-extrabold leading-tight">{one.main}</strong><span className="border-t pt-2 text-[15px] leading-snug">{one.then}</span></button>)}</div>
      {question.kind === "pay" && said === "emas" ? <div className="mt-4 max-w-xs"><label htmlFor="emas-from" className="font-semibold">{t("ask.pay.from")}</label><Input id="emas-from" type="date" max={today} className="mt-1 min-h-11" value={payFrom(put.case.id)} onChange={(event) => onPayFrom(put.case.id, event.target.value)} /><p className="mt-1 text-sm text-muted-foreground">{t("ask.pay.fromHint")}</p></div> : null}
      {said !== undefined && like.length >= ALIKE ? <button type="button" disabled={busy} data-testid="emas-answer-all" className="mt-4 min-h-11 rounded-xl border px-4 text-left text-[15px] font-semibold hover:border-orange-600" onClick={() => settle(like, forAll!)}>{t("ask.forAll", { count: like.length })}</button> : null}
      <div className="mt-5 flex flex-wrap gap-2.5">{next ? <Button type="button" variant={said === undefined ? "outline" : "default"} className={BIG} data-testid="emas-question-next" disabled={busy} onClick={() => setAt(said === undefined ? (asked[index + 1] ?? next).key : next.key)}>{t(said === undefined ? "ask.later" : "ask.next")}</Button>
        : null}<Button type="button" variant={next ? "outline" : "default"} className={BIG} data-testid="emas-to-result" disabled={busy} onClick={onDone}>{t("compare.toResult")}</Button></div>
    </section>
    <section className={CARD}><h2 className="mb-3 text-lg font-bold">{t("ask.all")}</h2><ul className="space-y-1.5">{(all ? asked : asked.slice(0, SHOWN)).map((one, i) => <li key={one.key}><button type="button" aria-current={one.key === put.key ? "true" : undefined} onClick={() => setAt(one.key)}
      className={cn("grid min-h-[3.4rem] w-full grid-cols-[1.65rem_minmax(0,1fr)] items-center gap-2.5 rounded-xl border-2 bg-muted/60 px-3 py-2 text-left leading-tight", one.key === put.key ? "border-orange-600" : "border-transparent hover:border-border")}>
      <span className={cn("grid h-[1.65rem] w-[1.65rem] place-items-center rounded-full text-sm font-bold", answerOf(one) === undefined ? "bg-border" : "bg-emerald-600 text-white")}>{answerOf(one) === undefined ? i + 1 : <Check className="h-4 w-4" aria-label={t("ask.answered")} />}</span>
      <span className="min-w-0"><b className="block break-words">{one.case.name}</b><span className="block text-sm text-muted-foreground">{t(`ask.short.${one.question.kind}`)}</span></span></button></li>)}</ul>
      {!all && asked.length > SHOWN ? <Button type="button" variant="outline" className={cn(BIG, "mt-3")} onClick={() => setAll(true)}>{t("fresh.more", { count: asked.length - SHOWN })}</Button> : null}</section>
  </div>
}

// ── Two lists ────────────────────────────────────────────────────────────────────────────────────────────────

type Line = { picture: HiringPictureName; title: string; text: string; href?: string }
function Lines({ picture, title, lines, empty, children, testId }: { picture: HiringPictureName; title: string; lines: Line[]; empty: string; children?: ReactNode; testId: string }) {
  const t = useTranslations("personnelEmas"), [all, setAll] = useState(false)
  return <section className={CARD} data-testid={testId}><div className="flex items-center gap-3"><HiringPicture name={picture} /><h2 className="text-xl font-extrabold leading-tight">{title}</h2></div>
    {lines.length ? <ul className="mt-4 space-y-2">{(all ? lines : lines.slice(0, SHOWN)).map((one, i) => <li key={i} className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-3 rounded-xl bg-muted/60 px-3 py-2.5"><HiringPicture name={one.picture} className="h-9 w-9 rounded-xl" /><span className="min-w-0 leading-snug">{one.href ? <Link href={one.href} className="block break-words font-bold underline-offset-4 hover:underline">{one.title}</Link> : <b className="block break-words">{one.title}</b>}<span className="block break-words text-sm text-muted-foreground">{one.text}</span></span></li>)}</ul> : <p className="mt-3 text-muted-foreground">{empty}</p>}
    {!all && lines.length > SHOWN ? <Button type="button" variant="outline" className={cn(BIG, "mt-3")} onClick={() => setAll(true)}>{t("fresh.more", { count: lines.length - SHOWN })}</Button> : null}{children}</section>
}
const TWO = "grid items-start gap-4 @[50rem]:grid-cols-2"

function ResultStep({ picked, fills, asked, answers, payFrom, left, count, busy, progress, onWrite, onAnswer }: { picked: EmasCase[]; fills: number; asked: Put[]; answers: Record<string, EmasAnswer>; payFrom: (id: string) => string; left: number; count: number; busy: boolean; progress: { done: number; total: number }; onWrite: () => void; onAnswer: () => void }) {
  const t = useTranslations("personnelEmas"), locale = useLocale(), here: Line[] = [], there: Line[] = []
  if (picked.length) here.push({ picture: "hire", title: t("result.fresh", { count: picked.length }), text: picked.slice(0, 3).map((one) => one.name).join(", ") + (picked.length > 3 ? "…" : "") })
  if (fills) here.push({ picture: "idCard", title: t("result.fills", { count: fills }), text: t("result.fillsHint") })
  for (const { case: one, question, key } of asked) {
    const answer = answers[key]
    if (!answer || question.kind === "who") continue
    const where = emasOutcome(question.kind, answer), emas = "emas" in question ? question.emas : null, ours = "ours" in question ? question.ours : null
    if (where === "written") here.push({ picture: PICTURE[question.kind], title: one.name, text: answer === "outside" ? t("result.outside") : t(`result.${question.kind}`, { was: emasValue(question.kind, ours, locale), now: emasValue(question.kind, emas, locale), day: question.kind === "pay" ? emasDay(payFrom(one.id)) : "" }) })
    else there.push({ picture: PICTURE[question.kind], title: one.name, text: emasTodoLine({ where, kind: question.kind, agentId: one.agentId, name: one.name, value: where === "emas" ? ours : emas }, locale), ...(where === "card" ? { href: `${PEOPLE}/${one.agentId}` } : {}) })
  }
  return <><section className={CARD}><div className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{t("result.title")}</h1><p className="mt-1.5 max-w-prose text-muted-foreground">{t("result.hint")}</p></div>
    <Button type="button" className={BIG} disabled={busy || !count} data-testid="emas-write" onClick={onWrite}>{busy ? t("writing", progress) : t("result.write")}</Button></div>
    {left ? <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-orange-600/10 px-4 py-3"><span>{t("result.left", { count: left })}</span><Button type="button" variant="outline" className={BIG} disabled={busy} onClick={onAnswer}>{t("result.answer")}</Button></div> : null}
    {picked.length || fills ? <p className="mt-3 text-sm text-muted-foreground">{t("result.stays")}</p> : null}</section>
    <div className={TWO}><Lines testId="emas-here" picture="ok" title={t("result.here")} lines={here} empty={t("result.hereEmpty")} />
      <Lines testId="emas-there" picture="contract" title={t("result.there")} lines={there} empty={t(left ? "result.thereWaits" : "result.thereEmpty")}>{there.length ? <p className="mt-3 text-sm text-muted-foreground">{t("result.law")}</p> : null}</Lines></div></>
}

function DoneStep({ last, done, busy, failed, onUndo }: { last: EmasLastCheck | null; done: { missed: Array<{ name: string; why: string }>; undone: { restored: number; kept: number } | null }; busy: boolean; failed: boolean; onUndo: () => void }) {
  const t = useTranslations("personnelEmas"), locale = useLocale(), written = last?.written ?? [], todo = last?.todo ?? [], added = written.filter((one) => one.kind === "new"), filled = written.filter((one) => one.kind === "fill").length
  const here: Line[] = [
    ...(added.length ? [{ picture: "hire" as const, title: t("result.fresh", { count: added.length }), text: added.slice(0, 3).map((one) => one.name).join(", ") + (added.length > 3 ? "…" : "") }] : []), ...(filled ? [{ picture: "idCard" as const, title: t("result.fills", { count: filled }), text: t("result.fillsHint") }] : []),
    ...written.filter((one) => one.kind !== "new" && one.kind !== "fill").map((one) => ({ picture: PICTURE[one.kind], title: one.name, href: `${PEOPLE}/${one.agentId}`, text: one.kind === "missing" ? t("result.outside") : t(`result.${one.kind}`, { was: emasValue(one.kind, one.was, locale), now: emasValue(one.kind, one.value, locale), day: one.from ? emasDay(one.from) : "" }) })),
  ]
  return <><section className={CARD} data-testid="emas-done"><div className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{t(done.undone ? "done.undone" : "done.title")}</h1><p className="mt-1.5 max-w-prose text-muted-foreground">{done.undone ? t("done.undoneHint", done.undone) : t("done.hint")}</p></div>
    {last?.undoUntil && !done.undone ? <Button type="button" variant="outline" className={BIG} disabled={busy} data-testid="emas-undo" onClick={onUndo}>{t("done.undo")}</Button> : null}</div>
    {failed ? <div className="mt-3"><Notice tone="error">{t("failed.undoFailed")}</Notice></div> : null}
    {done.missed.length ? <div className="mt-4 rounded-2xl border border-l-4 border-l-destructive p-4" role="alert" data-testid="emas-missed"><b>{t("done.missed", { count: done.missed.length })}</b><ul className="mt-1.5 list-disc space-y-1 pl-5 text-[15px]">{done.missed.slice(0, SHOWN).map((one, i) => <li key={i}>{one.name}: {t(`why.${one.why}`)}</li>)}</ul></div> : null}</section>
    {done.undone ? null : <div className={TWO}><Lines testId="emas-here" picture="ok" title={t("done.here")} lines={here} empty={t("result.hereEmpty")} />
      <Lines testId="emas-there" picture="contract" title={t("result.there")} empty={t("result.thereEmpty")} lines={todo.map((one) => ({ picture: PICTURE[one.kind], title: one.name, text: emasTodoLine(one, locale), ...(one.where === "card" && one.agentId ? { href: `${PEOPLE}/${one.agentId}` } : {}) }))}>
        {todo.length && last ? <><p className="mt-3 text-sm text-muted-foreground">{t("result.law")}</p><Button asChild variant="outline" className={cn(BIG, "mt-3")}><a href={`${API}?file=todo&check=${last.id}&locale=${locale}`} download>{t("done.excel")}</a></Button></> : null}</Lines></div>}
    <section className={CARD}><div className="flex flex-wrap items-center justify-between gap-4"><div className="flex items-center gap-3"><HiringPicture name="day" /><div><h2 className="text-lg font-bold">{t("done.again")}</h2><p className="max-w-prose text-muted-foreground">{t("done.againHint")}</p></div></div><Button asChild className={BIG}><Link href={PEOPLE}>{t("done.people")}</Link></Button></div></section></>
}
