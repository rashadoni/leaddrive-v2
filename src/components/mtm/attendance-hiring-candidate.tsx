"use client"

/**
 * One candidate (docs/mockups/personnel-hiring): on the left the program asks «what do we do now?» and offers the two or three
 * things that can be done from where they stand; on the right — their resume and what has been. Nothing is decided by itself.
 * Messages to them are ready words opened in the person's own WhatsApp: the program sends nothing. Taking on makes the
 * employee's card (the same door as «Əməkdaş əlavə et»); the salary comes with the labour contract, not here.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PhoneInput } from "@/components/ui/phone-input"
import { Textarea } from "@/components/ui/textarea"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { Face, Notice, PdfSheet, firstName, useDay } from "@/components/mtm/attendance-document-parts"
import { MtmAttendanceDepartmentField, departmentPayload, emptyDepartmentValue, type DepartmentValue } from "@/components/mtm/attendance-department-field"
import { RESUME_ACCEPT } from "@/components/mtm/attendance-hiring-board"
import type { HiringPlace } from "@/components/mtm/attendance-hiring-page"
import { HIRING_API, HiringPicture, HiringTile, QUIET_LINK, TILES, payRange, saidPhone, useHiringRefusal, useHiringTime, whatsapp } from "@/components/mtm/hiring-parts"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { TIME_APP_ORIGIN } from "@/lib/mtm/time-app-release"
import { formatFileSize } from "@/lib/format-file-size"
import { cn } from "@/lib/utils"
import { CANDIDATE_NAME_MAX, CANDIDATE_NOTE_MAX, HIRING_SOURCES, REJECT_REASONS, meetingSlots, type HiringStage } from "@/lib/mtm/hiring"
import type { CandidateCard, HireChoices } from "@/lib/mtm/hiring-store"

type Ask = "time" | "no" | "hire" | null
type Back = (text: string, place: HiringPlace) => ReactNode

export function CandidateView({ id, ask: asked, go, back }: { id: string; ask: string | null; go: (place: HiringPlace) => void; back: Back }) {
  const t = useTranslations("personnelHiring"), refusal = useHiringRefusal(), url = `${HIRING_API}/candidates/${encodeURIComponent(id)}`
  const [card, setCard] = useState<CandidateCard | null>(null), [failed, setFailed] = useState(false), [ask, setAsk] = useState<Ask>(asked === "time" || asked === "hire" ? asked : null)
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null), [problem, setProblem] = useState<string | null>(null), [editing, setEditing] = useState(false), [erasing, setErasing] = useState(false)
  const load = useCallback(async () => {
    const answer = await askJson(url)
    if (answer.ok) { setCard(answer.data as CandidateCard); setFailed(false) } else setFailed(true)
  }, [url])
  useEffect(() => { void load() }, [load])

  /** A press: what stands afterwards is what the server says. */
  const step = async (body: Record<string, unknown>, done?: string) => {
    if (!card || busy) return
    setBusy(true); setSaid(null); setProblem(null)
    const answer = await askJson(url, "POST", { ...body, seen: card.stage })
    setBusy(false)
    if (answer.ok) { setCard(answer.data as CandidateCard); setAsk(null); if (done) setSaid({ tone: "ok", text: done }); return }
    const no = refusal(answer.body)
    if (no.field === "at") { setProblem(no.text); return }
    setSaid({ tone: no.stale ? "warn" : "error", text: no.text })
    if (no.stale) { setAsk(null); await load() }
  }
  const change = async (body: Record<string, unknown>) => {
    const answer = await askJson(url, "PATCH", body)
    if (answer.ok) { setCard(answer.data as CandidateCard); return null }
    return refusal(answer.body)
  }
  const erase = async () => {
    setBusy(true)
    const answer = await askJson(url, "DELETE")
    if (answer.ok && card) { go({ vacancy: card.vacancy.id }); return }
    setBusy(false); setErasing(false); setSaid({ tone: "error", text: t("errors.failed") })
  }

  if (failed) return <>{back(t("pageTitle"), {})}<Notice tone="error" testId="hiring-candidate-failed">{t("candidateMissing")}</Notice></>
  if (!card) return <p role="status" className="text-muted-foreground">{t("loading")}</p>
  const open = !card.vacancy.closed || card.stage === "hired"
  return <>
    {back(card.vacancy.title, { vacancy: card.vacancy.id })}
    <section className="rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-candidate"><div className="flex flex-wrap items-center gap-4"><Face name={card.name} className="h-16 w-16 text-xl" />
      <div className="min-w-0 flex-[1_1_14rem]"><h1 className="break-words text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl" data-testid="hiring-candidate-name">{card.name}</h1>
        <p className="mt-1 break-words text-muted-foreground">{[card.vacancy.title, card.referredBy ? t("recommended", { name: card.referredBy }) : t(`sources.${card.source}`)].join(" · ")}</p>{card.email ? <a href={`mailto:${card.email}`} className="break-all text-[15px] underline-offset-4 hover:underline">{card.email}</a> : null}</div>
      <div className="flex flex-wrap items-center gap-2"><Button asChild variant="outline" className="min-h-12 gap-2 rounded-full pl-2 pr-5 text-[15px]"><a href={`tel:${card.phone}`} data-testid="candidate-call"><HiringPicture name="call" className="h-8 w-8 rounded-full shadow-none ring-0" /><span className="tabular-nums">{saidPhone(card.phone)}</span></a></Button>
        <Button asChild variant="outline" className="min-h-12 gap-2 rounded-full pl-2 pr-5 text-[15px]"><a href={whatsapp(card.phone)} target="_blank" rel="noopener noreferrer" data-testid="candidate-whatsapp"><HiringPicture name="wa" className="h-8 w-8 rounded-full shadow-none ring-0" />WhatsApp</a></Button>
        {card.stage === "hired" ? null : <Button type="button" variant="ghost" className="min-h-12 rounded-full px-4 text-[15px]" aria-expanded={editing} data-testid="candidate-edit" onClick={() => setEditing(!editing)}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />{t("change")}</Button>}</div></div>
      {editing ? <CandidateEdit card={card} onSave={change} onClose={() => setEditing(false)} /> : null}</section>
    {said ? <Notice tone={said.tone} testId="hiring-candidate-said">{said.text}</Notice> : null}
    {card.vacancy.closed && card.stage !== "hired" ? <Notice tone="warn" testId="hiring-candidate-closed">{t("vacancyClosed")}</Notice> : null}
    {ask === "hire" && card.stage !== "hired" && card.manages && open && card.todo !== "rejected" ? <Hire card={card} url={url} onClose={() => setAsk(null)} onHired={() => { setAsk(null); void load(); window.scrollTo?.({ top: 0 }) }} />
      : <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <section className="@container min-w-0 rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-now" data-todo={card.todo} aria-live="polite"><p className="text-[15px] font-semibold text-orange-700 dark:text-orange-300">{card.stage === "hired" ? t("ask.next") : t("ask.now")}</p>
          <Now card={card} ask={ask} setAsk={(next) => { setAsk(next); setProblem(null) }} busy={busy} problem={problem} step={step} change={change} go={go} /></section>
        <div className="grid min-w-0 gap-4"><Resume card={card} url={url} onChanged={setCard} />
          <section className="rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-history"><h2 className="text-lg font-bold">{t("history.title")}</h2><History card={card} />
            <p className="mt-4 text-sm text-muted-foreground">{t("keptSixMonths")}</p>
            {card.manages ? erasing ? <div className="mt-3 rounded-2xl bg-muted/60 p-3.5" data-testid="candidate-erase-ask"><p className="font-semibold">{t("eraseAsk")}</p><div className="mt-2.5 flex flex-wrap gap-2"><Button type="button" variant="destructive" className="min-h-11 rounded-full px-5" disabled={busy} data-testid="candidate-erase-yes" onClick={() => void erase()}>{t("erase")}</Button><Button type="button" variant="ghost" className="min-h-11 rounded-full" disabled={busy} onClick={() => setErasing(false)}>{t("cancel")}</Button></div></div>
              : <button type="button" className="mt-1 min-h-10 text-sm font-semibold text-muted-foreground underline-offset-4 hover:text-destructive hover:underline" data-testid="candidate-erase" onClick={() => setErasing(true)}>{t("erase")}</button> : null}</section></div></div>}
  </>
}

