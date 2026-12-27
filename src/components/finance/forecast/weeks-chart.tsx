"use client"

/** Thirteen columns: what is on the accounts at the end of each week. A column is pressed and its week opens below. */
import type { CSSProperties } from "react"
import type { Forecast } from "@/lib/finance/forecast/weeks"
import { cn } from "@/lib/utils"
import { useForecastWords, weekLabel } from "./kit"

const FILL = { short: "repeating-linear-gradient(-45deg,#e8503c 0 5px,#ff9c8d 5px 8px)", low: "#ffb84d", enough: "#7fd0a4" }

export function WeeksChart({ forecast, cash, reserve, currency, week, onWeek }: { forecast: Forecast; cash: number; reserve: number; currency: string; week: number; onWeek: (week: number) => void }) {
  const { t, locale, money, week: span } = useForecastWords()
  const ends = forecast.weeks.map((one) => one.end)
  const low = Math.min(0, ...ends)
  const high = Math.max(cash, reserve, ...ends, 1)
  const size = high - low
  const at = (value: number) => ((value - low) / size) * 100
  const plot = "relative h-[140px] w-full @[760px]:h-[170px]"
  return (
    <div className="relative px-2 @[760px]:px-6" role="group" aria-label={t("chart")} data-testid="forecast-chart">
      {reserve > 0 && (
        <div aria-hidden className="pointer-events-none absolute inset-x-2 top-2 z-[1] h-[140px] @[760px]:inset-x-6 @[760px]:top-[34px] @[760px]:h-[170px]">
          <i className="absolute inset-x-0 border-t-2 border-dashed border-white/50" style={{ bottom: `${at(reserve)}%` }} />
          <span className="absolute right-0 rounded-md bg-[#241811] px-2 text-[12.5px] font-semibold text-[#fff8f2]" style={{ bottom: `calc(${at(reserve)}% + 4px)` }}>{t("reserveLine", { sum: money(reserve, currency) })}</span>
        </div>
      )}
      <div className="grid grid-cols-[repeat(13,minmax(0,1fr))] gap-px @[760px]:gap-1">
        {forecast.weeks.map((one, index) => {
          const state = one.end < 0 ? "short" : one.end < reserve ? "low" : "enough"
          const label = weekLabel(forecast.weeks, index, locale)
          return (
            <button
              key={one.from} type="button" data-crm-color-role="toggle" data-testid={`week-${index}`} data-state={state} aria-pressed={week === index} onClick={() => onWeek(index)}
              aria-label={t("weekEnds", { week: span(one), sum: money(one.end, currency) })}
              className="grid justify-items-center gap-1.5 rounded-xl py-2 text-center transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] aria-pressed:bg-white/15"
            >
              <b className={cn("hidden whitespace-nowrap text-[13px] font-semibold leading-[18px] tracking-tight tabular-nums @[760px]:block", state === "low" && "text-[#ffc46b]", state === "short" && "text-[#ffa294]")}>{money(Math.round(one.end), currency).replace(/\u00a0[^\u00a0]*$/, "")}</b>
              <span className={plot}>
                <i className="absolute inset-x-[12%] rounded-[6px] transition-[height,bottom] duration-500 motion-reduce:transition-none" style={{ bottom: `${at(Math.min(one.end, 0))}%`, height: `max(${(Math.abs(one.end) / size) * 100}%, 4px)`, background: FILL[state] } as CSSProperties} />
                <i className="absolute -inset-x-0.5 h-0.5 bg-white/35" style={{ bottom: `${at(0)}%` }} />
              </span>
              <span className="min-h-[2.4em] text-[12.5px] leading-tight text-[#dcc9ba]">{label.day}{label.month && <b className="block text-[11.5px] font-semibold text-[#fff8f2] @[760px]:text-[12.5px]">{label.month}</b>}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
