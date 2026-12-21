"use client"

/**
 * «Elanlar və ad günləri» on the kabinet panel (step 6 of the mock «Панель, карточка сотрудника, SİMA»): HR's
 * announcements on the left, the colleagues whose birthday comes in the next two weeks on the right — the day and
 * the month only. The block shows the first few; «Bütün elanlar» opens every announcement with its text, and there
 * the person can hide their own birthday from colleagues.
 */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Pin } from "lucide-react"
import { formatDate } from "@/lib/format-date"
import type { AnnouncementRow, CompanyNews } from "@/lib/mtm/announcements-store"
import type { UpcomingBirthday } from "@/lib/mtm/announcements"
import { initials, kabinetCall, type KabinetPanel } from "@/components/kabinet/kabinet-api"
import { useLoad, Waiting } from "@/components/kabinet/kabinet-sections"
import { useRefusal } from "@/components/kabinet/use-refusal"

function useWords() {
  const t = useTranslations("kabinet"), locale = useLocale()
  const day = (date: string) => formatDate(`${date}T12:00:00Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" })
  const birthdayLine = (person: UpcomingBirthday) => person.inDays === 0 ? t("news.birthdayToday") : person.inDays === 1 ? t("news.birthdayTomorrow") : t("news.birthdayOn", { date: day(person.date) })
  const announcementLine = (row: AnnouncementRow) => [
    row.pinned ? t("news.pinned") : formatDate(row.publishedAt, locale, { day: "numeric", month: "long" }),
    row.department ? row.department.name : null,
    row.author,
  ].filter(Boolean).join(" · ")
  return { t, day, birthdayLine, announcementLine }
}

/** The block on the panel: nothing is drawn when there is nothing to say. */
export function KabinetNewsBlock({ news, onOpen }: { news: KabinetPanel["news"]; onOpen: () => void }) {
  const { t, birthdayLine, announcementLine } = useWords()
  if (!news || (news.announcements.length === 0 && news.birthdays.length === 0)) return null
  return (
    <section className="mw-block kb-news" data-testid="kabinet-news">
      <div className="mw-cat-head">
        <h3>{news.birthdaysShown ? t("news.title") : t("news.titleNoBirthdays")}</h3>
        <button type="button" className="kb-link" onClick={onOpen} data-testid="kabinet-news-all">{t("news.all", { count: news.total })}</button>
      </div>
      <div className="kb-news-two">
        <ul className="mw-sec-list" aria-label={t("news.announcements")}>
          {news.announcements.length === 0 ? <li className="kb-empty">{t("news.noAnnouncements")}</li>
            : news.announcements.map((row) => (
              <li key={row.id}><button type="button" className="mw-sec kb-sec" onClick={onOpen}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <span className="mw-sec-icon">{row.pinned ? <Pin aria-hidden="true" /> : <img src="/icons/kabinet/news.svg" alt="" width={22} height={22} />}</span>
                <span className="mw-sec-text"><b>{row.title}</b><small>{announcementLine(row)}</small></span>
              </button></li>
            ))}
        </ul>
        {news.birthdaysShown && <ul className="mw-sec-list" aria-label={t("news.birthdays")} data-testid="kabinet-birthdays">
          {news.birthdays.length === 0 ? <li className="kb-empty">{t("news.noBirthdays")}</li>
            : news.birthdays.slice(0, 4).map((person) => (
              <li key={person.agentId}><span className="mw-sec kb-sec" data-today={person.inDays === 0 || undefined}>
                <span className="mw-sec-icon kb-initials">{initials(person.name)}</span>
                <span className="mw-sec-text"><b>{person.me ? t("news.you", { name: person.name }) : person.name}</b><small>{birthdayLine(person)}</small></span>
              </span></li>
            ))}
        </ul>}
      </div>
    </section>
  )
}

/** «Bütün elanlar»: every announcement with its text, every coming birthday, and the person's own switch. */
export function NewsSection() {
  const { t, birthdayLine, announcementLine, day } = useWords()
  const refusal = useRefusal()
  const [version, setVersion] = useState(0)
  const [load] = useLoad<CompanyNews>("/announcements", version)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const setHidden = async (hidden: boolean) => {
    setBusy(true); setProblem(null)
    try { await kabinetCall("/birthday", { method: "POST", body: { hidden } }); setVersion((value) => value + 1) } catch (error) { setProblem(refusal(error)) } finally { setBusy(false) }
  }
  return (
    <Waiting load={load}>{(news) => <>
      {news.announcements.length === 0 ? <p className="kb-empty">{t("news.noAnnouncements")}</p>
        : <ul className="kb-list kb-announcements" data-testid="kabinet-announcements">{news.announcements.map((row) => (
          <li key={row.id} className="kb-row kb-announcement" data-pinned={row.pinned || undefined}>
            <div className="kb-row-main">
              <b>{row.pinned && <Pin aria-hidden="true" className="kb-pin" />}{row.title}</b>
              <small>{announcementLine(row)}{row.showUntil ? ` · ${t("news.until", { date: day(row.showUntil) })}` : ""}</small>
              {row.body && <p className="kb-announcement-body">{row.body}</p>}
            </div>
          </li>
        ))}</ul>}
      {news.birthdaysShown && <>
        <h4 className="kb-subhead">{t("news.birthdays")}</h4>
        {news.birthdays.length === 0 ? <p className="kb-empty">{t("news.noBirthdays")}</p>
          : <ul className="kb-list">{news.birthdays.map((person) => (
            <li key={person.agentId} className="kb-row" data-today={person.inDays === 0 || undefined}>
              <span className="kb-avatar">{initials(person.name)}</span>
              <div className="kb-row-main"><b>{person.name}</b><small>{[person.position, person.department].filter(Boolean).join(" · ")}</small></div>
              <div className="kb-row-side"><span>{birthdayLine(person)}</span></div>
            </li>
          ))}</ul>}
        {news.myBirthday.known && <div className="kb-row kb-own-birthday" data-testid="kabinet-own-birthday">
          <div className="kb-row-main"><small>{news.myBirthday.hidden ? t("news.ownHidden") : t("news.ownShown")}</small></div>
          <div className="kb-row-side">
            <button type="button" className="mw-btn" disabled={busy} onClick={() => void setHidden(!news.myBirthday.hidden)} data-testid="kabinet-own-birthday-toggle">
              {news.myBirthday.hidden ? t("news.showMine") : t("news.hideMine")}
            </button>
          </div>
        </div>}
      </>}
      {problem && <p className="kb-error" role="alert">{problem}</p>}
    </>}</Waiting>
  )
}
