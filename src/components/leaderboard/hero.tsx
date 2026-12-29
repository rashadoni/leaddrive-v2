"use client"

/** The top of the board: who is ahead, said in a sentence, the first three on their steps, and whom to look at. */
import { useTranslations } from "next-intl"
import { cn } from "@/lib/utils"
import type { LeaderboardGroup, LeaderboardResult, NormalizedAgent } from "@/lib/leaderboard/types"
import { Face, firstName, leadersOf, moodOf, percent } from "./look"

// A step is a place, not a position in the row: those who share a place stand level.
// The hero keeps its own daylight in the dark theme too: a sunrise with dark letters on it.
const STEPS = ["h-32 bg-[#c2410c] text-white sm:h-40", "h-24 bg-white text-[#1c1a22] sm:h-[118px]", "h-[76px] bg-white text-[#1c1a22] sm:h-[88px]"]
const ORDER = ["order-2", "order-1", "order-3"]
const FACE = [80, 62, 56]

export function ArenaHero({ data, group, onOpen }: { data: LeaderboardResult; group: LeaderboardGroup; onOpen: (agent: NormalizedAgent) => void }) {
  const t = useTranslations("leaderboard")
  const { agents } = data, leaders = leadersOf(agents), leader = agents[0], done = agents.filter((agent) => agent.attainmentPct >= 100).length
  const grown = agents.flatMap((agent) => (agent.previousPct == null ? [] : [{ agent, by: Math.round(agent.attainmentPct - agent.previousPct) }])).filter(({ by }) => by > 0).sort((a, b) => b.by - a.by)[0]
  const help = agents.filter((agent) => moodOf(agent) === "help")
  const chip = "min-h-11 rounded-xl bg-[#fffdfa] px-3.5 py-2 text-left text-sm text-[#1c1a22] hover:bg-white focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#c2410c]"
  return (
    <section data-testid="arena-hero" className="relative mb-4 overflow-hidden rounded-3xl bg-gradient-to-b from-[#ffe0b8] via-[#ffd0a3] to-[#ffb98a] text-[#1c1a22] @container">
      <svg aria-hidden viewBox="0 0 1160 316" preserveAspectRatio="xMaxYMax slice" className="absolute inset-0 h-full w-full">
        <circle cx="842" cy="150" r="190" fill="#fff" opacity=".34" /><circle cx="842" cy="150" r="130" fill="#fff" opacity=".36" />
        <path d="M0 290Q290 220 580 268T1160 240V316H0z" fill="#f79a66" opacity=".55" />
      </svg>
      <div className="relative grid gap-2 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="self-center px-5 pt-6 @[760px]:py-7 @[760px]:pl-8 @[760px]:pr-2">
          <h2 className="max-w-[19ch] text-[clamp(24px,2.6vw,36px)] font-extrabold leading-[1.12] tracking-tight">{leaders.length === 0 ? t("hero.start") : leaders.length === 1 ? t("hero.leader", { name: firstName(leader.name), percent: percent(leader.attainmentPct), group }) : t("hero.together", { count: leaders.length, percent: percent(leader.attainmentPct), group })}</h2>
          <p className="mt-2.5 max-w-[42ch] text-[15px] text-[#5b3a22]">
            {done > 0 ? t("hero.reached", { count: done }) : t("hero.nobody")}{data.daysLeft !== null ? ` ${t("hero.daysLeft", { days: data.daysLeft })}` : ""}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {grown && <button type="button" className={chip} onClick={() => onOpen(grown.agent)}>{t("hero.grown")}: <b>{firstName(grown.agent.name)} +{grown.by}</b></button>}
            {help.length > 0 && <button type="button" className={chip} onClick={() => onOpen(help[0])}>{t("mood.help")}: <b>{help.slice(0, 3).map((agent) => firstName(agent.name)).join(", ")}{help.length > 3 ? ` +${help.length - 3}` : ""}</b></button>}
          </div>
        </div>
        {leaders.length > 0 && <ol className="flex items-end justify-center gap-2 px-4 pt-6 @[760px]:pl-1.5 @[760px]:pr-7">
          {agents.slice(0, 3).map((agent, index) => (
            <li key={agent.id} className={cn("min-w-0 max-w-[190px] flex-1", ORDER[index])}>
              <button type="button" onClick={() => onOpen(agent)} className="flex w-full flex-col items-center rounded-t-xl text-center focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#c2410c]">
                <Face name={agent.name} src={agent.avatar} size={FACE[agent.rank - 1]} className="dark:border-white" />
                <span className="mt-2 line-clamp-2 break-words text-sm font-bold leading-tight sm:text-[15px]">{agent.name}</span>
                <span className={cn("mt-2.5 block w-full rounded-t-2xl px-1 pt-2.5 text-[21px] font-extrabold leading-tight sm:text-[25px]", STEPS[agent.rank - 1])}>
                  {percent(agent.attainmentPct)}<small className="mt-0.5 block text-[13px] font-semibold opacity-80">{t("place", { n: agent.rank })}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>}
      </div>
    </section>
  )
}
