"use client"

/**
 * «Kampaniyalar» in the loyalty module: receipt campaigns with instant prizes.
 * One address for the list and for a campaign (`?id=`, `?tab=`), so a link to
 * the receipts waiting for a person can be sent to a colleague.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, ArrowRight, Camera, ChevronDown, Download, Flag, Gift, LayoutDashboard, ListChecks, Loader2, Pause, Play, Plus, QrCode, ReceiptText, Tags, Trash2, type LucideIcon } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { IconTile, type Tint } from "@/components/loyalty/guided/guided"
import { RecordEditButton } from "@/components/record-actions/record-title"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import type { CampaignListRow, CampaignState } from "@/lib/loyalty/campaign/admin"
import { daysBetween, localDay } from "./campaign-draft"
import { CampaignEnded, EndedRow } from "./campaign-ended"
import { CampaignForm } from "./campaign-form"
import { CampaignLog } from "./campaign-log"
import { CampaignOverview } from "./campaign-overview"
import { CampaignPending } from "./campaign-pending"
import { CampaignPrices } from "./campaign-prices"
import { CampaignPrizes } from "./campaign-prizes"
import { CampaignReceipts } from "./campaign-receipts"
import { CampaignMark, Notice, ask, dayText } from "./campaign-parts"

const TABS = ["overview", "receipts", "prices", "prizes", "setup"] as const
type Tab = (typeof TABS)[number]
/** What the page says on opening a campaign just made: it started, or why it could not. */
type Greeting = { id: string; ok: boolean; code: string } | null

function openAddress(id: string | null, tab?: Tab) {
  const query = id ? `?id=${encodeURIComponent(id)}${tab && tab !== "overview" ? `&tab=${tab}` : ""}` : ""
  window.history.pushState(null, "", `/loyalty/campaigns${query}`)
}

export function CampaignsPage() {
  const params = useSearchParams()
  const [greeting, setGreeting] = useState<Greeting>(null)
  const id = params.get("id")
  const asked = params.get("tab")
  const tab = (TABS as readonly (string | null)[]).includes(asked) ? (asked as Tab) : "overview"
  if (id === "new") return <NewCampaign onMade={(made) => { setGreeting(made); openAddress(made.id) }} />
  return id ? <OneCampaign key={id} id={id} tab={tab} greeting={greeting?.id === id ? greeting : null} /> : <CampaignList />
}

function Back() {
  const t = useTranslations("slice2.loyaltyCampaigns")
  return <Button variant="ghost" size="sm" className="-ml-3 mb-2" onClick={() => openAddress(null)}><ArrowLeft /> {t("back")}</Button>
}

const HOW: Array<{ icon: LucideIcon; tint: Tint }> = [{ icon: QrCode, tint: "teal" }, { icon: Camera, tint: "amber" }, { icon: ReceiptText, tint: "green" }, { icon: Gift, tint: "orange" }]

