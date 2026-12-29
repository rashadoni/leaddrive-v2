"use client"

/**
 * What opens under a tile of «Kabinetim». Each part reads its own route and says a refusal in words.
 * The figures come from the same stores HR's pages read (src/lib/mtm/kabinet).
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { formatDate, formatTime } from "@/lib/format-date"
import {
  hoursText, kabinetCall, type AttendanceRequestDto, type EmployeeDossierView, type KabinetDay, type KabinetDocument, type KabinetPanel, type OwnLeave,
} from "@/components/kabinet/kabinet-api"
import { ChangeTiles } from "@/components/kabinet/kabinet-file"
import { FILE_CHANGE_TOPICS, type FileTopic } from "@/lib/mtm/file-questions"
import { useRefusal } from "@/components/kabinet/use-refusal"

export type Load<T> = { state: "loading" } | { state: "failed"; problem: string } | { state: "ready"; value: T }

export function useLoad<T>(path: string, version = 0): [Load<T>, () => void] {
  const refusal = useRefusal()
  const [load, setLoad] = useState<Load<T>>({ state: "loading" })
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let gone = false
    setLoad({ state: "loading" })
    kabinetCall<T>(path).then(
      (value) => { if (!gone) setLoad({ state: "ready", value }) },
      (error) => { if (!gone) setLoad({ state: "failed", problem: refusal(error) }) },
    )
    return () => { gone = true }
    // `refusal` is a fresh function each render; the words do not change while the page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, version, again])
  return [load, () => setAgain((value) => value + 1)]
}

export function Waiting<T>({ load, children }: { load: Load<T>; children: (value: T) => React.ReactNode }) {
  const t = useTranslations("kabinet")
  if (load.state === "loading") return <p className="kb-empty" role="status">{t("loading")}</p>
  if (load.state === "failed") return <p className="kb-error" role="alert">{load.problem}</p>
  return <>{children(load.value)}</>
}

export const dateText = (key: string, locale: string) => formatDate(`${key}T12:00:00.000Z`, locale, { day: "numeric", month: "long", weekday: "short", timeZone: "UTC" })
export const dayText = (key: string, locale: string) => formatDate(`${key}T12:00:00.000Z`, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })

// ── Giriş-çıxış ─────────────────────────────────────────────────────────────────────────────────────────────

export function ClockSection({ onAskFix }: { onAskFix: () => void }) {
  const t = useTranslations("kabinet"), locale = useLocale()
  const [load] = useLoad<{ timezone: string; days: KabinetDay[] }>("/days")
  return (
    <Waiting load={load}>{({ timezone, days }) => days.length === 0
      ? <p className="kb-empty">{t("clock.none")}</p>
      : <>
        <table className="kb-table" data-testid="kabinet-days">
          <thead><tr><th>{t("clock.date")}</th><th>{t("clock.came")}</th><th>{t("clock.left")}</th><th>{t("clock.worked")}</th></tr></thead>
          <tbody>{days.map((day) => (
            <tr key={day.date}>
              <td>{dateText(day.date, locale)}</td>
              <td className="kb-num">{day.startedAt ? formatTime(day.startedAt, locale, { hour: "2-digit", minute: "2-digit", timeZone: timezone }) : "—"}</td>
              <td className="kb-num">{day.completedAt ? formatTime(day.completedAt, locale, { hour: "2-digit", minute: "2-digit", timeZone: timezone })
                : day.status === "PAUSED" ? <span className="kb-badge" data-tone="amber">{t("clock.onBreak")}</span>
                  : day.status === "STARTED" ? <span className="kb-badge" data-tone="green">{t("clock.stillAtWork")}</span> : "—"}</td>
              <td className="kb-num">{day.startedAt ? hoursText(day.workedSeconds) : "—"}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="kb-note">{t("clock.fix")} <button type="button" className="kb-link" onClick={onAskFix}>{t("clock.askFix")}</button></p>
      </>}
    </Waiting>
  )
}

// ── Requests (leave and the rest) ───────────────────────────────────────────────────────────────────────────

type Kind = KabinetPanel["requestKinds"][number]

function kindName(kinds: readonly Kind[], key: string, locale: string, fallback: string) {
  const found = kinds.find((kind) => kind.key === key)
  return found?.names ? found.names[locale === "ru" || locale === "en" ? locale : "az"] : fallback
}

function RequestList({ items, kinds, onWithdrawn, filter }: { items: AttendanceRequestDto[]; kinds: readonly Kind[]; onWithdrawn: () => void; filter: (item: AttendanceRequestDto) => boolean }) {
  const t = useTranslations("kabinet"), locale = useLocale(), refusal = useRefusal()
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const shown = items.filter(filter)
  if (!shown.length) return null
  const withdraw = async (id: string) => {
    setBusy(id); setProblem(null)
    try { await kabinetCall(`/requests/${id}`, { method: "DELETE" }); onWithdrawn() } catch (error) { setProblem(refusal(error)) } finally { setBusy(null) }
  }
  return (
    <>
      <ul className="kb-list" data-testid="kabinet-requests">{shown.map((item) => {
        const names = item.details.dayKind?.names
        const name = item.details.kind === "TIME_CORRECTION" ? t("ask.kinds.TIME_CORRECTION")
          : names ? names[locale === "ru" || locale === "en" ? locale : "az"] : kindName(kinds, item.details.kind, locale, item.details.kind)
        const span = item.startDate === item.endDate ? dayText(item.startDate, locale) : `${dayText(item.startDate, locale)} – ${dayText(item.endDate, locale)}`
        const hours = item.details.unit === "HOURS" && item.details.startTime && item.details.endTime ? ` · ${t("ask.hours", { from: item.details.startTime, to: item.details.endTime })}` : ""
        return (
          <li key={item.id} className="kb-row">
            <div className="kb-row-main">
              <b>{name}</b>
              <small>{span}{hours} · {item.reason}</small>
              {item.decisionNote && <small>{t("ask.decisionNote", { note: item.decisionNote })}</small>}
            </div>
            <div className="kb-row-side">
              <span className="kb-badge" data-tone={item.status === "APPROVED" ? "green" : item.status === "REJECTED" ? "red" : item.status === "PENDING" ? "amber" : "grey"}>{t(`ask.status.${item.status}`)}</span>
              {item.status === "PENDING" && <button type="button" className="kb-link" disabled={busy === item.id} onClick={() => void withdraw(item.id)}>{t("ask.withdraw")}</button>}
            </div>
          </li>
        )
      })}</ul>
      {problem && <p className="kb-error" role="alert">{problem}</p>}
    </>
  )
}

const todayKey = () => new Date().toISOString().slice(0, 10)

export function LeaveSection({ panel, onChanged, startWriting }: { panel: KabinetPanel; onChanged: () => void; startWriting: boolean }) {
  const t = useTranslations("kabinet"), refusal = useRefusal()
  const [version, setVersion] = useState(0)
  const [requests] = useLoad<{ items: AttendanceRequestDto[] }>("/requests", version)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [reason, setReason] = useState(() => t("leave.reasonDefault"))
  const [preview, setPreview] = useState<OwnLeave["preview"]>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  const balance = panel.leave

  useEffect(() => {
    setPreview(null)
    if (!from || !to || to < from) return
    let gone = false
    kabinetCall<OwnLeave>(`/leave?from=${from}&to=${to}`).then((own) => { if (!gone) setPreview(own.preview) }, () => {})
    return () => { gone = true }
  }, [from, to])

  const send = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true); setSaid(null)
    try {
      await kabinetCall("/requests", { method: "POST", body: { clientRequestId: crypto.randomUUID(), kind: "ANNUAL_LEAVE", unit: "DAYS", startDate: from, endDate: to, reason: reason.trim(), attachmentIds: [] } })
      setSaid({ ok: true, text: t("leave.sent") }); setFrom(""); setTo(""); setVersion((value) => value + 1); onChanged()
    } catch (error) { setSaid({ ok: false, text: refusal(error) }) } finally { setBusy(false) }
  }
  const days = (count: number | null) => count === null ? "—" : t("leave.days", { count })

  return (
    <div className="kb-split">
      <div>
        {balance && balance.state === "READY" ? (
          <dl className="kb-facts" data-testid="kabinet-leave-balance">
            <div><dt>{t("leave.entitled")}</dt><dd>{days(balance.entitledDays)}</dd></div>
            <div><dt>{t("leave.used")}</dt><dd>{days(balance.usedDays)}</dd></div>
            <div><dt>{t("leave.planned")}</dt><dd>{days(balance.plannedDays)}</dd></div>
            <div data-strong="true"><dt>{t("leave.left")}</dt><dd>{days(balance.remainingDays)}</dd></div>
          </dl>
        ) : <p className="kb-note">{t("leave.aboutUnknown")}</p>}
        <h4 className="kb-h">{t("leave.mine")}</h4>
        <Waiting load={requests}>{({ items }) => items.some((item) => item.details.kind === "ANNUAL_LEAVE")
          ? <RequestList items={items} kinds={panel.requestKinds} filter={(item) => item.details.kind === "ANNUAL_LEAVE"} onWithdrawn={() => { setVersion((value) => value + 1); onChanged() }} />
          : <p className="kb-empty">{t("leave.none")}</p>}
        </Waiting>
      </div>
      <form className="kb-form kb-card" onSubmit={send} data-testid="kabinet-leave-form">
        <h4 className="kb-h">{t("leave.applicationTitle")}</h4>
        <div className="kb-two">
          <label className="kb-field"><span className="kb-label">{t("leave.from")}</span>
            <input className="kb-input" type="date" min={todayKey()} value={from} onChange={(event) => setFrom(event.target.value)} required autoFocus={startWriting} data-testid="kabinet-leave-from" /></label>
          <label className="kb-field"><span className="kb-label">{t("leave.to")}</span>
            <input className="kb-input" type="date" min={from || todayKey()} value={to} onChange={(event) => setTo(event.target.value)} required data-testid="kabinet-leave-to" /></label>
        </div>
        {preview && <p className="kb-note" role="status">{preview.after === null ? t("leave.previewNoBalance", { days: preview.days }) : t("leave.preview", { days: preview.days, after: preview.after })}</p>}
        <label className="kb-field"><span className="kb-label">{t("leave.reason")}</span>
          <input className="kb-input" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} required minLength={3} /></label>
        <button type="submit" className="mw-btn mw-btn-main" disabled={busy || !from || !to || reason.trim().length < 3}>{busy ? t("leave.sending") : t("leave.send")}</button>
        {said && <p className={said.ok ? "kb-ok" : "kb-error"} role={said.ok ? "status" : "alert"}>{said.text}</p>}
      </form>
    </div>
  )
}

export function AskSection({ panel, onChanged, startKind }: { panel: KabinetPanel; onChanged: () => void; startKind: string | null }) {
  const t = useTranslations("kabinet"), locale = useLocale(), refusal = useRefusal()
  const kinds = useMemo(() => panel.requestKinds.filter((kind) => kind.key !== "ANNUAL_LEAVE"), [panel.requestKinds])
  const [version, setVersion] = useState(0)
  const [requests] = useLoad<{ items: AttendanceRequestDto[] }>("/requests", version)
  const [kind, setKind] = useState<string>(() => kinds.find((item) => item.key === startKind)?.key ?? kinds[0]?.key ?? "")
  const unit = kinds.find((item) => item.key === kind)?.unit ?? "DAYS"
  const [from, setFrom] = useState(todayKey())
  const [to, setTo] = useState(todayKey())
  const [startTime, setStartTime] = useState("09:00")
  const [endTime, setEndTime] = useState("18:00")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)

  const send = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true); setSaid(null)
    const hours = unit === "HOURS"
    // An hourly request is one day; a correction that ends after midnight ends the next day.
    const endDate = !hours ? to : kind === "TIME_CORRECTION" && endTime <= startTime ? new Date(Date.parse(`${from}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : from
    try {
      await kabinetCall("/requests", { method: "POST", body: { clientRequestId: crypto.randomUUID(), kind, unit, startDate: from, endDate, reason: reason.trim(), attachmentIds: [],
        ...(hours ? { startTime, endTime } : {}) } })
      setSaid({ ok: true, text: t("ask.sent") }); setReason(""); setVersion((value) => value + 1); onChanged()
    } catch (error) { setSaid({ ok: false, text: refusal(error) }) } finally { setBusy(false) }
  }

  return (
    <div className="kb-split">
      <div>
        <h4 className="kb-h">{t("ask.mine")}</h4>
        <Waiting load={requests}>{({ items }) => items.some((item) => item.details.kind !== "ANNUAL_LEAVE")
          ? <RequestList items={items} kinds={panel.requestKinds} filter={(item) => item.details.kind !== "ANNUAL_LEAVE"} onWithdrawn={() => { setVersion((value) => value + 1); onChanged() }} />
          : <p className="kb-empty">{t("ask.none")}</p>}
        </Waiting>
      </div>
      <form className="kb-form kb-card" onSubmit={send} data-testid="kabinet-ask-form">
        <h4 className="kb-h">{t("ask.new")}</h4>
        <label className="kb-field"><span className="kb-label">{t("ask.kind")}</span>
          <select className="kb-input" value={kind} onChange={(event) => setKind(event.target.value)} data-testid="kabinet-ask-kind">
            {kinds.map((item) => <option key={item.key} value={item.key}>{item.key === "TIME_CORRECTION" ? t("ask.kinds.TIME_CORRECTION") : kindName(kinds, item.key, locale, item.key)}</option>)}
          </select></label>
        {unit === "HOURS" ? <>
          <label className="kb-field"><span className="kb-label">{t("ask.day")}</span>
            <input className="kb-input" type="date" value={from} onChange={(event) => setFrom(event.target.value)} required /></label>
          <div className="kb-two">
            <label className="kb-field"><span className="kb-label">{t("ask.startTime")}</span>
              <input className="kb-input" type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} required /></label>
            <label className="kb-field"><span className="kb-label">{t("ask.endTime")}</span>
              <input className="kb-input" type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} required /></label>
          </div>
          {kind === "TIME_CORRECTION" && <p className="kb-hint">{t("ask.correctionHint")}</p>}
        </> : <div className="kb-two">
          <label className="kb-field"><span className="kb-label">{t("ask.from")}</span>
            <input className="kb-input" type="date" value={from} onChange={(event) => { setFrom(event.target.value); if (to < event.target.value) setTo(event.target.value) }} required /></label>
          <label className="kb-field"><span className="kb-label">{t("ask.to")}</span>
            <input className="kb-input" type="date" min={from} value={to} onChange={(event) => setTo(event.target.value)} required /></label>
        </div>}
        <label className="kb-field"><span className="kb-label">{t("ask.reason")}</span>
          <textarea className="kb-input" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} data-testid="kabinet-ask-reason" />
          <span className="kb-hint">{t("ask.reasonHint")}</span></label>
        <button type="submit" className="mw-btn mw-btn-main" disabled={busy || !kind || reason.trim().length < 3} data-testid="kabinet-ask-send">{busy ? t("ask.sending") : t("ask.send")}</button>
        {said && <p className={said.ok ? "kb-ok" : "kb-error"} role={said.ok ? "status" : "alert"}>{said.text}</p>}
      </form>
    </div>
  )
}

// ── Documents ───────────────────────────────────────────────────────────────────────────────────────────────

/** A new window opened at the press, before the server answers: a browser lets a window open only then. */
function openInNewWindow(): Window | null {
  try { return window.open("about:blank", "_blank") } catch { return null }
}

