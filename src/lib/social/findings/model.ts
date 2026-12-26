/**
 * «Tapıntılar» — what others wrote about the company's brands, sorted by what is still to be decided (owner 2026-12-25,
 * mock-up docs/mockups/social-monitoring, «Давай»). Pure: which shelf a finding stands on, which of them a person asked
 * for, how many there are. Every figure about findings is counted here from the same facts the list is drawn from, so a
 * figure pressed opens exactly the findings it counted.
 */
export const FINDING_SHELVES = ["new", "work", "legal", "done", "any", "own"] as const
export type FindingShelf = (typeof FINDING_SHELVES)[number]
export const FINDING_TONES = ["bad", "neu", "good"] as const
export type FindingTone = (typeof FINDING_TONES)[number]
/** What was decided: it is said on the card. */
export type FindingDecision = "replied" | "ticket" | "task" | "lead" | "legal" | "seen" | "not_ours"

/** Where people write, in the order the screen names them; the others are shown only when something was written there. */
export const MAIN_PLACES = ["instagram", "facebook", "tiktok", "youtube", "web"] as const

export interface FindingFact {
  id: string
  /** Written by the company's own page. */
  own: boolean
  brands: string[]
  place: string
  tone: FindingTone
  at: Date
  createdAt: Date
  text: string
  author: string
  shelf: Exclude<FindingShelf, "any">
  decision: FindingDecision | null
  /** Likes, comments and shares together, and how many saw it: as the place itself says, 0 — it says nothing. */
  reactions?: number
  views?: number
}

export interface FindingAsk {
  shelf: FindingShelf
  brand?: string | null
  place?: string | null
  tone?: FindingTone | null
  /** Written in the last N days, today among them. */
  days?: number | null
  /** One day, «YYYY-MM-DD» by the organization's clock. */
  day?: string | null
  q?: string | null
}

export function findingTone(sentiment: string | null | undefined): FindingTone {
  const said = sentiment?.trim().toLowerCase()
  return said === "negative" ? "bad" : said === "positive" ? "good" : "neu"
}

export interface FindingState {
  own: boolean
  status: string
  /** `null` — no such record; else whether it is still open. */
  ticketOpen: boolean | null
  taskOpen: boolean | null
  leadOpen: boolean | null
  legalOpen: boolean
}

/** Given to somebody and not finished — in work; finished there — finished here, nobody has to come back and say so. */
export function findingShelf(state: FindingState): { shelf: FindingFact["shelf"]; decision: FindingDecision | null } {
  if (state.own) return { shelf: "own", decision: null }
  if (state.legalOpen) return { shelf: "legal", decision: "legal" }
  const given = ([["ticket", state.ticketOpen], ["task", state.taskOpen], ["lead", state.leadOpen]] as const).filter(([, open]) => open !== null)
  const open = given.find(([, isOpen]) => isOpen)
  if (open) return { shelf: "work", decision: open[0] }
  if (given.length) return { shelf: "done", decision: given[0][0] }
  if (state.status === "replied") return { shelf: "done", decision: "replied" }
  if (state.status === "ignored") return { shelf: "done", decision: "not_ours" }
  // «converted_to_…» of a record deleted since: somebody did look at it.
  if (state.status !== "new") return { shelf: "done", decision: "seen" }
  return { shelf: "new", decision: null }
}

const LETTERS: Record<string, string> = { "ə": "e", "ı": "i", "ö": "o", "ü": "u", "ş": "s", "ç": "c", "ğ": "g", "İ": "i", "ё": "е" }

/** Letter for letter, so a place in the folded text is the same place in the text itself. */
export function foldFinding(text: string): string {
  let folded = ""
  for (const letter of text) {
    const small = LETTERS[letter] ?? letter.toLowerCase()
    const plain = LETTERS[small] ?? small
    folded += plain.length === letter.length ? plain : letter
  }
  return folded
}

/** Where one of the brand's names stands in the text: the first found, the longest of those that begin there. */
export function findName(text: string, names: readonly string[]): [number, number] | null {
  const folded = foldFinding(text)
  let best: [number, number] | null = null
  for (const name of names) {
    const word = foldFinding(name.trim())
    const at = word ? folded.indexOf(word) : -1
    if (at >= 0 && (!best || at < best[0] || (at === best[0] && word.length > best[1]))) best = [at, word.length]
  }
  return best
}

/** The day it was written on, by the organization's clock. */
export function dayOf(at: Date, zone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
}

/** Of the last `days` days, today among them, the first. */
export function firstDay(days: number, now: Date, zone: string): string {
  const today = new Date(`${dayOf(now, zone)}T00:00:00Z`)
  today.setUTCDate(today.getUTCDate() - (days - 1))
  return today.toISOString().slice(0, 10)
}

const onShelf = (fact: FindingFact, shelf: FindingShelf) =>
  shelf === "any" ? !fact.own && fact.decision !== "not_ours" : fact.shelf === shelf

/** Everything asked for but the shelf: the shelves count what the person's other choices leave. */
export function matchFindings(facts: readonly FindingFact[], ask: Omit<FindingAsk, "shelf">, clock: { now: Date; zone: string }): FindingFact[] {
  const word = ask.q ? foldFinding(ask.q.trim()) : ""
  const from = ask.days ? firstDay(ask.days, clock.now, clock.zone) : null
  return facts.filter((fact) => {
    if (ask.brand && !fact.brands.includes(ask.brand)) return false
    if (ask.place && fact.place !== ask.place) return false
    if (ask.tone && fact.tone !== ask.tone) return false
    if (from || ask.day) {
      const day = dayOf(fact.at, clock.zone)
      if ((from && day < from) || (ask.day && day !== ask.day)) return false
    }
    return !word || foldFinding(`${fact.text}\n${fact.author}`).includes(word)
  })
}

export function countShelves(matched: readonly FindingFact[]): Record<FindingShelf, number> {
  return Object.fromEntries(FINDING_SHELVES.map((shelf) => [shelf, matched.filter((fact) => onShelf(fact, shelf)).length])) as Record<FindingShelf, number>
}

/** The shelf as it is read: the undecided unhappy first, then by time, the newest on top. */
export function shelfRows(matched: readonly FindingFact[], shelf: FindingShelf): FindingFact[] {
  const urgent = (fact: FindingFact) => (shelf === "new" && fact.tone === "bad" ? 0 : 1)
  return matched
    .filter((fact) => onShelf(fact, shelf))
    .sort((a, b) => urgent(a) - urgent(b) || b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
}

/** What «Narazı olmayanların hamısına baxdım» closes: the undecided that are not unhappy, and none that came since the page was read. */
export function calmFindings(matched: readonly FindingFact[], asOf?: Date): FindingFact[] {
  return matched.filter((fact) => fact.shelf === "new" && fact.tone !== "bad" && (!asOf || fact.createdAt <= asOf))
}
