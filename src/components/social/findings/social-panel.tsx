"use client"

/**
 * «Panel» (owner 2026-12-25, mock-up docs/mockups/social-monitoring, «Давай»): the one thing that waits for a decision,
 * what people think, where they write — and where nobody is looking now, said aloud. Every figure opens its findings.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Clock, ExternalLink, Loader2, Plus, Radar } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { Chip, Pill, useMoments } from "@/components/person-card/kit"
import { Button } from "@/components/ui/button"
import { FINDING_TONES, type FindingTone } from "@/lib/social/findings/model"
import type { PanelPage } from "@/lib/social/findings/panel-store"
import { RAW_LOCATION_CHANGE_EVENT } from "@/lib/nav-items"
import { cn } from "@/lib/utils"
import { Marked } from "./finding-card"
import { PlaceSign, usePlaceName } from "./place"

type Panel = PanelPage & { write: boolean }
type Place = Panel["places"][number]

const FILL: Record<FindingTone, string> = { bad: "bg-red-500", neu: "bg-stone-300 dark:bg-stone-500", good: "bg-emerald-500" }
const PRESS = "transition-colors hover:border-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const CARD = "flex min-w-0 flex-col gap-4 rounded-2xl border bg-card p-4 sm:p-5"

function ToneBar({ tones, label }: { tones: Record<FindingTone, number>; label: string }) {
  return <span role="img" aria-label={label} className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted">{FINDING_TONES.map((tone) => tones[tone] > 0 && <span key={tone} className={FILL[tone]} style={{ flex: tones[tone] }} />)}</span>
}

/** `search` — the address of the page after «?», as it stands now. */
export function SocialPanel({ search }: { search: string }) {
  const t = useTranslations("socialPanel")
  const words = useTranslations("socialFindings")
  const placeName = usePlaceName()
  const { moment, day: dayWords } = useMoments()
  const params = new URLSearchParams(search)
  const brand = params.get("subjectId")
  const days = params.get("days") === "30" ? 30 : 7
  const [data, setData] = useState<Panel | null>(null)
  const [failed, setFailed] = useState(false)
  const [reading, setReading] = useState(false)
  const reads = useRef(0)

  const reload = useCallback(async () => {
    const mine = ++reads.current
    setReading(true)
    try {
      const response = await fetch(`/api/v1/social/panel?${new URLSearchParams({ days: String(days), ...(brand ? { brand } : {}) })}`)
      const body = await response.json()
      if (mine !== reads.current) return
      if (!response.ok || !body.data) throw new Error(String(response.status))
      setData(body.data); setFailed(false)
    } catch { if (mine === reads.current) setFailed(true) } finally { if (mine === reads.current) setReading(false) }
  }, [brand, days])
  useEffect(() => { void reload() }, [reload])

  const choose = (next: { brand?: string | null; days?: number }) => {
    const chosen = { brand, days, ...next }
    window.history.replaceState(null, "", `${window.location.pathname}?${new URLSearchParams({ scope: "all", view: "overview", ...(chosen.brand ? { subjectId: chosen.brand } : {}), ...(chosen.days === 30 ? { days: "30" } : {}) })}`)
    window.dispatchEvent(new Event(RAW_LOCATION_CHANGE_EVENT))
  }
  const findings = (choice: Record<string, string>) => `/social-monitoring?${new URLSearchParams({ scope: "all", view: "mentions", ...(brand ? { subjectId: brand } : {}), ...choice })}`
  const ofPeriod = { shelf: "any", days: String(days) }

  if (!data) {
    return failed
      ? <section role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-5"><span className="min-w-0 flex-1 text-[15px]">{t("notRead")}</span><Button variant="outline" onClick={() => void reload()}>{words("again")}</Button></section>
      : <div role="status" aria-label={words("reading")} className="grid gap-4"><span className="h-16 animate-pulse rounded-2xl bg-muted" /><span className="h-56 animate-pulse rounded-2xl bg-muted" /><span className="h-40 animate-pulse rounded-2xl bg-muted" /></div>
  }

  if (!data.brands.length) {
    return (
      <section data-testid="panel-empty" className="flex flex-col items-center gap-4 rounded-2xl border bg-card px-5 py-14 text-center">
        <span aria-hidden className="grid h-16 w-16 place-items-center rounded-2xl bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300"><Radar className="h-8 w-8" /></span>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("empty.title")}</h1>
        <p className="max-w-[60ch] text-base leading-relaxed text-muted-foreground">{t("empty.about")}</p>
        {data.write ? <Button asChild className="h-12 text-base"><Link href="/social-monitoring?view=monitors"><Plus aria-hidden />{t("empty.add")}</Link></Button> : <p className="text-[15px]">{t("empty.askAdmin")}</p>}
      </section>
    )
  }

  const searched = data.places.filter((place) => place.state === "ok" || place.state === "part")
  const silent = data.places.filter((place) => ["paused", "fail", "none"].includes(place.state))
  const partly = data.places.filter((place) => place.state === "part")
  const beginning = !data.any && data.places.some((place) => place.state === "wait")
  const total = data.tones.bad + data.tones.neu + data.tones.good
  const said = (tones: Record<FindingTone, number>) => FINDING_TONES.map((tone) => `${words(`tones.${tone}`)}: ${tones[tone]}`).join(", ")
  const highest = Math.max(1, ...data.days.map((one) => one.total))
  const first = data.first
  const difference = data.before === null ? 0 : data.tones.bad - data.before

  let step: ReactNode
  if (first) {
    step = (
      <section data-testid="panel-step" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-orange-300 bg-orange-50 p-5 dark:border-orange-500/40 dark:bg-orange-500/10">
        <p className="text-sm font-semibold text-orange-900 dark:text-orange-200">{t("step.now")}</p>
        <h2 className="text-xl font-bold leading-tight [overflow-wrap:anywhere] sm:text-2xl">{first.kind === "news" || !first.author ? t("step.news", { place: first.author ?? placeName(first.place) }) : t("step.person", { name: first.author })}</h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"><PlaceSign place={first.place} className="h-7 w-7 rounded-lg" /><b className="font-semibold">{placeName(first.place)}</b><span>{moment(first.at)}</span>{first.views !== null && <span>{words("views", { n: first.views, shown: first.views.toLocaleString("ru") })}</span>}<span>{first.brands.map((id) => data.brands.find((one) => one.id === id)?.name).filter(Boolean).join(", ")}</span></p>
        <p className="line-clamp-4 max-w-[64ch] text-base leading-relaxed [overflow-wrap:anywhere]"><Marked text={first.title ?? first.text} words={first.words} /></p>
        <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
          <Button asChild className="h-auto min-h-12 max-w-full whitespace-normal py-2.5 text-base"><Link data-testid="panel-step-go" href={findings({ tone: "bad", one: "1" })}>{data.waiting > 1 ? t("step.oneByOne", { n: data.waiting }) : t("step.look")}</Link></Button>
          {first.url && <a href={first.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1.5 text-[15px] font-semibold underline underline-offset-4"><ExternalLink aria-hidden className="h-4 w-4" />{words(first.kind === "news" ? "openNews" : "openPost")}</a>}
        </div>
      </section>
    )
  } else {
    const what = beginning ? "beginning" : searched.length ? "calm" : "nowhere"
    step = (
      <section data-testid="panel-step" className={cn("flex min-w-0 flex-col gap-3 rounded-2xl border p-5", what === "nowhere" ? "bg-card" : "border-emerald-300 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-500/10")}>
        <h2 className="text-xl font-bold leading-tight sm:text-2xl">{t(`step.${what}`)}</h2>
        <p className="max-w-[60ch] text-base leading-relaxed">{t(`step.${what}About`)}</p>
        {data.any && <Button asChild variant="outline" className="mt-auto h-11 w-fit text-[15px]"><Link href={findings({})}>{words("allFindings")}</Link></Button>}
      </section>
    )
  }

  const tile = (place: Place) => {
    const name = placeName(place.place)
    const on = place.state === "ok" || place.state === "part"
    // An extra place is on the list only because something was found there.
    const extra = place.state === "none" && place.total > 0
    const inside = (
      <>
        <span className="flex items-center gap-2.5"><PlaceSign place={place.place} className={cn("h-9 w-9", !on && !extra && "opacity-50 grayscale")} /><b className="min-w-0 text-[15px] font-semibold leading-tight">{name}</b></span>
        {(on || place.total > 0) && <><span className="text-3xl font-bold leading-none">{place.total}</span><ToneBar tones={place} label={said(place)} /><span className={cn("text-sm", place.bad ? "font-semibold text-red-800 dark:text-red-300" : "text-muted-foreground")}>{place.bad ? t("unhappy", { n: place.bad }) : place.total ? t("noUnhappy") : t("noNew")}</span></>}
        {!extra && <span className="mt-auto text-[13px] leading-snug text-muted-foreground">{t(`state.${place.state}`)}{place.at ? ` ${t("last", { when: moment(place.at) })}` : ""}</span>}
      </>
    )
    const look = "flex min-w-0 flex-col gap-3 rounded-2xl border p-4"
    return place.total > 0
      ? <Link key={place.place} data-testid={`place-${place.place}`} data-state={place.state} href={findings({ ...ofPeriod, platform: place.place })} className={cn(look, "bg-card", PRESS)}>{inside}</Link>
      : <div key={place.place} data-testid={`place-${place.place}`} data-state={place.state} className={cn(look, on ? "bg-card" : "border-dashed bg-muted/40")}>{inside}</div>
  }

  return (
    <div data-testid="social-panel" aria-busy={reading} className="@container flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("title")}</h1><HelpButton slug="social-monitoring" variant="label" />
        {reading && <Loader2 aria-label={words("reading")} className="h-5 w-5 animate-spin text-muted-foreground" />}
        <div role="group" aria-label={t("period")} className="flex gap-2 sm:ml-auto">{[7, 30].map((n) => <Chip key={n} testId={`period-${n}`} pressed={days === n} onClick={() => choose({ days: n })}>{words("lastDays", { n })}</Chip>)}</div>
      </header>
      {data.brands.length > 1 && <div role="group" aria-label={words("brand")} className="flex flex-wrap gap-2">{[{ id: null, name: words("allBrands") }, ...data.brands].map((one) => <Chip key={one.id ?? "all"} pressed={brand === one.id} onClick={() => choose({ brand: one.id })}>{one.name}</Chip>)}</div>}
      {failed && <p role="alert" className="rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-[15px] dark:border-red-500/40 dark:bg-red-500/10">{t("notRefreshed")}</p>}
      {(silent.length > 0 || partly.length > 0) && (
        <section data-testid="panel-silent" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
          <Clock aria-hidden className="h-5 w-5 shrink-0" />
          <div className="min-w-0 flex-1 basis-72 text-[15px] leading-relaxed">
            {silent.length > 0 && <><b className="block font-semibold">{t("silent", { places: silent.map((place) => placeName(place.place)).join(", ") })}</b><span className="block">{t("silentAbout")}</span></>}
            {partly.map((place) => <span key={place.place} className="block">{t("partly", { place: placeName(place.place), brands: place.missing.join(", ") })}</span>)}
          </div>
          {data.write && <Button asChild variant="outline" className="h-11 text-[15px]"><Link href="/social-monitoring?scope=all&view=sources">{t("seeSources")}</Link></Button>}
        </section>
      )}
      {data.capped && <p className="text-sm text-muted-foreground">{words("capped")}</p>}
      <div className="grid gap-4 @[900px]:grid-cols-[1.6fr_1fr]">
        {step}
        <section className={CARD}>
          <h2 className="text-lg font-bold">{t("think")}</h2>
          <ToneBar tones={data.tones} label={said(data.tones)} />
          <div className="flex flex-col">{FINDING_TONES.map((tone) => (
            <Link key={tone} data-testid={`tone-${tone}`} href={findings({ ...ofPeriod, tone })} className="flex min-h-11 items-center gap-3 rounded-xl px-2 text-[15px] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span aria-hidden className={cn("h-3 w-3 rounded-full", FILL[tone])} />{words(`tones.${tone}`)}<b className="ml-auto text-lg font-bold">{data.tones[tone]}</b></Link>
          ))}</div>
          {data.before !== null && <p data-testid="panel-before" className="text-sm text-muted-foreground">{difference === 0 ? t("same") : t(difference > 0 ? "more" : "fewer", { n: Math.abs(difference) })}</p>}
        </section>
      </div>
      <section className="flex min-w-0 flex-col gap-3">
        <h2 className="text-lg font-bold">{t("where")}</h2>
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr))]">{data.places.map(tile)}</div>
      </section>
      {total > 0 && (
        <div className="grid gap-4 @[900px]:grid-cols-[1.6fr_1fr]">
          <section className={CARD}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><h2 className="text-lg font-bold">{t("byDay")}</h2><p className="flex gap-4 text-sm text-muted-foreground sm:ml-auto"><span className="inline-flex items-center gap-1.5"><span aria-hidden className={cn("h-2.5 w-2.5 rounded-full", FILL.bad)} />{t("legendBad")}</span><span className="inline-flex items-center gap-1.5"><span aria-hidden className={cn("h-2.5 w-2.5 rounded-full", FILL.neu)} />{t("legendRest")}</span></p></div>
            <div className="flex h-44 items-stretch gap-1">{data.days.map((one, index) => {
              const label = t("dayLabel", { day: dayWords(`${one.day}T12:00:00`), n: one.total, bad: one.bad })
              const inside = <><span aria-hidden className="flex w-full max-w-10 flex-1 flex-col justify-end gap-0.5"><span className={cn("rounded-t", FILL.neu)} style={{ height: `${(one.total - one.bad) / highest * 100}%` }} /><span className={cn("rounded-b", FILL.bad)} style={{ height: `${one.bad / highest * 100}%` }} /></span><span aria-hidden className={cn("text-xs text-muted-foreground", days === 30 && index % 5 !== 4 && "invisible")}>{Number(one.day.slice(8))}</span></>
              const look = "flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-lg px-px pt-1"
              return one.total ? <Link key={one.day} data-testid="panel-day" title={label} aria-label={label} href={findings({ shelf: "any", day: one.day })} className={cn(look, "hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>{inside}</Link> : <span key={one.day} title={label} className={look}>{inside}</span>
            })}</div>
            <p className="text-sm text-muted-foreground">{t("pressDay")}</p>
          </section>
          <section className={CARD}>
            <h2 className="text-lg font-bold">{t("topics")}</h2>
            {data.topics.length ? <div className="flex flex-col">{data.topics.map((topic) => <Link key={topic.word} data-testid="panel-topic" href={findings({ ...ofPeriod, tone: "bad", q: topic.word })} className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-2 text-[15px] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="min-w-0 [overflow-wrap:anywhere] first-letter:uppercase">{topic.word}</span><Pill tone="bad">{topic.count}</Pill></Link>)}</div> : <p className="text-[15px] text-muted-foreground">{data.tones.bad ? t("noTopics") : t("noUnhappyPeriod")}</p>}
            {data.topics.length > 0 && <p className="mt-auto text-sm text-muted-foreground">{t("topicsAbout")}</p>}
          </section>
        </div>
      )}
      {data.own > 0 && <section className="flex flex-wrap items-center gap-4 rounded-2xl border bg-card p-4 sm:px-5"><div className="min-w-0 flex-1 basis-72"><h3 className="text-base font-semibold">{t("own")}</h3><p className="text-sm text-muted-foreground">{t("ownAbout", { n: data.own })}</p></div><Button asChild variant="outline" className="h-11 text-[15px]"><Link data-testid="panel-own" href={findings({ shelf: "own", days: String(days) })}>{t("seeOwn")}</Link></Button></section>}
    </div>
  )
}
