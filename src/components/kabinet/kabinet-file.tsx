"use client"

/**
 * «Şəxsi məlumatlarım» of «Kabinetim» (mock docs/mockups/personnel-self-file, owner 2026-12-29 — «Давай, строй анкету»): what HR
 * ask for the person's own file, one question on the screen, with where the answer is found beside it. Every answer is kept as
 * it is given, so the person stops and goes on from the same place; the server says what is wrong with an answer, at its field.
 * The same view reports a change («Nəsə dəyişib?»). Rules: src/lib/mtm/file-questions.ts.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { KABINET_API, KabinetError, kabinetCall } from "@/components/kabinet/kabinet-api"
import { dayText } from "@/components/kabinet/kabinet-sections"
import { useRefusal } from "@/components/kabinet/use-refusal"
import { DatePartsInput } from "@/components/kabinet/kabinet-date"
import { shrinkPicture } from "@/lib/client/shrink-picture"
import { FILE_CHILDREN_MAX, photoSides, type FileDocKind, type FilePhotoSide, type FileQuestion, type FileTopic } from "@/lib/mtm/file-questions"
import type { OwnFileQuestions, OwnFileRequest } from "@/lib/mtm/file-requests-store"

export const FILE_PICTURE: Record<FileQuestion, string> = { photos: "file/camera", name: "kabinet/me", numbers: "file/id-card", address: "kabinet/home", emergency: "file/emergency", family: "file/family", education: "kabinet/education", military: "file/military", account: "file/bank" }
export const TOPIC_PICTURE: Record<FileTopic, string> = { document: "file/id-card", address: "kabinet/home", emergency: "file/emergency", family: "file/family", education: "kabinet/education", account: "file/bank", military: "file/military" }
function Picture({ name, size = 36 }: { name: string; size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <span className="mw-ico"><img src={`/icons/${name}.svg`} alt="" width={size} height={size} /></span>
}

type Draft = Record<string, unknown>
type Problem = { field: string; code: string } | null
type Screen = "intro" | "summary" | "sent" | number
const text = (draft: Draft, key: string) => { const value = draft[key]; return value === null || value === undefined ? "" : String(value) }
/** Where the person goes on: the first question without an answer, or the last look. */
const placeOf = (request: OwnFileRequest): Screen => {
  if (request.state === "sent") return "sent"
  if (request.state === "asked" && request.origin === "hr" && !request.answered.length) return "intro"
  const left = request.questions.findIndex((question) => !request.answered.includes(question))
  return left < 0 ? "summary" : left
}