/** The question and what can be pressed. */
function Now({ card, ask, setAsk, busy, problem, step, change, go }: { card: CandidateCard; ask: Ask; setAsk: (ask: Ask) => void; busy: boolean; problem: string | null; step: (body: Record<string, unknown>, done?: string) => Promise<void>; change: (body: Record<string, unknown>) => Promise<unknown>; go: (place: HiringPlace) => void }) {
  const t = useTranslations("personnelHiring"), v = useTranslations("vacancyPage"), a = useTranslations("attendanceFirst.app"), locale = useLocale(), time = useHiringTime(card.timezone, card.today)
  const [own, setOwn] = useState({ day: "", hour: "" }), name = firstName(card.name), pay = card.vacancy.pay ? payRange(card.vacancy.pay, locale, v) : v("payByAgreement")
  const title = (text: ReactNode, about?: ReactNode) => <><h2 className="mt-1 break-words text-xl font-extrabold leading-snug sm:text-2xl" data-testid="hiring-question">{text}</h2>{about ? <p className="mt-1.5 max-w-prose text-muted-foreground">{about}</p> : null}</>
  const cancel = <div className="mt-4"><Button type="button" variant="outline" className="min-h-11 rounded-full px-6" disabled={busy} data-testid="hiring-ask-back" onClick={() => setAsk(null)}>{t("back")}</Button></div>
  const no = (text = t("ask.no")) => <HiringTile picture="no" title={text} text={t("ask.noText")} disabled={busy} testId="hiring-no" onClick={() => setAsk("no")} />
  const letter = (text: string, testId: string) => <div className="mt-4 rounded-2xl bg-muted/60 p-3.5"><p className="whitespace-pre-line break-words" data-testid={`${testId}-text`}>{text}</p><Button asChild variant="outline" className="mt-3 min-h-11 gap-2 rounded-full bg-card pl-2 pr-5"><a href={whatsapp(card.phone, text)} target="_blank" rel="noopener noreferrer" data-testid={testId}><HiringPicture name="wa" className="h-7 w-7 rounded-full shadow-none ring-0" />{t("sendWhatsapp")}</a></Button></div>

  if (card.stage === "hired") return <Hired card={card} go={go} invite={a("message", { url: `${TIME_APP_ORIGIN}/time`, company: card.companySlug })} />
  if (card.todo === "rejected") return <>{title(t("ask.rejected"), t(`reasons.${card.rejectReason ?? "other"}`))}{letter(t("letters.refusal", { name, title: card.vacancy.title, company: card.company }), "hiring-refusal")}{card.vacancy.closed ? null : <div className="mt-4"><Button type="button" variant="outline" className="min-h-11 rounded-full px-6" disabled={busy} data-testid="hiring-restore" onClick={() => void step({ action: "restore" })}>{t("restore")}</Button></div>}</>
  if (ask === "no") return <>{title(t("ask.whyNot"))}<div className={cn(TILES, "mt-4")}>{REJECT_REASONS.map((reason) => <HiringTile key={reason} picture={reason === "pay" ? "salary" : reason === "experience" ? "clock" : reason === "own" ? "no" : "team"} title={t(`reasons.${reason}`)} disabled={busy} testId={`hiring-why-${reason}`} onClick={() => void step({ action: "reject", reason })} />)}</div>{cancel}</>
  if (card.vacancy.closed) return <>{title(t("ask.closed", { name }))}<div className={cn(TILES, "mt-4")}>{no()}</div></>
  if (ask === "time") return <>{title(t("ask.when"), t("ask.whenHow"))}<div className={cn(TILES, "mt-4")}>{meetingSlots(card.today).map((slot) => <HiringTile key={slot} picture="day" title={time.slot(slot)} disabled={busy} testId="hiring-slot" onClick={() => void step({ action: "meet", at: slot })} />)}</div>
    <form className="mt-4 flex flex-wrap items-end gap-2.5" onSubmit={(event) => { event.preventDefault(); void step({ action: "meet", at: `${own.day}T${own.hour}` }) }}><div className="space-y-1"><label htmlFor="meet-day" className="block text-sm font-semibold">{t("ask.ownDay")}</label><Input id="meet-day" data-testid="meet-day" type="date" min={card.today} className={cn("min-h-12 rounded-xl text-base", problem && PROBLEM_FIELD)} value={own.day} onChange={(event) => setOwn({ ...own, day: event.target.value })} /></div>
      <div className="space-y-1"><label htmlFor="meet-hour" className="block text-sm font-semibold">{t("ask.ownHour")}</label><Input id="meet-hour" data-testid="meet-hour" type="time" className={cn("min-h-12 rounded-xl text-base", problem && PROBLEM_FIELD)} value={own.hour} onChange={(event) => setOwn({ ...own, hour: event.target.value })} /></div><Button type="submit" className="min-h-12 rounded-full px-6 text-[15px]" disabled={busy || !own.day || !own.hour} data-testid="meet-own">{t("ask.setTime")}</Button></form>{problem ? <FieldProblem text={problem} /> : null}{cancel}</>
  if (card.stage === "new" || card.stage === "call") return <>{title(card.stage === "new" ? t("ask.call", { name }) : card.todo === "later" && card.nextAt ? t("ask.later", { name, when: time.day(card.nextAt) }) : t("ask.recall", { name }))}<div className={cn(TILES, "mt-4")}>
    <HiringTile picture="talk" title={t("ask.invite")} text={t("ask.inviteText")} disabled={busy} testId="hiring-invite" onClick={() => setAsk("time")} /><HiringTile picture="clock" title={t("ask.missed")} text={t("ask.missedText")} disabled={busy} testId="hiring-missed" onClick={() => void step({ action: "missed" }, t("missedSaid"))} />{no()}</div>
    <button type="button" className={cn(QUIET_LINK, "mt-3")} disabled={busy} data-testid="hiring-offer-now" onClick={() => void step({ action: "offer" })}>{t("ask.offerNow")}</button></>
  if (card.stage === "meet") { const ahead = card.todo === "meeting", when = card.meetAt ? time.at(card.meetAt) : ""; return <>{title(t(ahead ? "ask.meeting" : "ask.met", { when }), ahead ? t("ask.meetingHow") : null)}
    {ahead && card.meetAt ? letter(t("letters.invitation", { name, title: card.vacancy.title, company: card.company, when: time.full(card.meetAt), place: card.vacancy.place ? t("letters.place", { place: card.vacancy.place }) : "" }).trim(), "hiring-invitation") : null}
    <Opinion card={card} change={change} /><div className={cn(TILES, "mt-4")}><HiringTile picture="offer" title={t("ask.offer")} text={pay} disabled={busy} testId="hiring-offer" onClick={() => void step({ action: "offer" })} /><HiringTile picture="day" title={t("ask.moveTime")} disabled={busy} testId="hiring-move-time" onClick={() => setAsk("time")} />{no()}</div></> }
  if (card.agreed) return <>{title(t("ask.agreed", { name }), card.manages ? null : t("ask.agreedLead"))}<div className={cn(TILES, "mt-4")}>{card.manages ? <HiringTile picture="ok" title={t("ask.takeOn")} text={t("ask.takeOnText")} loud disabled={busy} testId="hiring-take-on" onClick={() => setAsk("hire")} /> : null}{no(t("ask.changedMind"))}</div></>
  return <>{title(t("ask.answer", { name }), card.nextAt ? t("ask.answerHow", { when: time.day(card.nextAt) }) : null)}<div className={cn(TILES, "mt-4")}>
    {card.manages ? <HiringTile picture="ok" title={t("ask.yesTakeOn")} text={t("ask.takeOnText")} loud disabled={busy} testId="hiring-take-on" onClick={() => setAsk("hire")} /> : <HiringTile picture="ok" title={t("ask.yes")} text={t("ask.yesText")} loud disabled={busy} testId="hiring-agreed" onClick={() => void step({ action: "agreed" }, t("agreedSaid"))} />}
    <HiringTile picture="wait" title={t("ask.thinking")} text={t("ask.thinkingText")} disabled={busy} testId="hiring-thinking" onClick={() => void step({ action: "thinking" }, t("thinkingSaid"))} />{no(t("ask.refused"))}</div></>
}

