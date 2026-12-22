"use client"

/** A receipt campaign at a glance: what to do now, the shopper's way in pictures, the days, the prizes, the QR to print. */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, BarChart3, CheckCircle2, CircleX, Copy, Download, ExternalLink, Gift, MapPin, Printer, QrCode, ReceiptText, Smartphone, SlidersHorizontal, type LucideIcon } from "lucide-react"
import { IconTile, type Tint } from "@/components/loyalty/guided/guided"
import { Button } from "@/components/ui/button"
import type { CampaignState } from "@/lib/loyalty/campaign/admin"
import { percentText, type RulesChange } from "@/lib/loyalty/campaign/rules"
import { Block, dayText, momentText } from "./campaign-parts"

export function useChangeText() {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const locale = useLocale()
  return (change: RulesChange): string => {
    const show = (value: string | number | undefined) =>
      value === undefined ? "" : change.what === "prize_chance" ? `${percentText(Number(value), locale)}%` : typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayText(value) : String(value)
    return t(`changes.${change.what}`, { name: change.name ?? "", from: show(change.from), to: show(change.to) })
  }
}

function Bar({ label, value, share, note, icon }: { label: string; value: number; share: number; note?: string; icon?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      {icon}
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 break-words">{label}</span><span className="shrink-0 tabular-nums"><b className="font-semibold">{value.toLocaleString("ru-RU")}</b>{note && <span className="ml-1.5 text-muted-foreground">{note}</span>}</span></div>
        <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(value > 0 ? 1.5 : 0, Math.min(100, share * 100))}%` }} /></div>
      </div>
    </li>
  )
}

/** One thing that waits for a person: what it is and the one button that settles it. */
function Todo({ icon, tint, title, children, action, testId }: { icon: LucideIcon; tint: Tint; title: string; children?: React.ReactNode; action?: React.ReactNode; testId?: string }) {
  return (
    <li className="flex flex-wrap items-start gap-4 py-4 first:pt-0 last:pb-0" data-testid={testId}>
      <IconTile icon={icon} tint={tint} />
      <div className="min-w-48 flex-1 self-center"><p className="font-semibold leading-snug">{title}</p>{children && <div className="mt-0.5 text-sm leading-6 text-muted-foreground">{children}</div>}</div>
      {action && <div className="flex flex-wrap gap-2 self-center">{action}</div>}
    </li>
  )
}

const WAY: Array<{ key: "scans" | "players" | "senders" | "accepted" | "winners"; icon: LucideIcon; tint: Tint }> = [
  { key: "scans", icon: QrCode, tint: "teal" },
  { key: "players", icon: Smartphone, tint: "stone" },
  { key: "senders", icon: ReceiptText, tint: "amber" },
  { key: "accepted", icon: CheckCircle2, tint: "green" },
  { key: "winners", icon: Gift, tint: "orange" },
]

/** A prize this close to its end is worth saying before it runs out. */
const FEW_LEFT = 0.1

export function CampaignOverview({ state, busy, onTab, onAct }: { state: CampaignState; busy: boolean; onTab: (tab: "receipts" | "prizes" | "setup") => void; onAct: (action: string) => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const changeText = useChangeText()
  const [copied, setCopied] = useState<"yes" | "no" | null>(null)
  const { figures, pending } = state
  const busiest = Math.max(1, ...figures.days.map((row) => row.count))
  const refused = Math.max(1, figures.receipts.rejected)
  const stock = state.rules.prizes.map((prize) => ({ ...prize, left: prize.total - (figures.prizes.find((row) => row.id === prize.id)?.won ?? 0) }))
  const few = state.phase === "open" ? stock.filter((prize) => prize.left <= prize.total * FEW_LEFT) : []
  const review = figures.receipts.review
  const quiet = !pending && review === 0 && few.length === 0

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
      <Block title={t("now.title")} testId="campaign-now">
        <ul className="divide-y divide-border">
          {pending && (
            <Todo icon={SlidersHorizontal} tint="amber" title={t("pending.title")} testId="campaign-pending" action={state.mayManage && (
              <>
                <Button variant="outline" onClick={() => onAct("withdraw_change")} aria-disabled={busy}>{t("pending.withdraw")}</Button>
                {!pending.mine && <Button onClick={() => onAct("approve_change")} aria-disabled={busy} data-testid="campaign-approve-change">{t("pending.approve")}</Button>}
              </>
            )}>
              <p className="font-medium text-foreground">{pending.changes.map(changeText).join("; ")}</p>
              <p>{t("pending.by", { name: pending.byName, at: momentText(pending.at) })}{pending.mine && state.mayManage ? ` ${t("pending.own")}` : ""}</p>
            </Todo>
          )}
          {review > 0 && <Todo icon={ReceiptText} tint="green" title={t("waiting", { count: review })} testId="campaign-waiting" action={<Button onClick={() => onTab("receipts")}>{t("waitingGo")} <ArrowRight /></Button>}>{t("waitingText")}</Todo>}
          {few.map((prize) => <Todo key={prize.id} icon={Gift} tint="orange" title={prize.left > 0 ? t("now.few", { prize: prize.name, count: prize.left }) : t("now.gone", { prize: prize.name })} testId="campaign-few" action={state.mayManage && <Button variant="outline" onClick={() => onTab("setup")}>{t("now.fewGo")}</Button>}>{t("now.fewText")}</Todo>)}
          {quiet && <Todo icon={CheckCircle2} tint="green" title={figures.receipts.all > 0 ? t("now.quiet") : t("now.first")} testId="campaign-quiet">{figures.receipts.all > 0 ? t("now.quietText") : t("now.firstText")}</Todo>}
        </ul>
      </Block>

      {state.url && figures.receipts.all === 0 && <QrBlock state={state} copied={copied} onCopy={() => void copy()} onTab={onTab} />}

      <Block title={t("funnel.title")} hint={t("funnel.hint")} testId="campaign-funnel">
        <ol className="grid gap-4 sm:grid-cols-5 sm:gap-0">
          {WAY.map((step, index) => {
            const value = figures[step.key]
            const before = index > 0 ? figures[WAY[index - 1].key] : 0
            return (
              <li key={step.key} className="relative flex items-center gap-4 sm:block sm:pr-3 sm:text-center">
                {index > 0 && (
                  <span className="absolute left-0 top-[14px] hidden -translate-x-[calc(50%+6px)] flex-col items-center text-muted-foreground sm:flex" aria-hidden>
                    <ArrowRight className="h-5 w-5" />
                    {before > 0 && <span className="mt-0.5 text-xs font-medium tabular-nums">{Math.min(100, Math.round((value / before) * 100))}%</span>}
                  </span>
                )}
                <IconTile icon={step.icon} tint={step.tint} size="lg" className="sm:mx-auto" />
                <div className="flex min-w-0 flex-1 items-baseline justify-between gap-3 sm:mt-3 sm:block">
                  <b className="order-2 text-3xl font-bold tabular-nums tracking-tight">{value.toLocaleString("ru-RU")}</b>
                  <span className="block text-sm leading-5 text-muted-foreground sm:mt-0.5">{t(`funnel.${step.key}`)}</span>
                </div>
              </li>
            )
          })}
        </ol>
      </Block>

      <div className="grid gap-5 lg:grid-cols-2">
        <Block title={t("days.title")} icon={BarChart3} tint="amber">
          {figures.days.length === 0 ? <p className="text-sm text-muted-foreground">{t("days.none")}</p> : (
            <ul className="flex h-48 items-end gap-0.5 sm:gap-1" aria-label={t("days.title")}>
              {figures.days.map((row) => (
                <li key={row.day} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${dayText(row.day)} — ${row.count}`}>
                  <span className="text-[11px] font-medium tabular-nums sm:text-xs">{figures.days.length <= 16 ? row.count : ""}</span>
                  <span className="w-full max-w-10 rounded-t-md bg-primary" style={{ height: `${Math.max(3, (row.count / busiest) * 100)}%` }} />
                  <span className="text-[11px] tabular-nums text-muted-foreground">{row.day.slice(8)}</span>
                </li>
              ))}
            </ul>
          )}
        </Block>
        <Block title={t("stock.title")} icon={Gift} tint="orange" action={<Button size="sm" variant="outline" onClick={() => onTab("prizes")}>{t("stock.go")}</Button>}>
          <ul className="space-y-4">{stock.map((prize) => <Bar key={prize.id} label={prize.name} value={prize.left} share={prize.left / prize.total} note={t("stock.of", { total: prize.total })} />)}</ul>
        </Block>
        {figures.reasons.length > 0 && (
          <Block title={t("receipts.why")} hint={t("receipts.whyHint", { count: figures.receipts.rejected, all: figures.receipts.all })} icon={CircleX} tint="rose" className="lg:col-span-2">
            <ul className="grid gap-x-10 gap-y-4 lg:grid-cols-2">{figures.reasons.slice(0, 6).map((row) => <Bar key={row.reason} label={t(`reasons.${row.reason}`)} value={row.count} share={row.count / refused} />)}</ul>
          </Block>
        )}
      </div>

      {state.url && figures.receipts.all > 0 && <QrBlock state={state} copied={copied} onCopy={() => void copy()} onTab={onTab} />}
    </div>
  )
}

