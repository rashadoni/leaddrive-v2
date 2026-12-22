"use client"

/** A receipt campaign at a glance: what waits for a person, how far shoppers get, the days, the prizes, the QR. */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, Copy, Download, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { CampaignState } from "@/lib/loyalty/campaign/admin"
import { percentText, type RulesChange } from "@/lib/loyalty/campaign/rules"
import { Block, Notice, dayText, momentText } from "./campaign-parts"

export function useChangeText() {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const locale = useLocale()
  return (change: RulesChange): string => {
    const show = (value: string | number | undefined) =>
      value === undefined ? "" : change.what === "prize_chance" ? `${percentText(Number(value), locale)}%` : typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayText(value) : String(value)
    return t(`changes.${change.what}`, { name: change.name ?? "", from: show(change.from), to: show(change.to) })
  }
}

function Bar({ label, value, share, note }: { label: string; value: number; share: number; note?: string }) {
  return (
    <li>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm"><span>{label}</span><span className="tabular-nums"><b className="font-semibold">{value.toLocaleString("ru-RU")}</b>{note && <span className="ml-2 text-muted-foreground">{note}</span>}</span></div>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(value > 0 ? 1.5 : 0, Math.min(100, share * 100))}%` }} /></div>
    </li>
  )
}

export function CampaignOverview({ state, busy, onTab, onAct }: { state: CampaignState; busy: boolean; onTab: (tab: "receipts" | "prizes" | "setup") => void; onAct: (action: string) => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const changeText = useChangeText()
  const [copied, setCopied] = useState<"yes" | "no" | null>(null)
  const { figures } = state
  const widest = Math.max(figures.scans, figures.players, 1)
  const funnel = [
    ["scans", figures.scans],
    ["players", figures.players],
    ["senders", figures.senders],
    ["accepted", figures.accepted],
    ["winners", figures.winners],
  ] as const
  const busiest = Math.max(1, ...figures.days.map((row) => row.count))
  const refused = Math.max(1, figures.receipts.rejected)

  async function copy() {
    try {
      await navigator.clipboard.writeText(state.url ?? "")
      setCopied("yes")
    } catch {
      setCopied("no")
    }
  }

  return (
    <div className="space-y-5">
      {state.pending && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100" data-testid="campaign-pending">
          <h2 className="font-semibold">{t("pending.title")}</h2>
          <p className="mt-1 text-sm">{t("pending.by", { name: state.pending.byName, at: momentText(state.pending.at) })}</p>
          <ul className="my-3 list-disc space-y-1 pl-5 text-sm">{state.pending.changes.map((change, index) => <li key={index}>{changeText(change)}</li>)}</ul>
          {state.mayManage && (
            <div className="flex flex-wrap items-center gap-2">
              {state.pending.mine ? <p className="mr-2 text-sm font-medium">{t("pending.own")}</p> : <Button onClick={() => onAct("approve_change")} aria-disabled={busy} data-testid="campaign-approve-change">{t("pending.approve")}</Button>}
              <Button variant="outline" onClick={() => onAct("withdraw_change")} aria-disabled={busy}>{t("pending.withdraw")}</Button>
            </div>
          )}
        </section>
      )}
      {figures.receipts.review > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-5" data-testid="campaign-waiting">
          <div><p className="text-lg font-semibold">{t("waiting", { count: figures.receipts.review })}</p><p className="text-sm text-muted-foreground">{t("waitingText")}</p></div>
          <Button onClick={() => onTab("receipts")}>{t("waitingGo")} <ArrowRight /></Button>
        </div>
      )}
      {state.status === "draft" && <Notice tone="calm">{t("draftHint")}</Notice>}

      <div className="grid gap-5 lg:grid-cols-2">
        <Block title={t("funnel.title")} hint={t("funnel.hint")} testId="campaign-funnel">
          <ul className="space-y-3">{funnel.map(([key, value]) => <Bar key={key} label={t(`funnel.${key}`)} value={value} share={value / widest} />)}</ul>
        </Block>
        <Block title={t("receipts.title")}>
          <dl className="grid grid-cols-3 gap-3 text-center">
            {(["approved", "rejected", "review"] as const).map((key) => (
              <div key={key} className="min-w-0 rounded-lg bg-muted/60 px-1 py-3"><dd className="text-2xl font-semibold tabular-nums">{figures.receipts[key]}</dd><dt className="mt-0.5 break-words text-[11px] text-muted-foreground sm:text-xs">{t(`receipts.${key}`)}</dt></div>
            ))}
          </dl>
          {figures.reasons.length > 0 && (
            <>
              <h3 className="mb-2 mt-5 text-sm font-semibold">{t("receipts.why")}</h3>
              <ul className="space-y-3">{figures.reasons.slice(0, 5).map((row) => <Bar key={row.reason} label={t(`reasons.${row.reason}`)} value={row.count} share={row.count / refused} />)}</ul>
            </>
          )}
        </Block>
        <Block title={t("days.title")}>
          {figures.days.length === 0 ? <p className="text-sm text-muted-foreground">{t("days.none")}</p> : (
            <ul className="flex h-44 items-end gap-1" aria-label={t("days.title")}>
              {figures.days.map((row) => (
                <li key={row.day} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${dayText(row.day)} — ${row.count}`}>
                  <span className="text-xs tabular-nums">{figures.days.length <= 16 ? row.count : ""}</span>
                  <span className="w-full max-w-10 rounded-t bg-primary" style={{ height: `${Math.max(3, (row.count / busiest) * 100)}%` }} />
                  <span className="text-[11px] tabular-nums text-muted-foreground">{row.day.slice(8)}</span>
                </li>
              ))}
            </ul>
          )}
        </Block>
        <Block title={t("stock.title")} action={<Button size="sm" variant="outline" onClick={() => onTab("prizes")}>{t("stock.go")}</Button>}>
          <ul className="space-y-3">
            {state.rules.prizes.map((prize) => {
              const own = figures.prizes.find((row) => row.id === prize.id)
              return <Bar key={prize.id} label={prize.name} value={prize.total - (own?.won ?? 0)} share={(prize.total - (own?.won ?? 0)) / prize.total} note={t("stock.of", { total: prize.total })} />
            })}
          </ul>
        </Block>
      </div>

      {state.url && (
        <Block title={t("qr.title")} hint={state.status === "draft" ? t("qr.draft") : t("qr.hint")} testId="campaign-qr">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made by the server */}
            {state.qr && <img src={state.qr} alt={t("qr.alt")} width={168} height={168} className="h-42 w-42 shrink-0 self-start rounded-lg border border-border bg-white p-1" />}
            <div className="min-w-0 flex-1 space-y-3">
              <p className="select-all break-all rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs" data-testid="campaign-url">{state.url}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" asChild><a href={`/api/v1/loyalty-campaigns/${encodeURIComponent(state.id)}/qr`} download><Download /> {t("qr.download")}</a></Button>
                <Button size="sm" variant="outline" onClick={() => void copy()}><Copy /> {copied === "yes" ? t("qr.copied") : t("qr.copy")}</Button>
                {state.status !== "draft" && <Button size="sm" variant="outline" asChild><a href={state.url} target="_blank" rel="noopener noreferrer"><ExternalLink /> {t("qr.open")}</a></Button>}
              </div>
              {copied === "no" && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{t("qr.copyFailed")}</p>}
              <p className="text-sm text-muted-foreground">{state.stores.length > 0 ? t("qr.stores", { count: state.stores.length }) : t("qr.noStores")} <button type="button" className="font-medium text-primary underline-offset-4 hover:underline" onClick={() => onTab("setup")}>{t("qr.storesGo")}</button></p>
            </div>
          </div>
        </Block>
      )}
    </div>
  )
}
