"use client"

/**
 * One vacancy's board (docs/mockups/personnel-hiring): five columns from «new» to «taken on», a card carried from one to the
 * next or opened. Dropping on «meeting» asks when, on «taken on» opens the employee's card. Below — who did not fit, where
 * people come from, and, once the candidates' page is open, a link of its own for every place the advertisement is put up in.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PhoneInput } from "@/components/ui/phone-input"
import { Textarea } from "@/components/ui/textarea"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { FIELD, Face, FilePick, Notice, useDay } from "@/components/mtm/attendance-document-parts"
import type { HiringPlace } from "@/components/mtm/attendance-hiring-page"
import { HIRING_API, HiringPicture, HiringTile, SOURCE_PICTURE, STAGE_PICTURE, useHiringRefusal, useHiringTime, useTodoWords } from "@/components/mtm/hiring-parts"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { cn } from "@/lib/utils"
import { CANDIDATE_NAME_MAX, CANDIDATE_NOTE_MAX, HIRING_SOURCES, HIRING_STAGES, vacancyPicture, type HiringSource, type HiringStage } from "@/lib/mtm/hiring"
import type { CandidateRow, VacancyBoard } from "@/lib/mtm/hiring-store"

export const RESUME_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.docx,.doc,application/pdf,image/*"
const SHOWN = 30

export function VacancyBoardView({ id, adding, go }: { id: string; adding: boolean; go: (place: HiringPlace) => void }) {
  const t = useTranslations("personnelHiring"), refusal = useHiringRefusal(), when = useDay(), url = `${HIRING_API}/vacancies/${encodeURIComponent(id)}`
  const [board, setBoard] = useState<VacancyBoard | null>(null), [failed, setFailed] = useState(false), [said, setSaid] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null)
  const [closing, setClosing] = useState(false), [busy, setBusy] = useState(false), [over, setOver] = useState<HiringStage | null>(null), dragged = useRef<CandidateRow | null>(null)
  const load = useCallback(async () => {
    const answer = await askJson(url)
    if (answer.ok) { setBoard(answer.data as VacancyBoard); setFailed(false) } else setFailed(true)
  }, [url])
  useEffect(() => { void load() }, [load])
  const time = useHiringTime(board?.timezone ?? "Asia/Baku", board?.today ?? "2027-01-01"), todo = useTodoWords(time)

  if (failed) return <Notice tone="error" testId="hiring-board-failed">{t("vacancyMissing")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice>
  if (!board) return <p role="status" className="text-muted-foreground">{t("loading")}</p>
  const { vacancy, candidates, manages, sources, links } = board, closed = vacancy.closedAt !== null, live = candidates.filter((one) => one.stage === "hired" || one.todo !== "rejected"), gone = candidates.filter((one) => one.todo === "rejected" && one.stage !== "hired")

  const close = async (action: "close" | "reopen") => {
    setBusy(true); setSaid(null)
    const answer = await askJson(url, "POST", { action })
    setBusy(false); setClosing(false)
    if (answer.ok) { setSaid({ tone: "ok", text: t(action === "close" ? "closedNow" : "reopenedNow") }); await load() } else setSaid({ tone: "error", text: refusal(answer.body).text })
  }
  const drop = async (stage: HiringStage) => {
    const card = dragged.current
    dragged.current = null; setOver(null); setSaid(null)
    if (!card || card.stage === stage || card.stage === "hired") return
    if (stage === "hired") { if (manages) go({ candidate: card.id, ask: "hire" }); else setSaid({ tone: "warn", text: t("hrTakesOn") }); return }
    if (stage === "meet" && !card.meetAt) { go({ candidate: card.id, ask: "time" }); return }
    const answer = await askJson(`${HIRING_API}/candidates/${encodeURIComponent(card.id)}`, "POST", { action: "move", stage, seen: card.stage })
    if (!answer.ok) setSaid({ tone: "warn", text: refusal(answer.body).text })
    await load()
  }

  return <div className="space-y-4">
    <section className="flex flex-wrap items-center gap-4 rounded-3xl border bg-card p-4 sm:p-6"><HiringPicture name={vacancyPicture(vacancy.title)} className="h-16 w-16" />
      <div className="min-w-0 flex-[1_1_16rem]"><h1 className="break-words text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl" data-testid="hiring-board-title">{vacancy.title}</h1>
        <p className="mt-1 text-muted-foreground">{closed ? t("closedRow", { days: vacancy.days, count: vacancy.total }) : [vacancy.left ? t("looking", { count: vacancy.left, days: vacancy.days }) : t("foundAll"), vacancy.lead ? t("ledBy", { name: vacancy.lead.name }) : null].filter(Boolean).join(". ")}</p></div>
      <div className="flex flex-wrap gap-2">{closed ? manages && !vacancy.erased ? <Button type="button" variant="outline" className="min-h-12 rounded-full px-6 text-[15px]" disabled={busy} data-testid="hiring-reopen" onClick={() => void close("reopen")}>{t("reopen")}</Button> : null : <>
        {adding ? null : <Button type="button" className="min-h-12 rounded-full px-6 text-[15px]" data-testid="hiring-add" onClick={() => go({ vacancy: id, add: "1" })}>{t("add.button")}</Button>}
        {manages ? <><Button type="button" variant="outline" className="min-h-12 rounded-full px-5 text-[15px]" data-testid="hiring-edit" onClick={() => go({ edit: id })}>{t("change")}</Button>
          <Button type="button" variant="ghost" className="min-h-12 rounded-full px-4 text-[15px]" aria-expanded={closing} data-testid="hiring-close" onClick={() => setClosing(!closing)}>{t("closeVacancy")}</Button></> : null}</>}</div>
      {closing ? <div className="w-full rounded-2xl bg-muted/60 p-4" data-testid="hiring-close-ask"><p className="font-bold">{t("closeAsk")}</p><p className="mt-1 max-w-prose text-muted-foreground">{t("closeMeans")}</p>
        <div className="mt-3 flex flex-wrap gap-2"><Button type="button" className="min-h-11 rounded-full px-5" disabled={busy} data-testid="hiring-close-yes" onClick={() => void close("close")}>{t("closeVacancy")}</Button><Button type="button" variant="ghost" className="min-h-11 rounded-full" onClick={() => setClosing(false)}>{t("cancel")}</Button></div></div> : null}
    </section>
    {said ? <Notice tone={said.tone} testId="hiring-board-said">{said.text}</Notice> : null}
    {adding && !closed ? <CandidateAdd board={board} onAdded={(candidate) => go({ candidate })} onClose={() => go({ vacancy: id })} /> : null}
    {closed && board.eraseOn ? <Notice tone="warn" testId="hiring-erase-on">{t("eraseOn", { date: when.full(board.eraseOn) })}</Notice> : null}
    {vacancy.erased ? <Notice tone="warn" testId="hiring-erased">{t("erased")}</Notice> : !candidates.length ? adding ? null : <section className="flex flex-wrap items-center gap-5 rounded-3xl border bg-card p-6" data-testid="hiring-board-empty"><HiringPicture name="ad" className="h-20 w-20" /><div className="min-w-0 flex-[1_1_18rem]"><h2 className="text-xl font-bold">{t("noCandidates")}</h2><p className="mt-1.5 max-w-prose text-muted-foreground">{t("boardEmptyHow")}</p></div></section>
      : <section className="grid gap-2.5 @[60rem]:grid-cols-5" data-testid="hiring-board">{HIRING_STAGES.map((stage) => { const own = live.filter((one) => one.stage === stage); return <div key={stage} data-testid={`hiring-column-${stage}`} data-count={own.length}
          className={cn("content-start rounded-3xl bg-muted/50 p-2.5 @[60rem]:min-h-80", over === stage && "outline-dashed outline-2 outline-orange-600")}
          onDragOver={(event) => { if (!dragged.current || closed) return; event.preventDefault(); setOver(stage) }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null) }} onDrop={(event) => { event.preventDefault(); void drop(stage) }}>
          <h2 className="flex items-center gap-2 p-1 font-bold"><HiringPicture name={STAGE_PICTURE[stage]} className="h-8 w-8 rounded-xl" />{t(`stages.${stage}`)}<span className="ml-auto pr-1 text-muted-foreground">{own.length}</span></h2>
          {own.length ? <div className="mt-2 grid gap-2">{own.slice(0, SHOWN).map((one) => { const { text, urgent } = todo(one); return <button key={one.id} type="button" draggable={!closed && one.stage !== "hired"} data-testid="hiring-card" data-id={one.id} className="grid w-full cursor-pointer gap-1.5 rounded-2xl border-2 border-transparent bg-card p-3 text-left shadow-sm outline-none hover:border-orange-600/60 focus-visible:ring-2 focus-visible:ring-ring"
              onDragStart={(event) => { dragged.current = one; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", one.id) }} onDragEnd={() => { dragged.current = null; setOver(null) }} onClick={() => go({ candidate: one.id })}>
              <span className="flex items-center gap-2.5"><Face name={one.name} className="h-9 w-9 text-xs" /><span className="min-w-0 break-words font-bold leading-tight">{one.name}</span></span>
              <span className={cn("text-sm leading-snug", urgent ? "font-semibold text-orange-700 dark:text-orange-300" : "text-muted-foreground")}>{text}</span>
              <span className="flex flex-wrap gap-1.5 text-[13px] font-semibold text-muted-foreground"><span className="rounded-lg bg-muted px-2 py-0.5">{t(`sources.${one.source}`)}</span>{one.stars ? <span className="rounded-lg bg-muted px-2 py-0.5" aria-label={t("starsSaid", { count: one.stars })}>★ {one.stars}</span> : null}</span></button> })}
            {own.length > SHOWN ? <p className="px-1 text-sm text-muted-foreground">{t("moreCards", { count: own.length - SHOWN })}</p> : null}</div> : null}</div> })}</section>}
    {gone.length ? <section className="flex flex-wrap items-center gap-2 rounded-3xl border bg-card p-4" data-testid="hiring-gone"><HiringPicture name="no" className="h-10 w-10" /><h2 className="mr-1 font-bold">{t("gone")}</h2>{gone.map((one) => <Button key={one.id} type="button" variant="outline" className="h-auto min-h-10 whitespace-normal rounded-full" data-testid="hiring-gone-card" onClick={() => go({ candidate: one.id })}>{one.name}</Button>)}</section> : null}
    {links ? <PlacesToPutUp links={links} title={vacancy.title} /> : null}
    {sources.length > 1 ? <section className="rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-sources"><h2 className="text-lg font-bold">{t("cameFrom")}</h2><div className="mt-3 max-w-xl space-y-2">{sources.map(({ source, count }) => <div key={source} className="grid grid-cols-[8.5rem_minmax(0,1fr)_2rem] items-center gap-3"><span className="truncate text-[15px]">{t(`sources.${source}`)}</span><span className="h-3 overflow-hidden rounded-full bg-muted" aria-hidden="true"><span className="block h-full rounded-full bg-orange-600" style={{ width: `${(count / sources[0].count) * 100}%` }} /></span><b className="text-right tabular-nums">{count}</b></div>)}</div></section> : null}
  </div>
}

/** Every place has a link of its own, so HR see where people come from. */
function PlacesToPutUp({ links, title }: { links: NonNullable<VacancyBoard["links"]>; title: string }) {
  const t = useTranslations("personnelHiring"), [copied, setCopied] = useState<string | null>(null), [code, setCode] = useState<string | null>(null)
  const put = async (source: string, path: string) => {
    const address = new URL(path, window.location.origin).toString()
    if (source === "qr") { const { default: QRCode } = await import("qrcode"); setCode(await QRCode.toDataURL(address, { width: 720, margin: 2 })); return }
    try { await navigator.clipboard.writeText(address); setCopied(source) } catch { window.prompt(t("links.copy"), address) }
  }
  return <section className="@container rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-links"><h2 className="text-lg font-bold">{t("links.title")}</h2><p className="mt-1 max-w-prose text-muted-foreground">{t("links.how")}</p>
    <div className="mt-4 grid gap-2.5 @[34rem]:grid-cols-2 @[60rem]:grid-cols-3">{links.map(({ source, path }) => <HiringTile key={source} picture={SOURCE_PICTURE[source]} title={t(`sources.${source}`)} text={copied === source ? t("links.copied") : t(`links.${source}`)} testId={`hiring-link-${source}`} onClick={() => void put(source, path)} />)}</div>
    {code ? <div className="mt-4 flex flex-wrap items-center gap-4" data-testid="hiring-qr">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={code} alt={t("sources.qr")} className="h-44 w-44 rounded-2xl bg-white p-2 ring-1 ring-black/10" /><Button asChild variant="outline" className="min-h-12 rounded-full px-6"><a href={code} download={`${title}.png`}>{t("links.save")}</a></Button></div> : null}
  </section>
}

