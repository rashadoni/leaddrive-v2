"use client"

/**
 * Personnel → «Əməkdaşlar» → «Şəxsi işlər» (mock docs/mockups/personnel-self-file, owner 2026-12-29 — «Давай, строй анкету»):
 * who lacks what, asking them, and the answers to be compared with the document. The address says what is open — `ask=` whom
 * to ask («all», or a card's id), `request=` whose answers — so «Back» goes back and a notice opens the right one.
 * Rules: src/lib/mtm/file-questions.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { DOCUMENTS_API, Face, Notice, firstName, useDay } from "@/components/mtm/attendance-document-parts"
import { HiringPicture, HiringTile, QUIET_LINK, saidPhone, whatsapp, type HiringPictureName } from "@/components/mtm/hiring-parts"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { foldText } from "@/components/kabinet/kabinet-api"
import { cn } from "@/lib/utils"
import { FILE_RETURN_NOTE_MAX, FILE_RETURN_REASONS, FILE_TOPICS, type FileLine, type FileQuestion, type FileReturnReason, type FileTopic } from "@/lib/mtm/file-questions"
import type { FilePerson, FileRequestDetail, FileRequestRow, FileRequestsPage } from "@/lib/mtm/file-requests-store"

/** A name and its value: side by side where there is room, the value under the name on a phone — a grid there cut words in half. */
const LINE = "flex flex-wrap gap-x-2 @[30rem]:contents"
const API = `${DOCUMENTS_API}/file-requests`
const TOPIC: Record<FileTopic, HiringPictureName> = { document: "idCard", address: "home", emergency: "sos", family: "family", education: "school", account: "bank", military: "military" }
const QUESTION: Record<FileQuestion, HiringPictureName> = { photos: "camera", name: "me", numbers: "idCard", address: "home", emergency: "sos", family: "family", education: "school", military: "military", account: "bank" }
const CARD = "rounded-3xl border bg-card p-4 sm:p-6", ROW = "flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3"
type Place = Partial<Record<"ask" | "topic" | "request", string>>
type Said = { tone: "ok" | "warn" | "error"; text: string } | null

