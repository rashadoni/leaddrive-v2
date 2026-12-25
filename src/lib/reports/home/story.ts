/** What the page says about its figures. Pure: the screen and the server read one set of rules. */
export interface Group { name: string; value: number }

/**
 * What is behind a change — a fact read from the records, never a guess at a reason:
 * `moved` — the one whose own figure changed the most the same way; `held` — one or two hold at least half of what stands.
 */
export type HomeWhy =
  | { kind: "moved"; name: string; by: number }
  | { kind: "held"; names: string[]; percent: number }

export function compareGroups(now: readonly Group[], before: readonly Group[], change: number): HomeWhy | null {
  const names = new Set([...now, ...before].map((group) => group.name))
  const sum = (groups: readonly Group[], name: string) => groups.reduce((total, group) => total + (group.name === name ? group.value : 0), 0)
  let best: { name: string; by: number } | null = null
  for (const name of names) {
    const by = Math.round((sum(now, name) - sum(before, name)) * 100) / 100
    if (Math.sign(by) === Math.sign(change) && Math.abs(by) > Math.abs(best?.by ?? 0)) best = { name, by }
  }
  return best && { kind: "moved", ...best }
}

export function topTwo(groups: readonly Group[], total: number): HomeWhy | null {
  const top = [...groups].sort((a, b) => b.value - a.value).slice(0, 2).filter((group) => group.value > 0)
  const share = (count: number) => Math.round((top.slice(0, count).reduce((sum, group) => sum + group.value, 0) / total) * 100)
  if (total <= 0 || groups.length < 2 || top.length === 0) return null
  const count = share(1) >= 50 ? 1 : 2
  return share(count) >= 50 ? { kind: "held", names: top.slice(0, count).map((group) => group.name), percent: share(count) } : null
}

interface Told { key: string; good: 1 | -1 | 0; now: number | null; before: number | null; standing: boolean; why: HomeWhy | null }

/** Whole percent against the same days before; null — nothing to compare with. */
export function changeOf(figure: Pick<Told, "now" | "before">): number | null {
  if (figure.now === null || figure.before === null || figure.before <= 0) return null
  return Math.round(((figure.now - figure.before) / figure.before) * 100)
}

/** 1 — better, −1 — worse, 0 — neither. */
export const verdictOf = (figure: Pick<Told, "now" | "before" | "good">): -1 | 0 | 1 => (Math.sign(changeOf(figure) ?? 0) * figure.good || 0) as -1 | 0 | 1

/** Two deals instead of one is «+100%» and says nothing. */
const ENOUGH = 5
const telling = (figure: Told) => Math.max(figure.now ?? 0, figure.before ?? 0) >= ENOUGH && changeOf(figure) !== null && Math.abs(changeOf(figure)!) >= 5

const MAIN = ["received", "wonSum", "tillSum", "receipts", "wonDeals", "newCustomers", "firstReply", "boughtAgain", "contractsSigned", "newTickets", "visits", "tasksDone", "calls"]
/** The four figures at the top: the most important this company has. Not one thing twice — a sum stands for its count. */
export function mainFigures<T extends Told>(figures: readonly T[]): T[] {
  const has = (key: string) => figures.some((figure) => figure.key === key)
  return MAIN
    .filter((key) => !(key === "wonDeals" && has("wonSum")) && !(key === "receipts" && has("tillSum")))
    .flatMap((key) => figures.filter((figure) => figure.key === key && figure.now !== null)).slice(0, 4)
}

/** The figure that got worse the most; it is named at the top of the page. */
export function worstFigure<T extends Told>(figures: readonly T[]): T | null {
  return figures.filter((figure) => telling(figure) && verdictOf(figure) < 0).sort((a, b) => Math.abs(changeOf(b)!) - Math.abs(changeOf(a)!))[0] ?? null
}

/** «What changed»: worse first, then what waits and has an owner, then better. */
export function changedFigures<T extends Told>(figures: readonly T[]): T[] {
  const rank = (figure: T) => (figure.standing ? 1 : verdictOf(figure) < 0 ? 0 : 2)
  return figures
    .filter((figure) => (figure.standing ? (figure.now ?? 0) > 0 && figure.why : telling(figure) && verdictOf(figure) !== 0))
    .sort((a, b) => rank(a) - rank(b) || Math.abs(changeOf(b) ?? 0) - Math.abs(changeOf(a) ?? 0))
    .slice(0, 5)
}
