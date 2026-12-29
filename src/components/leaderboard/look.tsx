"use client"

/** What a person's percent looks like everywhere on the KPI Arena: the colour, the word and the face. */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { numText } from "@/components/record-card/numbers"
import { cn } from "@/lib/utils"
import { getCurrencySymbol } from "@/lib/currency"
import type { LeaderboardGroup, NormalizedAgent, ScorePart } from "@/lib/leaderboard/types"

export type Mood = "done" | "near" | "behind" | "help"
/** At a hundred the target is reached, whatever the thresholds of «ahead» are. */
export const moodOf = (agent: Pick<NormalizedAgent, "attainmentPct" | "status">): Mood =>
  agent.attainmentPct >= 100 ? "done" : agent.status === "exceeding" || agent.status === "on_track" ? "near" : agent.status === "behind" ? "behind" : "help"

export const TONE: Record<Mood, { fill: string; tag: string; bar: string }> = {
  done: { fill: "bg-emerald-200 dark:bg-emerald-800", tag: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300", bar: "bg-emerald-600" },
  near: { fill: "bg-emerald-200 dark:bg-emerald-800", tag: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300", bar: "bg-emerald-600" },
  behind: { fill: "bg-amber-200 dark:bg-amber-800", tag: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300", bar: "bg-amber-500" },
  help: { fill: "bg-red-200 dark:bg-red-900", tag: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300", bar: "bg-red-500" },
}

export function MoodTag({ agent, className }: { agent: NormalizedAgent; className?: string }) {
  const t = useTranslations("leaderboard"), mood = moodOf(agent)
  return <span className={cn("inline-block rounded-lg px-2 py-0.5 text-[13px] font-semibold", TONE[mood].tag, className)}>{t(`mood.${mood}`)}</span>
}

export const percent = (value: number) => `${Math.round(value)}%`
/** Everybody who shares the first place. At nought nobody is ahead yet. */
export const leadersOf = (agents: NormalizedAgent[]) => (agents[0] && Math.round(agents[0].attainmentPct) > 0 ? agents.filter((agent) => agent.rank === 1) : [])

/** «41 300 / 35 000 ₼», «57 / 60 визитов». */
export function usePartText(group: LeaderboardGroup) {
  const t = useTranslations("leaderboard"), locale = useLocale()
  return (part: ScorePart, currency?: string) =>
    part.format === "currency"
      ? `${numText(part.done, locale)} / ${numText(part.total, locale)} ${getCurrencySymbol(currency)}`
      : t(`amount.${part.key === "visits" ? "visits" : part.key === "photos" ? "photos" : group}`, { done: numText(part.done, locale), total: numText(part.total, locale), count: part.total })
}
/** The part shown on the track: the first one that was asked of the person. */
export const mainPart = (agent: NormalizedAgent) => agent.parts.find((part) => part.pct !== null) ?? agent.parts[0]

const FACES = ["#ffd2b0/#6b2b08", "#cfe6ff/#123f70", "#d8f3df/#0e5031", "#f5d5ef/#6b1d5c", "#fff0b3/#614700", "#dcd8ff/#35298a", "#ffd6d2/#7c1d15", "#cdeff0/#0b4b4e"]
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

/** A picture, or the initials on the person's own colour: the same one on every board. */
export function Face({ name, src, size, className }: { name: string; src?: string | null; size: number; className?: string }) {
  const [failed, setFailed] = useState(false)
  const frame = cn("shrink-0 rounded-full border-[3px] border-white dark:border-neutral-900", className)
  if (src && !failed) return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className={cn(frame, "object-cover")} style={{ width: size, height: size }} />
  const [background, color] = FACES[[...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % FACES.length].split("/")
  return (
    <span aria-hidden className={cn(frame, "grid place-items-center font-bold")} style={{ width: size, height: size, background, color, fontSize: Math.round(size / 2.9) }}>
      {name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0] ?? "").join("")}
    </span>
  )
}