export function MtmAttendanceFiles() {
  const t = useTranslations("personnelFiles"), params = useSearchParams(), pathname = usePathname()
  const [page, setPage] = useState<FileRequestsPage | null>(null), [failed, setFailed] = useState(false), [said, setSaid] = useState<Said>(null)
  const load = useCallback(async () => { const answer = await askJson(API); if (answer.ok) { setPage(answer.data as FileRequestsPage); setFailed(false) } else setFailed(true) }, [])
  useEffect(() => { void load() }, [load])
  // The page scrolls inside the shell, not in the window: what opens is shown from its top.
  const top = useRef<HTMLDivElement | null>(null), toTop = useCallback(() => { window.setTimeout(() => top.current?.scrollIntoView?.({ block: "start" }), 0) }, [])
  const go = useCallback((place: Place, words: Said = null) => {
    window.history.pushState(null, "", `${pathname}?${new URLSearchParams({ tab: "files", ...place } as Record<string, string>)}`)
    setSaid(words); toTop()
  }, [pathname, toTop])
  const ask = params.get("ask"), topic = FILE_TOPICS.find((one) => one === params.get("topic")) ?? null, request = params.get("request")
  const back = <button type="button" className="inline-flex min-h-11 items-center gap-1.5 text-[15px] font-semibold text-muted-foreground hover:text-foreground" data-testid="files-back" onClick={() => { void load(); go({}) }}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{t("backToList")}</button>

  if (failed) return <Notice tone="error" testId="files-failed">{t("loadFailed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice>
  if (!page) return <p role="status" className="text-muted-foreground">{t("loading")}</p>
  return <div ref={top} className="@container scroll-mt-20 space-y-4" data-testid="files-page">
    {request ? <>{back}<Check key={request} id={request} onDone={(words) => { void load(); go({}, words) }} /></>
      : ask ? <>{back}<Ask key={`${ask}:${topic}`} page={page} only={ask === "all" ? null : ask} topic={topic} onSent={() => { void load(); toTop() }} onDone={() => go({})} /></>
      : <>{said ? <Notice tone={said.tone} testId="files-said">{said.text}</Notice> : null}<Home page={page} go={go} reload={load} onSaid={setSaid} /></>}
  </div>
}

function useSlips() {
  const q = useTranslations("fileQuestions"), locale = useLocale()
  // «Whom to call in an emergency» is a question; in a list of what is missing it is the contact.
  return (missing: readonly FileTopic[]) => missing.map((topic) => q(topic === "emergency" ? "questions.emergency" : `topics.${topic}`).toLocaleLowerCase(locale)).join(", ")
}
/** The words that go to somebody without the app: HR send them from their own WhatsApp. */
function useLetter(slug: string) {
  const t = useTranslations("personnelFiles")
  return (name: string) => t("letter", { name: firstName(name), url: `${window.location.origin}/kabinet/${slug}?open=file` })
}

// ── Who lacks what ─────────────────────────────────────────────────────────────────────────────────────────
function Home({ page, go, reload, onSaid }: { page: FileRequestsPage; go: (place: Place, said?: Said) => void; reload: () => Promise<void>; onSaid: (said: Said) => void }) {
  const t = useTranslations("personnelFiles"), when = useDay(), slips = useSlips(), letter = useLetter(page.companySlug), [all, setAll] = useState(false), [busy, setBusy] = useState(false), [stopping, setStopping] = useState<string | null>(null)
  const lacking = page.people.filter((one) => one.missing.length), free = lacking.filter((one) => !one.requestId), askable = free.filter((one) => !one.own && one.reach !== "none")
  const check = page.requests.filter((one) => one.state === "sent"), waiting = page.requests.filter((one) => one.state !== "sent"), [paper] = page.expiring
  const phoneOf = new Map(page.people.map((one) => [one.id, one.phone]))
  const act = async (row: FileRequestRow, how: "remind" | "stop") => {
    if (busy) return
    setBusy(true); onSaid(null)
    const answer = how === "remind" ? await askJson(`${API}/${row.id}/remind`, "POST") : await askJson(`${API}/${row.id}`, "DELETE")
    setBusy(false); setStopping(null)
    onSaid(answer.ok ? { tone: "ok", text: t(how === "remind" ? "remindSaid" : "stopped", { name: row.employee.name }) } : { tone: "error", text: answer.body?.code === "MTM_ATTENDANCE_FILE_REQUEST_REMINDED" ? t("reminded") : t("failed") })
    await reload()
  }
  const line = (row: FileRequestRow) => row.origin === "self" && row.state !== "sent" ? t("selfState") : [t("answered", { answered: row.answered, total: row.questions.length }), row.state === "returned" ? t("returnedState") : row.opened ? null : t("notOpened"), row.dueOn ? t("dueOn", { date: when.plain(row.dueOn) }) : t("askedOn", { date: when.day(row.askedAt) })].filter(Boolean).join(" · ")
  const head = (picture: HiringPictureName, text: string, count: number) => <div className="mb-1 flex items-center gap-3.5"><HiringPicture name={picture} className="h-11 w-11" /><h2 className="text-lg font-bold">{text} <span className="font-normal text-muted-foreground">{count}</span></h2></div>
  const who = (name: string, about: ReactNode) => <><Face name={name} /><span className="min-w-0 flex-[1_1_14rem]"><span className="block break-words font-semibold leading-snug">{name}</span><span className="block break-words text-sm text-muted-foreground">{about}</span></span></>
  return <>
    <section className={CARD}><div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4"><div className="min-w-0 flex-[1_1_22rem]"><h1 className="text-balance text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl" data-testid="files-title">{lacking.length ? t("title", { count: lacking.length }) : t("titleFull")}</h1><p className="mt-1.5 max-w-prose text-muted-foreground">{t(lacking.length ? "intro" : "introFull")}</p></div>
      {askable.length ? <Button type="button" className="min-h-12 rounded-full px-6 text-[15px] max-sm:w-full" data-testid="files-ask-all" onClick={() => go({ ask: "all" })}>{t("askAll", { count: askable.length })}</Button> : null}</div>
      <div className="mt-5 grid gap-2.5 @[46rem]:grid-cols-3">
        {check.length ? <HiringTile picture="check" loud title={t("toCheck", { count: check.length })} text={t("toCheckText", { name: check[0].employee.name })} testId="files-tile-check" onClick={() => go({ request: check[0].id })} /> : <Quiet picture="check" title={t("noCheck")} text={t("noCheckText")} />}
        <Quiet picture="wait" title={waiting.length ? t("waitingTile", { count: waiting.length }) : t("waitingNone")} text={waiting.length ? t("waitingTileText") : null} />
        {paper ? <HiringTile picture="day" loud title={paper.dueOn < page.today ? t("expired", { name: paper.name }) : t("expiring", { name: paper.name, date: when.plain(paper.dueOn) })} text={page.expiring.length > 1 ? t("expiringMore", { count: page.expiring.length - 1 }) : t("expiringText")} testId="files-tile-expiring" onClick={() => go({ ask: paper.id, topic: "document" })} /> : null}</div></section>
    {check.length ? <section className={CARD} data-testid="files-check">{head("check", t("checkTitle"), check.length)}<ul className="m-0 list-none divide-y p-0">{check.map((row) => <li key={row.id} className={ROW}>{who(row.employee.name, t(row.origin === "self" ? "sentChange" : "sentAnswers", { date: when.day(row.sentAt ?? row.askedAt) }))}<Button type="button" className="min-h-11 rounded-full px-6" data-testid="files-check-open" onClick={() => go({ request: row.id })}>{t("check")}</Button></li>)}</ul></section> : null}
    {free.length ? <section className={CARD} data-testid="files-not-asked">{head("ask", t("notAsked"), free.length)}<ul className="m-0 list-none divide-y p-0">{(all ? free : free.slice(0, 8)).map((one) => <li key={one.id} className={ROW}>{who(one.name, <>{t("lacks", { list: slips(one.missing) })}{one.reach === "none" && !one.own ? <span className="block font-semibold text-orange-700 dark:text-orange-300">{t("noPhone")}</span> : null}</>)}
      {one.own || one.reach === "none" ? null : <Button type="button" variant="outline" className="min-h-11 rounded-full px-5" data-testid="files-ask-one" onClick={() => go({ ask: one.id })}>{t("askOne")}</Button>}</li>)}</ul>
      {!all && free.length > 8 ? <Button type="button" variant="ghost" className="mt-1 min-h-11 rounded-full" data-testid="files-show-all" onClick={() => setAll(true)}>{t("showAll", { count: free.length })}</Button> : null}</section> : null}
    {waiting.length ? <section className={CARD} data-testid="files-waiting">{head("wait", t("waiting"), waiting.length)}<ul className="m-0 list-none divide-y p-0">{waiting.map((row) => <li key={row.id} className={ROW} data-testid="files-waiting-row">{who(row.employee.name, line(row))}
      <span className="h-2 w-28 shrink-0 overflow-hidden rounded-full bg-muted" aria-hidden="true"><i className="block h-full rounded-full bg-emerald-600" style={{ width: `${(row.answered / Math.max(1, row.questions.length)) * 100}%` }} /></span>
      {stopping === row.id ? <span className="flex basis-full flex-wrap items-center gap-2 rounded-2xl bg-muted/60 p-3" data-testid="files-stop-ask"><span className="min-w-0 flex-[1_1_16rem]">{t("stopAsk", { name: row.employee.name })}</span><Button type="button" variant="destructive" className="min-h-11 rounded-full" disabled={busy} data-testid="files-stop-yes" onClick={() => void act(row, "stop")}>{t("stopYes")}</Button><Button type="button" variant="ghost" className="min-h-11 rounded-full" onClick={() => setStopping(null)}>{t("keep")}</Button></span>
        : <span className="flex flex-wrap gap-2">{row.origin === "self" ? null : row.reach === "link" && phoneOf.get(row.employee.id) ? <Button asChild variant="outline" className="min-h-11 rounded-full"><a href={whatsapp(phoneOf.get(row.employee.id)!, letter(row.employee.name))} target="_blank" rel="noopener noreferrer" data-testid="files-link">{t("link")}</a></Button>
          : <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy || row.reminded} data-testid="files-remind" onClick={() => void act(row, "remind")}>{t(row.reminded ? "reminded" : "remind")}</Button>}
          {row.own ? null : <Button type="button" variant="ghost" className="min-h-11 rounded-full text-muted-foreground" disabled={busy} data-testid="files-stop" onClick={() => setStopping(row.id)}>{t("stop")}</Button>}</span>}</li>)}</ul></section> : null}
  </>
}
/** A tile that only says: nothing to press on it. */
const Quiet = ({ picture, title, text }: { picture: HiringPictureName; title: string; text: string | null }) => <div className="flex min-h-[5.25rem] items-center gap-3.5 rounded-2xl bg-muted/60 p-3"><HiringPicture name={picture} /><span className="min-w-0"><span className="block font-bold leading-snug">{title}</span>{text ? <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{text}</span> : null}</span></div>

// ── Asking ─────────────────────────────────────────────────────────────────────────────────────────────────
type Asked = { asked: Array<Pick<FilePerson, "id" | "name" | "phone" | "reach">>; skipped: Array<{ id: string; name: string; why: "open" | "nothing" | "own" | "unreachable" }> }
const DAYS = [["3", 3], ["7", 7], ["14", 14], ["none", null]] as const
const CHIP = "min-h-11 rounded-xl border-2 px-3.5 text-[15px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", ON = "border-foreground bg-foreground text-background", OFF = "border-border bg-card hover:border-foreground/40"
function Ask({ page, only, topic, onSent, onDone }: { page: FileRequestsPage; only: string | null; topic: FileTopic | null; onSent: () => void; onDone: () => void }) {
  const t = useTranslations("personnelFiles"), q = useTranslations("fileQuestions"), letter = useLetter(page.companySlug)
  const one = only ? page.people.find((person) => person.id === only) ?? null : null
  const free = useMemo(() => page.people.filter((person) => person.missing.length && !person.requestId && !person.own), [page]), can = one ? [one] : free.filter((person) => person.reach !== "none"), mute = one ? [] : free.filter((person) => person.reach === "none")
  const [topics, setTopics] = useState<FileTopic[]>(() => (topic ? [topic] : FILE_TOPICS.filter((name) => can.some((person) => person.missing.includes(name)))))
  const [people, setPeople] = useState<string[]>(() => can.map((person) => person.id)), [days, setDays] = useState<number | null>(7), [query, setQuery] = useState("")
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<"topics" | "people" | null>(null), [failed, setFailed] = useState<string | null>(null), [made, setMade] = useState<Asked | null>(null)
  const seen = query.trim() ? can.filter((person) => foldText(`${person.name} ${person.unit ?? ""}`).includes(foldText(query.trim()))) : can
  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value])
  const send = async () => {
    if (busy) return
    if (!topics.length || !people.length) { setProblem(topics.length ? "people" : "topics"); return }
    setBusy(true); setFailed(null); setProblem(null)
    // One person asked on purpose is asked for what was chosen; of many, each only for what their file lacks.
    const answer = await askJson(API, "POST", { topics, agentIds: people, days, again: !!one })
    setBusy(false)
    if (answer.ok) { setMade(answer.data as Asked); onSent() } else setFailed(t("failed"))
  }
  if (made) return <Sent made={made} letter={letter} onDone={onDone} />
  if (only && !one) return <Notice tone="error" testId="files-ask-missing">{t("missing")}</Notice>
  if (one && (one.own || one.reach === "none" || one.requestId)) return <Notice tone="warn" testId="files-ask-no">{one.name}: {t(`skipped.${one.own ? "own" : one.requestId ? "open" : "unreachable"}`)}</Notice>
  return <>
    <section className={CARD}><h1 className="text-balance text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{one ? t("askOneTitle", { name: one.name }) : t("askTitle")}</h1><p className="mt-1.5 max-w-prose text-muted-foreground">{t(one ? "askOneText" : "askText")}</p>
      <div className="mt-5 grid gap-2.5 @[34rem]:grid-cols-2 @[60rem]:grid-cols-3">{FILE_TOPICS.filter((name) => name !== "account" || page.seesPay).map((name) => <HiringTile key={name} picture={TOPIC[name]} title={q(`topics.${name}`)} text={q(`topicHints.${name}`)} pressed={topics.includes(name)} testId={`files-topic-${name}`} onClick={() => { setProblem(null); setTopics(toggle(topics, name)) }} />)}</div>
      {problem === "topics" ? <FieldProblem text={t("chooseTopics")} testId="files-topics-problem" /> : null}</section>
    <section className={cn(CARD, "space-y-6")}>
      {one ? null : <div><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">{t("whom")} <span className="font-normal text-muted-foreground" data-testid="files-chosen">{t("chosen", { count: people.length })}</span></h2><button type="button" className={QUIET_LINK} data-testid="files-people-all" onClick={() => setPeople(people.length === can.length ? [] : can.map((person) => person.id))}>{t(people.length === can.length ? "chooseNone" : "chooseAll")}</button></div>
        {can.length > 12 ? <Input className="mt-3 min-h-12 max-w-sm rounded-xl text-base" placeholder={t("search")} aria-label={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} data-testid="files-search" /> : null}
        <div className="mt-3 flex max-h-72 flex-wrap gap-2 overflow-y-auto p-0.5">{seen.map((person) => <button key={person.id} type="button" className={cn(CHIP, people.includes(person.id) ? ON : OFF)} aria-pressed={people.includes(person.id)} data-testid="files-person" onClick={() => { setProblem(null); setPeople(toggle(people, person.id)) }}>{person.name}</button>)}</div>
        {problem === "people" ? <FieldProblem text={t("choosePeople")} testId="files-people-problem" /> : null}
        {mute.length ? <p className="mt-3 text-sm text-muted-foreground" data-testid="files-unreachable">{t("unreachable", { names: mute.map((person) => person.name).join(", ") })}</p> : null}</div>}
      <div><h2 className="text-lg font-bold">{t("until")}</h2><div className="mt-3 flex flex-wrap gap-2">{DAYS.map(([key, value]) => <button key={key} type="button" className={cn(CHIP, days === value ? ON : OFF)} aria-pressed={days === value} data-testid={`files-days-${key}`} onClick={() => setDays(value)}>{t(`days.${key}`)}</button>)}</div></div>
      <p className="rounded-2xl bg-muted/60 p-3.5 text-[15px]">{t("howSent")}</p>
      {failed ? <Notice tone="error" testId="files-ask-failed">{failed}</Notice> : null}
      <Button type="button" className="min-h-12 rounded-full px-7 text-[15px] max-sm:w-full" disabled={busy} data-testid="files-send" onClick={() => void send()}>{busy ? t("sending") : one ? t("sendOne") : t("send", { count: people.length })}</Button></section>
  </>
}
/** Who heard it from the app and who is to be sent the link. */
function Sent({ made, letter, onDone }: { made: Asked; letter: (name: string) => string; onDone: () => void }) {
  const t = useTranslations("personnelFiles"), [copied, setCopied] = useState<string | null>(null), app = made.asked.filter((one) => one.reach === "time"), link = made.asked.filter((one) => one.reach !== "time")
  return <section className={cn(CARD, "space-y-4")} data-testid="files-sent"><div className="flex items-center gap-4"><HiringPicture name={made.asked.length ? "send" : "ask"} className="h-14 w-14" /><h1 className="text-2xl font-extrabold tracking-tight">{t(made.asked.length ? "sentTitle" : "sentNobody")}</h1></div>
    {app.length ? <p data-testid="files-sent-push">{t("sentPush", { count: app.length })}</p> : null}
    {link.length ? <div><h2 className="text-lg font-bold">{t("sentLinks", { count: link.length })}</h2><ul className="m-0 mt-2 list-none divide-y p-0">{link.map((one) => <li key={one.id} className={ROW} data-testid="files-sent-link"><Face name={one.name} /><span className="min-w-0 flex-[1_1_12rem]"><span className="block break-words font-semibold">{one.name}</span><span className="text-sm text-muted-foreground">{one.phone ? saidPhone(one.phone) : ""}</span></span>
      {one.phone ? <Button asChild className="min-h-11 rounded-full"><a href={whatsapp(one.phone, letter(one.name))} target="_blank" rel="noopener noreferrer" data-testid="files-sent-whatsapp">{t("whatsapp")}</a></Button> : null}
      <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={() => { void navigator.clipboard?.writeText(letter(one.name)).then(() => setCopied(one.id), () => {}) }}>{t(copied === one.id ? "copied" : "copy")}</Button></li>)}</ul></div> : null}
    {made.skipped.length ? <ul className="m-0 list-none space-y-1 p-0 text-sm text-muted-foreground" data-testid="files-sent-skipped">{made.skipped.map((one) => <li key={one.id}>{one.name}: {t(`skipped.${one.why}`)}</li>)}</ul> : null}
    <Button type="button" variant={link.length ? "outline" : "default"} className="min-h-12 rounded-full px-7 text-[15px]" data-testid="files-sent-done" onClick={onDone}>{t("done")}</Button></section>
}

