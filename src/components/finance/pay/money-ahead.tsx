"use client"

/**
 * «Pul çatırmı?»: what is on the accounts, and what is left of it after the late ones, this week, the next one and later.
 * A column is pressed and the list shows its payments. Below the line — what is missing.
 */
import Link from "next/link"
import type { CurrencyDue, MoneyAhead, PayBucket } from "@/lib/finance/pay/board"
import { cents } from "@/lib/finance/open-items"
import { cn } from "@/lib/utils"
import { darkLink, usePayWords } from "./kit"

const COLUMN = ["#e8503c", "#f58a3c", "#ffc05c", "#ffe3cf"]
const MISSING = "repeating-linear-gradient(-45deg,#e8503c 0 5px,#ff9c8d 5px 8px)"

export function MoneyAheadChart({ due, money: ahead, bucket, onBucket }: { due: CurrencyDue; money: MoneyAhead; bucket: PayBucket | null; onBucket: (bucket: PayBucket | null) => void }) {
  const { t, money, day } = usePayWords()
  const { currency, buckets } = due
  const known = ahead.cash !== null
  // With no statement the columns stand on the line as they are: how much, not whether it is enough.
  const start = ahead.cash ?? 0
  const levels = [start]
  for (const sum of buckets) levels.push(cents(levels[levels.length - 1] - sum))
  const [low, high] = known ? [Math.min(0, ...levels), Math.max(start, 0.01)] : [0, Math.max(...buckets, 0.01)]
  const size = high - low || 1
  const at = (value: number) => ((value - low) / size) * 100
  const bar = (from: number, to: number, background: string, key: string) => (from > to
    ? <i key={key} aria-hidden className="absolute inset-x-[12%] rounded-[7px] transition-[height,bottom] duration-500 motion-reduce:transition-none" style={{ bottom: `${at(to)}%`, height: `max(${((from - to) / size) * 100}%, 3px)`, background }} /> : null)
  const short = (sum: number) => money(sum, currency).replace(/[.,]00(?=\u00a0)/, "").replace(/\u00a0[^\u00a0]*$/, "")
  const line = <span aria-hidden className="absolute -inset-x-[5px] h-0.5 bg-white/30" style={{ bottom: `${at(0)}%` }} />
  const figure = "whitespace-nowrap text-[13px] font-semibold tracking-tight tabular-nums @[1010px]:text-[15.5px]"
  const label = "min-h-[2.5em] text-[13px] leading-tight text-[#dcc9ba]"
  const plot = "relative h-[96px] w-full @[760px]:h-[136px]"
  const verdict = !known ? null
    : ahead.left! >= 0 ? t("ahead.enough", { sum: money(ahead.left!, currency) })
    : ahead.shortOn && ahead.shortOn !== "now" ? t("ahead.until", { day: day(ahead.shortOn), sum: money(-ahead.left!, currency) })
    : t(ahead.shortOn === "now" ? "ahead.now" : "ahead.notAll", { sum: money(-ahead.left!, currency) })

  return (
    <div className="grid content-center gap-3 border-t border-white/15 pt-4 @[860px]:border-l @[860px]:border-t-0 @[860px]:pl-7 @[860px]:pt-0" data-testid="money-ahead">
      <p className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-[14.5px] text-[#dcc9ba]"><span>{t("ahead.title")}</span>{ahead.on && <span>{t("ahead.statement", { day: day(ahead.on) })}</span>}</p>
      <div role="group" aria-label={t("ahead.title")} className={cn("grid items-end gap-1", known ? "grid-cols-5" : "grid-cols-4")}>
        {known && (
          <div className="grid justify-items-center gap-1.5 px-0.5 pb-1.5 pt-1.5 text-center">
            <b className={figure} data-testid="ahead-cash">{short(start)}</b>
            <div className={plot}>{bar(Math.max(start, 0), 0, "#7fd0a4", "cash")}{start < 0 && bar(0, start, MISSING, "minus")}{line}</div>
            <span className={label}>{t("ahead.cash")}</span>
          </div>
        )}
        {buckets.map((sum, index) => {
          const [from, to] = known ? [levels[index], levels[index + 1]] : [sum, 0]
          return (
            <button
              key={index} type="button" data-crm-color-role="toggle" data-testid={`bucket-${index}`} aria-pressed={bucket === index} disabled={sum <= 0 && bucket !== index} onClick={() => onBucket(bucket === index ? null : (index as PayBucket))}
              className="grid justify-items-center gap-1.5 rounded-xl px-0.5 pb-1.5 pt-1.5 text-center transition-colors enabled:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] aria-pressed:bg-white/15"
            >
              <b className={figure}>{sum > 0 && known ? "−" : ""}{short(sum)}</b>
              <div className={plot}>
                {known && bar(Math.max(to, 0), 0, "rgb(255 255 255 / 0.1)", "rest")}
                {bar(Math.max(from, 0), Math.max(to, 0), COLUMN[index], "part")}
                {known && bar(Math.min(from, 0), Math.min(to, 0), MISSING, "missing")}
                {line}
              </div>
              <span className={label}>{t(`ahead.bucket.${index}`)}</span>
            </button>
          )
        })}
      </div>
      {verdict
        ? <p data-testid="ahead-verdict" className={cn("rounded-[13px] px-3.5 py-2 text-[14.5px] font-semibold text-[#fff8f2]", ahead.left! < 0 ? "bg-[#7c2418]" : "bg-white/10")}>{verdict}</p>
        : <p className="text-[14.5px] text-[#dcc9ba]" data-testid="ahead-unknown">{t("ahead.unknown")} <Link href="/finance/bank?job=bank-statement" className={darkLink}>{t("ahead.upload")}</Link></p>}
      {known && ahead.unknown.length > 0 && <p className="text-[13.5px] text-[#dcc9ba]">{t("ahead.others", { names: ahead.unknown.join(", ") })}</p>}
    </div>
  )
}