/** Stars and a word after the meeting; the note keeps itself when the person leaves it. */
function Opinion({ card, change }: { card: CandidateCard; change: (body: Record<string, unknown>) => Promise<unknown> }) {
  const t = useTranslations("personnelHiring"), [note, setNote] = useState(card.note), [state, setState] = useState<"saved" | "failed" | null>(null), kept = useRef(card.note)
  const save = async () => { if (note.trim() === kept.current.trim()) return; const failed = await change({ note }); if (!failed) kept.current = note; setState(failed ? "failed" : "saved") }
  return <div className="mt-4 space-y-3" data-testid="hiring-opinion"><div className="flex items-center" role="group" aria-label={t("opinion.stars")}>{[1, 2, 3, 4, 5].map((star) => <button key={star} type="button" aria-pressed={(card.stars ?? 0) >= star} aria-label={t("starsSaid", { count: star })} data-testid={`hiring-star-${star}`} className={cn("grid h-11 w-11 place-items-center rounded-full text-3xl leading-none outline-none focus-visible:ring-2 focus-visible:ring-ring", (card.stars ?? 0) >= star ? "text-amber-500" : "text-muted-foreground/40 hover:text-amber-500/70")} onClick={() => void change({ stars: card.stars === star ? null : star })}>★</button>)}</div>
    <div className="space-y-1"><label htmlFor="hiring-note" className="block text-sm font-semibold">{t("opinion.note")}</label><Textarea id="hiring-note" data-testid="hiring-note" rows={3} maxLength={CANDIDATE_NOTE_MAX} placeholder={t("opinion.noteExample")} className="rounded-xl text-base" value={note} onChange={(event) => { setNote(event.target.value); setState(null) }} onBlur={() => void save()} />
      <p role="status" className="min-h-5 text-sm text-muted-foreground" data-testid="hiring-note-state">{state === "saved" ? t("saved") : state === "failed" ? <span className="text-destructive">{t("errors.failed")}</span> : null}</p></div></div>
}