export function SignSection({ onChanged }: { onChanged: () => void }) {
  const t = useTranslations("kabinet"), locale = useLocale(), refusal = useRefusal()
  const [version, setVersion] = useState(0)
  const [load] = useLoad<{ toSign: KabinetDocument[] }>("/documents", version)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const open = useCallback(async (id: string) => {
    const opened = openInNewWindow()
    setBusy(id); setProblem(null)
    try {
      const { url } = await kabinetCall<{ url: string }>(`/documents/${id}/sign`, { method: "POST" })
      if (opened) { opened.opener = null; opened.location.href = url } else window.location.href = url
      setVersion((value) => value + 1); onChanged()
    } catch (error) { opened?.close(); setProblem(refusal(error)) } finally { setBusy(null) }
  }, [onChanged, refusal])
  return (
    <Waiting load={load}>{({ toSign }) => toSign.length === 0 ? <p className="kb-empty">{t("sign.none")}</p> : <>
      <ul className="kb-list" data-testid="kabinet-to-sign">{toSign.map((doc) => (
        <li key={doc.id} className="kb-row" data-state={doc.state}>
          <div className="kb-row-main">
            <b>{doc.title}</b>
            <small>{doc.sentAt ? t("sign.sentOn", { date: formatDate(doc.sentAt, locale, { day: "numeric", month: "long" }) }) : null}
              {doc.expiresAt ? ` · ${t("sign.until", { date: formatDate(doc.expiresAt, locale, { day: "numeric", month: "long" }) })}` : ""}</small>
            {doc.state === "after_company" && <small>{t("sign.afterCompany")}</small>}
          </div>
          <div className="kb-row-side">
            {doc.state === "turn"
              ? <button type="button" className="mw-btn mw-btn-main" disabled={busy === doc.id} onClick={() => void open(doc.id)} data-testid={`kabinet-sign-${doc.id}`}>{busy === doc.id ? t("sign.opening") : t("sign.open")}</button>
              : <span className="kb-badge" data-tone="grey">{t("tiles.waiting")}</span>}
          </div>
        </li>
      ))}</ul>
      <p className="kb-note">{t("sign.linkNote")}</p>
      {problem && <p className="kb-error" role="alert">{problem}</p>}
    </>}</Waiting>
  )
}

