"use client"

/**
 * «Qaimələr özü yenilənir» (owner 2026-12-31, docs/mockups/e-qaime-auto): the lower part of the dark band. It says whether
 * new invoices come by themselves, shows the day as a line, and where a person is needed has one orange button.
 */
import { Check, Moon, Pause, RefreshCw, SlidersHorizontal, TriangleAlert } from "lucide-react"
import { QUIET, dayText } from "@/components/invoices/board/kit"
import type { AutoView } from "@/lib/finance/e-qaime-auto/store"
import { cn } from "@/lib/utils"
import { useEQaimeWords } from "./kit"

export const clockText = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
const MAIN = "inline-flex min-h-12 items-center justify-center gap-2.5 rounded-[15px] bg-[#c8450c] px-5 text-base font-bold text-white transition-colors hover:bg-[#dd4f10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] disabled:opacity-60 max-[480px]:w-full"
const LOOK = {
  reading: { icon: Check, tone: "bg-[#1d5a41] text-[#a9efc9]" }, resting: { icon: Moon, tone: "bg-white/10 text-[#fff8f2]" }, off: { icon: Pause, tone: "bg-white/10 text-[#fff8f2]" },
  signin: { icon: TriangleAlert, tone: "bg-[#ffd9a0] text-[#5a3200]" }, stopped: { icon: TriangleAlert, tone: "bg-[#ffd9a0] text-[#5a3200]" },
} as const

export function AutoBand({ view, canWrite, open, busy, onRead, onTurnOn, onSettings }: { view: AutoView; canWrite: boolean; open: boolean; busy: boolean; onRead: () => void; onTurnOn: () => void; onSettings: () => void }) {
  const { t, locale } = useEQaimeWords()
  const { state, last, next, today, fresh } = view
  const Icon = LOOK[state].icon
  const at = (spot: { day: string; minute: number }) => (spot.day === today ? clockText(spot.minute) : `${dayText(spot.day, locale)}, ${clockText(spot.minute)}`)
  const calls = state === "signin" || state === "stopped"
  const parts = state === "off" ? [last ? t("auto.offLast", { when: at(last) }) : null, t("auto.offText")]
    : state === "signin" ? [t("auto.signinText"), last ? t("auto.nothingSince", { when: at(last) }) : null]
    : state === "stopped" ? [t("auto.stoppedText", { when: clockText(last!.minute) })]
    : [last ? t("auto.last", { when: at(last) }) : null, next ? t("auto.next", { when: at(next) }) : null, last?.day === today ? t("auto.came", { count: fresh.length }) : null]
  return (
    <div className={cn("grid gap-4 border-t border-white/15 p-4 @[760px]:px-7 @[760px]:pb-5 @[760px]:pt-[18px]", calls ? "bg-[#5a3a13]/40" : "bg-black/20")} data-testid="auto-band" data-state={state}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span aria-hidden className={cn("grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full", LOOK[state].tone)}><Icon className="h-5 w-5" /></span>
        <p className="min-w-0 flex-[1_1_240px]" aria-live="polite"><b className="block text-[18px] font-bold leading-snug tracking-tight @[760px]:text-[19px]" data-testid="auto-title">{t(`auto.${state}`)}</b><span className="text-[15px] leading-snug text-[#dcc9ba]" data-testid="auto-text">{parts.filter(Boolean).join(" ")}</span></p>
        {canWrite && <div className="flex flex-wrap gap-2.5 max-[480px]:w-full">
          {calls && <button type="button" className={MAIN} data-testid="auto-signin" onClick={onRead}>{t(state === "stopped" ? "auto.signAgain" : "auto.sign")}</button>}
          {state === "off" && <button type="button" className={MAIN} data-testid="auto-on" disabled={busy} onClick={onTurnOn}>{t("auto.turnOn")}</button>}
          {!calls && <button type="button" className={cn(QUIET, "max-[480px]:w-full")} data-testid="hero-refresh" onClick={onRead}><RefreshCw aria-hidden />{t("hero.refresh")}</button>}
          <button type="button" className={cn(QUIET, "max-[480px]:w-full")} data-testid="auto-settings" aria-expanded={open} onClick={onSettings}><SlidersHorizontal aria-hidden />{t("auto.settings")}</button>
        </div>}
      </div>
      {state !== "off" && <DayLine view={view} label={t("auto.line")} />}
    </div>
  )
}

function DayLine({ view: { ribbon }, label }: { view: AutoView; label: string }) {
  const x = (minute: number) => `${((minute - ribbon.from) / (ribbon.to - ribbon.from)) * 100}%`
  const hours = Array.from({ length: Math.floor((ribbon.to - ribbon.from) / 120) + 1 }, (_, index) => ribbon.from + index * 120)
  return (
    <div role="img" aria-label={label} className="relative pt-6" data-testid="auto-line">
      <div className="relative h-[34px] rounded-[10px] bg-white/[0.06]">
        <span className="absolute inset-y-0 rounded-[10px] bg-white/[0.09]" style={{ left: x(ribbon.open[0]), width: `calc(${x(ribbon.open[1])} - ${x(ribbon.open[0])})` }} />
        {ribbon.ticks.map((tick) => <i key={`${tick.state}${tick.at}`} data-tick={tick.state} className={cn("absolute inset-y-[9px] -ml-[1.5px] w-[3px] rounded-full @[760px]:-ml-0.5 @[760px]:w-1", tick.state === "read" ? "bg-[#6fd39d]" : tick.state === "missed" ? "bg-[#ffb45c]" : "bg-white/25")} style={{ left: x(tick.at) }} />)}
        <span className="absolute -inset-y-1 w-0.5 bg-white" style={{ left: x(ribbon.now) }} />
      </div>
      {ribbon.marks.map((mark) => <b key={mark.at} data-testid="auto-mark" className="absolute top-0 -translate-x-1/2 rounded-[9px] bg-[#6fd39d] px-1.5 text-[13px] leading-5 text-[#0d3322]" style={{ left: x(mark.at) }}>+{mark.count}</b>)}
      <div className="relative mt-1.5 h-5 text-[13px] tabular-nums text-[#dcc9ba]">
        {hours.map((hour, index) => <span key={hour} className={cn("absolute", index === 0 ? "" : hour === ribbon.to ? "-translate-x-full" : "-translate-x-1/2", index % 2 === 1 && "max-[640px]:hidden")} style={{ left: x(hour) }}>{clockText(hour)}</span>)}
      </div>
    </div>
  )
}
