"use client"

/**
 * The parts every Service Desk screen is made of (mock-up docs/mockups/service-desk): the bar with the time that is left,
 * a face, a shelf with its picture and number, a page's heading and the customer's words. The ring, the bar and the
 * widgets are those of a client's card, so both sections look like one program.
 */
import { useEffect, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Check, ChevronDown } from "lucide-react"
import { stretch, type DeskTone } from "@/lib/ticketing/desk"
import { cn } from "@/lib/utils"

/** The clock of the screen: every bar on it moves together, twice a minute. */
export function useNow(every = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), every)
    return () => window.clearInterval(timer)
  }, [every])
  return now
}

export function useStretch(): (ms: number) => string {
  const t = useTranslations("serviceDesk.time")
  return (ms) => {
    const { days, hours, minutes } = stretch(ms)
    return [days ? t("days", { n: days }) : "", hours ? t("hours", { n: hours }) : "", minutes || (!days && !hours) ? t("minutes", { n: minutes }) : ""].filter(Boolean).join(" ")
  }
}

const BAR: Record<DeskTone, string> = { good: "bg-emerald-600", warn: "bg-amber-500", bad: "bg-red-600", done: "bg-emerald-600" }
const WORD: Record<DeskTone, string> = { good: "text-foreground", warn: "text-amber-700 dark:text-amber-300", bad: "text-red-700 dark:text-red-300", done: "text-emerald-700 dark:text-emerald-300" }
export const RING_COLOR: Record<DeskTone, string> = { good: "stroke-emerald-600", warn: "stroke-amber-500", bad: "stroke-red-600", done: "stroke-emerald-600" }

/** The promised time as a bar: how much of it is left, in words and in length. */
export function TimeLeft({ time, className }: { time: { tone: DeskTone; leftMs: number; percent: number } | null; className?: string }) {
  const t = useTranslations("serviceDesk.time")
  const say = useStretch()
  if (!time) return <span className={cn("text-sm text-muted-foreground", className)}>{t("none")}</span>
  if (time.tone === "done") {
    return <span className={cn("inline-flex w-fit items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-1 text-[13px] font-semibold leading-none text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300", className)}><Check aria-hidden className="h-3.5 w-3.5" />{t("done")}</span>
  }
  return (
    <span data-tone={time.tone} className={cn("grid min-w-[136px] gap-1.5", className)}>
      <span className={cn("text-sm font-semibold leading-tight tabular-nums", WORD[time.tone])}>{time.tone === "bad" ? t("over", { time: say(time.leftMs) }) : t("left", { time: say(time.leftMs) })}</span>
      <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-muted"><span className={cn("block h-full rounded-full", BAR[time.tone])} style={{ width: `${time.percent}%` }} /></span>
    </span>
  )
}

const FACES = [
  "bg-orange-100 text-orange-900 dark:bg-orange-500/20 dark:text-orange-200",
  "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200",
  "bg-violet-100 text-violet-900 dark:bg-violet-500/20 dark:text-violet-200",
  "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-200",
]

/** The first letters of a name on a colour that is always this person's. Nobody yet: a dashed circle. */
export function Face({ name, size = "md", title }: { name?: string | null; size?: "sm" | "md"; title?: string }) {
  const box = size === "sm" ? "h-8 w-8 text-xs" : "h-11 w-11 text-[15px]"
  if (!name) return <span aria-hidden title={title} className={cn("grid shrink-0 place-items-center rounded-full border-2 border-dashed font-bold text-muted-foreground", box)}>?</span>
  const letters = name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0] ?? "").join("").toLocaleUpperCase("az")
  const color = FACES[[...name].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % FACES.length]
  return <span aria-hidden title={title ?? name} className={cn("grid shrink-0 place-items-center rounded-full font-bold", box, color)}>{letters}</span>
}