export function DocsSection() {
  const t = useTranslations("kabinet"), locale = useLocale(), refusal = useRefusal()
  const [load] = useLoad<{ documents: KabinetDocument[] }>("/documents")
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const download = async (id: string) => {
    const opened = openInNewWindow()
    setBusy(id); setProblem(null)
    try {
      const { url } = await kabinetCall<{ url: string }>(`/documents/${id}/copy`, { method: "POST" })
      const withLanguage = `${url}?lang=${locale === "ru" || locale === "en" ? locale : "az"}`
      if (opened) { opened.opener = null; opened.location.href = withLanguage } else window.location.href = withLanguage
    } catch (error) { opened?.close(); setProblem(refusal(error)) } finally { setBusy(null) }
  }
  return (
    <Waiting load={load}>{({ documents }) => documents.length === 0 ? <p className="kb-empty">{t("docs.none")}</p> : <>
      <ul className="kb-list" data-testid="kabinet-documents">{documents.map((doc) => (
        <li key={doc.id} className="kb-row">
          <div className="kb-row-main">
            <b>{doc.title}</b>
            <small>{doc.state === "signed" && doc.signedAt ? t("docs.signedOn", { date: formatDate(doc.signedAt, locale, { day: "numeric", month: "long", year: "numeric" }) })
              : doc.state === "declined" ? t("docs.declined") : t("docs.closed")}</small>
          </div>
          <div className="kb-row-side">
            {doc.state === "signed" && <button type="button" className="mw-btn" disabled={busy === doc.id} onClick={() => void download(doc.id)}>{busy === doc.id ? t("docs.downloading") : t("docs.download")}</button>}
          </div>
        </li>
      ))}</ul>
      {problem && <p className="kb-error" role="alert">{problem}</p>}
    </>}</Waiting>
  )
}

