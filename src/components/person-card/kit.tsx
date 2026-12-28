"use client"

/**
 * The small parts every block of a person's card is made of (owner 2026-12-24: «не интуитивные… без виджетов, без
 * подсказок»; mock-up docs/mockups/contact-lead-cards): a widget with its picture, its name and a «?» that says what it
 * is; a pill with its state; a ring; and one way to write a moment and an amount.
 */
import { createContext, useContext, useId, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CircleHelp } from "lucide-react"
import { Hint } from "@/components/hint"
import { getCurrencySymbol } from "@/lib/currency"
import { formatDate, formatTime } from "@/lib/format-date"
import { cn } from "@/lib/utils"

export type Tone = "plain" | "good" | "bad" | "warn"

const PILL: Record<Tone, string> = {
  plain: "bg-muted text-muted-foreground",
  good: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  bad: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  warn: "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300",
}

export function Pill({ tone = "plain", children, testId }: { tone?: Tone; children: ReactNode; testId?: string }) {
  return <span data-testid={testId} className={cn("shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold leading-none", PILL[tone])}>{children}</span>
}

/** «?» beside a name: what this is, under the cursor and on a tap. */
export function Ask({ text }: { text: string }) {
  const t = useTranslations("personCard")
  return (
    <Hint text={text}>
      <button type="button" aria-label={t("w.what")} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <CircleHelp className="h-4 w-4" />
      </button>
    </Hint>
  )
}

/** A wall of widgets of one size (the lead's card): bigger pictures and names, more air, no frame. */
export const WidgetWall = createContext(false)

export function Widget({ id, icon, title, hint, pill, wide, children, foot, testId }: {
  id: string
  /** A picture from `public/icons/modules` (or `kabinet/clock`, with its folder), or a drawn sign. */
  icon: string | ReactNode
  title: string
  hint: string
  pill?: ReactNode
  /** Twice as wide as the others. The widgets of a row share it whole: no empty places at its end. */
  wide?: boolean
  children: ReactNode
  /** Stands at the bottom whatever the height of the neighbours. */
  foot?: ReactNode
  testId?: string
}) {
  const heading = useId()
  const wall = useContext(WidgetWall)
  return (
    <article
      id={`card-${id}`}
      data-testid={testId ?? `card-${id}`}
      aria-labelledby={heading}
      className={cn("flex min-w-0 scroll-mt-24 flex-col bg-card transition-shadow data-[lit=true]:ring-2 data-[lit=true]:ring-orange-500", wall ? WALL_PANEL : "gap-3 rounded-2xl border p-4", !wall && (wide ? "flex-[2_1_720px]" : "flex-[1_1_350px]"))}
    >
      <header className={cn("flex items-center", wall ? "flex-wrap gap-x-3 gap-y-2" : "gap-2")}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {typeof icon === "string" ? <img src={`/icons/${icon.includes("/") ? icon : `modules/${icon}`}.svg`} alt="" className={cn("shrink-0", wall ? "h-11 w-11" : "h-7 w-7")} /> : <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300 [&_svg]:h-4 [&_svg]:w-4">{icon}</span>}
        <h3 id={heading} className={cn("leading-tight", wall ? "max-w-[calc(100%-100px)] text-lg font-bold" : "min-w-0 text-[15px] font-semibold")}>{title}</h3>
        <Ask text={hint} />
        {pill && <span className="ml-auto">{pill}</span>}
      </header>
      {children}
      {foot && <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">{foot}</div>}
    </article>
  )
}

/** A rounded answer one can press: a quick reply, an outcome, a filter. */
export function Chip({ children, pressed, onClick, icon, hint, testId, disabled }: { children: ReactNode; pressed?: boolean; onClick?: () => void; icon?: ReactNode; hint?: string; testId?: string; disabled?: boolean }) {
  const chip = (
    <button
      type="button"
      data-crm-color-role="toggle"
      data-testid={testId}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-left text-sm font-medium leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0",
        pressed ? "border-foreground bg-foreground text-background" : "bg-card hover:border-foreground/30 hover:bg-muted/50",
      )}
    >
      {icon}
      {children}
    </button>
  )
  return hint ? <Hint text={hint}>{chip}</Hint> : chip
}

/** One panel of such a wall. */
export const WALL_PANEL = "gap-3.5 rounded-[22px] p-4 shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-26px_rgb(40_25_10/0.5)] sm:p-5 dark:border dark:shadow-none"

/** Three in a row, two on a narrower card, one on a phone; the last one takes what is left, so a row has no hole. */
export const WALL = "grid items-stretch gap-4 @[680px]:grid-cols-2 @[1000px]:grid-cols-3"
export const lastSpan = (count: number) => cn(
  count % 2 === 1 && "@[680px]:[&>:last-child]:col-span-2",
  count % 3 === 0 ? "@[1000px]:[&>:last-child]:col-span-1" : count % 3 === 1 ? "@[1000px]:[&>:last-child]:col-span-3" : "@[1000px]:[&>:last-child]:col-span-2",
)