export function Picture({ name, className }: { name: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/icons/${name}.svg`} alt="" className={cn("h-11 w-11 shrink-0", className)} />
}

export const PANEL = "rounded-[22px] bg-card p-4 shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-26px_rgb(40_25_10/0.5)] sm:p-5 dark:border dark:shadow-none"
export const BIG_BUTTON = "min-h-[52px] gap-2 rounded-[14px] px-6 text-base font-bold [&_svg]:h-5 [&_svg]:w-5"
export const DESK_BUTTON = "min-h-11 gap-2 rounded-xl px-4 text-[15px] font-semibold [&_svg]:h-[18px] [&_svg]:w-[18px]"

/** A shelf: its picture, how many lie on it and what they are. Pressing it shows them. */
export function Shelf({ picture, count, label, pressed, onClick, testId }: { picture: string; count: number; label: string; pressed: boolean; onClick: () => void; testId?: string }) {
  return (
    <button type="button" data-crm-color-role="toggle" data-testid={testId} aria-pressed={pressed} onClick={onClick} className={cn("flex min-h-11 min-w-0 items-center gap-3 rounded-[20px] bg-card p-4 text-left shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-26px_rgb(40_25_10/0.5)] transition-shadow motion-reduce:transition-none hover:ring-2 hover:ring-orange-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border dark:shadow-none max-sm:flex-col max-sm:items-start max-sm:gap-2 max-sm:p-3.5", pressed && "ring-2 ring-inset ring-orange-600 hover:ring-orange-600 dark:ring-orange-500")}>
      <Picture name={picture} className="max-sm:h-9 max-sm:w-9" />
      <span className="min-w-0"><span className="block text-[26px] font-extrabold leading-none tabular-nums">{count}</span><span className="mt-1 block text-[15px] font-semibold leading-tight">{label}</span></span>
    </button>
  )
}

/** What a person wrote, as they wrote it. */
export function Words({ children, tone = "them", by, className }: { children: ReactNode; tone?: "them" | "us" | "note" | "plain"; by?: ReactNode; className?: string }) {
  return (
    <div className={cn("w-fit max-w-[min(62ch,92%)] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed [overflow-wrap:anywhere]", tone === "them" && "rounded-tl bg-muted/70", tone === "plain" && "rounded-tl bg-card", tone === "us" && "ml-auto rounded-tr bg-orange-50 dark:bg-orange-500/10", tone === "note" && "ml-auto rounded-tr bg-amber-100/80 text-amber-950 dark:bg-amber-500/15 dark:text-amber-100", className)}>
      {by && <span className={cn("mb-0.5 flex flex-wrap items-center gap-x-2 text-[13px]", tone === "note" ? "text-amber-900 dark:text-amber-200" : "text-muted-foreground")}>{by}</span>}
      {children}
    </div>
  )
}

/** «Necə işləyir?» — the long explanation, for whoever asks. */
export function HowItWorks({ children }: { children: ReactNode }) {
  const t = useTranslations("serviceDesk")
  return (
    <details className="group rounded-2xl bg-muted/50 px-4 py-1 text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">{t("how")}<ChevronDown aria-hidden className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" /></summary>
      <div className="max-w-[75ch] space-y-1.5 pb-3 leading-relaxed text-muted-foreground">{children}</div>
    </details>
  )
}

/** Two or three ways to look at the same things. */
export function Segments<T extends string>({ value, options, onChange, label }: { value: T; options: ReadonlyArray<{ key: T; label: string; icon?: ReactNode }>; onChange: (key: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex w-fit max-w-full flex-wrap gap-1 rounded-[14px] bg-muted/70 p-1">
      {options.map((option) => (
        <button key={option.key} type="button" data-crm-color-role="toggle" aria-pressed={value === option.key} onClick={() => onChange(option.key)} className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-[10px] px-3.5 text-sm font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:h-4 [&_svg]:w-4", value === option.key ? "bg-foreground text-background" : "hover:bg-card")}>{option.icon}{option.label}</button>
      ))}
    </div>
  )
}
