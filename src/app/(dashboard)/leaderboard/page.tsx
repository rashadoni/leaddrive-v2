"use client"

/**
 * KPI Arena (owner, 2026-12-29: «он какой-то мрачный», mock-up docs/mockups/kpi-arena — «Давай»): who is close to the target,
 * who has grown and who needs help, department by department. The percents are counted in lib/leaderboard (score.ts says what
 * gives a place); a person's own percent opens into the work behind it.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { CheckSquare, FolderKanban, Headphones, MapPin, RotateCw, TrendingUp, type LucideIcon } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { ArenaLiveBubbles } from "@/components/leaderboard/bubbles"
import { ArenaHero } from "@/components/leaderboard/hero"
import { firstName, leadersOf, percent } from "@/components/leaderboard/look"
import { PersonSheet } from "@/components/leaderboard/person-sheet"
import { ArenaBubbles, ArenaRace } from "@/components/leaderboard/race"
import { ArenaEmpty, ArenaWaiting } from "@/components/leaderboard/waiting"
import { Button } from "@/components/ui/button"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import type { LeaderboardGroup, LeaderboardPeriod, LeaderboardResult } from "@/lib/leaderboard/types"
import { cn } from "@/lib/utils"

const PERIODS: LeaderboardPeriod[] = ["week", "month", "quarter", "year"]
const REFRESH_MS = 60_000
const PICTURE: Record<LeaderboardGroup, { icon: LucideIcon; tone: string }> = {
  sales: { icon: TrendingUp, tone: "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300" },
  mtm: { icon: MapPin, tone: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300" },
  tickets: { icon: Headphones, tone: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" },
  projects: { icon: FolderKanban, tone: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300" },
  tasks: { icon: CheckSquare, tone: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
}
/** By «department:period»: an answer about other days never stands under these. */
type Leaders = Record<string, { name: string; pct: number; count: number } | null>
const leaderOf = ({ agents }: LeaderboardResult) => (agents[0] ? { name: agents[0].name, pct: agents[0].attainmentPct, count: leadersOf(agents).length } : null)

const readJson = async <T,>(url: string): Promise<T> => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(String(response.status))
  return response.json() as Promise<T>
}

function Choice<T extends string>({ label, options, value, onPick }: { label: string; options: Array<{ value: T; label: string }>; value: T; onPick: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-xl bg-muted p-1">
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onPick(option.value)} className={cn("min-h-10 rounded-lg px-3.5 text-sm font-semibold", option.value === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{option.label}</button>
      ))}
    </div>
  )
}