function Resume({ card, url, onChanged }: { card: CandidateCard; url: string; onChanged: (card: CandidateCard) => void }) {
  const t = useTranslations("personnelHiring"), locale = useLocale(), refusal = useHiringRefusal(), input = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [version, setVersion] = useState(0)
  const put = async (file: File | null) => {
    if (!file) return
    setBusy(true); setProblem(null)
    const body = new FormData()
    body.set("file", file)
    try {
      const response = await fetch(`${url}/file`, { method: "POST", body }), answer = await response.json().catch(() => null)
      if (response.ok && answer?.success === true) { onChanged(answer.data); setVersion((now) => now + 1) } else setProblem(refusal(answer).text)
    } catch { setProblem(t("errors.failed")) }
    setBusy(false); if (input.current) input.current.value = ""
  }
  const address = `${url}/file?v=${version}`
  return <section className="min-w-0 rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-resume"><h2 className="text-lg font-bold">{t("resume.title")}</h2>
    <input ref={input} type="file" accept={RESUME_ACCEPT} className="sr-only" tabIndex={-1} data-testid="resume-file" onChange={(event) => void put(event.target.files?.[0] ?? null)} />
    {card.file ? <><div className="mt-3">{card.file.kind !== "word" ? <a href={address} target="_blank" rel="noopener noreferrer" className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="resume-open" aria-label={t("resume.open")}>{card.file.kind === "pdf" ? <PdfSheet url={address} caption={card.file.name} /> : <figure className="m-0">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={address} alt={card.file.name} className="max-h-[36rem] w-full rounded-md bg-white object-contain shadow-md ring-1 ring-black/5" /><figcaption className="mt-3 break-all text-center text-sm text-muted-foreground">{card.file.name}</figcaption></figure>}</a>
        : <div className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3"><HiringPicture name="pdf" /><span className="min-w-0"><span className="block break-all font-semibold leading-snug">{card.file.name}</span><span className="text-sm text-muted-foreground">{formatFileSize(card.file.size, locale)}</span></span></div>}</div>
      <div className="mt-3 flex flex-wrap gap-2"><Button asChild variant="outline" className="min-h-11 rounded-full px-5"><a href={`${url}/file?download=1`} download data-testid="resume-save">{t("resume.save")}</a></Button>{card.stage === "hired" ? null : <Button type="button" variant="ghost" className="min-h-11 rounded-full" disabled={busy} data-testid="resume-replace" onClick={() => input.current?.click()}>{t("resume.replace")}</Button>}</div></>
      : <div className="mt-3 flex flex-wrap items-center gap-4"><HiringPicture name="pdf" className="h-14 w-14" /><div className="min-w-0 flex-[1_1_10rem]"><p className="text-muted-foreground">{t("resume.none")}</p>{card.stage === "hired" ? null : <Button type="button" variant="outline" className="mt-2 min-h-11 rounded-full px-5" disabled={busy} data-testid="resume-add" onClick={() => input.current?.click()}>{t("resume.add")}</Button>}</div></div>}
    {problem ? <FieldProblem text={problem} /> : null}</section>
}

function History({ card }: { card: CandidateCard }) {
  const t = useTranslations("personnelHiring"), time = useHiringTime(card.timezone, card.today)
  const say = ({ kind, about }: CandidateCard["history"][number]) => kind === "meeting" && about ? t("history.meeting", { when: time.full(about) })
    : kind === "rejected" ? t("history.rejected", { reason: t(`reasons.${(REJECT_REASONS as readonly string[]).includes(about ?? "") ? about : "other"}`) })
    : kind === "moved" && about ? t("history.moved", { stage: t(`stages.${about as HiringStage}`) })
    : kind === "applied" ? t("history.applied", { source: t(`sources.${(HIRING_SOURCES as readonly string[]).includes(about ?? "") ? about : "hand"}`) }) : t(`history.${kind}`)
  return <ol className="m-0 mt-3 list-none space-y-3 p-0">{card.history.map((one, index) => <li key={`${one.at}-${index}`} className="grid gap-x-3 @[24rem]:grid-cols-[7.5rem_minmax(0,1fr)]"><span className="block text-sm leading-6 text-muted-foreground first-letter:uppercase">{time.at(one.at)}</span><span className="min-w-0 break-words leading-6">{say(one)}{one.by ? <span className="block text-sm text-muted-foreground">{one.by}</span> : null}</span></li>)}</ol>
}

function CandidateEdit({ card, onSave, onClose }: { card: CandidateCard; onSave: (body: Record<string, unknown>) => Promise<{ field: string | null; text: string } | null>; onClose: () => void }) {
  const t = useTranslations("personnelHiring"), [form, setForm] = useState({ name: card.name, phone: card.phone, email: card.email ?? "" }), [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string | null; text: string } | null>(null)
  const at = (field: string) => (problem?.field === field ? problem.text : null), set = (next: Partial<typeof form>) => { setForm((now) => ({ ...now, ...next })); setProblem(null) }
  return <form className="mt-5 space-y-4 border-t pt-5" noValidate data-testid="candidate-edit-form" onSubmit={async (event) => { event.preventDefault(); setBusy(true); const failed = await onSave(form); setBusy(false); if (failed) setProblem(failed); else onClose() }}>
    <div className="grid gap-4 @[48rem]:grid-cols-3"><div className="space-y-1"><label htmlFor="edit-name" className="block text-sm font-semibold">{t("add.name")}</label><Input id="edit-name" data-testid="edit-name" autoComplete="off" maxLength={CANDIDATE_NAME_MAX} className={cn("min-h-12 rounded-xl text-base", at("name") && PROBLEM_FIELD)} value={form.name} onChange={(event) => set({ name: event.target.value })} />{at("name") ? <FieldProblem text={at("name")!} /> : null}</div>
      <div className="space-y-1 [&_select]:min-h-12 [&_select]:rounded-xl"><label htmlFor="edit-phone" className="block text-sm font-semibold">{t("add.phone")}</label><PhoneInput id="edit-phone" data-testid="edit-phone" className="min-h-12 rounded-xl text-base" value={form.phone} onValueChange={(phone) => set({ phone })} />{at("phone") ? <FieldProblem text={at("phone")!} /> : null}</div>
      <div className="space-y-1"><label htmlFor="edit-email" className="block text-sm font-semibold">{t("add.email")}</label><Input id="edit-email" data-testid="edit-email" type="email" autoComplete="off" className={cn("min-h-12 rounded-xl text-base", at("email") && PROBLEM_FIELD)} value={form.email} onChange={(event) => set({ email: event.target.value })} />{at("email") ? <FieldProblem text={at("email")!} /> : null}</div></div>
    {problem && !problem.field ? <Notice tone="error">{problem.text}</Notice> : null}<div className="flex flex-wrap gap-2"><Button type="submit" className="min-h-11 rounded-full px-6" disabled={busy} data-testid="edit-save">{t("save")}</Button><Button type="button" variant="ghost" className="min-h-11 rounded-full" disabled={busy} onClick={onClose}>{t("cancel")}</Button></div></form>
}

/** The employee's card, already filled in: read, and pressed; a field is opened only to be changed. */
function Hire({ card, url, onClose, onHired }: { card: CandidateCard; url: string; onClose: () => void; onHired: () => void }) {
  const t = useTranslations("personnelHiring"), refusal = useHiringRefusal(), when = useDay()
  const [choices, setChoices] = useState<HireChoices | null>(null), [form, setForm] = useState({ name: "", phone: "", position: "", hireDate: "" }), [unit, setUnit] = useState<DepartmentValue>(emptyDepartmentValue())
  const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string | null; text: string; taken: boolean } | null>(null)
  useEffect(() => { void askJson(`${url}/hire`).then((answer) => {
    if (!answer.ok) { setProblem({ ...refusal(answer.body), taken: false }); return }
    const from = answer.data as HireChoices
    setChoices(from); setForm({ name: from.name, phone: from.phone, position: from.position, hireDate: from.hireDate }); setUnit(emptyDepartmentValue(from.departmentId, from.teamId))
  }) }, [refusal, url])
  const set = (next: Partial<typeof form>) => { setForm((now) => ({ ...now, ...next })); setProblem(null) }, at = (field: string) => (problem?.field === field ? problem.text : null)
  const send = async (link = false) => {
    setBusy(true); setProblem(null)
    const answer = await askJson(`${url}/hire`, "POST", link ? { link: true, phone: form.phone } : { ...form, hireDate: form.hireDate || null, ...departmentPayload(unit) })
    if (answer.ok) { onHired(); return }
    const no = refusal(answer.body)
    setBusy(false); setProblem({ ...no, taken: answer.body?.code === "MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN" }); if (no.field) setEditing(true)
  }
  if (!choices) return problem ? <Notice tone="error">{problem.text}</Notice> : <p role="status" className="text-muted-foreground">{t("loading")}</p>
  const place = [choices.departments.find((one) => one.id === unit.departmentId)?.name ?? (unit.newDepartmentName.trim() || null), choices.teams.find((one) => one.id === unit.teamId)?.name ?? (unit.newTeamName.trim() || null)].filter(Boolean).join(", ")
  const facts = [["me", t("hire.name"), form.name], ["call", t("hire.phone"), saidPhone(form.phone)], ["work", t("hire.position"), form.position], ["dept", t("hire.department"), place || t("hire.empty")], ["day", t("hire.first"), form.hireDate ? when.full(form.hireDate) : t("hire.empty")]] as const
  const input = (key: "name" | "position" | "hireDate", label: string, type = "text") => <div className="space-y-1"><label htmlFor={`hire-${key}`} className="block text-sm font-semibold">{label}</label><Input id={`hire-${key}`} data-testid={`hire-${key}`} type={type} autoComplete="off" className={cn("min-h-12 rounded-xl text-base", at(key) && PROBLEM_FIELD)} value={form[key]} onChange={(event) => set({ [key]: event.target.value })} />{at(key) ? <FieldProblem text={at(key)!} /> : null}</div>
  return <section className="@container rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-hire"><h2 className="text-2xl font-extrabold leading-tight tracking-tight">{t("hire.title")}</h2><p className="mt-1.5 max-w-prose text-muted-foreground">{t("hire.how")}</p>
    {editing ? <div className="mt-5 grid gap-4 @[44rem]:grid-cols-2">{input("name", t("hire.name"))}<div className="space-y-1 [&_select]:min-h-12 [&_select]:rounded-xl"><label htmlFor="hire-phone" className="block text-sm font-semibold">{t("hire.phone")}</label><PhoneInput id="hire-phone" data-testid="hire-phone" className="min-h-12 rounded-xl text-base" value={form.phone} onValueChange={(phone) => set({ phone })} />{at("phone") ? <FieldProblem text={at("phone")!} /> : null}</div>{input("position", t("hire.position"))}{input("hireDate", t("hire.first"), "date")}<MtmAttendanceDepartmentField id="hire-team" teams={choices.teams} departments={choices.departments} value={unit} onChange={(next) => { setUnit(next); setProblem(null) }} /></div>
      : <dl className="mt-5 grid gap-2.5 @[34rem]:grid-cols-2 @[60rem]:grid-cols-3">{facts.map(([picture, label, value]) => <div key={label} className="flex min-w-0 items-center gap-3.5 rounded-2xl bg-muted/60 p-3"><HiringPicture name={picture} /><div className="min-w-0"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="m-0 break-words font-bold leading-snug" data-testid="hire-fact">{value}</dd></div></div>)}</dl>}
    {problem && !problem.field ? <div className="mt-4 space-y-2"><Notice tone="error" testId="hire-problem">{problem.text}</Notice>{problem.taken ? <Button type="button" variant="outline" className="min-h-11 rounded-full px-5" disabled={busy} data-testid="hire-link" onClick={() => void send(true)}>{t("hire.link")}</Button> : null}</div> : null}
    <div className="mt-5 flex flex-wrap gap-2.5"><Button type="button" className="min-h-12 rounded-full px-7 text-[15px]" disabled={busy} data-testid="hire-yes" onClick={() => void send()}>{t("hire.yes")}</Button>{editing ? null : <Button type="button" variant="outline" className="min-h-12 rounded-full px-6 text-[15px]" disabled={busy} data-testid="hire-change" onClick={() => setEditing(true)}>{t("hire.change")}</Button>}<Button type="button" variant="ghost" className="min-h-12 rounded-full px-5 text-[15px]" disabled={busy} onClick={onClose}>{t("cancel")}</Button></div>
  </section>
}