// ── Mənim məlumatlarım ──────────────────────────────────────────────────────────────────────────────────────

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return <div><dt>{label}</dt><dd>{value || "—"}</dd></div>
}

export function MeSection({ panel, onFile }: { panel: KabinetPanel; /** The questions about their file, or a change they report. */ onFile: (topic: FileTopic | null) => void }) {
  const t = useTranslations("kabinet"), d = useTranslations("personnelDossier"), locale = useLocale()
  const [load] = useLoad<EmployeeDossierView>("/my-data")
  const day = (value: string | null) => value ? dayText(value, locale) : null
  const pick = (group: string, value: string | null) => value ? d(`${group}.${value}` as never) : null
  return (
    <Waiting load={load}>{(view) => {
      const { person, family, education, military, contract } = view.dossier
      return (
        <div className="kb-me" data-testid="kabinet-my-data">
          {panel.fileRequest ? <div className="kb-row" data-state="turn" data-testid="kabinet-me-file"><div className="kb-row-main"><b>{panel.fileRequest.state === "sent" ? t("file.sentTitle") : t(panel.fileRequest.origin === "self" ? "file.hotSelf" : "file.hotAsked")}</b><small>{panel.fileRequest.state === "sent" ? t("file.sentText") : t("file.hotAskedText", { answered: panel.fileRequest.answered, total: panel.fileRequest.questions })}</small></div>
            <div className="kb-row-side"><button type="button" className="mw-btn mw-btn-main" onClick={() => onFile(null)}>{t(panel.fileRequest.state === "sent" ? "file.change" : panel.fileRequest.answered ? "file.continue" : "file.answer")}</button></div></div>
            : <ChangeTiles changeable={FILE_CHANGE_TOPICS} onPick={onFile} />}
          <section>
            <h4 className="kb-h">{t("me.work")}</h4>
            <dl className="kb-facts">
              <Fact label={t("me.position")} value={panel.person.position} />
              <Fact label={t("me.department")} value={panel.person.department} />
              {panel.person.team && <Fact label={t("me.team")} value={panel.person.team} />}
              <Fact label={t("me.phone")} value={panel.person.phone} />
            </dl>
          </section>
          <section>
            <h4 className="kb-h">{d("sectionDocument")}</h4>
            <dl className="kb-facts">
              <Fact label={d("legalName")} value={person.legalName} />
              <Fact label={d("birthDate")} value={day(person.birthDate)} />
              <Fact label={d("docKind")} value={pick("docKinds", person.docKind)} />
              <Fact label={d("fin")} value={view.masked.fin ? t("me.hidden", { value: view.masked.fin }) : null} />
              <Fact label={d("docNumber")} value={view.masked.docNumber ? t("me.hidden", { value: view.masked.docNumber }) : null} />
              <Fact label={d("registeredAddress")} value={person.registeredAddress} />
            </dl>
          </section>
          <section>
            <h4 className="kb-h">{d("sectionFamily")}</h4>
            <dl className="kb-facts">
              <Fact label={d("maritalStatus")} value={pick("marital", family.maritalStatus)} />
              {family.members.map((member, index) => <Fact key={index} label={d(`relations.${member.relation}` as never)} value={`${member.name}${member.birthDate ? ` · ${day(member.birthDate)}` : ""}`} />)}
            </dl>
          </section>
          <section>
            <h4 className="kb-h">{d("sectionEducation")}</h4>
            <dl className="kb-facts">
              {education.length === 0 ? <Fact label={d("institution")} value={null} />
                : education.map((item, index) => <Fact key={index} label={d(`educationLevels.${item.level}` as never)} value={[item.institution, item.speciality, item.graduatedYear].filter(Boolean).join(" · ")} />)}
              <Fact label={d("militaryStatus")} value={pick("military", military.status)} />
            </dl>
          </section>
          <section>
            <h4 className="kb-h">{d("sectionContract")}</h4>
            <dl className="kb-facts">
              <Fact label={d("contractNumber")} value={contract.number} />
              <Fact label={d("signedOn")} value={day(contract.signedOn)} />
              <Fact label={d("term")} value={pick("terms", contract.term)} />
              <Fact label={d("regime")} value={pick("regimes", contract.regime)} />
            </dl>
          </section>
          {view.completeness.missing.length > 0 && <p className="kb-note" data-testid="kabinet-my-data-missing">{t("me.missing", { list: view.completeness.missing.map((gap) => d(`gap.${gap}` as never)).join(", ") })}</p>}
        </div>
      )
    }}</Waiting>
  )
}