/** Somebody who called, wrote or was recommended, written in by whoever spoke to them. */
function CandidateAdd({ board, onAdded, onClose }: { board: VacancyBoard; onAdded: (id: string) => void; onClose: () => void }) {
  const t = useTranslations("personnelHiring"), refusal = useHiringRefusal()
  const [form, setForm] = useState({ name: "", phone: "+994", source: "" as HiringSource | "", referredBy: "", note: "" }), [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string | null; text: string; candidateId: string | null } | null>(null)
  const set = (next: Partial<typeof form>) => { setForm((current) => ({ ...current, ...next })); setProblem(null) }, at = (field: string) => (problem?.field === field ? problem.text : null)
  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setProblem(null)
    const body = new FormData()
    body.set("input", JSON.stringify({ ...form, referredBy: form.source === "team" ? form.referredBy || null : null }))
    if (file) body.set("file", file)
    try {
      const response = await fetch(`${HIRING_API}/vacancies/${encodeURIComponent(board.vacancy.id)}/candidates`, { method: "POST", body }), answer = await response.json().catch(() => null)
      if (response.ok && answer?.success === true) { onAdded(answer.data.id); return }
      setProblem(refusal(answer))
    } catch { setProblem({ field: null, text: t("errors.failed"), candidateId: null }) }
    setBusy(false)
  }
  return <form className="@container space-y-5 rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-add-form" noValidate onSubmit={(event) => void send(event)}><div><h2 className="text-xl font-bold">{t("add.title")}</h2><p className="mt-1 text-muted-foreground">{t("add.how")}</p></div>
    <div className="grid gap-4 @[44rem]:grid-cols-2"><div className="space-y-1"><label htmlFor="candidate-name" className="block text-sm font-semibold">{t("add.name")}</label><Input id="candidate-name" data-testid="candidate-name" autoFocus autoComplete="off" maxLength={CANDIDATE_NAME_MAX} className={cn("min-h-12 rounded-xl text-base", at("name") && PROBLEM_FIELD)} value={form.name} onChange={(event) => set({ name: event.target.value })} />{at("name") ? <FieldProblem text={at("name")!} /> : null}</div>
      <div className="space-y-1 [&_select]:min-h-12 [&_select]:rounded-xl"><label htmlFor="candidate-phone" className="block text-sm font-semibold">{t("add.phone")}</label><PhoneInput id="candidate-phone" data-testid="candidate-phone" className="min-h-12 rounded-xl text-base" value={form.phone} onValueChange={(phone) => set({ phone })} />
        {at("phone") ? <FieldProblem text={at("phone")!} /> : null}{problem?.candidateId ? <button type="button" className="min-h-10 text-[15px] font-semibold text-orange-700 underline-offset-4 hover:underline dark:text-orange-300" data-testid="candidate-open-same" onClick={() => onAdded(problem.candidateId!)}>{t("add.openSame")}</button> : null}</div></div>
    <fieldset className="min-w-0 border-0 p-0"><legend className="mb-2 text-sm font-semibold">{t("add.source")}</legend><div className="grid gap-2.5 @[30rem]:grid-cols-2 @[52rem]:grid-cols-3">{HIRING_SOURCES.map((source) => <HiringTile key={source} picture={SOURCE_PICTURE[source]} title={t(`sources.${source}`)} pressed={form.source === source} testId={`candidate-source-${source}`} onClick={() => set({ source })} />)}</div>{at("source") ? <FieldProblem text={at("source")!} /> : null}</fieldset>
    {form.source === "team" ? <div className="max-w-md space-y-1"><label htmlFor="candidate-referred" className="block text-sm font-semibold">{t("add.referredBy")}</label><select id="candidate-referred" data-testid="candidate-referred" className={cn(FIELD, at("referredBy") && PROBLEM_FIELD)} value={form.referredBy} onChange={(event) => set({ referredBy: event.target.value })}><option value="">{t("add.referredNobody")}</option>{board.people.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{at("referredBy") ? <FieldProblem text={at("referredBy")!} /> : null}</div> : null}
    <div className="grid gap-4 @[44rem]:grid-cols-2"><div className="space-y-1"><span className="block text-sm font-semibold">{t("add.file")}</span><FilePick accept={RESUME_ACCEPT} file={file} disabled={busy} testId="candidate-file" onPick={(picked) => { setFile(picked); setProblem(null) }} />{at("file") ? <FieldProblem text={at("file")!} /> : <p className="text-sm text-muted-foreground">{t("add.fileHint")}</p>}</div>
      <div className="space-y-1"><label htmlFor="candidate-note" className="block text-sm font-semibold">{t("add.note")}</label><Textarea id="candidate-note" data-testid="candidate-note" rows={3} maxLength={CANDIDATE_NOTE_MAX} placeholder={t("add.noteExample")} className="rounded-xl text-base" value={form.note} onChange={(event) => set({ note: event.target.value })} /></div></div>
    {problem && !problem.field ? <Notice tone="error" testId="candidate-add-error">{problem.text}</Notice> : null}
    <div className="flex flex-wrap gap-2.5"><Button type="submit" className="min-h-12 rounded-full px-7 text-[15px]" disabled={busy} data-testid="candidate-save">{t("add.save")}</Button><Button type="button" variant="ghost" className="min-h-12 rounded-full px-5 text-[15px]" disabled={busy} onClick={onClose}>{t("cancel")}</Button></div>
  </form>
}
