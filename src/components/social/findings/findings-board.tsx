"use client"

/**
 * «Tapıntılar» (owner 2026-12-25, mock-up docs/mockups/social-monitoring, «Давай»): what others wrote about the brands,
 * on shelves by what is still to be decided, the unhappy first. What is shown lives in the address, so a figure pressed
 * elsewhere, a link sent to a colleague and «Back» open the same findings.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2, PartyPopper, Scale, Search } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { Chip, sendJson, useMoments } from "@/components/person-card/kit"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FINDING_SHELVES, FINDING_TONES, MAIN_PLACES, type FindingShelf, type FindingTone } from "@/lib/social/findings/model"
import type { FindingsPage, FindingView } from "@/lib/social/findings/store"
import { RAW_LOCATION_CHANGE_EVENT } from "@/lib/nav-items"
import { cn } from "@/lib/utils"
import { DoubtCard, type Doubt } from "./doubt-list"
import { FindingCard, type FindingRights } from "./finding-card"
import { usePlaceName } from "./place"

type Page = FindingsPage & { can: FindingRights }
type Shelf = FindingShelf | "doubt"
interface Choice { shelf: Shelf; brand: string | null; place: string | null; tone: FindingTone | null; days: string | null; day: string | null; q: string }

const STEP = 20
const TONE_WORD: Record<FindingTone, string> = { bad: "negative", neu: "neutral", good: "positive" }
/** Links made before this screen say `sentiment=negative`. */
const TONE_OF: Record<string, FindingTone> = { bad: "bad", neu: "neu", good: "good", negative: "bad", neutral: "neu", positive: "good" }

function readChoice(params: URLSearchParams): Choice {
  const shelf = params.get("shelf")
  const days = Number(params.get("days"))
  return {
    shelf: shelf === "doubt" || FINDING_SHELVES.includes(shelf as FindingShelf) ? shelf as Shelf : "new",
    brand: params.get("subjectId"),
    place: params.get("platform")?.split(",")[0] || null,
    tone: TONE_OF[(params.get("tone") ?? params.get("sentiment") ?? "").split(",")[0]] ?? null,
    days: Number.isInteger(days) && days >= 1 && days <= 30 ? String(days) : null,
    day: /^\d{4}-\d{2}-\d{2}$/.test(params.get("day") ?? "") ? params.get("day") : null,
    q: params.get("q") ?? "",
  }
}
const filterOf = (choice: Choice): Record<string, string> => Object.fromEntries(Object.entries({ brand: choice.brand, place: choice.place, tone: choice.tone, days: choice.days, day: choice.day, q: choice.q.trim() }).filter((pair): pair is [string, string] => Boolean(pair[1])))

