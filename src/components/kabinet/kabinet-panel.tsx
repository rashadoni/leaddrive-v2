"use client"

/**
 * «Kabinetim» — the panel, built as the wall «Bütün modullar» is (src/components/app-launcher.tsx and its `mw-`
 * styles): blocks, a tile per section with its picture, a line of what it is and a live figure on the right. A tile
 * opens its section in a row under its pair of blocks; «Bu gün» says the day, what waits and what is left.
 * The mock: docs/module-plans/mockups/employee-portal-card-sima.html (owner 2026-12-20 — «такой же нужен как и когда
 * нажимаешь все приложения»).
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, ChevronDown, LayoutGrid, LogOut, Search } from "lucide-react"
import { formatDate, formatTime } from "@/lib/format-date"
import { foldText, hoursText, initials, kabinetCall, readStored, RECENT_KEY, store, type KabinetPanel } from "@/components/kabinet/kabinet-api"
import { AskSection, ClockSection, dayText, DocsSection, LeaveSection, MeSection, SignSection } from "@/components/kabinet/kabinet-sections"
import { ApprovalsSection, ColleaguesSection, TabelSection, TeamLeaveCalendar, TeamTodaySection } from "@/components/kabinet/kabinet-team-sections"
import { CertificatesSection } from "@/components/kabinet/kabinet-certificates"
import { PaySection } from "@/components/kabinet/kabinet-pay"
import { KabinetCodeFlow } from "@/components/kabinet/kabinet-code-flow"
import { KabinetNewsBlock, NewsSection } from "@/components/kabinet/kabinet-news"
import { FileView } from "@/components/kabinet/kabinet-file"
import type { FileTopic } from "@/lib/mtm/file-questions"

export type SectionId = "clock" | "tabel" | "pay" | "leave" | "ask" | "sign" | "docs" | "certificates" | "me" | "colleagues" | "approvals" | "team" | "news" | "password"
type Block = { id: "work" | "papers" | "lead"; sections: SectionId[] }
const BASE_BLOCKS: Block[] = [
  { id: "work", sections: ["clock", "tabel", "pay", "leave", "ask"] },
  { id: "papers", sections: ["sign", "docs", "certificates", "me", "colleagues"] },
]
/** «Rəhbərlər üçün»: only what the CRM lets this manager do — the server leaves a half out when it would refuse it. */
function blocksOf(panel: KabinetPanel): Block[] {
  const lead: SectionId[] = []
  if (panel.lead?.pending !== null && panel.lead?.pending !== undefined) lead.push("approvals")
  if (panel.lead?.expected !== null && panel.lead?.expected !== undefined) lead.push("team")
  return lead.length ? [...BASE_BLOCKS, { id: "lead", sections: lead }] : BASE_BLOCKS
}
const ICON: Record<SectionId, string> = { clock: "clock", tabel: "tabel", pay: "pay", leave: "leave", ask: "ask", sign: "sign", docs: "docs", certificates: "certificates", me: "me", colleagues: "colleagues",
  approvals: "approvals", team: "team", news: "news", password: "account" }
const LANGUAGES = ["az", "ru", "en"] as const

function Icon({ name, size = 36 }: { name: string; size?: number }) {
  // A small drawing, like the wall's own icons: nothing for next/image to optimise.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/icons/kabinet/${name}.svg`} alt="" width={size} height={size} />
}

