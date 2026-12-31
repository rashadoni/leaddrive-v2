"use client"

/** The dark band: how many invoices wait for our answer and since when, beside what the month brought and whom to look at. */
import type { ReactNode } from "react"
import { ArrowRight, ExternalLink, RefreshCw } from "lucide-react"
import { HERO, LIGHT, QUIET } from "@/components/invoices/board/kit"
import type { EQaimeBoard } from "@/lib/finance/e-qaime-board-store"
import { cn } from "@/lib/utils"
import { PORTAL_URL, useEQaimeWords } from "./kit"

const LINE = "grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"

export function EQaimeHero({ data, canWrite, onSide, onChecks, onRefresh, band }: { data: EQaimeBoard; band?: ReactNode; canWrite: boolean; onSide: (side: "inbox" | "outbox") => void; onChecks: () => void; onRefresh: () => void }) {
  const { t, money, bare, moment, period } = useEQaimeWords()
  const { waiting, month, risky, lastSync } = data
  const refresh = (main: boolean) => <button type="button" className={cn(main ? LIGHT : QUIET, "max-[480px]:w-full")} data-testid="hero-refresh" onClick={onRefresh}><RefreshCw aria-hidden />{t(main ? "hero.refreshFrom" : "hero.refresh")}</button>
  const icon = (src: string) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className="h-[34px] w-[34px] rounded-[10px] bg-[#fff8f1] p-1" />
  )
  const side = (id: "bought" | "sold") => (
    <button type="button" className={LINE} data-testid={`hero-${id}`} onClick={() => onSide(id === "bought" ? "inbox" : "outbox")}>
      {icon(`/icons/accounting/${id === "bought" ? "pay" : "in"}.svg`)}
      <span className="min-w-0"><b className="block text-[15px] font-semibold leading-snug">{t(`hero.${id}`)}</b><small className="block text-[13.5px] leading-snug text-[#dcc9ba]">{t("hero.side", { count: month[id].count, vat: bare(month[id].vat) })}</small></span>
      <strong className="whitespace-nowrap text-[15px] font-bold tabular-nums @[1010px]:text-[16.5px]">{money(month[id].sum)}</strong>
    </button>
  )
  return (
    <section className={HERO} data-testid="eqaime-hero">
      <div className="grid gap-5 p-4 @[760px]:gap-7 @[760px]:p-7 @[860px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="flex flex-col items-start justify-center gap-2">
          {lastSync && <p className="grid grid-cols-[9px_minmax(0,1fr)] items-baseline gap-2.5 text-[14.5px] font-medium text-[#dcc9ba]"><i aria-hidden className="h-[9px] w-[9px] rounded-full bg-[#6fd39d]" /><span data-testid="hero-read">{t("hero.read", { when: moment(lastSync.at) })}{lastSync.by && `, ${lastSync.by}`}</span></p>}
          <h2 className="text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]" data-testid="hero-title">{waiting.count > 0 ? t("hero.waits", { count: waiting.count }) : t(lastSync ? "hero.calm" : "hero.none")}</h2>
          <p className="max-w-[56ch] text-pretty text-[#dcc9ba]">{waiting.count > 0 ? t.rich("hero.waitsText", { sum: money(waiting.sum), days: waiting.days, b: (chunk) => <b className="font-semibold text-[#fff8f2]">{chunk}</b> }) : t(lastSync ? "hero.calmText" : "hero.noneText")}</p>
          {/* Who only reads has nothing to answer or to bring in. */}
          {canWrite && <div className="mt-2 flex w-full flex-wrap gap-2.5">
            {waiting.count > 0 && <a href={PORTAL_URL} target="_blank" rel="noopener noreferrer" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="hero-answer"><ExternalLink aria-hidden />{t("hero.answer")}</a>}
            {/* The band below has the same press. */}
            {!band && refresh(waiting.count === 0)}
          </div>}
        </div>
        <div className="grid content-center gap-0.5 border-t border-white/15 pt-3.5 @[860px]:border-l @[860px]:border-t-0 @[860px]:pl-5 @[860px]:pt-0">
          <p className="px-3 pb-1 text-[14.5px] text-[#dcc9ba]">{t("hero.month", { month: period(month.id, data.today) })}</p>
          {side("bought")}{side("sold")}
          <button type="button" className={LINE} data-testid="hero-checks" onClick={onChecks}>
            {icon("/icons/kabinet/approvals.svg")}
            <span className="min-w-0"><b className="block text-[15px] font-semibold leading-snug">{t("hero.checks")}</b><small className={cn("block text-[13.5px] leading-snug [overflow-wrap:anywhere]", risky.count > 0 ? "font-medium text-[#ffc99f]" : "text-[#dcc9ba]")}>{risky.count === 0 ? t("hero.checksText") : risky.name ? t("hero.risky", { name: risky.name }) : t("hero.riskyMany", { count: risky.count })}</small></span>
            <ArrowRight className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>
      {band}
    </section>
  )
}
