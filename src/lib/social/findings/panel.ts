/**
 * «Panel» (owner 2026-12-25, mock-up docs/mockups/social-monitoring, «Давай»): what is written about the brands and what
 * waits for a decision. Counted from the same facts and by the same functions as «Tapıntılar», so every figure opens
 * exactly the findings it counted.
 */
import { surveyTopics } from "@/lib/surveys/topics"
import { countShelves, dayOf, firstDay, foldFinding, matchFindings, shelfRows, type FindingFact, type FindingTone } from "./model"

export interface PanelAsk { brand?: string | null; days: number }
export interface PanelFigures {
  tones: Record<FindingTone, number>
  /** The unhappy of as many days before; `null` — nothing to compare with. */
  before: number | null
  places: Array<{ place: string; total: number; bad: number; neu: number; good: number }>
  days: Array<{ day: string; total: number; bad: number }>
  topics: Array<{ word: string; count: number }>
  own: number
  /** Undecided unhappy, whatever their day: they wait until somebody decides. */
  waiting: FindingFact[]
}

const WORDS_READ = 400
const TOPICS_SHOWN = 5

function tonesOf(facts: readonly FindingFact[]): Record<FindingTone, number> {
  const count = (tone: FindingTone) => facts.filter((fact) => fact.tone === tone).length
  return { bad: count("bad"), neu: count("neu"), good: count("good") }
}

// A city, a genre, «it was said»: in every news item and about nothing. Stems are met with any ending.
const STEMS = ["hadisə", "nəfər", "xəbər", "bakı", "azərbaycan", "video", "kanal", "abunə", "məlumat", "haqqında", "barədə", "tərəfindən", "nəticəsində", "etdiyi", "olduğu", "olunduğu", "bildiri", "новост", "баку", "азербайджан", "канал", "сообща", "сообщи", "информац", "подпис", "news", "baku", "azerbaijan", "channel", "subscrib"].map(foldFinding)
/** «edilib», «saxlanılıb», «bildirildi», «olunur»: Azerbaijani verbs of what was done, by their endings. */
const DONE_TO = /(?:[ıiuü][lnş]|ed|et|ol|al|ver|de|gəl)(?:[ıiuü]b|[ıiuü]r|d[ıiuü]|m[ıiuü]ş)(?:d[ıiuü]r|lar|lər)?$/u
/** «kanalizasiya» is a complaint, «kanal» is where it was said. */
const SEWER = /^(?:kanaliz|канализ)/u
const saysNothing = (word: string) => !SEWER.test(word) && (STEMS.some((stem) => foldFinding(word).startsWith(stem)) || DONE_TO.test(word))

/** What the unhappy speak of: words of at least two posts. The brand's own name is in every one of them and says nothing. */
function topicsOf(bad: readonly FindingFact[], brandNames: readonly string[], count: (word: string) => number): PanelFigures["topics"] {
  const names = new Set(brandNames.flatMap((name) => foldFinding(name).split(/[^\p{L}\p{N}]+/u)).filter((word) => word.length > 2))
  const plain = (text: string) => text.replace(/https?:\/\/\S+|www\.\S+|[@#][\p{L}\p{N}_.]+/gu, " ").split(/\s+/)
    .filter((word) => !saysNothing(word.toLocaleLowerCase("az").replace(/[^\p{L}]/gu, "")))
    .filter((word) => { const folded = foldFinding(word).replace(/[^\p{L}\p{N}]/gu, ""); return ![...names].some((name) => folded.startsWith(name)) }).join(" ")
  return surveyTopics(bad.slice(0, WORDS_READ).map((fact) => ({ id: fact.id, comment: plain(fact.text), mood: "bad" as const })))
    .map(({ word }) => ({ word, count: count(word) }))
    .filter((topic) => topic.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, TOPICS_SHOWN)
}

export function panelFigures(facts: readonly FindingFact[], ask: PanelAsk, clock: { now: Date; zone: string }, brandNames: readonly string[], places: readonly string[]): PanelFigures {
  const brand = ask.brand ?? null
  const inPeriod = matchFindings(facts, { brand, days: ask.days }, clock)
  const others = shelfRows(inPeriod, "any")
  const bad = others.filter((fact) => fact.tone === "bad")

  let before: number | null = null
  // Thirty days are kept: two fortnights fit, two months do not.
  if (ask.days <= 14) {
    const [from, to] = [firstDay(ask.days * 2, clock.now, clock.zone), firstDay(ask.days, clock.now, clock.zone)]
    // Nothing found about this brand before that means its search began since, not that nobody was unhappy.
    if (facts.some((fact) => !fact.own && (!brand || fact.brands.includes(brand)) && dayOf(fact.at, clock.zone) < from)) {
      before = shelfRows(matchFindings(facts, { brand, tone: "bad" }, clock), "any").filter((fact) => { const day = dayOf(fact.at, clock.zone); return day >= from && day < to }).length
    }
  }

  const byDay = new Map<string, FindingFact[]>()
  for (const fact of others) { const day = dayOf(fact.at, clock.zone); byDay.set(day, [...(byDay.get(day) ?? []), fact]) }
  const days = Array.from({ length: ask.days }, (_, index) => firstDay(ask.days - index, clock.now, clock.zone))
    .map((day) => { const found = byDay.get(day) ?? []; return { day, total: found.length, bad: tonesOf(found).bad } })

  return {
    tones: tonesOf(others),
    before,
    places: places.map((place) => { const here = others.filter((fact) => fact.place === place); return { place, total: here.length, ...tonesOf(here) } }),
    days,
    topics: topicsOf(bad, brandNames, (word) => matchFindings(bad, { q: word }, clock).length),
    own: countShelves(inPeriod).own,
    waiting: shelfRows(matchFindings(facts, { brand, tone: "bad" }, clock), "new"),
  }
}