/** A share drawn as a ring, with what it means in the middle. */
export function Ring({ percent, color, track, size = 88, children, label }: { percent: number; color: string; track?: string; size?: number; children: ReactNode; label?: string }) {
  const width = size / 9
  const radius = (size - width) / 2
  const round = 2 * Math.PI * radius
  const share = Math.min(100, Math.max(0, percent)) / 100
  return (
    <span role={label ? "img" : undefined} aria-label={label} className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="absolute inset-0 -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={width} className={track ?? "stroke-muted"} />
        {share > 0 && <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={width} strokeLinecap="round" strokeDasharray={`${round * share} ${round}`} className={cn("transition-[stroke-dasharray] duration-500 motion-reduce:transition-none", color)} />}
      </svg>
      <span className="relative flex flex-col items-center leading-none">{children}</span>
    </span>
  )
}

/** One line that grows with what is written in it. */
export const GROWING_FIELD = "!min-h-11 max-h-60 flex-1 resize-none py-2.5 text-[15px] leading-snug [field-sizing:content]"
/** The buttons at the bottom of a widget: words of a readable size. */
export const FOOT_BUTTON = "h-9 gap-1.5 px-3.5 text-sm font-medium"

/** How far something has gone, as a bar. */
export function Bar({ percent, className }: { percent: number; className?: string }) {
  return (
    <span aria-hidden className="block h-2.5 w-full overflow-hidden rounded-full bg-muted">
      <span className={cn("block h-full rounded-full", className ?? "bg-emerald-600 dark:bg-emerald-400")} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </span>
  )
}

/** «1 240,50 ₼», as amounts are written in Azerbaijani and Russian; «1,240.50 ₼» in English. */
export function cardAmount(value: number, currency: string, locale: string): string {
  return `${value.toLocaleString(locale === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: 2 })} ${getCurrencySymbol(currency)}`
}

const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

/** A moment as a person says it: «bu gün 08:51», «dünən 17:20», «18 dekabr». */
export function useMoments() {
  const t = useTranslations("personCard")
  const locale = useLocale()
  const day = (iso: string, now = new Date()): string => {
    const away = Math.round((dayStart(new Date(iso)) - dayStart(now)) / 86_400_000)
    if (away === 0) return t("when.todayOnly")
    if (away === -1) return t("when.yesterdayOnly")
    if (away === 1) return t("when.tomorrowOnly")
    return formatDate(iso, locale, { day: "numeric", month: "long", ...(new Date(iso).getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })
  }
  const moment = (iso: string, now = new Date()): string => {
    const away = Math.round((dayStart(new Date(iso)) - dayStart(now)) / 86_400_000)
    const time = formatTime(iso, locale)
    if (away === 0) return t("when.today", { time })
    if (away === -1) return t("when.yesterday", { time })
    if (away === 1) return t("when.tomorrow", { time })
    return away > 1 ? `${day(iso, now)}, ${time}` : day(iso, now)
  }
  /** «2 saatdır» — for how long something has been waiting. */
  const waiting = (iso: string, now = new Date()): string => {
    const minutes = Math.max(1, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000))
    if (minutes < 60) return t("span.minutes", { n: minutes })
    if (minutes < 48 * 60) return t("span.hours", { n: Math.floor(minutes / 60) })
    return t("span.days", { n: Math.floor(minutes / 1440) })
  }
  const amount = (value: number, currency: string) => cardAmount(value, currency, locale)
  return { day, moment, waiting, amount, locale }
}

const CHANNELS: Record<string, string> = { whatsapp: "WhatsApp", instagram: "Instagram", facebook: "Messenger", telegram: "Telegram", vkontakte: "VKontakte", tiktok: "TikTok", sms: "SMS", email: "E-mail", web_chat: "Web chat" }
export const channelName = (channel: string | null | undefined): string => (channel ? CHANNELS[channel] ?? channel : "")

export class CardRequestError extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown>) { super(String(body.message ?? body.error ?? status)) }
}

/** Sends a JSON request and gives back its body; anything but 2xx is thrown with what the server said. */
export async function sendJson(url: string, method: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const answer = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok || answer.success === false) throw new CardRequestError(response.status, answer)
  return answer
}

/** Brings a block of the card into view and lights it for a moment, so the eye finds what a button opened. */
export function showBlock(id: string, focus?: string) {
  requestAnimationFrame(() => {
    const block = document.getElementById(`card-${id}`)
    if (!block) return
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    block.scrollIntoView?.({ block: "center", behavior: calm ? "auto" : "smooth" })
    block.dataset.lit = "true"
    setTimeout(() => { delete block.dataset.lit }, 1600)
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true })
  })
}