export function KabinetPanelView({ panel, reload, onSignedOut }: { panel: KabinetPanel; reload: () => void; onSignedOut: () => void }) {
  const t = useTranslations("kabinet"), locale = useLocale()
  const [opened, setOpened] = useState<SectionId | null>(null)
  const [hint, setHint] = useState<{ write?: boolean; kind?: string } | null>(null)
  const [query, setQuery] = useState("")
  const [recent, setRecent] = useState<SectionId[]>([])
  const [now, setNow] = useState(() => new Date())
  const [passwordChanged, setPasswordChanged] = useState(false)
  // The questions about the person's own file take the whole page: one question at a time, as on a phone.
  const [filling, setFilling] = useState<{ topic: FileTopic | null } | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    // The link HR send opens the questions at once; opened again later it opens the panel.
    const asked = new URLSearchParams(window.location.search).get("open")
    if (asked === "file") { setFilling({ topic: null }); window.history.replaceState(null, "", window.location.pathname) }
    const stored = readStored(RECENT_KEY)
    if (stored) setRecent(stored.split(",").filter((id): id is SectionId => id in ICON).slice(0, 3))
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const open = useCallback((id: SectionId | null, extra: { write?: boolean; kind?: string } | null = null) => {
    setOpened((current) => (current === id && !extra ? null : id))
    setHint(extra)
    if (id && id !== "password") {
      setRecent((current) => {
        const next = [id, ...current.filter((item) => item !== id)].slice(0, 3)
        store(RECENT_KEY, next.join(","))
        return next
      })
    }
    setQuery("")
  }, [])

  useEffect(() => {
    if (opened) panelRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })
  }, [opened])

  const name = (id: SectionId) => id === "password" ? t("account.changePassword") : id === "news" ? t("news.allTitle") : t(`tiles.${id}`)
  const desc = (id: SectionId) => id === "password" ? t("account.passwordTitle") : id === "news" ? t("news.allDesc") : t(`tiles.${id}Desc`)
  const tz = panel.timezone
  const time = (iso: string) => formatTime(iso, locale, { hour: "2-digit", minute: "2-digit", timeZone: tz })
  const firstName = panel.person.name.split(/\s+/)[0] ?? panel.person.name
  const balance = panel.leave
  const blocks = blocksOf(panel)

  // The live figure on each tile's right.
  const more = (id: SectionId): { text: string; count?: number; tone?: string } | null => {
    if (id === "clock") return panel.today.startedAt ? { text: `${time(panel.today.startedAt)} — ${panel.today.completedAt ? time(panel.today.completedAt) : ""}` } : null
    if (id === "leave") return balance?.state === "READY" && balance.remainingDays !== null ? { text: t("leave.days", { count: balance.remainingDays }) } : null
    if (id === "ask") return panel.requests.pending ? { text: t("tiles.pending", { count: panel.requests.pending }), tone: "amber" } : null
    if (id === "sign") return panel.documents.turn ? { text: t("tiles.waiting"), count: panel.documents.turn } : null
    if (id === "docs") return panel.documents.signed ? { text: t("tiles.documents", { count: panel.documents.signed }) } : null
    if (id === "certificates") return panel.certificates?.waiting ? { text: t("tiles.pending", { count: panel.certificates.waiting }), tone: "amber" } : panel.certificates?.ready ? { text: t("tiles.certificatesReady", { count: panel.certificates.ready }) } : null
    if (id === "me" && panel.fileRequest) return panel.fileRequest.state === "sent" ? { text: t("file.checking") } : { text: t("file.waiting", { count: panel.fileRequest.questions - panel.fileRequest.answered }), tone: "amber" }
    if (id === "me") return panel.file ? panel.file.missing ? { text: t("tiles.fileMissing", { count: panel.file.missing }), tone: "amber" } : { text: t("tiles.fileFull") } : null
    if (id === "tabel") return panel.month ? { text: t("tiles.tabelDays", { count: panel.month.workedDays }) } : null
    // The month whose slip is ready, never the sum: the panel is open on the screen in front of whoever is near.
    if (id === "pay") return panel.pay ? { text: formatDate(`${panel.pay}-01T12:00:00Z`, locale, { month: "long", timeZone: "UTC" }) } : null
    if (id === "colleagues") return panel.colleagues ? { text: t("tiles.people", { count: panel.colleagues }) } : null
    if (id === "approvals") return panel.lead?.pending ? { text: t("tiles.requests", { count: panel.lead.pending }), count: panel.lead.pending } : { text: t("tiles.noRequests") }
    if (id === "team") return panel.lead?.expected !== null && panel.lead?.expected !== undefined ? { text: `${panel.lead.arrived ?? 0} / ${panel.lead.expected}` } : null
    return null
  }

  const tile = (id: SectionId) => {
    const figure = more(id)
    return (
      <button key={id} type="button" className="mw-tile" aria-expanded={opened === id} onClick={() => open(id)} data-testid={`kabinet-tile-${id}`}>
        <span className="mw-ico"><Icon name={ICON[id]} /></span>
        <span className="mw-tile-text">
          <span className="mw-tile-name">{name(id)}</span>
          <span className="mw-tile-desc">{desc(id)}</span>
        </span>
        <span className="mw-tile-more">
          {figure?.count ? <span className="kb-count">{figure.count}</span> : <ChevronDown aria-hidden="true" />}
          {figure && <span data-tone={figure.tone}>{figure.text}</span>}
        </span>
      </button>
    )
  }

  const caret = blocks.findIndex((block) => opened && block.sections.includes(opened))
  const askFix = () => open("ask", { kind: "TIME_CORRECTION" })
  const sectionBody = (id: SectionId) => {
    if (id === "clock") return <ClockSection onAskFix={askFix} />
    if (id === "tabel") return <TabelSection onAskFix={askFix} />
    if (id === "leave") return <><LeaveSection panel={panel} onChanged={reload} startWriting={Boolean(hint?.write)} /><TeamLeaveCalendar /></>
    if (id === "pay") return <PaySection />
    if (id === "colleagues") return <ColleaguesSection />
    if (id === "approvals") return <ApprovalsSection onChanged={reload} />
    if (id === "team") return <TeamTodaySection />
    if (id === "news") return <NewsSection />
    if (id === "ask") return <AskSection key={hint?.kind ?? "ask"} panel={panel} onChanged={reload} startKind={hint?.kind ?? null} />
    if (id === "sign") return <SignSection onChanged={reload} />
    if (id === "docs") return <DocsSection />
    if (id === "certificates") return <CertificatesSection onChanged={reload} />
    if (id === "me") return <MeSection panel={panel} onFile={(topic) => setFilling({ topic })} />
    return panel.person.phone
      ? passwordChanged
        ? <p className="kb-ok" role="status">{t("account.passwordChanged")}</p>
        : <KabinetCodeFlow company={panel.company.slug} phone={panel.person.phone} lead={t("account.passwordLead", { phone: panel.person.phone })}
          onDone={() => { setPasswordChanged(true); reload() }} />
      : <p className="kb-note">{t("errors.MTM_LOGIN_CODE_NO_PHONE")}</p>
  }
  const about = (id: SectionId) => {
    if (id === "leave") return balance?.state === "READY" && balance.workYear && balance.remainingDays !== null
      ? t("leave.about", { days: balance.remainingDays, from: formatDate(`${balance.workYear.from}T12:00:00Z`, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }), to: formatDate(`${balance.workYear.to}T12:00:00Z`, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) })
      : t("leave.aboutUnknown")
    if (id === "clock") return t("clock.about")
    if (id === "ask") return t("ask.about")
    if (id === "sign") return t("sign.about")
    if (id === "docs") return t("docs.about")
    if (id === "certificates") return t("certificates.about")
    if (id === "me") return t("me.about")
    if (id === "tabel") return t("tabel.about")
    if (id === "pay") return t("pay.about")
    if (id === "colleagues") return t("colleagues.about")
    if (id === "approvals") return t("approvals.about")
    if (id === "team") return t("team.about")
    if (id === "news") return t("news.about")
    return t("account.passwordTitle")
  }
  const panelRow = opened && (
    <section ref={panelRef} className="mw-block mw-panel kb-panel" style={{ "--mw-caret": opened === "password" || opened === "news" ? "50%" : `${caret % 2 === 1 ? 75 : 25}%` } as CSSProperties} data-testid={`kabinet-section-${opened}`}>
      <span className="mw-caret" aria-hidden="true" />
      <div className="mw-about">
        <span className="mw-ico"><Icon name={ICON[opened]} size={40} /></span>
        <div className="mw-about-text"><h3>{name(opened)}</h3><p>{about(opened)}</p></div>
        <div className="mw-acts"><button type="button" className="mw-btn" onClick={() => open(null)}>{t("close")}</button></div>
      </div>
      {sectionBody(opened)}
    </section>
  )

  // Search: the sections by their name and line, Azerbaijani letters typed or not.
  const found = useMemo(() => {
    const words = foldText(query.trim())
    if (!words) return null
    const all: SectionId[] = [...blocks.flatMap((block) => block.sections), ...(panel.news ? ["news" as const] : []), "password"]
    return all.filter((id) => foldText(`${name(id)} ${desc(id)}`).includes(words))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, locale])

  const today = panel.today
  const dayTile = today.status === "NONE"
    ? { name: t("today.notStarted"), desc: t("today.markedInTime") }
    : today.status === "COMPLETED" && today.completedAt
      ? { name: t("today.done", { from: time(today.startedAt!), to: time(today.completedAt) }), desc: t("today.worked", { time: hoursText(today.workedSeconds) }) }
      : today.status === "PAUSED"
        ? { name: t("today.onBreak"), desc: t("today.onBreakDesc", { time: time(today.startedAt!) }) }
        : { name: t("today.atWork", { time: time(today.startedAt!) }), desc: today.workedSeconds >= 60 ? t("today.worked", { time: hoursText(today.workedSeconds) }) : t("today.markedInTime") }
  const leaveTile = balance?.state === "READY" && balance.remainingDays !== null
    ? { name: t("today.leaveLeft", { days: balance.remainingDays }), desc: balance.eligibleFrom
      ? t("today.leaveFrom", { date: formatDate(`${balance.eligibleFrom}T12:00:00Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" }) })
      : balance.workYear ? t("today.leaveYear", { date: formatDate(`${balance.workYear.to}T12:00:00Z`, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) }) : "" }
    : { name: t("today.leaveUnknown"), desc: t("today.leaveUnknownDesc") }
  const dateLine = formatDate(now, locale, { day: "numeric", month: "long", weekday: "long", timeZone: tz })

  const signOut = async () => {
    try { await kabinetCall("/session", { method: "DELETE" }) } catch { /* the cookie goes with the session anyway */ }
    onSignedOut()
  }
  const switchLanguage = async (language: (typeof LANGUAGES)[number]) => {
    try { await kabinetCall("/language", { method: "PUT", body: { language } }) } catch { /* the page still changes */ }
    document.cookie = `NEXT_LOCALE=${language};path=/;max-age=${365 * 24 * 60 * 60}`
    window.location.assign(`${window.location.pathname}?lang=${language}`)
  }

  const file = panel.fileRequest && panel.fileRequest.state !== "sent" ? panel.fileRequest : null
  const fileText = !file ? "" : file.state === "returned" ? t("file.hotReturnedText") : file.dueOn ? t("file.hotAskedUntil", { answered: file.answered, total: file.questions, date: dayText(file.dueOn, locale) }) : t("file.hotAskedText", { answered: file.answered, total: file.questions })
  if (filling) return (
    <div className="mw-screen kb-screen" data-testid="kabinet-filling"><div className="mw-layer">
      <header className="mw-bar"><span className="mw-bar-title"><LayoutGrid aria-hidden="true" />{t("file.title")}</span><button type="button" className="mw-bar-close" onClick={() => setFilling(null)}>{t("close")}</button></header>
      <div className="mw-page kb-file-page"><FileView topic={filling.topic} name={firstName} onChanged={reload} onClose={() => { setFilling(null); reload() }} /></div>
    </div></div>
  )

  return (
    <div className="mw-screen kb-screen" data-testid="kabinet-panel">
      <div className="mw-layer">
        <header className="mw-bar">
          <span className="mw-bar-title"><LayoutGrid aria-hidden="true" />{t("pageTitle")} <small className="kb-bar-company">· {panel.company.name}</small></span>
          <span className="kb-bar-right">
            <span className="kb-bar-date">{dateLine} · {formatTime(now, locale, { hour: "2-digit", minute: "2-digit", timeZone: tz })}</span>
            <span className="kb-user"><i>{initials(panel.person.name)}</i><span>{panel.person.name}</span></span>
            <button type="button" className="mw-bar-close" onClick={() => void signOut()} data-testid="kabinet-sign-out"><LogOut aria-hidden="true" />{t("bar.signOut")}</button>
          </span>
        </header>
        <div className="mw-page">
          <section className="mw-block mw-hero">
            <div>
              <p className="mw-hello">{t("hello", { name: firstName })}</p>
              <p className="mw-hint">{t("hint")}</p>
            </div>
            <div>
              <div className="mw-search">
                <Search aria-hidden="true" />
                <input type="search" aria-label={t("searchLabel")} placeholder={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} data-testid="kabinet-search" />
                {query && <button type="button" className="mw-search-clear" onClick={() => setQuery("")}>{t("searchClear")}</button>}
              </div>
              {recent.length > 0 && <div className="mw-recent">
                <span className="mw-recent-label">{t("recent")}</span>
                {recent.map((id) => <button key={id} type="button" className="mw-chip" onClick={() => open(id, {})}><Icon name={ICON[id]} size={22} />{name(id)}</button>)}
              </div>}
            </div>
          </section>

          {found ? (
            <section className="mw-block mw-results" aria-live="polite" data-testid="kabinet-results">
              {found.length ? <ul className="mw-sec-list">{found.map((id) => (
                <li key={id} className="mw-sec-row"><button type="button" className="mw-sec kb-sec" onClick={() => open(id, {})}>
                  <span className="mw-sec-icon"><Icon name={ICON[id]} size={24} /></span>
                  <span className="mw-sec-text"><b>{name(id)}</b><small>{desc(id)}</small></span>
                </button></li>
              ))}</ul> : <p className="mw-empty">{t("nothingFound")}</p>}
            </section>
          ) : <>
            <section className="mw-block kb-today" data-testid="kabinet-today">
              <div className="mw-cat-head"><h3>{t("today.title")}</h3><span>{dateLine}</span></div>
              <div className="mw-tiles">
                {file && <button type="button" className="mw-tile kb-today-wide" data-hot onClick={() => setFilling({ topic: null })} data-testid="kabinet-today-file">
                  <span className="mw-ico"><Icon name="me" /></span>
                  <span className="mw-tile-text"><span className="mw-tile-name">{file.state === "returned" ? t("file.hotReturned", { count: file.questions }) : t(file.origin === "self" ? "file.hotSelf" : "file.hotAsked")}</span><span className="mw-tile-desc">{fileText}</span></span>
                  <span className="kb-go">{t(file.answered ? "file.continue" : "file.answer")}<ArrowRight aria-hidden="true" /></span>
                </button>}
                <button type="button" className="mw-tile" onClick={() => open("clock", {})} data-testid="kabinet-today-day">
                  <span className="mw-ico"><Icon name="clock" /></span>
                  <span className="mw-tile-text"><span className="mw-tile-name">{dayTile.name}</span><span className="mw-tile-desc">{dayTile.desc}</span></span>
                </button>
                <button type="button" className="mw-tile" data-hot={panel.documents.turn > 0 || undefined} onClick={() => open("sign", {})} data-testid="kabinet-today-sign">
                  <span className="mw-ico"><Icon name="sign" /></span>
                  <span className="mw-tile-text">
                    <span className="mw-tile-name">{panel.documents.turn ? t("today.toSign", { count: panel.documents.turn }) : t("today.nothingToSign")}</span>
                    <span className="mw-tile-desc">{panel.documents.first?.title ?? t("today.nothingToSignDesc")}</span>
                  </span>
                  {panel.documents.turn > 0 && <span className="kb-go">{t("today.signNow")}<ArrowRight aria-hidden="true" /></span>}
                </button>
                <button type="button" className="mw-tile" onClick={() => open("leave", { write: true })} data-testid="kabinet-today-leave">
                  <span className="mw-ico"><Icon name="leave" /></span>
                  <span className="mw-tile-text"><span className="mw-tile-name">{leaveTile.name}</span><span className="mw-tile-desc">{leaveTile.desc}</span></span>
                  <span className="mw-tile-more"><ArrowRight aria-hidden="true" />{t("today.writeApplication")}</span>
                </button>
              </div>
            </section>

            <div className="mw-grid">
              {blocks.map((block, index) => <Fragment key={block.id}>
                <section className="mw-block mw-cat" data-testid={`kabinet-block-${block.id}`}>
                  <div className="mw-cat-head"><h3>{t(`blocks.${block.id}`)}</h3><span>{t("sections", { count: block.sections.length })}</span></div>
                  <div className="mw-tiles">{block.sections.map((id) => tile(id))}</div>
                </section>
                {/* The opened section goes under its own pair of blocks, as on the wall of modules. */}
                {opened && opened !== "password" && opened !== "news" && caret >= 0 && Math.floor(caret / 2) === Math.floor(index / 2) && (index % 2 === 1 || index === blocks.length - 1) && panelRow}
              </Fragment>)}
            </div>
            <KabinetNewsBlock news={panel.news} onOpen={() => open("news", {})} />
            {opened === "news" && panelRow}
          </>}
          {found && opened && opened !== "password" && panelRow}

          <section className="mw-block mw-settings" data-testid="kabinet-account">
            <div className="mw-settings-lead"><span className="mw-ico"><Icon name="account" size={30} /></span><h3>{t("account.title")}</h3></div>
            <div className="mw-links">
              <label className="mw-link kb-lang">
                <span>{t("account.language", { name: t(`languages.${(LANGUAGES as readonly string[]).includes(locale) ? locale : "az"}`) })}</span>
                <select aria-label={t("languageLabel")} value={(LANGUAGES as readonly string[]).includes(locale) ? locale : "az"} onChange={(event) => void switchLanguage(event.target.value as (typeof LANGUAGES)[number])}>
                  {LANGUAGES.map((language) => <option key={language} value={language}>{t(`languages.${language}`)}</option>)}
                </select>
              </label>
              <button type="button" className="mw-link" aria-expanded={opened === "password"} onClick={() => { setPasswordChanged(false); open("password") }} data-testid="kabinet-change-password">{t("account.changePassword")}</button>
              <a className="mw-link" href="/time" target="_blank" rel="noopener noreferrer">{t("account.timeApp")}</a>
              <button type="button" className="mw-link" onClick={() => void signOut()}>{t("account.signOut")}</button>
            </div>
          </section>
          {opened === "password" && panelRow}
        </div>
      </div>
    </div>
  )
}
