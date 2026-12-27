/**
 * «Hesabat» (owner 2026-12-25, mock-up docs/mockups/social-monitoring, «Давай»): what was written about the brands in a
 * period, on one sheet. The screen, the PDF, the Excel file and Monday's letter are drawn from this one object, and it is
 * counted by the functions of «Panel» and «Tapıntılar»: the same period gives the same figures everywhere.
 */
import { dayOf, firstDay, foldFinding, matchFindings, shelfRows, type FindingDecision, type FindingFact, type FindingTone } from "@/lib/social/findings/model"
import { panelFigures } from "@/lib/social/findings/panel"

/** Nothing older than thirty days is kept. */
export const REPORT_DAYS = [7, 14, 30] as const
export const REPORT_DAYS_AT_MOST = 30
/** Both days counted: from the 5th to the 5th is one. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
export type ReportDays = (typeof REPORT_DAYS)[number]
/** «Diqqət tələb edən yazılar»: on the screen and in the letter; the PDF takes more, the Excel file everything. */
export const POSTS_ON_SCREEN = 5
export const POSTS_IN_PDF = 20

export interface ReportPost {
  id: string
  place: string
  tone: FindingTone
  brands: string[]
  author: string | null
  /** «@name», when the author has a name besides. */
  handle: string | null
  at: string
  /** The place did not say when it was written: `at` is when we found it. */
  found: boolean
  reactions: number
  views: number
  /** The same words from other pages, not shown one by one. */
  alike: number
  /** News sites and channels that printed the same piece: kept on the finding, not counted as findings. */
  reprints: number
  text: string
  url: string | null
  decision: FindingDecision | null
}

export interface SocialReport {
  /** The one brand chosen; null — all of them, named in `brands`. */
  brand: string | null
  brands: string[]
  days: number
  first: string
  last: string
  zone: string
  total: number
  tones: Record<FindingTone, number>
  before: number | null
  reactions: number
  views: number
  byDay: Array<{ day: string; total: number; bad: number }>
  places: Array<{ place: string; total: number; bad: number }>
  /** Not searched by itself now: no posts from there does not mean nothing was written. */
  silent: string[]
  topic: string | null
  /** Of the unhappy: something was decided, and still waiting. */
  decided: number
  waiting: number
  posts: ReportPost[]
  capped: boolean
}

export interface ReportFigures extends Omit<SocialReport, "brand" | "brands" | "posts" | "silent" | "zone" | "capped"> {
  bad: FindingFact[]
  all: FindingFact[]
}

const wordsOf = (text: string) => new Set(foldFinding(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3))
/** One poster put up by six pages is one thing to read: the first stands, the others are counted beside it. */
export function onePerStory(facts: readonly FindingFact[]): Array<{ fact: FindingFact; alike: number }> {
  const stories: Array<{ fact: FindingFact; alike: number; words: Set<string> }> = []
  for (const fact of facts) {
    const words = wordsOf(fact.text)
    // Of a few words nothing can be said: «dəm qazı» is in every one of them.
    const same = words.size >= 8 ? stories.find((story) => {
      if (story.words.size < 8 || (story.fact.decision === null) !== (fact.decision === null)) return false
      const shared = [...words].filter((word) => story.words.has(word)).length
      return shared / (words.size + story.words.size - shared) >= 0.6
    }) : undefined
    if (same) same.alike += 1
    else stories.push({ fact, alike: 0, words })
  }
  return stories.map(({ fact, alike }) => ({ fact, alike }))
}

/** The last instant of the period: now, or the end of a day that has passed. */
export function reportFigures(facts: readonly FindingFact[], ask: { brand: string | null; days: number }, clock: { now: Date; zone: string }, names: readonly string[], places: readonly string[]): ReportFigures {
  const known = facts.filter((fact) => fact.at <= clock.now)
  const figures = panelFigures(known, ask, clock, names, places)
  const all = shelfRows(matchFindings(known, ask, clock), "any")
  // Those still waiting for a decision first, then the newest.
  const bad = all.filter((fact) => fact.tone === "bad").sort((a, b) => Number(a.shelf !== "new") - Number(b.shelf !== "new") || b.at.getTime() - a.at.getTime())
  const waiting = bad.filter((fact) => fact.shelf === "new").length
  return {
    days: ask.days, first: firstDay(ask.days, clock.now, clock.zone), last: dayOf(clock.now, clock.zone),
    total: all.length, tones: figures.tones, before: figures.before,
    places: figures.places.map(({ place, total, bad: unhappy }) => ({ place, total, bad: unhappy })),
    reactions: all.reduce((sum, fact) => sum + (fact.reactions ?? 0), 0), views: all.reduce((sum, fact) => sum + (fact.views ?? 0), 0), byDay: figures.days,
    topic: figures.topics[0]?.word ?? null,
    decided: bad.length - waiting, waiting, bad, all,
  }
}

/** «14.12 – 20.12.2026»: digits, the same in the three languages. */
export function periodText({ first, last }: { first: string; last: string }): string {
  const [year, month, day] = first.split("-"), [lastYear, lastMonth, lastDay] = last.split("-")
  return `${day}.${month}${year === lastYear ? "" : `.${year}`} – ${lastDay}.${lastMonth}.${lastYear}`
}

/** «20.12.2026 09:05» by the organization's clock. */
export function clockText(at: string | Date, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at))
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ""
  return `${get("day")}.${get("month")}.${get("year")} ${get("hour")}:${get("minute")}`
}

export const shortText = (text: string, most: number): string => {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length <= most ? line : `${line.slice(0, most).replace(/\s+\S*$/, "")}…`
}