// ── Checking ───────────────────────────────────────────────────────────────────────────────────────────────
type Back = { reason: FileReturnReason; note: string }
function Check({ id, onDone }: { id: string; onDone: (said: Said) => void }) {
  const t = useTranslations("personnelFiles"), q = useTranslations("fileQuestions"), url = `${API}/${encodeURIComponent(id)}`
  const [detail, setDetail] = useState<FileRequestDetail | null>(null), [failed, setFailed] = useState(false), [back, setBack] = useState<Partial<Record<FileQuestion, Back>>>({}), [busy, setBusy] = useState(false), [said, setSaid] = useState<Said>(null), [problem, setProblem] = useState<{ question: string; text: string } | null>(null)
  const load = useCallback(async () => { const answer = await askJson(url); if (answer.ok) { setDetail(answer.data as FileRequestDetail); setFailed(false) } else setFailed(true) }, [url])
  useEffect(() => { void load() }, [load])
  if (failed) return <Notice tone="warn" testId="files-check-missing">{t("missing")}</Notice>
  if (!detail) return <p role="status" className="text-muted-foreground">{t("loading")}</p>
  const name = detail.employee.name, first = firstName(name), returned = detail.answers.filter((one) => back[one.question]), closed = detail.own || detail.needsPay
  if (detail.state !== "sent") return <Notice tone="warn" testId="files-check-not-sent">{t("notSent", { name })}</Notice>
  const decide = async () => {
    if (busy) return
    const empty = returned.find((one) => back[one.question]!.reason === "other" && !back[one.question]!.note.trim())
    if (empty) { setProblem({ question: empty.question, text: t("noteNeeded") }); return }
    setBusy(true); setSaid(null); setProblem(null)
    const answer = await askJson(url, "POST", { sentAt: detail.sentAt, returned: returned.map((one) => ({ question: one.question, reason: back[one.question]!.reason, note: back[one.question]!.note.trim() })) })
    setBusy(false)
    if (answer.ok) { onDone({ tone: "ok", text: t(!returned.length ? "accepted" : returned.length === detail.answers.length ? "returned" : "acceptedSome", { name }) }); return }
    const code = answer.body?.code
    if (code === "MTM_ATTENDANCE_FILE_REQUEST_CHANGED") { setBack({}); setSaid({ tone: "warn", text: t("stale", { name }) }); await load() } else setSaid({ tone: "error", text: t(code === "MTM_ATTENDANCE_FILE_INVALID" ? "tooManyFiles" : code === "MTM_ATTENDANCE_FILE_REQUEST_NOT_FOUND" ? "missing" : "failed") })
  }
  const self = detail.origin === "self", photos = detail.photos.length ? <section className={cn(CARD, "@[60rem]:sticky @[60rem]:top-4")} data-testid="files-photos"><h2 className="text-lg font-bold">{t("photos")}</h2><div className="mt-3 grid gap-3 @[34rem]:grid-cols-2 @[60rem]:grid-cols-1">{detail.photos.map(({ side }) => { const src = `${url}/photo?side=${side}&at=${encodeURIComponent(detail.sentAt ?? "")}`; return <a key={side} href={src} target="_blank" rel="noopener noreferrer" className="group block overflow-hidden rounded-2xl border bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`files-photo-${side}`}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={src} alt={q(`sides.${side}`)} className="block max-h-[30rem] w-full object-contain" /><span className="flex justify-between gap-2 px-3 py-2 text-sm"><b>{q(`sides.${side}`)}</b><span className="text-muted-foreground group-hover:underline">{t("photoOpen")}</span></span></a> })}</div></section> : null
  return <>
    <section className={CARD}><div className="flex flex-wrap items-center gap-4"><Face name={name} className="h-16 w-16 text-xl" /><div className="min-w-0 flex-[1_1_16rem]"><h1 className="break-words text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl" data-testid="files-check-title">{t(self ? "changeHead" : "checkHead", { name })}</h1><p className="mt-1 max-w-prose text-muted-foreground">{t(self ? "changeText" : "checkText")}</p></div></div></section>
    {closed ? <Notice tone="warn" testId="files-check-closed">{t(detail.own ? "ownCard" : "needsPay")}</Notice> : null}{said ? <Notice tone={said.tone} testId="files-check-said">{said.text}</Notice> : null}
    <div className={cn("grid items-start gap-4", photos && "@[60rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]")}>
      <section className={cn(CARD, "min-w-0")}><ul className="m-0 grid list-none gap-3 p-0">{detail.answers.map((one) => { const sentBack = back[one.question]; return <li key={one.question} className={cn("rounded-2xl border-2 bg-muted/50 p-3.5 sm:p-4", sentBack ? "border-orange-600/60" : "border-transparent")} data-testid={`files-answer-${one.question}`} data-back={sentBack ? true : undefined}>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3"><HiringPicture name={QUESTION[one.question]} /><div className="min-w-0 flex-[1_1_15rem]"><h3 className="text-[17px] font-bold leading-snug">{q(`questions.${one.question}`)}</h3><Lines answer={one} /></div>
          {closed ? null : <div className="flex flex-wrap gap-2 max-sm:w-full"><Button type="button" variant="outline" className={cn("min-h-11 rounded-full border-2 px-5 max-sm:flex-1", !sentBack && "border-emerald-600")} aria-pressed={!sentBack} data-testid={`files-right-${one.question}`} onClick={() => { setProblem(null); setBack((all) => { const rest = { ...all }; delete rest[one.question]; return rest }) }}>{t("right")}</Button>
            <Button type="button" variant="outline" className={cn("min-h-11 rounded-full border-2 px-5 max-sm:flex-1", sentBack && "border-orange-600")} aria-pressed={!!sentBack} data-testid={`files-wrong-${one.question}`} onClick={() => setBack((all) => ({ ...all, [one.question]: all[one.question] ?? { reason: one.question === "photos" ? "blurred" : "mismatch", note: "" } }))}>{t("wrong")}</Button></div>}</div>
        {sentBack ? <div className="mt-3.5" data-testid={`files-why-${one.question}`}><p className="text-[15px] font-semibold text-orange-700 dark:text-orange-300">{t("why", { name: first })}</p><div className="mt-2 flex flex-wrap gap-2">{FILE_RETURN_REASONS.filter((reason) => reason !== "blurred" || one.question === "photos").map((reason) => <button key={reason} type="button" className={cn(CHIP, sentBack.reason === reason ? ON : OFF)} aria-pressed={sentBack.reason === reason} data-testid={`files-reason-${reason}`} onClick={() => { setProblem(null); setBack((all) => ({ ...all, [one.question]: { ...sentBack, reason } })) }}>{q(`reasons.${reason}`)}</button>)}</div>
          {sentBack.reason === "other" ? <div className="mt-2.5"><Input className={cn("min-h-12 rounded-xl bg-background text-base", problem?.question === one.question && PROBLEM_FIELD)} maxLength={FILE_RETURN_NOTE_MAX} aria-label={t("ownWords")} placeholder={t("ownWordsExample")} value={sentBack.note} data-testid="files-note" onChange={(event) => { setProblem(null); setBack((all) => ({ ...all, [one.question]: { ...sentBack, note: event.target.value } })) }} />{problem?.question === one.question ? <FieldProblem text={problem.text} testId="files-note-problem" /> : null}</div> : null}</div> : null}
        {one.question === "account" && !sentBack && one.lines.length && one.changes ? <p className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border-2 border-orange-600/50 bg-card px-3.5 py-2.5 text-[15px]" data-testid="files-call"><span className="min-w-0 flex-[1_1_16rem]">{t("call", { name: first })}</span>{detail.employee.phone ? <a className="font-bold underline underline-offset-4" href={`tel:${detail.employee.phone}`}>{saidPhone(detail.employee.phone)}</a> : null}</p> : null}</li> })}</ul>
        {closed ? null : <Button type="button" className="mt-4 min-h-12 rounded-full px-7 text-[15px] max-sm:w-full" disabled={busy} data-testid="files-decide" onClick={() => void decide()}>{busy ? t("saving") : !returned.length ? t(detail.answers.length === 1 ? "acceptOne" : "acceptAll") : returned.length === detail.answers.length ? t("returnAll") : t("acceptSome", { count: returned.length })}</Button>}
        <p className="mt-3 text-sm text-muted-foreground">{t("looked")}</p></section>{photos}</div>
  </>
}
/** What is said, field by field; what the file said before is crossed out above it. */
function Lines({ answer }: { answer: FileRequestDetail["answers"][number] }) {
  const t = useTranslations("personnelFiles"), d = useTranslations("personnelDossier"), when = useDay(), locale = useLocale()
  const label = (line: FileLine) => (line.field === "sameAddress" ? d("livingAddress") : line.field === "child" ? d("relations.child") : line.field === "iban" || line.field === "bank" ? t(line.field) : d(line.field as never))
  const value = (line: FileLine) => (line.field === "sameAddress" ? t("sameAddress") : line.as === "day" ? when.full(line.value) : line.as === "docKind" ? d(`docKinds.${line.value}` as never) : line.as === "marital" ? d(`marital.${line.value}` as never) : line.as === "level" ? d(`educationLevels.${line.value}` as never) : line.as === "military" ? d(`military.${line.value}` as never) : line.value)
  return <><dl className="m-0 mt-1.5 space-y-1.5 text-[15px] @[30rem]:grid @[30rem]:grid-cols-[fit-content(8.5rem)_minmax(0,1fr)] @[30rem]:gap-x-4 @[30rem]:gap-y-1 @[30rem]:space-y-0" lang={locale}>
    {answer.before.length && answer.changes ? <div className={LINE}><dt className="text-muted-foreground">{t("was")}</dt><dd className="m-0 break-words text-muted-foreground line-through" data-testid="files-was">{answer.before.map(value).join(", ")}</dd></div> : null}
    {answer.lines.map((line, index) => <div key={index} className={LINE}><dt className="text-muted-foreground">{label(line)}</dt><dd className="m-0 break-words font-semibold">{value(line)}</dd></div>)}</dl>
    {answer.before.length && !answer.changes ? <p className="mt-1.5 text-sm text-muted-foreground">{t("same")}</p> : null}</>
}
