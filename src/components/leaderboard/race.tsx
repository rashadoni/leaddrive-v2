"use client"

/** Two pictures of the same percents: the track, where everybody moves to the chequered line, and the bubbles. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { LeaderboardGroup, NormalizedAgent } from "@/lib/leaderboard/types"
import { Face, firstName, mainPart, moodOf, MoodTag, percent, TONE, usePartText } from "./look"

/** The track goes a little past the target; whoever is further stands at its end, and the number says the rest. */
const TRACK_END = 130
const at = (value: number) => (Math.max(0, Math.min(value, TRACK_END)) / TRACK_END) * 100
const FIRST = 12

export function ArenaRace({ agents, group, selected, onOpen }: { agents: NormalizedAgent[]; group: LeaderboardGroup; selected?: string; onOpen: (agent: NormalizedAgent) => void }) {
  const t = useTranslations("leaderboard"), amount = usePartText(group), [all, setAll] = useState(false)
  const shown = all ? agents : agents.slice(0, FIRST)
  return (
    <div className="@container">
      <ol>
        {shown.map((agent) => {
          const x = at(agent.attainmentPct)
          return (
            <li key={agent.id}>
              <button type="button" data-person={agent.id} onClick={() => onOpen(agent)} className={cn("grid w-full grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5 rounded-2xl px-2 py-2.5 text-left hover:bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring @[700px]:grid-cols-[30px_184px_minmax(0,1fr)_150px] @[700px]:gap-3 @[700px]:py-1.5", selected === agent.id && "bg-muted/60")}>
                <span className="text-center font-bold tabular-nums text-muted-foreground">{Math.round(agent.attainmentPct) > 0 ? agent.rank : "—"}</span>
                <span className="min-w-0"><b className="block break-words font-bold leading-tight">{agent.name}</b><span className="text-[13px] text-muted-foreground">{amount(mainPart(agent), agent.currency)}</span></span>
                <span className="relative order-last col-span-full h-10 rounded-xl bg-muted @[700px]:order-none @[700px]:col-span-1 @[700px]:h-[46px]">
                  <span className={cn("absolute inset-y-0 left-0 rounded-xl", TONE[moodOf(agent)].fill)} style={{ width: `${x}%` }} />
                  {agent.previousPct != null && <span data-testid="stood" className="absolute inset-y-2 border-l-2 border-dashed border-muted-foreground/70" style={{ left: `${at(agent.previousPct)}%` }} />}
                  <span className="absolute -inset-y-1 w-2 rounded-sm bg-[repeating-conic-gradient(#1c1a22_0_25%,#fff_0_50%)] bg-[length:8px_8px]" style={{ left: `${at(100)}%` }} />
                  <span className="absolute top-1/2 -translate-y-1/2" style={{ left: `clamp(0px, calc(${x}% - 20px), calc(100% - 38px))` }}><Face name={agent.name} src={agent.avatar} size={38} /></span>
                </span>
                <span className="text-right"><b className="block text-xl font-extrabold leading-tight tabular-nums">{percent(agent.attainmentPct)}</b><MoodTag agent={agent} /></span>
              </button>
            </li>
          )
        })}
      </ol>
      {agents.length > FIRST && <Button variant="outline" className="mt-3 min-h-11" onClick={() => setAll(!all)}>{all ? t("less") : t("showAll", { count: agents.length })}</Button>}
    </div>
  )
}

export function ArenaBubbles({ agents, onOpen }: { agents: NormalizedAgent[]; onOpen: (agent: NormalizedAgent) => void }) {
  return (
    <ol className="flex flex-wrap items-center justify-center gap-x-5 gap-y-4 rounded-2xl bg-gradient-to-b from-sky-50 to-orange-50 px-4 py-8 dark:from-sky-950/40 dark:to-orange-950/30">
      {agents.map((agent, index) => {
        const size = Math.round(78 + Math.min(agent.attainmentPct, 120) * 0.72)
        return (
          <li key={agent.id} style={{ marginTop: [0, 34, 10, 44, 20][index % 5] }}>
            <button type="button" data-person={agent.id} onClick={() => onOpen(agent)} title={agent.name} style={{ width: size, height: size }} className={cn("flex flex-col items-center justify-center rounded-full border-[3px] border-white p-1.5 text-center shadow-[0_6px_18px_#7a5a4022] transition-transform hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none dark:border-neutral-800", TONE[moodOf(agent)].fill)}>
              <b className="font-extrabold leading-tight" style={{ fontSize: 15 + Math.min(agent.attainmentPct, 120) / 9 }}>{percent(agent.attainmentPct)}</b>
              <span className="max-w-full truncate text-[13px] font-semibold leading-tight">{firstName(agent.name)}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
