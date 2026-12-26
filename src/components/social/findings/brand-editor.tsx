"use client"

import { useId, useState, type FormEvent, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { ArrowUp, Loader2, Pause, Play, Plus, X } from "lucide-react"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { useMoments } from "@/components/person-card/kit"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { MAX_NOT, MAX_PAGES, MAX_WORDS, MAX_WORD_LENGTH, distinct, readPage, wordKey } from "@/lib/social/brands/model"
import type { BrandView } from "@/lib/social/brands/store"
import { MAIN_PLACES } from "@/lib/social/findings/model"
import { cn } from "@/lib/utils"
import { BrandLogo } from "./brands-board"
import { PlaceSign, usePlaceName } from "./place"

type Draft = { name: string; words: string[]; not: string[]; pages: string[]; places: string[]; comments: boolean; newsWatch: boolean; newsHomeOnly: boolean; newsLink: string }
type Field = "name" | "words" | "not" | "pages" | "places" | "news" | "all"
type Pending = { words: string; not: string; pages: string }

const NOTHING: Pending = { words: "", not: "", pages: "" }
const draftOf = (brand: BrandView | null, proposed: string): Draft => brand
  ? { name: brand.name, words: brand.words, not: brand.not, pages: brand.pages.map((page) => page.url), places: brand.places.filter((place) => place.on).map((place) => place.place), comments: brand.comments, newsWatch: brand.newsWatch, newsHomeOnly: brand.newsHomeOnly, newsLink: "" }
  : { name: proposed, words: [], not: [], pages: [], places: ["instagram", "facebook", "tiktok", "youtube"], comments: false, newsWatch: false, newsHomeOnly: false, newsLink: "" }

const CARD = "flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 sm:p-5"
const WARN = "rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[15px] leading-relaxed text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"

export function BrandEditor({ brand, proposed = "", write = true, onSaved, onStale }: {
  brand: BrandView | null
  proposed?: string
  write?: boolean
  onSaved: (saved: BrandView & { write: boolean }) => void
  onStale?: () => void
}) {
  const t = useTranslations("socialBrands")
  const panel = useTranslations("socialPanel")
  const placeName = usePlaceName()
  const { moment } = useMoments()
  const [draft, setDraft] = useState(() => draftOf(brand, proposed))
  const [pending, setPending] = useState<Pending>(NOTHING)
  const [problem, setProblem] = useState<{ field: Field; text: string; stale?: boolean } | null>(null)
  const [busy, setBusy] = useState<"save" | "switch" | null>(null)
  const [done, setDone] = useState(false)
  const start = draftOf(brand, proposed)
  const dirty = JSON.stringify([draft, pending]) !== JSON.stringify([start, NOTHING])
  const guard = useLeaveGuard(dirty && busy === null && write)

  const change = (part: Partial<Draft>) => { setDraft((now) => ({ ...now, ...part })); setProblem(null); setDone(false) }
  const lists = { words: { max: MAX_WORDS }, not: { max: MAX_NOT }, pages: { max: MAX_PAGES } }
  const fail = (field: Field, text: string, stale?: boolean) => {
    setProblem({ field, text, stale })
    requestAnimationFrame(() => document.getElementById(`brand-${field}`)?.scrollIntoView?.({ block: "center" }))
  }

  /** What was typed but not added yet is meant too. Null — it cannot be taken, and the field says why. */
  const take = (field: keyof Pending, from: Draft, saving = false): Draft | null => {
    const typed = pending[field].trim()
    if (!typed) return from
    if (field === "pages") {
      const page = readPage(typed)
      if (!page) { fail("pages", t("wrong.PAGE", { page: typed })); return null }
      return from.pages.includes(page.url) ? from : { ...from, pages: [...from.pages, page.url] }
    }
    const added = typed.split(/[,;\n]/).map((word) => word.trim()).filter(Boolean)
    if (added.some((word) => !wordKey(word))) { fail(field, t("wrong.noLetters")); return null }
    const other = field === "words" ? from.not : [...from.words, from.name]
    const both = added.find((word) => other.some((one) => wordKey(one) === wordKey(word)))
    if (both) { fail(field, t("wrong.NOT_IS_WORD", { word: both })); return null }
    const next = distinct([...from[field], ...added])
    // «numunecay» is «Numune Cay» to the search: said aloud, or the word seems to have been lost.
    if (next.length === from[field].length && !saving) { fail(field, t("wrong.already", { word: added[0] })); return null }
    if (next.length > Math.max(lists[field].max, from[field].length)) { fail(field, t("wrong.enough")); return null }
    return { ...from, [field]: next }
  }
  const add = (field: keyof Pending) => (event: FormEvent) => {
    event.preventDefault()
    const next = take(field, draft)
    if (!next) return
    change(next); setPending((now) => ({ ...now, [field]: "" }))
  }

  const send = async (address: string, method: string, body: unknown): Promise<(BrandView & { write: boolean }) | null> => {
    try {
      const response = await fetch(address, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      const answer = await response.json().catch(() => null)
      if (response.ok && answer?.data) return answer.data
      const code = String(answer?.code ?? "")
      const detail = answer?.detail ?? {}
      if (code === "STALE") fail("all", t("wrong.STALE"), true)
      else if (code === "EXISTS") fail("name", t("wrong.EXISTS", { name: detail.name ?? draft.name }))
      else if (code === "PAGE") fail("pages", t("wrong.PAGE", { page: detail.page ?? "" }))
      else if (code === "PAGE_TAKEN") fail("pages", t("wrong.PAGE_TAKEN", { page: detail.page ?? "", brand: detail.brand ?? "" }))
      else if (code === "NEWS_LINK") fail("news", t("wrong.NEWS_LINK"))
      else if (code === "NOT_IS_WORD") fail("not", t("wrong.NOT_IS_WORD", { word: detail.word ?? "" }))
      else fail("all", t("wrong.other"))
    } catch { fail("all", t("wrong.other")) }
    return null
  }

  const save = async () => {
    if (busy) return
    let next: Draft | null = draft
    for (const field of ["words", "not", "pages"] as const) { next = take(field, next, true); if (!next) return }
    if (!wordKey(next.name)) { fail("name", t("wrong.name")); return }
    if (!next.places.length) { fail("places", t("wrong.places")); return }
    setBusy("save"); setProblem(null); setDone(false)
    const link = next.newsLink.trim()
    const body = { name: next.name.trim(), words: next.words, not: next.not, pages: next.pages, places: next.places, comments: next.comments, newsWatch: next.newsWatch && next.places.includes("web"), newsHomeOnly: next.newsHomeOnly, ...(link && next.places.includes("web") ? { newsLink: link } : {}) }
    const saved = await (brand ? send(`/api/v1/social/brands/${encodeURIComponent(brand.id)}`, "PUT", { ...body, version: brand.version }) : send("/api/v1/social/brands", "POST", body))
    if (saved) { setDraft(draftOf(saved, "")); setPending(NOTHING); setDone(true); onSaved(saved) }
    setBusy(null)
  }
  const turn = async () => {
    if (!brand || busy) return
    setBusy("switch"); setProblem(null); setDone(false)
    const saved = await send(`/api/v1/social/brands/${encodeURIComponent(brand.id)}`, "PATCH", { active: !brand.active })
    if (saved) { setDraft(draftOf(saved, "")); onSaved(saved) }
    setBusy(null)
  }

  const wrong = (field: Field) => problem?.field === field && <p role="alert" data-testid={`wrong-${field}`} className="text-[15px] font-semibold text-red-800 dark:text-red-300">{problem.text}</p>
  const typing = (field: keyof Pending, label: string) => write && draft[field].length < lists[field].max && (
    <form onSubmit={add(field)} className="flex flex-wrap gap-2">
      <Input data-testid={`type-${field}`} aria-label={label} placeholder={label} maxLength={field === "pages" ? 500 : MAX_WORD_LENGTH} autoComplete="off" value={pending[field]} onChange={(event) => { setPending((now) => ({ ...now, [field]: event.target.value })); setDone(false) }} className="h-11 min-w-0 flex-1 basis-48 text-base" />
      <Button type="submit" variant="outline" data-testid={`add-${field}`} className="h-11 text-[15px]"><Plus aria-hidden />{t("addOne")}</Button>
    </form>
  )
  const tag = (word: string, onRemove: (() => void) | null, more?: ReactNode) => (
    <li key={word} className="inline-flex min-h-10 max-w-full items-center gap-1 rounded-full border bg-background pl-3.5 pr-1.5 text-[15px]">
      <span className={cn("min-w-0 [overflow-wrap:anywhere]", !onRemove && !more && "pr-2")}>{word}</span>{more}
      {onRemove && write && <button type="button" aria-label={t("removeWord", { word })} title={t("removeWord", { word })} onClick={onRemove} className="grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X aria-hidden className="h-4 w-4" /></button>}
    </li>
  )
  const without = (list: string[], word: string) => list.filter((one) => one !== word)

  const known = new Map(brand?.places.map((place) => [place.place, place]) ?? [])
  const places: string[] = brand ? brand.places.map((place) => place.place) : [...MAIN_PLACES]
  // Every search of the brand is kept for a press: «we look» would not be true.
  const looked = brand?.places.filter((place) => place.on && place.state !== "none") ?? []
  const byHand = looked.length > 0 && looked.every((place) => place.state === "paused")
  const nameId = useId(), newsId = useId(), commentsId = useId()

  return (
    <div data-testid="brand-editor" className="@container flex min-w-0 flex-col gap-4">
      <header className="flex items-center gap-4">{brand && <BrandLogo large name={brand.name} url={brand.logoUrl} />}<h1 className="min-w-0 text-2xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{brand ? brand.name : t("new")}</h1></header>

      {brand && (
        <section data-testid="brand-switch" data-active={brand.active} className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border p-4 sm:px-5", brand.active ? "border-emerald-300 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-500/10" : "border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10")}>
          <div className="min-w-0 flex-1 basis-72"><h2 className="text-lg font-bold">{t(brand.active ? "following" : "stopped")}</h2><p className="text-[15px] leading-relaxed">{t(!brand.active ? "stoppedAbout" : byHand ? "followingByHand" : "followingAbout")}</p>{dirty && write && <p className="text-[15px] font-semibold">{t("saveFirst")}</p>}</div>
          {write && <Button type="button" variant={brand.active ? "outline" : "default"} data-testid="brand-turn" disabled={dirty || busy !== null} onClick={() => void turn()} className="h-11 text-[15px]">{busy === "switch" ? <Loader2 aria-hidden className="animate-spin" /> : brand.active ? <Pause aria-hidden /> : <Play aria-hidden />}{t(brand.active ? "stop" : "follow")}</Button>}
        </section>
      )}

      <div className="grid items-start gap-4 @[900px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <section className={CARD}>
            <div id="brand-name" className="flex flex-col gap-1.5"><label htmlFor={nameId} className="text-lg font-bold">{t("name")}</label><Input id={nameId} data-testid="brand-name" disabled={!write} maxLength={MAX_WORD_LENGTH} autoComplete="off" value={draft.name} placeholder={t("nameHint")} onChange={(event) => change({ name: event.target.value })} className="h-11 text-base" />{wrong("name")}</div>
            <div id="brand-words" className="flex flex-col gap-2 pt-2">
              <h2 className="text-lg font-bold">{t("words")}</h2>
              <p className="text-[15px] leading-relaxed text-muted-foreground">{t("wordsAbout")}</p>
              {draft.words.length > 0 && <ul data-testid="words" className="flex flex-wrap gap-2">{draft.words.map((word, index) => {
                const isName = wordKey(word) === wordKey(draft.name)
                return tag(word, isName ? null : () => change({ words: without(draft.words, word) }), index > 3 && write ? <button type="button" data-testid="word-first" onClick={() => change({ words: [draft.words[0], word, ...without(draft.words.slice(1), word)] })} className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-sm font-semibold underline underline-offset-4 hover:bg-muted"><ArrowUp aria-hidden className="h-3.5 w-3.5" />{t("first")}</button> : undefined)
              })}</ul>}
              {typing("words", t("wordHint"))}
              {draft.words.length > 4 && <p data-testid="words-order" className="text-sm text-muted-foreground">{t("wordsOrder")}</p>}
              {wrong("words")}
            </div>
          </section>
          <section id="brand-not" className={CARD}>
            <h2 className="text-lg font-bold">{t("not")}</h2><p className="text-[15px] leading-relaxed text-muted-foreground">{t("notAbout")}</p>
            {draft.not.length > 0 && <ul data-testid="not" className="flex flex-wrap gap-2">{draft.not.map((word) => tag(word, () => change({ not: without(draft.not, word) })))}</ul>}
            {typing("not", t("notHint"))}{wrong("not")}
          </section>
          <section id="brand-pages" className={CARD}>
            <h2 className="text-lg font-bold">{t("pages")}</h2><p className="text-[15px] leading-relaxed text-muted-foreground">{t("pagesAbout")}</p>
            {draft.pages.length > 0 && <ul data-testid="pages" className="flex flex-wrap gap-2">{draft.pages.map((page) => tag(page.replace(/^https?:\/\/(www\.)?/, ""), () => change({ pages: without(draft.pages, page) })))}</ul>}
            {typing("pages", t("pageHint"))}{wrong("pages")}
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <section id="brand-places" className={CARD}>
            <h2 className="text-lg font-bold">{t("where")}</h2>
            <ul className="flex flex-col divide-y">{places.map((place) => {
              const on = draft.places.includes(place), was = known.get(place), name = placeName(place)
              const noLink = place === "web" && on && !brand?.newsLink && !draft.newsWatch
              const said = !on ? t("placeOff") : noLink ? t("needsLink") : !was?.on ? t(brand ? "afterSave" : "afterCreate") : brand && !brand.active ? t("whileStopped") : `${panel(`state.${was.state}`)}${was.at ? ` ${panel("last", { when: moment(was.at) })}` : ""}`
              return (
                <li key={place} data-testid={`place-${place}`} className="flex flex-col gap-3 py-3">
                  <label className="flex min-h-11 cursor-pointer items-center gap-3"><PlaceSign place={place} className={cn(!on && "opacity-50 grayscale")} /><span className="min-w-0 flex-1"><b className="block text-[15px] font-semibold">{name}</b><span className="block text-sm text-muted-foreground">{said}</span></span><Switch aria-label={name} disabled={!write} checked={on} onCheckedChange={(next) => change({ places: next ? [...draft.places, place] : without(draft.places, place), ...(place === "web" ? { newsWatch: next } : {}) })} className="h-6 w-11 [&>span]:h-5 [&>span]:w-5 [&>span]:data-[state=checked]:translate-x-5" /></label>
                  {place === "web" && on && <label className="flex min-h-11 cursor-pointer items-center gap-3 pl-4"><span className="min-w-0 flex-1"><b className="block text-[15px] font-semibold">{t("newsWatch")}</b><span className="block text-sm text-muted-foreground">{t("newsWatchAbout")}</span></span><Switch aria-label={t("newsWatch")} data-testid="news-watch" disabled={!write} checked={draft.newsWatch} onCheckedChange={(newsWatch) => change({ newsWatch })} className="h-6 w-11 [&>span]:h-5 [&>span]:w-5 [&>span]:data-[state=checked]:translate-x-5" /></label>}
                  {place === "web" && on && draft.newsWatch && <label className="flex min-h-11 cursor-pointer items-center gap-3 pl-8"><span className="min-w-0 flex-1"><b className="block text-[15px] font-semibold">{t("newsHomeOnly")}</b><span className="block text-sm text-muted-foreground">{t("newsHomeOnlyAbout")}</span></span><Switch aria-label={t("newsHomeOnly")} data-testid="news-home-only" disabled={!write} checked={draft.newsHomeOnly} onCheckedChange={(newsHomeOnly) => change({ newsHomeOnly })} className="h-6 w-11 [&>span]:h-5 [&>span]:w-5 [&>span]:data-[state=checked]:translate-x-5" /></label>}
                  {place === "web" && on && write && <div id="brand-news" className="flex flex-col gap-1.5"><label htmlFor={newsId} className="text-[15px] font-semibold">{t(brand?.newsLink ? "newsLinkNew" : "newsLink")}</label><Input id={newsId} data-testid="news-link" autoComplete="off" maxLength={1000} value={draft.newsLink} placeholder="https://www.google.com/alerts/feeds/…" onChange={(event) => change({ newsLink: event.target.value })} className="h-11 text-base" /><p className="text-sm text-muted-foreground">{t(brand?.newsLink ? "newsConnected" : "newsAbout")}</p>{wrong("news")}</div>}
                  {place === "web" && !on && brand?.newsLink && <p className={WARN}>{t("newsLost")}</p>}
                </li>
              )
            })}</ul>
            {wrong("places")}
          </section>
          <section className={CARD}>
            <label htmlFor={commentsId} className="flex min-h-11 cursor-pointer items-center gap-3"><span className="min-w-0 flex-1"><b className="block text-lg font-bold">{t("comments")}</b><span className="block text-[15px] text-muted-foreground">{t(draft.comments ? "commentsOn" : "commentsOff")}</span></span><Switch id={commentsId} data-testid="comments" disabled={!write} checked={draft.comments} onCheckedChange={(comments) => change({ comments })} className="h-6 w-11 [&>span]:h-5 [&>span]:w-5 [&>span]:data-[state=checked]:translate-x-5" /></label>
            <p data-testid="comments-price" className={WARN}>{t("commentsPrice")}</p>
          </section>
        </div>
      </div>

      {problem?.field === "all" && <div id="brand-all" className="flex flex-wrap items-center gap-3">{wrong("all")}{problem.stale && onStale && <Button type="button" variant="outline" onClick={onStale} className="h-11">{t("reread")}</Button>}</div>}
      {write && (!brand || dirty || done) && (
        <div data-testid="brand-save-bar" className="sticky bottom-3 z-10 flex flex-wrap items-center gap-4 rounded-2xl border bg-card p-3 shadow-lg sm:px-5">
          {(!brand || dirty) && <Button type="button" data-testid="brand-save" disabled={busy !== null} onClick={() => void save()} className="h-11 text-base">{busy === "save" && <Loader2 aria-hidden className="animate-spin" />}{t(brand ? "save" : "create")}</Button>}
          <p role="status" className="min-w-0 flex-1 text-[15px]">{done && !dirty ? t("saved") : brand ? t(brand.active ? "saveAbout" : "saveStopped") : t("createAbout")}</p>
        </div>
      )}
      <LeaveGuardDialog guard={guard} title={t("leave")} description={t("leaveAbout")} confirmLabel={t("leaveYes")} />
    </div>
  )
}