function CampaignList() {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const [list, setList] = useState<{ campaigns: CampaignListRow[]; mayManage: boolean } | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    const answer = await ask<{ campaigns: CampaignListRow[]; mayManage: boolean }>("")
    setFailed(!answer.ok)
    if (answer.ok) setList(answer.data)
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  const make = list?.mayManage ? <Button size="lg" className="px-6" onClick={() => openAddress("new")} data-testid="campaign-new"><Plus /> {t("new")}</Button> : null

  return (
    <>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <IconTile icon={Gift} tint="orange" size="lg" />
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{t("title")}</h1>
            <p className="mt-1 max-w-prose text-[15px] leading-6 text-muted-foreground">{t("subtitle")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2"><HelpButton slug="loyalty-campaigns" variant="label" />{list && list.campaigns.length > 0 && make}</div>
      </header>
      {!list && !failed && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>}
      {failed && !list && <Notice tone="bad">{t("loadFailed")} <Button size="sm" variant="outline" className="ml-2" onClick={() => void load()}>{t("retry")}</Button></Notice>}
      {list?.campaigns.length === 0 && (
        <section className="rounded-2xl border border-border bg-card p-6 sm:p-8" data-testid="campaign-first">
          <h2 className="text-2xl font-bold tracking-tight">{t("first.title")}</h2>
          <p className="mt-1.5 max-w-prose text-[15px] leading-6 text-muted-foreground">{t("first.text")}</p>
          <ol className="my-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0">
            {HOW.map((step, index) => (
              <li key={index} className="relative flex gap-3.5 lg:block lg:pr-6">
                {index < 3 && <ArrowRight className="absolute right-3 top-4 hidden h-5 w-5 text-muted-foreground/60 lg:block" aria-hidden />}
                <IconTile icon={step.icon} tint={step.tint} size="lg" />
                <div className="lg:mt-3"><p className="font-semibold">{t(`first.step${index + 1}`)}</p><p className="mt-0.5 text-sm leading-5 text-muted-foreground">{t(`first.step${index + 1}Text`)}</p></div>
              </li>
            ))}
          </ol>
          {make ?? <p className="text-sm text-muted-foreground">{t("askManager")}</p>}
        </section>
      )}
      {list && list.campaigns.length > 0 && (
        <ul className="grid gap-4 lg:grid-cols-2">
          {list.campaigns.map((row, index) => (
            <li key={row.id} className={list.campaigns.length % 2 === 1 && index === list.campaigns.length - 1 ? "lg:col-span-2" : ""}>
              <button type="button" onClick={() => openAddress(row.id)} className="group flex h-full w-full flex-col gap-4 rounded-2xl border border-border bg-card p-5 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:p-6" data-testid="campaign-row">
                <span className="flex w-full items-start gap-4 max-sm:flex-wrap max-sm:gap-x-3 max-sm:gap-y-2">
                  <IconTile icon={Gift} tint={row.phase === "open" ? "orange" : "stone"} />
                  <span className="min-w-36 flex-1"><b className="block break-words text-lg font-semibold leading-snug">{row.name}</b>{!row.ended && <span className="mt-0.5 block text-sm text-muted-foreground">{dayText(row.startsOn)} – {dayText(row.endsOn)}</span>}</span>
                  {!row.ended && <CampaignMark status={row.status} phase={row.phase} />}
                </span>
                {row.phase === "open" && <Progress from={row.startsOn} to={row.endsOn} />}
                {row.ended && <EndedRow ended={row.ended} />}
                <span className="mt-auto flex w-full flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                  <span className="inline-flex items-center gap-1.5"><ReceiptText className="h-4 w-4 text-muted-foreground" aria-hidden />{t("list.receipts", { count: row.receipts })}</span>
                  <span className="inline-flex items-center gap-1.5"><Gift className="h-4 w-4 text-muted-foreground" aria-hidden />{t("list.won", { count: row.won })}</span>
                  {row.review > 0 && <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-900 dark:bg-amber-950/60 dark:text-amber-100"><ListChecks className="h-4 w-4" aria-hidden />{t("list.review", { count: row.review })}</span>}
                  <span className="ml-auto inline-flex items-center gap-1 font-semibold text-orange-700 dark:text-orange-300">{t("list.open")} <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden /></span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** How far into its days a campaign is. */
function Progress({ from, to, today = localDay() }: { from: string; to: string; today?: string }) {
  const t = useTranslations("slice2.loyaltyCampaigns.progress")
  const all = daysBetween(from, to) ?? 1
  const now = Math.min(all, daysBetween(from, today) ?? 0)
  return (
    <span className="block w-full">
      <span className="mb-1.5 flex justify-between gap-3 text-sm"><span className="font-medium">{t("day", { day: now, all })}</span><span className="text-muted-foreground">{all - now > 0 ? t("left", { count: all - now }) : t("last")}</span></span>
      <span className="block h-2 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${(now / all) * 100}%` }} /></span>
    </span>
  )
}

function NewCampaign({ onMade }: { onMade: (made: NonNullable<Greeting>) => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  return (
    <>
      <Back />
      <h1 className="mb-4 text-3xl font-bold tracking-tight">{t("new")}</h1>
      <CampaignForm state={null} onSaved={(id, start) => onMade({ id, ok: typeof start === "string", code: typeof start === "string" ? start : start.failed })} />
    </>
  )
}

const TAB_LOOK: Record<Tab, { icon: LucideIcon; tint: Tint }> = {
  overview: { icon: LayoutDashboard, tint: "stone" },
  receipts: { icon: ReceiptText, tint: "green" },
  prices: { icon: Tags, tint: "teal" },
  prizes: { icon: Gift, tint: "orange" },
  setup: { icon: ListChecks, tint: "amber" },
}

function OneCampaign({ id, tab, greeting }: { id: string; tab: Tab; greeting: Greeting }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const tc = useTranslations("common")
  const [state, setState] = useState<CampaignState | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState<"finish" | "delete" | null>(null)
  const said = (code: string, body: Record<string, unknown> = {}) => (code === "BELOW_WON" ? t("errors.BELOW_WON", { prize: String(body.prize ?? "") }) : t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.FAILED"))
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(() => greeting && (greeting.ok ? { ok: true, text: greeting.code === "started" ? t("done.start") : t("done.create") } : { ok: false, text: said(greeting.code) }))
  // The form keeps what was typed while another tab is looked at.
  const [formSeen, setFormSeen] = useState(tab === "setup")
  useEffect(() => {
    if (tab === "setup") setFormSeen(true)
  }, [tab])
  // «Redaktə et» leads to the form itself: on a laptop it begins under the edge of the window.
  const setup = useRef<HTMLDivElement>(null)
  const toForm = useRef(false)
  const showForm = () => setup.current?.scrollIntoView?.({ behavior: "smooth", block: "start" })
  useEffect(() => {
    if (tab !== "setup" || !formSeen || !toForm.current) return
    toForm.current = false
    showForm()
  }, [tab, formSeen])
  function edit() {
    if (tab === "setup") return showForm()
    toForm.current = true
    openAddress(id, "setup")
  }

  // A change just sent is not in effect: the page goes up to where it says so, once the campaign is read again.
  const banner = useRef<HTMLDivElement>(null)
  const toBanner = useRef(false)
  const waitingSince = state?.pending?.at
  useEffect(() => {
    if (!waitingSince || !toBanner.current) return
    toBanner.current = false
    banner.current?.scrollIntoView?.({ behavior: "smooth", block: "start" })
  }, [waitingSince])

  // Only the newest read counts: one the 20-second check began before «Başlat» must not bring the draft back after it.
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    const answer = await ask<CampaignState>(`/${encodeURIComponent(id)}`)
    if (read !== reads.current) return
    setFailed(answer.ok ? null : answer.code)
    if (answer.ok) setState(answer.data)
  }, [id])
  useEffect(() => startVisibleInterval(() => void load(), 20_000, { firstTickAfterMs: 0 }), [load])

  async function act(action: string) {
    if (busy) return
    setBusy(true)
    setNote(null)
    const answer = await ask(`/${encodeURIComponent(id)}/action`, { action })
    setSure(null)
    setBusy(false)
    if (!answer.ok) return setNote({ ok: false, text: said(answer.code, answer.body) })
    if (action === "delete") return openAddress(null)
    await load()
    setNote({ ok: true, text: t(`done.${action}`) })
  }

  if (!state) {
    return (
      <>
        <Back />
        {failed ? <Notice tone="bad">{failed === "NOT_FOUND" ? t("notFound") : t("loadFailed")} <Button size="sm" variant="outline" className="ml-2" onClick={() => void load()}>{t("retry")}</Button></Notice> : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>}
      </>
    )
  }

  const ended = state.phase === "over"
  const draft = state.status === "draft"
  const { figures } = state
  const inTab: Record<Tab, string> = {
    overview: t("tabSays.overview", { count: figures.receipts.all }),
    receipts: figures.receipts.review > 0 ? t("tabSays.receipts", { count: figures.receipts.review }) : t("tabSays.receiptsNone"),
    prices: t("tabSays.prices"),
    prizes: t("tabSays.prizes", { won: figures.won, handed: figures.handed }),
    setup: t("tabSays.setup"),
  }
  const saved = (_: string, start: "started" | "saved" | "proposed" | { failed: string }) => {
    toBanner.current = start === "proposed"
    if (start === "started") setNote({ ok: true, text: t("done.start") })
    else if (typeof start === "object") setNote({ ok: false, text: said(start.failed) })
    void load()
  }
  return (
    <>
      <Back />
      <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-4">
          <IconTile icon={Gift} tint={state.phase === "open" ? "orange" : "stone"} size="lg" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <h1 className="min-w-0 break-words text-3xl font-bold leading-tight tracking-tight">{state.name}</h1>
              {state.mayManage && !draft && state.status !== "finished" && <RecordEditButton label={tc("edit")} hint={t("editHint")} onClick={edit} testId="campaign-edit" />}
            </div>
            {!state.ended && <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground"><CampaignMark status={state.status} phase={state.phase} /> {dayText(state.rules.startsOn)} – {dayText(state.rules.endsOn)}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {state.mayManage && state.status === "paused" && !ended && <Button onClick={() => void act("resume")} aria-disabled={busy}><Play /> {t("resume")}</Button>}
          {state.mayManage && figures.receipts.all > 0 && <Button variant="outline" asChild><a href={`/api/v1/loyalty-campaigns/${encodeURIComponent(id)}/export`} download data-testid="campaign-export"><Download /> {t("export")}</a></Button>}
          {state.mayManage && state.status === "active" && !ended && <Button variant="outline" onClick={() => void act("pause")} aria-disabled={busy} data-testid="campaign-pause"><Pause /> {t("pause")}</Button>}
          {state.mayManage && draft && <Button variant="outline" onClick={() => setSure("delete")} aria-disabled={busy}><Trash2 /> {t("delete")}</Button>}
          {state.mayManage && (state.status === "active" || state.status === "paused") && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" data-testid="campaign-more">{t("moreActions")} <ChevronDown /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                <DropdownMenuItem onSelect={() => setSure("finish")} className="items-start gap-3 p-3" data-testid="campaign-finish">
                  <Flag className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span><b className="block font-semibold">{t("finish")}</b><span className="text-muted-foreground">{t("finishText")}</span></span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>

      {sure && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4 pl-5" role="alertdialog" aria-label={t(sure)} data-testid="campaign-sure">
          <p className="min-w-0 flex-1 text-sm leading-6">{t(`sure.${sure}`)}</p>
          <Button variant="outline" onClick={() => setSure(null)}>{t("cancel")}</Button>
          <Button variant="destructive" onClick={() => void act(sure)} aria-disabled={busy} data-testid="campaign-sure-yes">{t(`yes.${sure}`)}</Button>
        </div>
      )}
      {note && <div className="mb-4"><Notice tone={note.ok ? "good" : "bad"} testId="campaign-note">{note.text}</Notice></div>}

      {draft ? <CampaignForm state={state} onSaved={saved} /> : (
        <>
          {state.ended && <CampaignEnded state={state} ended={state.ended} />}
          {state.pending && state.status !== "finished" && <div ref={banner} className="scroll-mt-4"><CampaignPending state={state} busy={busy} onAct={(action) => void act(action)} /></div>}
          {state.phase === "open" && <div className="mb-5 rounded-2xl border border-border bg-card px-5 py-4 sm:px-6"><Progress from={state.rules.startsOn} to={state.rules.endsOn} today={state.today} /></div>}
          {/* Five in a row where the page is wide enough, else three over two: no tile is left alone. */}
          <div className="@container mb-5"><div role="tablist" aria-label={state.name} className="grid grid-cols-2 gap-2 @max-[620px]:*:last:col-span-2 @[620px]:grid-cols-6 @[620px]:@max-[1030px]:*:col-span-3 @[620px]:@max-[1030px]:*:nth-[-n+3]:col-span-2 @[1030px]:grid-cols-5">
            {TABS.map((key) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} data-testid={`campaign-tab-${key}`} onClick={() => openAddress(id, key)}
                className={`flex min-w-0 items-center gap-3 rounded-2xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${tab === key ? "border-primary bg-orange-50 dark:bg-orange-950/30" : "border-border bg-card hover:border-primary/50"}`}>
                <IconTile icon={TAB_LOOK[key].icon} tint={TAB_LOOK[key].tint} className="hidden sm:grid" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold leading-snug">{t(`tabs.${key}`)}</span>
                  <span className={`mt-0.5 block text-xs leading-4 sm:line-clamp-2 sm:text-sm sm:leading-5 ${key === "receipts" && figures.receipts.review > 0 ? "font-semibold text-amber-800 dark:text-amber-200" : "text-muted-foreground"}`}>{inTab[key]}</span>
                </span>
              </button>
            ))}
          </div></div>

          {tab === "overview" && <CampaignOverview state={state} onTab={(next) => openAddress(id, next)} />}
          {tab === "receipts" && <CampaignReceipts id={id} mayManage={state.mayManage} waiting={figures.receipts.review} counts={{ ...figures.receipts, winners: figures.won }} onChanged={() => void load()} />}
          {tab === "prices" && <CampaignPrices id={id} receipts={figures.receipts.all - figures.receipts.review} />}
          {tab === "prizes" && <CampaignPrizes state={state} onChanged={() => void load()} />}
          {formSeen && (
            <div ref={setup} hidden={tab !== "setup"} className="scroll-mt-4 space-y-5">
              <CampaignForm state={state} onSaved={saved} />
              <CampaignLog log={state.log} />
            </div>
          )}
        </>
      )}
    </>
  )
}
