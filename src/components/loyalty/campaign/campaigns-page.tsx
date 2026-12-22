"use client"

/**
 * «Kampaniyalar» in the loyalty module: receipt campaigns with instant prizes.
 * One address for the list and for a campaign (`?id=`, `?tab=`), so a link to
 * the receipts waiting for a person can be sent to a colleague.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, ArrowRight, Camera, Download, Gift, Loader2, Pause, Play, Plus, QrCode, ReceiptText, Square, Trash2 } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { Button } from "@/components/ui/button"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import type { CampaignListRow, CampaignState } from "@/lib/loyalty/campaign/admin"
import { CampaignForm } from "./campaign-form"
import { CampaignOverview } from "./campaign-overview"
import { CampaignPrizes } from "./campaign-prizes"
import { CampaignReceipts } from "./campaign-receipts"
import { CampaignMark, Notice, ask, dayText } from "./campaign-parts"

const TABS = ["overview", "receipts", "prizes", "setup"] as const
type Tab = (typeof TABS)[number]

function openAddress(id: string | null, tab?: Tab) {
  const query = id ? `?id=${encodeURIComponent(id)}${tab && tab !== "overview" ? `&tab=${tab}` : ""}` : ""
  window.history.pushState(null, "", `/loyalty/campaigns${query}`)
}

export function CampaignsPage() {
  const params = useSearchParams()
  const id = params.get("id")
  const asked = params.get("tab")
  const tab = (TABS as readonly (string | null)[]).includes(asked) ? (asked as Tab) : "overview"
  if (id === "new") return <NewCampaign />
  return id ? <OneCampaign key={id} id={id} tab={tab} /> : <CampaignList />
}

function Back() {
  const t = useTranslations("slice2.loyaltyCampaigns")
  return <Button variant="ghost" size="sm" className="-ml-3 mb-2" onClick={() => openAddress(null)}><ArrowLeft /> {t("back")}</Button>
}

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
  const make = list?.mayManage ? <Button onClick={() => openAddress("new")} data-testid="campaign-new"><Plus /> {t("new")}</Button> : null

  return (
    <>
      <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold"><Gift className="h-8 w-8 text-primary" /> {t("title")}</h1>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">{list && list.campaigns.length > 0 && make}<HelpButton slug="loyalty-campaigns" variant="label" /></div>
      </header>
      {!list && !failed && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>}
      {failed && !list && <Notice tone="bad">{t("loadFailed")} <Button size="sm" variant="outline" className="ml-2" onClick={() => void load()}>{t("retry")}</Button></Notice>}
      {list?.campaigns.length === 0 && (
        <section className="rounded-xl border border-border bg-card p-6" data-testid="campaign-first">
          <h2 className="text-xl font-semibold">{t("first.title")}</h2>
          <p className="mt-1 max-w-prose text-sm leading-6 text-muted-foreground">{t("first.text")}</p>
          <ol className="my-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[QrCode, Camera, ReceiptText, Gift].map((Icon, index) => (
              <li key={index} className="flex gap-3">
                <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
                <div><p className="text-sm font-semibold">{t(`first.step${index + 1}`)}</p><p className="mt-0.5 text-sm text-muted-foreground">{t(`first.step${index + 1}Text`)}</p></div>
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
              <button type="button" onClick={() => openAddress(row.id)} className="flex h-full w-full flex-col gap-3 rounded-xl border border-border bg-card p-5 text-left transition hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" data-testid="campaign-row">
                <span className="flex w-full items-start justify-between gap-3"><b className="text-lg font-semibold">{row.name}</b><CampaignMark status={row.status} phase={row.phase} /></span>
                <span className="text-sm text-muted-foreground">{dayText(row.startsOn)} – {dayText(row.endsOn)}</span>
                <span className="mt-auto flex w-full flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                  <span>{t("list.receipts", { count: row.receipts })}</span>
                  <span>{t("list.won", { count: row.won })}</span>
                  {row.review > 0 && <span className="font-semibold text-amber-800 dark:text-amber-200">{t("list.review", { count: row.review })}</span>}
                  <span className="ml-auto inline-flex items-center gap-1 font-medium text-primary">{t("list.open")} <ArrowRight className="h-4 w-4" /></span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function NewCampaign() {
  const t = useTranslations("slice2.loyaltyCampaigns")
  return (
    <>
      <Back />
      <h1 className="mb-5 text-3xl font-bold">{t("new")}</h1>
      <CampaignForm state={null} onSaved={(id) => openAddress(id, "setup")} />
    </>
  )
}

function OneCampaign({ id, tab }: { id: string; tab: Tab }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const [state, setState] = useState<CampaignState | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState<"start" | "finish" | "delete" | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  // The form keeps what was typed while another tab is looked at.
  const [formSeen, setFormSeen] = useState(tab === "setup")
  useEffect(() => {
    if (tab === "setup") setFormSeen(true)
  }, [tab])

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
    if (!answer.ok) return setNote({ ok: false, text: answer.code === "BELOW_WON" ? t("errors.BELOW_WON", { prize: String(answer.body.prize ?? "") }) : t.has(`errors.${answer.code}`) ? t(`errors.${answer.code}`) : t("errors.FAILED") })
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
  return (
    <>
      <Back />
      <header className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-3 text-3xl font-bold">{state.name} <CampaignMark status={state.status} phase={state.phase} /></h1>
          <p className="mt-1 text-sm text-muted-foreground">{dayText(state.rules.startsOn)} – {dayText(state.rules.endsOn)}</p>
        </div>
        {state.mayManage && (
          <div className="flex flex-wrap gap-2">
            {state.status === "draft" && <Button onClick={() => setSure("start")} aria-disabled={busy} data-testid="campaign-start"><Play /> {t("start")}</Button>}
            {state.status === "paused" && !ended && <Button onClick={() => void act("resume")} aria-disabled={busy}><Play /> {t("resume")}</Button>}
            {state.figures.receipts.all > 0 && <Button variant="outline" asChild><a href={`/api/v1/loyalty-campaigns/${encodeURIComponent(id)}/export`} download data-testid="campaign-export"><Download /> {t("export")}</a></Button>}
            {state.status === "active" && !ended && <Button variant="outline" onClick={() => void act("pause")} aria-disabled={busy} data-testid="campaign-pause"><Pause /> {t("pause")}</Button>}
            {(state.status === "active" || state.status === "paused") && <Button variant="outline" onClick={() => setSure("finish")} aria-disabled={busy}><Square /> {t("finish")}</Button>}
            {state.status === "draft" && <Button variant="outline" onClick={() => setSure("delete")} aria-disabled={busy}><Trash2 /> {t("delete")}</Button>}
          </div>
        )}
      </header>

      {sure && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4" role="alertdialog" aria-label={t(sure)} data-testid="campaign-sure">
          <p className="min-w-0 flex-1 text-sm leading-6">{t(`sure.${sure}`)}</p>
          <Button variant={sure === "start" ? "default" : "destructive"} onClick={() => void act(sure)} aria-disabled={busy} data-testid="campaign-sure-yes">{t(`yes.${sure}`)}</Button>
          <Button variant="outline" onClick={() => setSure(null)}>{t("cancel")}</Button>
        </div>
      )}
      {note && <div className="mb-4"><Notice tone={note.ok ? "good" : "bad"} testId="campaign-note">{note.text}</Notice></div>}

      <div role="tablist" aria-label={state.name} className="mb-5 flex flex-wrap gap-1 border-b border-border">
        {TABS.map((key) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} data-testid={`campaign-tab-${key}`} onClick={() => openAddress(id, key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {t(`tabs.${key}`)}{key === "receipts" && state.figures.receipts.review > 0 ? ` · ${state.figures.receipts.review}` : ""}
          </button>
        ))}
      </div>

      {tab === "overview" && <CampaignOverview state={state} busy={busy} onTab={(next) => openAddress(id, next)} onAct={(action) => void act(action)} />}
      {tab === "receipts" && <CampaignReceipts id={id} mayManage={state.mayManage} waiting={state.figures.receipts.review} onChanged={() => void load()} />}
      {tab === "prizes" && <CampaignPrizes state={state} onChanged={() => void load()} />}
      {formSeen && (
        <div hidden={tab !== "setup"}>
          <CampaignForm state={state} onSaved={() => void load()} />
        </div>
      )}
    </>
  )
}