/** `search` — the address of the page after «?», as it stands now. */
export function FindingsBoard({ search }: { search: string }) {
  const t = useTranslations("socialFindings")
  const placeName = usePlaceName()
  const { day: dayWords } = useMoments()
  const [choice, setChoice] = useState<Choice>(() => readChoice(new URLSearchParams(search)))
  const [word, setWord] = useState(choice.q)
  const [take, setTake] = useState(STEP)
  const [page, setPage] = useState<Page | null>(null)
  const [doubts, setDoubts] = useState<{ rows: Doubt[]; total: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [reading, setReading] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [filters, setFilters] = useState(false)
  const [closing, setClosing] = useState(false)
  /** One at a time: the unhappy as they stood when it was begun, and which of them are decided. */
  const [queue, setQueue] = useState<{ rows: FindingView[]; decided: string[] } | null>(null)
  const reads = useRef(0)

  // The address changed from outside: a menu entry, «Back», a link of another screen.
  useEffect(() => {
    const next = readChoice(new URLSearchParams(search))
    setChoice((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
    setWord(next.q)
  }, [search])

  const reload = useCallback(async () => {
    const mine = ++reads.current
    setReading(true)
    const filter = filterOf(choice)
    const doubtAsk = new URLSearchParams({ limit: String(Math.min(take, 200)), ...(choice.brand ? { subjectId: choice.brand } : {}), ...(choice.place ? { platform: choice.place } : {}), ...(choice.tone ? { sentiment: TONE_WORD[choice.tone] } : {}), ...(choice.q.trim() ? { q: choice.q.trim() } : {}) })
    try {
      const [main, doubt] = await Promise.all([
        fetch(`/api/v1/social/findings?${new URLSearchParams({ ...filter, shelf: choice.shelf === "doubt" ? "new" : choice.shelf, take: String(take) })}`),
        fetch(`/api/v1/social/ingest-envelopes?${doubtAsk}`),
      ])
      const body = await main.json()
      const waiting = doubt.ok ? await doubt.json() : null
      if (mine !== reads.current) return
      if (!main.ok || !body.data) throw new Error(String(main.status))
      setPage(body.data)
      setDoubts(waiting?.data ? { rows: waiting.data.envelopes, total: waiting.data.total } : null)
      setFailed(false)
    } catch { if (mine === reads.current) setFailed(true) } finally { if (mine === reads.current) setReading(false) }
  }, [choice, take])
  useEffect(() => { void reload() }, [reload])
  // «Panel» sends straight to the unhappy, one at a time; the address keeps only what is shown.
  const straight = useRef(new URLSearchParams(search).get("one") === "1")
  useEffect(() => {
    if (!page || !straight.current) return
    straight.current = false
    choose({})
    if (page.can.write) void oneByOne()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the first page has come
  }, [page])

  const choose = useCallback((part: Partial<Choice>) => {
    setChoice((now) => {
      const next = { ...now, ...part }
      const url = new URL(window.location.href)
      const kept = new URLSearchParams({ scope: "all", view: "mentions" })
      const set = (key: string, value: string | null) => { if (value) kept.set(key, value) }
      set("shelf", next.shelf === "new" ? null : next.shelf); set("subjectId", next.brand); set("platform", next.place); set("tone", next.tone); set("days", next.days); set("day", next.day); set("q", next.q.trim())
      window.history.replaceState(null, "", `${url.pathname}?${kept}`)
      window.dispatchEvent(new Event(RAW_LOCATION_CHANGE_EVENT))
      return next
    })
    setTake(STEP); setOpenId(null)
  }, [])

  const undo = useCallback(async (id: string) => {
    try { await sendJson(`/api/v1/social/findings/${encodeURIComponent(id)}`, "POST", { action: "undo" }); toast.success(t("undone")) } catch { toast.error(t("failed")) }
    setQueue((now) => (now ? { ...now, decided: now.decided.filter((one) => one !== id) } : now))
    void reload()
  }, [reload, t])

  const changed = useCallback((what: { id: string; said: string; undoable: boolean }) => {
    if (what.said) toast.success(what.said, what.undoable ? { action: { label: t("undo"), onClick: () => void undo(what.id) } } : undefined)
    setOpenId(null)
    // A changed tone or a finding somebody else took leaves the pile too: it is no longer an undecided unhappy one.
    setQueue((now) => (now ? { ...now, decided: [...now.decided, what.id] } : now))
    void reload()
  }, [reload, t, undo])

  async function oneByOne() {
    try {
      const response = await fetch(`/api/v1/social/findings?${new URLSearchParams({ ...filterOf(choice), shelf: "new", tone: "bad", take: "100" })}`)
      const body = await response.json()
      if (!response.ok || !body.data) throw new Error(String(response.status))
      setQueue({ rows: body.data.rows, decided: [] })
      window.scrollTo?.(0, 0)
    } catch { toast.error(t("failed")) }
  }
  async function closeCalm() {
    if (!page || closing) return
    setClosing(true)
    try {
      const { data } = await sendJson("/api/v1/social/findings/seen", "POST", { ...filterOf(choice), asOf: page.asOf })
      toast.success(t("allSeenDone", { n: (data as { count: number }).count }))
      await reload()
    } catch { toast.error(t("failed")) } finally { setClosing(false) }
  }

  if (failed && !page) return <section role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-5"><span className="min-w-0 flex-1 text-[15px]">{t("notRead")}</span><Button variant="outline" onClick={() => void reload()}>{t("again")}</Button></section>
  if (!page) return <div role="status" aria-label={t("reading")} className="grid gap-4"><span className="h-16 animate-pulse rounded-2xl bg-muted" /><span className="h-40 animate-pulse rounded-2xl bg-muted" /><span className="h-40 animate-pulse rounded-2xl bg-muted" /></div>

  if (queue) {
    const left = queue.rows.filter((row) => !queue.decided.includes(row.id))
    const now = left[0]
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4" data-testid="one-by-one">
        <button type="button" onClick={() => setQueue(null)} className="inline-flex min-h-10 w-fit items-center gap-2 text-[15px] font-semibold text-muted-foreground hover:text-foreground"><ArrowLeft aria-hidden className="h-4 w-4" />{t("allFindings")}</button>
        {now ? (
          <>
            <h1 className="text-2xl font-bold tracking-tight">{t("oneTitle")}</h1>
            <div className="flex items-center gap-3 text-sm font-semibold"><span data-testid="one-count">{queue.rows.length - left.length + 1} / {queue.rows.length}</span><span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-emerald-600" style={{ width: `${(queue.rows.length - left.length) / queue.rows.length * 100}%` }} /></span></div>
            <FindingCard key={now.id} finding={now} brands={page.brands} can={page.can} open always onChanged={changed} />
            {left.length > 1 && <button type="button" onClick={() => setQueue({ ...queue, rows: [...queue.rows.filter((row) => row.id !== now.id), now] })} className="min-h-10 w-fit text-[15px] font-semibold text-muted-foreground underline underline-offset-4 hover:text-foreground">{t("later")}</button>}
          </>
        ) : (
          <section className="flex flex-col items-center gap-3 rounded-2xl border bg-card px-5 py-12 text-center">
            <PartyPopper aria-hidden className="h-10 w-10 text-emerald-700 dark:text-emerald-300" /><h1 className="text-2xl font-bold tracking-tight">{t("oneDone")}</h1><p className="text-[15px] text-muted-foreground">{t("oneDoneAbout", { n: queue.rows.length })}</p>
            <Button onClick={() => setQueue(null)} className="h-11 text-[15px]">{t("allFindings")}</Button>
          </section>
        )}
      </div>
    )
  }

  const places = [...MAIN_PLACES, ...page.places.filter((place) => !(MAIN_PLACES as readonly string[]).includes(place))]
  const said = [choice.place && placeName(choice.place), choice.tone && t(`tones.${choice.tone}`), choice.days && t("lastDays", { n: Number(choice.days) }), choice.day && dayWords(`${choice.day}T12:00:00`), choice.q.trim() && `«${choice.q.trim()}»`].filter(Boolean)
  const shelves: Array<[Shelf, number]> = [["new", page.counts.new], ...(doubts ? [["doubt", doubts.total] as [Shelf, number]] : []), ["work", page.counts.work], ...(page.can.seeLegal ? [["legal", page.counts.legal] as [Shelf, number]] : []), ["done", page.counts.done], ["any", page.counts.any], ["own", page.counts.own]]
  const isDoubt = choice.shelf === "doubt"
  const total = isDoubt ? doubts?.total ?? 0 : page.total
  const shown = isDoubt ? doubts?.rows.length ?? 0 : page.rows.length
  let last = ""
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="findings">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2"><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("title")}</h1><HelpButton slug="social-monitoring" variant="label" />{reading && <Loader2 aria-label={t("reading")} className="h-5 w-5 animate-spin text-muted-foreground" />}</header>
      {page.brands.length > 1 && <div role="group" aria-label={t("brand")} className="flex flex-wrap gap-2">{[{ id: null, name: t("allBrands") }, ...page.brands].map((brand) => <Chip key={brand.id ?? "all"} pressed={choice.brand === brand.id} onClick={() => choose({ brand: brand.id })}>{brand.name}</Chip>)}</div>}
      <div role="group" aria-label={t("shelves")} className="flex flex-wrap gap-2">
        {shelves.map(([shelf, count]) => (
          <button key={shelf} type="button" data-crm-color-role="toggle" data-testid={`shelf-${shelf}`} aria-pressed={choice.shelf === shelf} onClick={() => choose({ shelf })}
            className={cn("inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 py-2 text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", choice.shelf === shelf ? "border-foreground bg-foreground text-background" : "bg-card hover:border-foreground/30")}>
            {t(`shelf.${shelf}`)}<span className={cn("font-bold", choice.shelf !== shelf && "text-muted-foreground")}>{count}</span>
          </button>
        ))}
      </div>
      <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
        <Button variant="outline" onClick={() => setFilters(!filters)} aria-expanded={filters} className="h-11 text-[15px] sm:hidden"><Search aria-hidden />{t("findAndChoose")}</Button>
        <div className={cn("flex-col gap-3 sm:flex", filters ? "flex" : "hidden")}>
          <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); choose({ q: word }) }}>
            <Input aria-label={t("search")} value={word} onChange={(event) => setWord(event.target.value)} placeholder={t("searchHint")} className="h-11 min-w-0 flex-1 basis-52 text-base" /><Button type="submit" variant="outline" className="h-11 text-[15px]"><Search aria-hidden />{t("search")}</Button>
          </form>
          <div role="group" aria-label={t("where")} className="flex flex-wrap items-center gap-2"><span className="w-16 text-sm text-muted-foreground">{t("where")}</span><Chip pressed={!choice.place} onClick={() => choose({ place: null })}>{t("anywhere")}</Chip>{places.map((place) => <Chip key={place} pressed={choice.place === place} onClick={() => choose({ place })}>{placeName(place)}</Chip>)}</div>
          {choice.shelf !== "own" && <div role="group" aria-label={t("mood")} className="flex flex-wrap items-center gap-2"><span className="w-16 text-sm text-muted-foreground">{t("mood")}</span><Chip pressed={!choice.tone} onClick={() => choose({ tone: null })}>{t("anyMood")}</Chip>{FINDING_TONES.map((tone) => <Chip key={tone} pressed={choice.tone === tone} onClick={() => choose({ tone })}>{t(`tones.${tone}`)}</Chip>)}</div>}
        </div>
        {said.length > 0 && <p data-testid="findings-filter" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"><span>{t("shown")} <b className="font-semibold">{said.join(", ")}</b></span><button type="button" onClick={() => choose({ place: null, tone: null, days: null, day: null, q: "" })} className="min-h-9 font-semibold underline underline-offset-4">{t("showAll")}</button></p>}
      </section>
      {failed && <p role="alert" className="rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-[15px] dark:border-red-500/40 dark:bg-red-500/10">{t("notRefreshed")}</p>}
      {page.capped && <p className="text-sm text-muted-foreground">{t("capped")}</p>}
      {choice.shelf === "own" && <p className="text-[15px] text-muted-foreground">{t("ownAbout")}</p>}
      {isDoubt && <p className="text-[15px] text-muted-foreground">{t("doubt.about")}</p>}
      {choice.shelf === "legal" && page.rows.length > 0 && <p className="flex flex-wrap items-center gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-[15px] text-amber-950 dark:bg-amber-500/10 dark:text-amber-100"><Scale aria-hidden className="h-5 w-5" /><span className="min-w-0 flex-1 basis-64">{t("legalAbout")}</span><Button asChild variant="outline" className="h-11 text-[15px]"><Link href="/social-monitoring?scope=all&view=legal">{t("legalLetter")}</Link></Button></p>}
      <div className={cn("flex min-w-0 flex-col gap-3 transition-opacity", reading && "opacity-70")} aria-busy={reading}>
        {isDoubt ? doubts?.rows.map((doubt) => <DoubtCard key={doubt.id} doubt={doubt} mayDecide={page.can.write} onDecided={() => void reload()} />)
          : page.rows.map((row) => {
            const urgent = choice.shelf === "new" && row.tone === "bad"
            const group = urgent ? "bad" : dayWords(row.at)
            const first = group !== last
            const afterBad = first && (last === "bad" || last === "")
            last = group
            return (
              <div key={row.id} className="contents">
                {first && <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 px-1">
                  <h2 className={cn("text-lg font-bold first-letter:uppercase", urgent && "text-red-800 dark:text-red-300")}>{urgent ? t("unhappyFirst") : group}</h2>
                  {urgent && page.can.write && <button type="button" data-testid="one-by-one-start" onClick={() => void oneByOne()} className="min-h-10 text-[15px] font-semibold text-orange-800 underline underline-offset-4 dark:text-orange-300">{t("oneByOne")}</button>}
                  {!urgent && afterBad && choice.shelf === "new" && page.can.write && page.calm > 1 && <button type="button" data-testid="all-calm-seen" disabled={closing} onClick={() => void closeCalm()} className="inline-flex min-h-10 items-center gap-1.5 text-[15px] font-semibold text-orange-800 underline underline-offset-4 disabled:opacity-60 dark:text-orange-300">{closing ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Check aria-hidden className="h-4 w-4" />}{t("allCalmSeen", { n: page.calm })}</button>}
                </div>}
                <FindingCard finding={row} brands={page.brands} can={page.can} open={openId === row.id} onToggle={() => setOpenId(openId === row.id ? null : row.id)} onChanged={changed} />
              </div>
            )
          })}
        {shown === 0 && !reading && (
          <section data-testid="findings-empty" className="flex flex-col items-center gap-2 rounded-2xl border bg-card px-5 py-12 text-center"><h2 className="text-xl font-bold">{said.length ? t("empty.filter") : t(`empty.${choice.shelf}`)}</h2><p className="max-w-[56ch] text-[15px] text-muted-foreground">{said.length ? t("empty.filterAbout") : t(`empty.${choice.shelf}About`)}</p></section>
        )}
      </div>
      {shown < total && take < 500 && <div className="flex flex-col items-center gap-1.5 py-2"><Button variant="outline" disabled={reading} data-testid="findings-more" onClick={() => setTake(Math.min(500, take + STEP))} className="h-11 text-[15px]">{t("moreRows", { n: Math.min(STEP, total - shown) })}</Button><p className="text-sm text-muted-foreground">{t("shownOf", { shown, total })}</p></div>}
    </div>
  )
}
