"use client"

/**
 * «Parametrlər» (owner 2026-12-25, mock-up docs/mockups/social-monitoring, «Давай»): a wall of tiles, each saying how it
 * stands now; the tile pressed opens its setting under its row. Every press is saved at once.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowRight, Bell, Loader2, PenLine, Radar, Scale } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { Chip, Pill, useMoments } from "@/components/person-card/kit"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { RAW_LOCATION_CHANGE_EVENT } from "@/lib/nav-items"
import { NOTICE_TIMES, REPLY_TONES } from "@/lib/social/settings/options"
import type { SocialSettings } from "@/lib/social/settings/store"
import { cn } from "@/lib/utils"
import { NewsPlaces } from "./news-places"
import { PlaceSign, usePlaceName } from "./place"

type Page = SocialSettings & { write: boolean }
const TILES = ["notice", "where", "tone", "legal"] as const
type Tile = (typeof TILES)[number]
const SIGN: Record<Tile, ReactNode> = { notice: <Bell />, where: <Radar />, tone: <PenLine />, legal: <Scale /> }
/** Pages for whoever connects accounts and starts searches by hand; the rest never need them. */
const EXPERT = ["sources", "media", "agent", "advanced"] as const
const BIG_SWITCH = "h-6 w-11 shrink-0 [&>span]:h-5 [&>span]:w-5 [&>span]:data-[state=checked]:translate-x-5"