/** Taken on: what is done next, and whether the vacancy is needed any more. */
function Hired({ card, go, invite }: { card: CandidateCard; go: (place: HiringPlace) => void; invite: string }) {
  const t = useTranslations("personnelHiring"), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), name = firstName(card.name), agent = card.hiredAgentId ? encodeURIComponent(card.hiredAgentId) : null
  const close = async () => { setBusy(true); const answer = await askJson(`${HIRING_API}/vacancies/${encodeURIComponent(card.vacancy.id)}`, "POST", { action: "close" }); if (answer.ok) go({}); else { setBusy(false); setFailed(true) } }
  return <><h2 className="mt-1 break-words text-xl font-extrabold leading-snug sm:text-2xl" data-testid="hiring-question">{t("hired.title", { name: card.name })}</h2>
    <p className="mt-1.5 text-muted-foreground">{card.vacancy.closed ? t("vacancyClosed") : card.vacancy.left ? t("hired.left", { count: card.vacancy.left }) : t("hired.all")}</p>
    {agent && card.manages ? <div className={cn(TILES, "mt-4")}><HiringTile picture="contract" title={t("hired.contract")} text={t("hired.contractText")} loud href={`/mtm/attendance/documents?template=contract&person=${agent}`} testId="hired-contract" /><HiringTile picture="hire" title={t("hired.order")} text={t("hired.orderText")} href={`/mtm/attendance/documents?template=hire&person=${agent}`} testId="hired-order" /><HiringTile picture="clock" title={t("hired.time")} text={t("hired.timeText", { name })} href={whatsapp(card.phone, invite)} testId="hired-time" /><HiringTile picture="me" title={t("hired.card")} text={t("hired.cardText")} href={`/mtm/attendance/people/${agent}`} testId="hired-card" /></div> : null}
    {card.manages && !card.vacancy.closed && !card.vacancy.left ? <div className="mt-4 rounded-2xl bg-muted/60 p-4" data-testid="hired-close"><p className="font-bold">{t("closeAsk")}</p><p className="mt-1 max-w-prose text-muted-foreground">{t("closeMeans")}</p><Button type="button" variant="outline" className="mt-3 min-h-11 rounded-full bg-card px-5" disabled={busy} data-testid="hired-close-yes" onClick={() => void close()}>{t("closeVacancy")}</Button>{failed ? <FieldProblem text={t("errors.failed")} /> : null}</div> : null}</>
}