export default function LeaderboardPage() {
  const t = useTranslations("leaderboard")
  const [groups, setGroups] = useState<LeaderboardGroup[] | null>(null), [manages, setManages] = useState(false)
  const [group, setGroup] = useState<LeaderboardGroup | null>(null), [period, setPeriod] = useState<LeaderboardPeriod>("month")
  const [view, setView] = useState<"race" | "bubbles" | "live">("race")
  const [answered, setAnswered] = useState<LeaderboardResult | null>(null), [failed, setFailed] = useState<string | null>(null)
  const [leaders, setLeaders] = useState<Leaders>({}), [picked, setPicked] = useState<{ board: string; id: string } | null>(null)
  const latest = useRef(0), asked = `${group}:${period}`

  const loadGroups = useCallback(() => {
    readJson<{ groups?: LeaderboardGroup[]; isManager?: boolean }>("/api/v1/leaderboard/groups").then((answer) => {
      const open = answer.groups ?? []
      setFailed(null); setGroups(open); setManages(answer.isManager === true); setGroup((current) => current ?? open[0] ?? null)
    }, () => setFailed("groups"))
  }, [])
  useEffect(loadGroups, [loadGroups])

  // Only the newest question is answered: a late answer about another department must not come up over this one.
  const load = useCallback((quiet: boolean) => {
    if (!group) return
    const turn = ++latest.current, board = `${group}:${period}`
    readJson<LeaderboardResult>(`/api/v1/leaderboard/arena?group=${group}&period=${period}`).then((answer) => {
      if (turn !== latest.current) return
      setAnswered(answer); setFailed(null)
      setLeaders((known) => ({ ...known, [board]: leaderOf(answer) }))
    }, () => { if (turn === latest.current && !quiet) setFailed(board) })
  }, [group, period])
  useEffect(() => { load(false) }, [load])
  useEffect(() => startVisibleInterval(() => load(true), REFRESH_MS), [load])

  // Who leads the other departments: one after another, and the page does not wait for them.
  useEffect(() => {
    if (!groups || groups.length < 2) return
    let gone = false
    void (async () => {
      for (const one of groups) {
        const answer = await readJson<LeaderboardResult>(`/api/v1/leaderboard/arena?group=${one}&period=${period}&brief=1`).catch(() => null)
        if (gone) return
        if (answer) setLeaders((known) => ({ ...known, [`${one}:${period}`]: leaderOf(answer) }))
      }
    })()
    return () => { gone = true }
  }, [groups, period])

  const data = answered && answered.group === group && answered.period === period ? answered : null
  const again = () => { setFailed(null); if (groups) load(false); else loadGroups() }
  const open = (id: string) => setPicked({ board: asked, id })
  const agents = data?.agents ?? [], openId = picked?.board === asked ? picked.id : undefined, opened = agents.find((agent) => agent.id === openId) ?? null
  const caption = (one: LeaderboardGroup) => { const leader = leaders[`${one}:${period}`]; return leader === undefined ? "\u00a0" : !leader ? t("noFigures") : leader.count === 0 ? t("allAtStart") : leader.count > 1 ? t("aheadTogether", { count: leader.count, percent: percent(leader.pct) }) : t("ahead", { name: firstName(leader.name), percent: percent(leader.pct) }) }
  return (
    <div className="mx-auto max-w-[1280px]">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-72"><h1 className="text-[28px] font-extrabold leading-tight tracking-tight">{t("title")}</h1><p className="text-muted-foreground">{t("description")}</p></div>
        <Choice label={t("period")} value={period} onPick={setPeriod} options={PERIODS.map((value) => ({ value, label: t(`periods.${value}`) }))} />
        <HelpButton slug="leaderboard" variant="label" />
      </header>

      {groups && groups.length > 1 && (
        <div role="group" aria-label={t("department")} className="mb-4 flex gap-2.5 overflow-x-auto pb-1 xl:grid xl:grid-cols-[repeat(auto-fit,minmax(0,1fr))] xl:overflow-visible xl:pb-0" style={{ gridTemplateColumns: `repeat(${groups.length}, minmax(0, 1fr))` }}>
          {groups.map((one) => {
            const { icon: Icon, tone } = PICTURE[one]
            return (
              <button key={one} type="button" data-group={one} aria-pressed={one === group} onClick={() => setGroup(one)} className={cn("grid w-[210px] shrink-0 grid-cols-[38px_minmax(0,1fr)] items-center gap-x-3 rounded-2xl border-[1.5px] bg-card px-3.5 py-2.5 text-left xl:w-auto", one === group ? "border-[#c2410c] bg-orange-50 dark:bg-orange-950/40" : "border-border hover:border-muted-foreground/50")}>
                <span className={cn("row-span-2 grid h-[38px] w-[38px] place-items-center rounded-xl", tone)}><Icon className="h-5 w-5" aria-hidden /></span>
                <b className="truncate font-bold leading-tight">{t(`groups.${one}`)}</b><span className="truncate text-[13px] text-muted-foreground">{caption(one)}</span>
              </button>
            )
          })}
        </div>
      )}

      {failed === "groups" || (failed === asked && !data) ? (
        <div role="alert" className="rounded-2xl border border-border bg-card p-8 text-center"><p className="mb-4">{t("loadError")}</p><Button className="min-h-11" onClick={again}><RotateCw className="mr-2 h-4 w-4" aria-hidden />{t("retry")}</Button></div>
      ) : groups?.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card p-8 text-center text-muted-foreground">{t("noDepartments")}</p>
      ) : !data || !group ? (
        <div role="status" aria-label={t("loading")} className="space-y-4"><div className="h-72 animate-pulse rounded-3xl bg-orange-100 motion-reduce:animate-none dark:bg-orange-950/40" /><div className="h-80 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" /></div>
      ) : (
        <>
          {agents.length === 0 ? <ArenaEmpty group={group} manages={manages} /> : (
            <>
              <ArenaHero data={data} group={group} onOpen={(agent) => open(agent.id)} />
              <section className="mb-4 rounded-2xl border border-border bg-card p-3 sm:p-5">
                <div className="mb-1.5 flex flex-wrap items-center gap-3 px-2 sm:px-0">
                  <h2 className="flex-1 basis-56 text-lg font-bold">{t("raceTitle")}</h2>
                  <Choice label={t("viewLabel")} value={view} onPick={setView} options={[{ value: "race", label: t("view.race") }, { value: "bubbles", label: t("view.bubbles") }, { value: "live", label: t("view.live") }]} />
                </div>
                <p className="mb-3 px-2 text-sm text-muted-foreground sm:px-0">{t(`goal.${group}`)} {view === "race" ? t("raceHint", { period }) : t(view === "live" ? "liveHint" : "bubblesHint")}</p>
                {view === "race" ? <ArenaRace agents={agents} group={group} selected={openId} onOpen={(agent) => open(agent.id)} /> : view === "live" ? <ArenaLiveBubbles agents={agents} onOpen={(agent) => open(agent.id)} /> : <ArenaBubbles agents={agents} onOpen={(agent) => open(agent.id)} />}
              </section>
            </>
          )}
          <ArenaWaiting data={data} group={group} />
          <PersonSheet agent={opened} group={group} period={period} onClose={() => setPicked(null)} />
        </>
      )}
    </div>
  )
}