export function FileView({ topic, name, onClose, onChanged }: { /** Reported by the person: which thing changed. */ topic: FileTopic | null; name: string; onClose: () => void; onChanged: () => void }) {
  const t = useTranslations("kabinet.file"), q = useTranslations("fileQuestions"), locale = useLocale(), refusal = useRefusal()
  const [request, setRequest] = useState<OwnFileRequest | null>(null), [failed, setFailed] = useState<string | null>(null), [empty, setEmpty] = useState<OwnFileQuestions["changeable"] | null>(null)
  const [screen, setScreen] = useState<Screen>("intro"), [fromSummary, setFromSummary] = useState(false)
  const [drafts, setDrafts] = useState<Partial<Record<FileQuestion, Draft>>>({}), [touched, setTouched] = useState<Partial<Record<FileQuestion, boolean>>>({})
  const [problem, setProblem] = useState<Problem>(null), [said, setSaid] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const top = useRef<HTMLDivElement | null>(null), started = useRef(false)

  const take = useCallback((next: OwnFileRequest, at?: Screen) => { setRequest(next); setEmpty(null); setScreen(at ?? placeOf(next)) }, [])
  const start = useCallback(async (which: FileTopic) => {
    setBusy(true); setFailed(null)
    try { take(await kabinetCall<OwnFileRequest>("/file-request", { method: "POST", body: { action: "change", topic: which } }), 0) } catch (error) { setFailed(refusal(error)) } finally { setBusy(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [take])
  useEffect(() => {
    // React mounts twice in development: a change must not be started twice.
    if (started.current) return
    started.current = true
    kabinetCall<OwnFileQuestions>("/file-request").then((now) => {
      if (now.request) take(now.request)
      else if (topic) void start(topic)
      else setEmpty(now.changeable)
    }, (error) => setFailed(refusal(error)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { top.current?.scrollIntoView?.({ block: "start" }) }, [screen])

  const draftOf = (question: FileQuestion): Draft => drafts[question] ?? (request?.values[question] as Draft | undefined) ?? {}
  const change = (question: FileQuestion, patch: Draft) => { setDrafts((all) => ({ ...all, [question]: { ...draftOf(question), ...patch } })); setTouched((all) => ({ ...all, [question]: true })); setProblem(null); setSaid(null) }
  const refused = (error: unknown) => {
    const [at, code] = (error instanceof KabinetError ? error.problem ?? "" : "").split(":")
    if (code && at?.includes(".")) { setProblem({ field: at.slice(at.indexOf(".") + 1), code }); return }
    setProblem(null)
    setSaid(error instanceof KabinetError && error.code === "MTM_ATTENDANCE_FILE_INVALID" ? t(error.problem === "TOO_LARGE" ? "photoLarge" : "photoProblem") : refusal(error))
  }
  /** Keep what is on the screen. A secret left alone is not sent: the one given before stays. */
  const keep = async (question: FileQuestion): Promise<OwnFileRequest> => {
    const draft = { ...draftOf(question) }, masked = request!.masked
    if (question === "numbers") for (const key of ["fin", "docNumber"] as const) { if (!draft[key] && masked[key]) delete draft[key]; else draft[key] = draft[key] ?? "" }
    if (question === "account" && !draft.iban) { if (masked.iban) delete draft.iban; else draft.iban = "" }
    if (question === "photos") draft.docKind = draft.docKind ?? request!.docKind
    const next = await kabinetCall<OwnFileRequest>("/file-request", { method: "PUT", body: { question, value: draft } })
    setRequest(next); setDrafts((all) => { const rest = { ...all }; delete rest[question]; return rest }); setTouched((all) => ({ ...all, [question]: false }))
    return next
  }
  const next = async (index: number) => {
    if (busy || !request) return
    setBusy(true); setSaid(null)
    try {
      await keep(request.questions[index])
      setProblem(null)
      if (fromSummary || index === request.questions.length - 1) { setFromSummary(false); setScreen("summary") } else setScreen(index + 1)
      onChanged()
    } catch (error) { refused(error) } finally { setBusy(false) }
  }
  const later = async (index: number) => {
    const question = request?.questions[index]
    // What is on the screen is kept if it is an answer; half of one is asked again.
    if (question && touched[question]) await keep(question).catch(() => {})
    onChanged(); onClose()
  }
  const send = async () => {
    if (busy || !request) return
    setBusy(true); setSaid(null)
    try { take(await kabinetCall<OwnFileRequest>("/file-request", { method: "POST", body: { action: "send" } }), "sent"); onChanged() } catch (error) {
      const at = error instanceof KabinetError ? request.questions.findIndex((question) => error.problem === `${question}:unanswered`) : -1
      if (at >= 0) { setFromSummary(true); setScreen(at) } else setSaid(refusal(error))
    } finally { setBusy(false) }
  }
  const withdraw = async () => {
    setBusy(true)
    try { await kabinetCall("/file-request", { method: "POST", body: { action: "withdraw" } }); onChanged(); onClose() } catch (error) { setSaid(refusal(error)) } finally { setBusy(false) }
  }
  const photo = async (side: FilePhotoSide, file: File) => {
    setBusy(true); setSaid(null); setProblem(null)
    try {
      const form = new FormData(); form.set("side", side); form.set("file", await shrinkPicture(file, 2200))
      setRequest(await kabinetCall<OwnFileRequest>("/file-request/photo", { method: "POST", form }))
      setTouched((all) => ({ ...all, photos: true }))
    } catch (error) { refused(error) } finally { setBusy(false) }
  }

  const frame = (body: ReactNode, end?: ReactNode) => <div ref={top} className="kb-file" data-testid="kabinet-file">{body}{end ? <div className="kb-file-end">{end}</div> : null}</div>
  const back = <button type="button" className="mw-btn kb-wide" onClick={onClose} data-testid="kabinet-file-close">{t("close")}</button>
  if (failed) return frame(<section className="mw-block kb-file-card"><p className="kb-error" role="alert">{failed}</p></section>, back)
  if (empty) return frame(<ChangeTiles busy={busy} changeable={empty} onPick={(which) => void start(which)} lead={t("nothingAsked")} />, back)
  if (!request) return frame(<p className="kb-empty" role="status">{t("saving")}</p>)

  if (screen === "intro") return frame(<>
    <section className="mw-block kb-file-card" data-testid="kabinet-file-intro"><Picture name="kabinet/me" size={44} /><h2 className="kb-file-q">{t("greeting", { name })}</h2><p>{t("why")}</p>{request.dueOn && <p className="kb-file-until"><DueLine day={request.dueOn} /></p>}</section>
    <section className="mw-block kb-file-card"><h3 className="kb-sub">{t("keep")}</h3><ul className="kb-file-keep">
      {request.questions.some((question) => ["photos", "numbers", "name"].includes(question)) && <li><Picture name="file/id-card" size={26} />{t("keepDocument")}</li>}
      {request.questions.includes("account") && <li><Picture name="file/bank" size={26} />{t("keepBank")}</li>}{request.questions.includes("education") && <li><Picture name="kabinet/education" size={26} />{t("keepDiploma")}</li>}</ul>
      <p className="kb-hint">{t("seen")}</p></section></>,
    <><button type="button" className="mw-btn mw-btn-main kb-wide" onClick={() => setScreen(0)} data-testid="kabinet-file-start">{t("start", { count: request.questions.length })}</button>{back}</>)

  if (screen === "sent") return frame(<section className="mw-block kb-file-card" data-testid="kabinet-file-sent"><Picture name="file/send" size={44} /><h2 className="kb-file-q">{t("sentTitle")}</h2><p>{t("sentText")}</p>
    {said && <p className="kb-error" role="alert">{said}</p>}</section>,
    <>{back}<button type="button" className="kb-link kb-file-quiet" onClick={() => setScreen("summary")} data-testid="kabinet-file-change">{t("change")}</button>{request.origin === "self" && <button type="button" className="kb-link kb-file-quiet" disabled={busy} onClick={() => void withdraw()} data-testid="kabinet-file-withdraw">{t("withdraw")}</button>}</>)

  if (screen === "summary") return frame(<section className="mw-block kb-file-card" data-testid="kabinet-file-summary"><h2 className="kb-file-q">{t("summary")}</h2>
    <div className="mw-tiles kb-file-list">{request.questions.map((question, index) => <button key={question} type="button" className="mw-tile" onClick={() => { setFromSummary(true); setScreen(index) }} data-testid={`kabinet-file-row-${question}`}>
      <Picture name={FILE_PICTURE[question]} size={30} /><span className="mw-tile-text"><span className="mw-tile-name">{q(`questions.${question}`)}</span><span className="mw-tile-desc"><AnswerLine question={question} request={request} /></span></span></button>)}</div>
    {said && <p className="kb-error" role="alert">{said}</p>}</section>,
    <>{request.state === "sent" ? back : <button type="button" className="mw-btn mw-btn-main kb-wide" disabled={busy} onClick={() => void send()} data-testid="kabinet-file-send">{busy ? t("sending") : t("send")}</button>}
      {request.origin === "self" && request.state !== "sent" ? <button type="button" className="kb-link kb-file-quiet" disabled={busy} onClick={() => void withdraw()} data-testid="kabinet-file-withdraw">{t("withdraw")}</button> : request.state !== "sent" ? <button type="button" className="kb-link kb-file-quiet" onClick={onClose}>{t("later")}</button> : null}</>)

  const index = screen, question = request.questions[index], total = request.questions.length, passport = question === "numbers" && request.docKind === "passport", why = request.returned[question]
  return frame(<form id="kabinet-file-form" onSubmit={(event) => { event.preventDefault(); void next(index) }} noValidate>
    <div className="kb-file-bar" aria-hidden="true"><i style={{ width: `${((index + 1) / total) * 100}%` }} /></div>
    <section className="mw-block kb-file-card" data-testid={`kabinet-file-${question}`}>
      <p className="kb-file-step">{t("step", { step: index + 1, total })}</p>
      {why && <p className="kb-file-why" data-testid="kabinet-file-why">{t("returnedWhy", { reason: why.note ?? q(`reasons.${why.reason}`).toLocaleLowerCase(locale) })}</p>}
      <h2 className="kb-file-q">{t(passport ? "q.numbersPassport" : `q.${question}`)}</h2><p className="kb-lead">{t(passport ? "h.numbersPassport" : `h.${question}`)}</p>
      <Question question={question} request={request} draft={draftOf(question)} problem={problem} busy={busy} onChange={(patch) => change(question, patch)} onPhoto={(side, file) => void photo(side, file)} />
      {said && <p className="kb-error" role="alert">{said}</p>}</section></form>,
    <><button type="submit" form="kabinet-file-form" className="mw-btn mw-btn-main kb-wide" disabled={busy} data-testid="kabinet-file-next">{busy ? t("saving") : t(fromSummary || index === total - 1 ? "finish" : "next")}</button>
      {index > 0 && !fromSummary && <button type="button" className="kb-link kb-file-quiet" onClick={() => { setProblem(null); setSaid(null); setScreen(index - 1) }} data-testid="kabinet-file-previous">{t("previous")}</button>}
      <button type="button" className="kb-link kb-file-quiet" onClick={() => void later(index)} data-testid="kabinet-file-later">{t("later")}</button></>)
}
function DueLine({ day }: { day: string }) { const t = useTranslations("kabinet.file"), locale = useLocale(); return <>{t("until", { date: dayText(day, locale) })}</> }

/** «Nəsə dəyişib?»: what the person may report themselves. */
export function ChangeTiles({ changeable, busy, lead, onPick }: { changeable: readonly FileTopic[]; busy?: boolean; lead?: string; onPick: (topic: FileTopic) => void }) {
  const t = useTranslations("kabinet.file"), q = useTranslations("fileQuestions")
  return <section className="mw-block kb-file-card" data-testid="kabinet-file-changes">{lead && <p className="kb-hint">{lead}</p>}<h3 className="kb-sub">{t("changedTitle")}</h3><p className="kb-lead">{t("changedText")}</p>
    <div className="mw-tiles kb-file-list">{changeable.map((topic) => <button key={topic} type="button" className="mw-tile" disabled={busy} onClick={() => onPick(topic)} data-testid={`kabinet-file-change-${topic}`}><Picture name={TOPIC_PICTURE[topic]} size={30} /><span className="mw-tile-text"><span className="mw-tile-name">{q(`topics.${topic}`)}</span></span></button>)}</div></section>
}

/** The answer in a line, for the last look. A secret is its mask. */
function AnswerLine({ question, request }: { question: FileQuestion; request: OwnFileRequest }) {
  const t = useTranslations("kabinet.file"), d = useTranslations("personnelDossier"), locale = useLocale(), v = (request.values[question] ?? {}) as Draft
  if (!request.answered.includes(question)) return <>{t("notAnswered")}</>
  const day = (value: unknown) => (typeof value === "string" && value ? dayText(value, locale) : null)
  const parts: Array<string | null> = question === "photos" ? [t("photosDone", { count: photoSides(request.docKind).filter((side) => request.photos[side]).length })]
    : question === "name" ? [text(v, "legalName"), day(v.birthDate)] : question === "numbers" ? [request.masked.fin, request.masked.docNumber, day(v.docExpiresOn)]
    : question === "address" ? [text(v, "registered"), v.same ? null : text(v, "living")] : question === "emergency" ? [text(v, "name"), text(v, "relation"), text(v, "phone")]
    : question === "family" ? [v.maritalStatus ? d(`marital.${v.maritalStatus}` as never) : null, (v.children as unknown[] | undefined)?.length ? t("children", { count: (v.children as unknown[]).length }) : null]
    : question === "education" ? [text(v, "institution"), text(v, "graduatedYear")] : question === "military" ? [v.status ? d(`military.${v.status}` as never) : null] : [request.masked.iban, text(v, "bank")]
  return <>{parts.filter(Boolean).join(", ")}</>
}

interface AskProps { question: FileQuestion; request: OwnFileRequest; draft: Draft; problem: Problem; busy: boolean; onChange: (patch: Draft) => void; onPhoto: (side: FilePhotoSide, file: File) => void }
/** The fields of one question. */
function Question({ question, request, draft, problem, busy, onChange, onPhoto }: AskProps) {
  const t = useTranslations("kabinet.file"), q = useTranslations("fileQuestions"), d = useTranslations("personnelDossier")
  const wrong = (field: string) => (problem?.field === field ? q.has(`problems.${problem.code}`) ? q(`problems.${problem.code}`) : q("problems.REQUIRED") : null)
  const field = (key: string, label: string, over: { hint?: string; placeholder?: string; mode?: "tel" | "numeric"; max?: number; rows?: number; auto?: string } = {}) => {
    const id = `kf-${key}`, bad = wrong(key), props = { id, className: "kb-input", value: text(draft, key), placeholder: over.placeholder, maxLength: over.max ?? 200, "aria-invalid": bad ? true : undefined, "aria-describedby": bad ? `${id}-e` : over.hint ? `${id}-h` : undefined, autoComplete: over.auto ?? "off", "data-testid": `kabinet-file-${key}` }
    return <Field key={key} id={id} label={label} hint={over.hint} problem={bad}>{over.rows ? <textarea {...props} rows={over.rows} onChange={(event) => onChange({ [key]: event.target.value })} /> : <input {...props} inputMode={over.mode} onChange={(event) => onChange({ [key]: event.target.value })} />}</Field>
  }
  const day = (key: string, label: string, hint?: string) => <Field key={key} id={`kf-${key}`} label={label} hint={hint} problem={wrong(key)}><DatePartsInput id={`kf-${key}`} value={text(draft, key)} invalid={!!wrong(key)} onChange={(value) => onChange({ [key]: value })} testId={`kabinet-file-${key}`} /></Field>
  const chips = <T extends string>(key: string, values: readonly T[], label: (value: T) => string, over: { value?: T | null; onPick?: (value: T) => void } = {}) => <div><div className="kb-chips kb-file-chips" role="group" data-testid={`kabinet-file-${key}-choice`}>{values.map((value) => <button key={value} type="button" className="kb-chip" aria-pressed={(over.value === undefined ? draft[key] : over.value) === value} onClick={() => (over.onPick ?? ((one: T) => onChange({ [key]: one })))(value)}>{label(value)}</button>)}</div>{wrong(key) && <p className="kb-error" role="alert">{wrong(key)}</p>}</div>

  if (question === "photos") {
    const kind = (draft.docKind as FileDocKind | undefined) ?? request.docKind
    return <><div className="kb-file-shots">{photoSides(kind).map((side) => <PhotoSlot key={side} side={side} label={kind === "passport" ? q("sides.passport") : q(`sides.${side}`)} kept={!!request.photos[side]} stamp={request.photos} busy={busy} wrong={problem?.field === side} onPick={(file) => onPhoto(side, file)} />)}</div>{(["front", "back"] as const).map((side) => (wrong(side) ? <p key={side} className="kb-error" role="alert">{q(`sides.${kind === "passport" ? "passport" : side}`)}: {wrong(side)}</p> : null))}
      <p className="kb-label">{t("documentKind")}</p>{chips("docKind", ["id_card", "residence_permit", "passport"] as const, (value) => d(`docKinds.${value}`), { value: kind })}</>
  }
  if (question === "name") return <>{field("legalName", t("legalName"), { auto: "name" })}{day("birthDate", t("birthDate"))}</>
  if (question === "numbers") {
    const kept = (value: string | null) => (value ? t("keptSecret", { value }) : undefined), passport = request.docKind === "passport"
    return <>{passport ? null : <SampleCard />}{passport ? null : field("fin", t("fin"), { max: 7, hint: kept(request.masked.fin), placeholder: request.masked.fin ? "" : "XXXXXXX" })}{field("docNumber", t("docNumber"), { max: 40, hint: kept(request.masked.docNumber), placeholder: request.masked.docNumber ? "" : t("docNumberExample") })}{day("docExpiresOn", `${t("docExpiresOn")} (${t("optional")})`)}</>
  }
  if (question === "address") return <>{field("registered", t("registered"), { rows: 2, max: 500, placeholder: t("addressExample") })}<label className="kb-file-check"><input type="checkbox" checked={draft.same !== false} onChange={(event) => onChange({ same: event.target.checked })} data-testid="kabinet-file-same" /><span>{t("same")}</span></label>{draft.same === false ? field("living", t("living"), { rows: 2, max: 500, placeholder: t("addressExample") }) : null}</>
  if (question === "emergency") {
    const WHO = ["spouse", "mother", "father"] as const, relation = text(draft, "relation"), picked = WHO.find((one) => t(`who.${one}`) === relation), other = draft.relationOther === true || (!!relation && !picked)
    return <>{chips("relation", [...WHO, "other"] as const, (value) => t(`who.${value}`), { value: other ? "other" : picked ?? null, onPick: (value) => onChange(value === "other" ? { relationOther: true, relation: picked ? "" : relation } : { relationOther: false, relation: t(`who.${value}`) }) })}{other ? field("relation", t("whoOther"), { max: 80 }) : null}{field("name", t("emergencyName"))}{field("phone", t("emergencyPhone"), { mode: "tel", max: 40, placeholder: "+994 50 000 00 00" })}</>
  }
  if (question === "family") {
    const children = (Array.isArray(draft.children) ? draft.children : []) as Array<{ name?: string; birthDate?: string }>, set = (at: number, patch: Draft) => onChange({ children: children.map((child, index) => (index === at ? { ...child, ...patch } : child)) })
    return <>{chips("maritalStatus", ["single", "married", "divorced", "widowed"] as const, (value) => d(`marital.${value}`))}
      {children.map((child, index) => <div key={index} className="kb-file-child"><Field id={`kf-child-${index}`} label={t("childName")} problem={wrong(`children.${index}.name`)}><input id={`kf-child-${index}`} className="kb-input" maxLength={200} value={child.name ?? ""} aria-invalid={wrong(`children.${index}.name`) ? true : undefined} autoComplete="off" onChange={(event) => set(index, { name: event.target.value })} data-testid={`kabinet-file-child-${index}`} /></Field>
        <Field id={`kf-born-${index}`} label={t("childBirth")} problem={wrong(`children.${index}.birthDate`)}><DatePartsInput id={`kf-born-${index}`} value={child.birthDate ?? ""} invalid={!!wrong(`children.${index}.birthDate`)} onChange={(value) => set(index, { birthDate: value })} testId={`kabinet-file-born-${index}`} /></Field>
        <button type="button" className="kb-link" onClick={() => onChange({ children: children.filter((_, at) => at !== index) })}>{t("removeChild")}</button></div>)}
      {children.length < FILE_CHILDREN_MAX && <button type="button" className="mw-btn kb-wide" onClick={() => onChange({ children: [...children, { name: "", birthDate: "" }] })} data-testid="kabinet-file-add-child">{t("addChild")}</button>}</>
  }
  if (question === "education") return <>{chips("level", ["secondary", "vocational", "bachelor", "master", "doctorate", "other"] as const, (value) => d(`educationLevels.${value}`))}{field("institution", t("institution"))}{field("speciality", `${t("speciality")} (${t("optional")})`)}{field("graduatedYear", t("graduatedYear"), { mode: "numeric", max: 4, placeholder: "2016" })}</>
  if (question === "military") return <>{chips("status", ["liable", "not_liable"] as const, (value) => d(`military.${value}`))}{draft.status === "liable" ? <>{field("ticketNumber", `${t("ticketNumber")} (${t("optional")})`, { max: 60 })}{field("rank", `${t("rank")} (${t("optional")})`, { max: 80 })}</> : null}</>
  return <>{field("iban", t("iban"), { rows: 2, max: 60, hint: request.masked.iban ? t("keptSecret", { value: request.masked.iban }) : undefined, placeholder: request.masked.iban ? "" : "AZ00 XXXX 0000 0000 0000 0000 0000" })}{field("bank", `${t("bank")} (${t("optional")})`, { max: 120 })}</>
}
function Field({ id, label, hint, problem, children }: { id: string; label: string; hint?: string; problem: string | null; children: ReactNode }) {
  return <div className="kb-field" data-wrong={problem ? true : undefined}><label className="kb-label" htmlFor={id}>{label}</label>{children}{problem ? <span id={`${id}-e`} className="kb-error" role="alert">{problem}</span> : hint ? <span id={`${id}-h`} className="kb-hint">{hint}</span> : null}</div>
}

/** One side of the document: the phone asks itself whether to take the picture or to choose one. */
function PhotoSlot({ side, label, kept, stamp, busy, wrong, onPick }: { side: FilePhotoSide; label: string; kept: boolean; stamp: unknown; busy: boolean; wrong: boolean; onPick: (file: File) => void }) {
  const t = useTranslations("kabinet.file"), [shown, setShown] = useState(0)
  // The address is the same after a retake; the picture is not.
  useEffect(() => { setShown((value) => value + 1) }, [stamp])
  return <label className="kb-file-shot" data-kept={kept || undefined} data-wrong={wrong || undefined}><input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy} aria-label={label} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onPick(file) }} data-testid={`kabinet-file-photo-${side}`} />
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {kept ? <img src={`${KABINET_API}/file-request/photo?side=${side}&v=${shown}`} alt={t("photoAlt", { side: label })} /> : <Picture name="file/camera" size={34} />}
    <span className="kb-file-shot-text"><b>{label}</b><small>{busy ? t("photoSending") : t(kept ? "photoAgain" : "photoTake")}</small></span></label>
}

/** Where on the card the two numbers are. A drawing of nobody's document. */
function SampleCard() {
  const t = useTranslations("kabinet.file")
  return <svg className="kb-file-sample" viewBox="0 0 320 200" role="img" aria-label={t("sampleAlt")}><rect width="320" height="200" rx="14" fill="#e4edf5" /><path d="M0 150c60-30 110 20 170-6s100-30 150-4v46a14 14 0 0 1-14 14H14a14 14 0 0 1-14-14z" fill="#cfdfee" />
    <text x="16" y="28" fontSize="13" fontWeight="700" fill="#33475b">{t("sample")}</text><rect x="16" y="44" width="78" height="98" rx="8" fill="#fff" /><circle cx="55" cy="80" r="18" fill="#c98d6b" /><path d="M37 78c0-28 36-28 36 0-6-10-30-10-36 0z" fill="#3a2a22" /><path d="M24 142c2-26 60-26 62 0z" fill="#2f7d6d" />
    <text x="110" y="60" fontSize="12" fill="#4b5b6a">{t("sampleNameLabel")}</text><text x="110" y="79" fontSize="15" fontWeight="700" fill="#1d2b38">{t("sampleName")}</text><text x="110" y="106" fontSize="12" fill="#4b5b6a">FİN</text><text x="110" y="126" fontSize="17" fontWeight="700" fill="#1d2b38">XXXXXXX</text><text x="110" y="170" fontSize="15" fontWeight="700" fill="#1d2b38">AA XXXXXXX</text>
    <rect x="102" y="92" width="100" height="44" rx="9" fill="none" stroke="#ea580c" strokeWidth="3" /><rect x="102" y="152" width="116" height="26" rx="8" fill="none" stroke="#ea580c" strokeWidth="3" /></svg>
}