function QrBlock({ state, copied, onCopy, onTab }: { state: CampaignState; copied: "yes" | "no" | null; onCopy: () => void; onTab: (tab: "setup") => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns.qr")
  const how: Array<[string, LucideIcon]> = [["how1", Download], ["how2", Printer], ["how3", MapPin]]
  return (
    <Block title={t("title")} hint={t("hint")} icon={QrCode} tint="teal" testId="campaign-qr">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
        <div className="shrink-0 self-center rounded-2xl bg-[#ffc62e] p-4 text-center text-[#1b1404]">
          <p className="mb-2 max-w-44 break-words text-sm font-bold">{state.name}</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made by the server */}
          {state.qr && <img src={state.qr} alt={t("alt")} width={176} height={176} className="h-44 w-44 rounded-xl bg-white p-1.5" />}
        </div>
        <div className="min-w-0 flex-1 space-y-4">
          <ol className="grid gap-3">
            {how.map(([key, Icon], index) => <li key={key} className="flex items-center gap-3 text-[15px]"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted"><Icon className="h-4 w-4" aria-hidden /></span><span><b className="font-semibold">{index + 1}.</b> {t(key)}</span></li>)}
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button asChild><a href={`/api/v1/loyalty-campaigns/${encodeURIComponent(state.id)}/qr`} download><Download /> {t("download")}</a></Button>
            <Button variant="outline" asChild><a href={state.url ?? "#"} target="_blank" rel="noopener noreferrer"><ExternalLink /> {t("open")}</a></Button>
            <Button variant="outline" onClick={onCopy}><Copy /> {copied === "yes" ? t("copied") : t("copy")}</Button>
          </div>
          {copied === "no" && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{t("copyFailed")}</p>}
          <p className="select-all break-all font-mono text-xs text-muted-foreground" data-testid="campaign-url">{state.url}</p>
          <p className="text-sm text-muted-foreground">{state.stores.length > 0 ? t("stores", { count: state.stores.length }) : t("noStores")} <button type="button" className="font-medium text-orange-700 underline-offset-4 hover:underline dark:text-orange-300" onClick={() => onTab("setup")}>{t("storesGo")}</button></p>
        </div>
      </div>
    </Block>
  )
}