/** `search` — the address of the page after «?», as it stands now. */
export function SettingsBoard({ search }: { search: string }) {
  const t = useTranslations("socialSettings")
  const words = useTranslations("socialFindings")
  const panel = useTranslations("socialPanel")
  const placeName = usePlaceName()
  const { moment } = useMoments()
  const asked = new URLSearchParams(search).get("open")
  const [data, setData] = useState<Page | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  const [listed, setListed] = useState(false)
  const working = useRef(false)

  const reload = useCallback(async () => {
    setFailed(false)
    try {
      const response = await fetch("/api/v1/social/settings")
      const body = await response.json()
      if (!response.ok || !body.data) throw new Error(String(response.status))
      setData(body.data)
    } catch { setFailed(true) }
  }, [])
  useEffect(() => { void reload() }, [reload])

  const show = (tile: Tile | null) => {
    window.history.replaceState(null, "", `${window.location.pathname}?${new URLSearchParams({ scope: "all", view: "settings", ...(tile ? { open: tile } : {}) })}`)
    window.dispatchEvent(new Event(RAW_LOCATION_CHANGE_EVENT))
    setSaid(null)
  }
  const send = async (address: string, method: string, body: unknown, take: (answer: Page) => Partial<Page>) => {
    if (working.current) return
    working.current = true; setBusy(true); setSaid(null)
    try {
      const response = await fetch(address, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      const answer = await response.json().catch(() => null)
      if (!response.ok || !answer?.data) throw new Error(String(response.status))
      setData((now) => now && { ...now, ...take(answer.data) }); setSaid({ ok: true, text: t("saved") })
    } catch { setSaid({ ok: false, text: t("notSaved") }) } finally { working.current = false; setBusy(false) }
  }
  const save = (change: { notice?: Record<string, unknown>; tone?: string | null }) => send("/api/v1/social/settings", "PUT", change, (answer) => answer)

  if (!data) {
    return failed
      ? <section role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-5"><span className="min-w-0 flex-1 text-[15px]">{t("notRead")}</span><Button variant="outline" onClick={() => void reload()}>{words("again")}</Button></section>
      : <div role="status" aria-label={words("reading")} className="grid gap-4"><span className="h-16 animate-pulse rounded-2xl bg-muted" /><span className="h-56 animate-pulse rounded-2xl bg-muted" /></div>
  }

  const { notice, tone, places, legal, write } = data
  const tiles = TILES.filter((tile) => tile !== "legal" || legal !== null)
  const open = tiles.find((tile) => tile === asked) ?? null
  const still = busy || !write
  const names = notice.people.filter((person) => notice.gets.includes(person.id)).map((person) => person.name)
  const silent = places.filter((place) => ["paused", "fail", "none"].includes(place.state)).length
  const partly = places.filter((place) => place.state === "part").length
  const toldNow = !names.length ? t("notice.nobody") : t(notice.when === "now" ? "notice.nowSoon" : "notice.nowMorning", { names: names.join(", "), how: t(notice.mail ? "notice.bellAndMail" : "notice.bellOnly") })
  const NOW: Record<Tile, string> = {
    notice: notice.enabled ? toldNow : t("notice.off"),
    where: silent ? t("where.silent", { n: silent }) : partly ? t("where.part", { n: partly }) : t("where.all"),
    tone: t(`tone.names.${tone ?? "own"}`),
    legal: t(legal ? "legal.on" : "legal.off"),
  }

  const inside: Record<Tile, () => ReactNode> = {
    notice: () => {
      const only = notice.gets.length === 1
      return (
        <>
          <label className="flex min-h-11 max-w-xl cursor-pointer items-center gap-3"><b className="min-w-0 flex-1 text-base font-semibold">{t("notice.switch")}</b><Switch data-testid="notice-switch" aria-label={t("notice.switch")} disabled={still} checked={notice.enabled} onCheckedChange={(enabled) => void save({ notice: { enabled } })} className={BIG_SWITCH} /></label>
          {notice.enabled && (
            <>
              <h3 className="text-[15px] font-semibold">{t("notice.who")}</h3>
              <div role="group" aria-label={t("notice.who")} className="flex flex-wrap gap-2">{notice.people.map((person) => { const gets = notice.gets.includes(person.id); return <Chip key={person.id} testId={`told-${person.id}`} pressed={gets} disabled={still || (gets && only)} onClick={() => void save({ notice: { people: gets ? notice.gets.filter((id) => id !== person.id) : [...notice.gets, person.id] } })}>{person.name}</Chip> })}</div>
              <h3 className="text-[15px] font-semibold">{t("notice.when")}</h3>
              <div role="group" aria-label={t("notice.when")} className="flex flex-wrap gap-2">{NOTICE_TIMES.map((when) => <Chip key={when} testId={`when-${when}`} pressed={notice.when === when} disabled={still} onClick={() => { if (notice.when !== when) void save({ notice: { when } }) }}>{t(`notice.times.${when}`)}</Chip>)}</div>
              <label className="flex min-h-11 max-w-xl cursor-pointer items-center gap-3"><span className="min-w-0 flex-1 text-[15px]">{t("notice.mail")}</span><Switch data-testid="notice-mail" aria-label={t("notice.mail")} disabled={still} checked={notice.mail} onCheckedChange={(mail) => void save({ notice: { mail } })} className={BIG_SWITCH} /></label>
            </>
          )}
          <p className="text-sm leading-relaxed text-muted-foreground">{t("notice.about")}</p>
        </>
      )
    },
    where: () => (
      <>
        <ul className="flex flex-col divide-y">{places.map((place) => (
          <li key={place.place} data-testid={`where-${place.place}`} data-state={place.state} className="flex flex-wrap items-center gap-3 py-3">
            <PlaceSign place={place.place} className={cn(["paused", "fail", "none"].includes(place.state) && "opacity-50 grayscale")} />
            <span className="min-w-0 flex-1 basis-48"><b className="block text-[15px] font-semibold">{placeName(place.place)}</b><span className="block text-sm leading-snug text-muted-foreground">{place.state === "part" ? t("where.missing", { brands: place.missing.join(", ") }) : panel(`state.${place.state}`)}{place.at ? ` ${panel("last", { when: moment(place.at) })}` : ""}</span></span>
            {place.state === "ok" ? <Pill tone="good">{t("where.works")}</Pill> : null}
          </li>
        ))}</ul>
        <div className="flex min-w-0 flex-col gap-4 rounded-xl border p-4">
          <div className="flex flex-wrap items-center gap-3"><span className="min-w-0 flex-1 basis-56"><b className="block text-[15px] font-semibold">{t("news.title")}</b><span className="block text-sm leading-snug text-muted-foreground">{t("news.titleAbout")}</span></span><Button type="button" variant="outline" data-testid="news-open" aria-expanded={listed} onClick={() => setListed((now) => !now)} className="h-11 text-[15px]">{t(listed ? "news.hide" : "news.show")}</Button></div>
          {listed && <NewsPlaces write={write} />}
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">{t("where.about")}</p>
        <Button asChild variant="outline" className="h-11 w-fit text-[15px]"><Link href="/social-monitoring?view=monitors">{t("where.toBrands")}</Link></Button>
      </>
    ),
    tone: () => (
      <>
        <div role="group" aria-label={t("tone.title")} className="flex flex-wrap gap-2">{[null, ...REPLY_TONES].map((one) => <Chip key={one ?? "own"} testId={`tone-${one ?? "own"}`} pressed={tone === one} disabled={still} onClick={() => { if (tone !== one) void save({ tone: one }) }}>{t(`tone.names.${one ?? "own"}`)}</Chip>)}</div>
        {tone ? <figure className="flex flex-col gap-2"><figcaption className="text-sm text-muted-foreground">{t("tone.sample")}</figcaption><blockquote data-testid="tone-sample" className="max-w-[64ch] rounded-xl bg-muted px-4 py-3 text-[15px] leading-relaxed">{t(`tone.samples.${tone}`)}</blockquote></figure> : <p className="max-w-[64ch] text-[15px] leading-relaxed">{t("tone.ownAbout")}</p>}
        <p className="text-sm leading-relaxed text-muted-foreground">{t("tone.about")}</p>
      </>
    ),
    legal: () => (
      <>
        <label className="flex min-h-11 max-w-xl cursor-pointer items-center gap-3"><b className="min-w-0 flex-1 text-base font-semibold">{t("legal.switch")}</b><Switch data-testid="legal-switch" aria-label={t("legal.switch")} disabled={still} checked={Boolean(legal)} onCheckedChange={(enabled) => void send("/api/v1/social/legal-policy", "PATCH", { enabled }, () => ({ legal: enabled }))} className={BIG_SWITCH} /></label>
        <p className="max-w-[64ch] text-[15px] leading-relaxed">{t("legal.about")}</p>
        <Button asChild variant="outline" className="h-11 w-fit text-[15px]"><Link href="/social-monitoring?scope=all&view=legal">{t("legal.open")}</Link></Button>
      </>
    ),
  }

  return (
    <div data-testid="social-settings" className="@container flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-center gap-4"><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("title")}</h1><HelpButton slug="social-monitoring" variant="label" />{busy && <Loader2 aria-label={t("saving")} className="h-5 w-5 animate-spin text-muted-foreground" />}</header>
      {!write && <p className="text-[15px] text-muted-foreground">{t("readOnly")}</p>}
      {/* Dense: the panel stands right after its tile for a reader and under the whole row on a wide screen. */}
      <div className="grid grid-flow-dense gap-3 @[720px]:grid-cols-2">
        {tiles.flatMap((tile) => [
          <button key={tile} type="button" data-crm-color-role="toggle" data-testid={`tile-${tile}`} aria-expanded={open === tile} aria-controls={open === tile ? "social-setting" : undefined} onClick={() => show(open === tile ? null : tile)} className={cn("flex min-w-0 items-center gap-4 rounded-2xl border bg-card p-4 text-left transition-colors hover:border-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5", open === tile && "border-orange-400")}>
            <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300 [&_svg]:h-6 [&_svg]:w-6">{SIGN[tile]}</span>
            <span className="min-w-0"><b className="block text-base font-bold leading-snug">{t(`${tile}.title`)}</b><span data-testid={`now-${tile}`} className="block text-sm leading-snug text-muted-foreground [overflow-wrap:anywhere]">{NOW[tile]}</span></span>
          </button>,
          open === tile && <section key={`${tile}-open`} id="social-setting" data-testid={`open-${tile}`} aria-label={t(`${tile}.title`)} className="flex min-w-0 flex-col gap-4 rounded-2xl border bg-card p-4 sm:p-5 @[720px]:col-span-2">
            {inside[tile]()}
            {said && <p role={said.ok ? "status" : "alert"} data-testid="said" className={cn("text-[15px] font-semibold", said.ok ? "text-emerald-800 dark:text-emerald-300" : "text-red-800 dark:text-red-300")}>{said.text}</p>}
          </section>,
        ])}
      </div>
      {write && (
        <section className="flex min-w-0 flex-col gap-3">
          <div><h2 className="text-lg font-bold">{t("expert.title")}</h2><p className="text-sm text-muted-foreground">{t("expert.about")}</p></div>
          <div className="grid gap-x-6 @[720px]:grid-cols-2">{EXPERT.map((view) => (
            <Link key={view} data-testid={`expert-${view}`} href={`/social-monitoring?scope=all&view=${view}`} className="group flex min-h-11 items-center gap-3 border-t py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="min-w-0 flex-1"><b className="block text-[15px] font-semibold group-hover:underline">{t(`expert.${view}`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`expert.${view}About`)}</span></span><ArrowRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" /></Link>
          ))}</div>
        </section>
      )}
    </div>
  )
}
