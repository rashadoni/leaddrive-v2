"use client"

/** Whoever has nothing to measure stands apart, with the reason: it is not a zero. And the board nobody is on yet. */
import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import type { LeaderboardGroup, LeaderboardResult } from "@/lib/leaderboard/types"
import { Face } from "./look"

const WORK: Record<LeaderboardGroup, string> = { sales: "/settings/quotas", mtm: "/mtm/routes", tickets: "/tickets", projects: "/projects", tasks: "/boards" }
const FIRST = 9

export function ArenaWaiting({ data, group }: { data: LeaderboardResult; group: LeaderboardGroup }) {
  const t = useTranslations("leaderboard"), [all, setAll] = useState(false), { waiting } = data
  if (waiting.length === 0) return null
  return (
    <section data-testid="arena-waiting" className="mb-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h2 className="text-lg font-bold">{t("waiting.title")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">{t("waiting.hint")}</p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-2.5">
        {(all ? waiting : waiting.slice(0, FIRST)).map((one) => (
          <li key={one.id} className="flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2.5">
            <Face name={one.name} src={one.avatar} size={42} />
            <span className="min-w-0"><b className="block break-words font-bold leading-tight">{one.name}</b><span className="text-[13px] text-muted-foreground">{one.reason === "no_work" ? t(`waiting.noWork.${group}`) : t(`waiting.${one.reason}`, { count: one.count, from: data.rankFrom })}</span></span>
          </li>
        ))}
      </ul>
      {waiting.length > FIRST && <Button variant="outline" className="mt-3 min-h-11" onClick={() => setAll(!all)}>{all ? t("less") : t("showAll", { count: waiting.length })}</Button>}
    </section>
  )
}

export function ArenaEmpty({ group, manages }: { group: LeaderboardGroup; manages: boolean }) {
  const t = useTranslations("leaderboard")
  return (
    <section data-testid="arena-empty" className="mb-4 flex flex-wrap items-center gap-x-8 gap-y-4 rounded-2xl border border-border bg-card p-5 sm:p-7">
      <svg aria-hidden viewBox="0 0 200 170" className="w-44 shrink-0">
        <ellipse cx="100" cy="156" rx="84" ry="9" fill="#e9dccf" />
        <path d="M20 152Q60 96 104 118T184 70" fill="none" stroke="#f0a070" strokeWidth="16" strokeLinecap="round" /><path d="M20 152Q60 96 104 118T184 70" fill="none" stroke="#fff" strokeWidth="2.5" strokeDasharray="9 9" />
        <path d="M150 84V18" stroke="#5b3a22" strokeWidth="5" strokeLinecap="round" /><path d="M152 18h42v28h-42z" fill="#c2410c" /><path d="M152 18h14v14h-14zM180 18h14v14h-14zM166 32h14v14h-14z" fill="#fff" />
        <circle cx="38" cy="128" r="15" fill="#ffd2b0" /><circle cx="38" cy="122" r="5" fill="#6b2b08" /><path d="M28 135q10-11 20 0" fill="#6b2b08" />
      </svg>
      <div className="min-w-0 flex-1 basis-72">
        <h2 className="text-xl font-bold">{t("empty.title")}</h2>
        <p className="mb-4 mt-1.5 max-w-[58ch] text-muted-foreground">{t(`empty.${group}`)}</p>
        {/* A sales plan is set by whoever manages; the others only read that it is not there yet. */}
        {(manages || group !== "sales") && <Button asChild className="min-h-11"><Link href={WORK[group]}>{t(`empty.open.${group}`)}</Link></Button>}
      </div>
    </section>
  )
}
