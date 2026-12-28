"use client"

/**
 * Personnel → «Vakansiyalar» (docs/mockups/personnel-hiring, owner 2026-12-28 — «Давай, строй подбор»): who waits today and
 * every open vacancy with how far its people have come. The address says what is open — `?vacancy=` its board, `?candidate=` a
 * person (a notice opens it), `?new=1` and `?edit=` the five questions — so «Back» goes back and a link can be sent.
 * Rules: src/lib/mtm/hiring.ts.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { Notice } from "@/components/mtm/attendance-document-parts"
import { VacancyBoardView } from "@/components/mtm/attendance-hiring-board"
import { CandidateView } from "@/components/mtm/attendance-hiring-candidate"
import { VacancyForm } from "@/components/mtm/attendance-hiring-vacancy"
import { HIRING_API, HiringPicture, HiringTile, STAGE_PICTURE, useHiringTime, type HiringPictureName } from "@/components/mtm/hiring-parts"
import { HIRING_STAGES, vacancyPicture, type WaitingKind } from "@/lib/mtm/hiring"
import type { HiringPage, VacancyRow } from "@/lib/mtm/hiring-store"

export type HiringPlace = Partial<Record<"vacancy" | "candidate" | "new" | "edit" | "add" | "ask", string>>

export function MtmAttendanceHiringPage() {
  const t = useTranslations("personnelHiring"), params = useSearchParams(), pathname = usePathname()
  const go = useCallback((place: HiringPlace) => {
    const query = new URLSearchParams(Object.entries(place) as Array<[string, string]>).toString()
    window.history.pushState(null, "", query ? `${pathname}?${query}` : pathname)
    window.scrollTo?.({ top: 0 })
  }, [pathname])
  const candidate = params.get("candidate"), vacancy = params.get("vacancy"), edit = params.get("edit"), ask = params.get("ask")
  const back = (text: string, place: HiringPlace) => <button type="button" className="inline-flex min-h-11 items-center gap-1.5 text-[15px] font-semibold text-muted-foreground hover:text-foreground" data-testid="hiring-back" onClick={() => go(place)}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{text}</button>

  return <div className="@container space-y-4" data-testid="hiring-page">
    {candidate ? <CandidateView key={candidate} id={candidate} ask={ask} go={go} back={back} />
      : edit || params.get("new") ? <>{back(edit ? t("toVacancy") : t("pageTitle"), edit ? { vacancy: edit } : {})}<VacancyForm key={edit ?? "new"} id={edit} onDone={(id) => go({ vacancy: id })} /></>
      : vacancy ? <>{back(t("pageTitle"), {})}<VacancyBoardView key={vacancy} id={vacancy} adding={params.get("add") === "1"} go={go} /></>
      : <HiringHome go={go} />}
  </div>
}

const WAITING_PICTURE: Record<WaitingKind, HiringPictureName> = { agreed: "ok", meeting: "talk", call: "call", answer: "offer" }
function HiringHome({ go }: { go: (place: HiringPlace) => void }) {
  const t = useTranslations("personnelHiring")
  const [page, setPage] = useState<HiringPage | null>(null), [failed, setFailed] = useState<string | null>(null), [older, setOlder] = useState(false)
  const load = useCallback(async () => {
    const answer = await askJson(HIRING_API)
    if (answer.ok) { setPage(answer.data as HiringPage); setFailed(null) } else setFailed(answer.body?.code === "MTM_ATTENDANCE_HIRING_OFF" ? "off" : "failed")
  }, [])
  useEffect(() => { void load() }, [load])
  const time = useHiringTime(page?.timezone ?? "Asia/Baku", page?.today ?? "2027-01-01")
  const tiles = useMemo(() => (page?.waiting ?? []).map(({ kind, count, first }) => {
    const who = `${first.name}, ${first.vacancy}`
    return { kind, id: first.id, title: kind === "meeting" && count === 1 && first.meetAt ? t(first.todo === "met" ? "waiting.met" : "waiting.meetingAt", { when: time.at(first.meetAt) }) : t(`waiting.${kind}`, { count }), text: count > 1 ? t("waiting.first", { who }) : who }
  }), [page, t, time])

  if (failed === "off") return <><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("pageTitle")}</h1><Notice tone="warn" testId="hiring-off">{t("off")}</Notice></>
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("pageTitle")}</h1>
      {page?.manages && page.vacancies.length ? <Button type="button" className="min-h-12 rounded-full px-6 text-[15px]" data-testid="hiring-new" onClick={() => go({ new: "1" })}>{t("newVacancy")}</Button> : null}</div>
    {failed ? <Notice tone="error" testId="hiring-failed">{t("loadFailed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice> : !page ? <p role="status" className="text-muted-foreground">{t("loading")}</p> : <>
      {!page.vacancies.length ? <section className="flex flex-wrap items-center gap-5 rounded-3xl border bg-card p-6 sm:p-8" data-testid="hiring-empty"><HiringPicture name="hire" className="h-20 w-20" />
        <div className="min-w-0 flex-[1_1_18rem]"><h2 className="text-xl font-bold">{t(page.manages ? "emptyTitle" : "emptyLead")}</h2><p className="mt-1.5 max-w-prose text-muted-foreground">{t(page.manages ? "emptyHow" : "emptyLeadHow")}</p>
          {page.manages ? <Button type="button" className="mt-4 min-h-12 rounded-full px-6 text-[15px]" data-testid="hiring-new" onClick={() => go({ new: "1" })}>{t("newVacancy")}</Button> : null}</div></section>
        : <section className="rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-today"><h2 className="text-xl font-bold">{t("todayTitle")}</h2>
          {tiles.length ? <div className="mt-4 grid gap-2.5 @[40rem]:grid-cols-2 @[72rem]:grid-cols-4">{tiles.map((one) => <HiringTile key={one.kind} picture={WAITING_PICTURE[one.kind]} title={one.title} text={one.text} loud={one.kind !== "answer"} testId={`hiring-waiting-${one.kind}`} onClick={() => go({ candidate: one.id })} />)}</div>
            : <p className="mt-2 text-muted-foreground" data-testid="hiring-nobody">{t("allAnswered")}</p>}</section>}
      {page.vacancies.length ? <div className="grid gap-4 @[44rem]:grid-cols-2 @[72rem]:grid-cols-3">{page.vacancies.map((one) => <VacancyCard key={one.id} vacancy={one} onOpen={() => go({ vacancy: one.id })} />)}</div> : null}
      {page.closed.length ? <section className="rounded-3xl border bg-card p-4 sm:p-6" data-testid="hiring-closed"><button type="button" className="flex min-h-11 w-full items-center gap-3 text-left font-bold" aria-expanded={older} onClick={() => setOlder(!older)}><HiringPicture name="archive" className="h-10 w-10" />{t("closedTitle", { count: page.closed.length })}</button>
        {older ? <ul className="m-0 mt-3 list-none divide-y p-0">{page.closed.map((one) => <li key={one.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5"><span className="min-w-0"><span className="block break-words font-semibold">{one.title}</span><span className="text-sm text-muted-foreground">{t("closedRow", { days: one.days, count: one.total })}</span></span>
          <Button type="button" variant="outline" className="min-h-10 rounded-full" data-testid="hiring-closed-open" onClick={() => go({ vacancy: one.id })}>{t("open")}</Button></li>)}</ul> : null}</section> : null}
    </>}
  </div>
}

function VacancyCard({ vacancy, onOpen }: { vacancy: VacancyRow; onOpen: () => void }) {
  const t = useTranslations("personnelHiring"), some = HIRING_STAGES.filter((stage) => vacancy.stages[stage])
  return <button type="button" className="grid content-start gap-3.5 rounded-3xl border bg-card p-4 text-left outline-none transition-colors hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring sm:p-5" data-testid="hiring-vacancy" onClick={onOpen}>
    <span className="flex items-center gap-3.5"><HiringPicture name={vacancyPicture(vacancy.title)} className="h-14 w-14" /><span className="min-w-0"><span className="block break-words text-lg font-extrabold leading-tight">{vacancy.title}</span>
      <span className="mt-1 block text-sm text-muted-foreground">{vacancy.left ? t("looking", { count: vacancy.left, days: vacancy.days }) : t("foundAll")}</span></span></span>
    <span className="flex flex-wrap gap-1.5">{some.length ? some.map((stage) => <span key={stage} className="flex items-center gap-1.5 rounded-xl bg-muted/70 py-1 pl-1 pr-2.5 text-sm font-semibold" data-testid={`hiring-vacancy-${stage}`}><HiringPicture name={STAGE_PICTURE[stage]} className="h-7 w-7 rounded-lg shadow-none" />{t(`stages.${stage}`)} <b className="text-base">{vacancy.stages[stage]}</b></span>)
      : <span className="flex items-center gap-1.5 rounded-xl bg-muted/70 py-1 pl-1 pr-2.5 text-sm font-semibold"><HiringPicture name="ad" className="h-7 w-7 rounded-lg shadow-none" />{t("noCandidates")}</span>}</span>
    {vacancy.lead ? <span className="text-sm text-muted-foreground">{t("ledBy", { name: vacancy.lead.name })}</span> : null}
  </button>
}
