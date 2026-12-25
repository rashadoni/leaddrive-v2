/**
 * Whether the brands are being looked for at a place now — said to the client in words, never in runs or limits. A
 * silent Instagram and an Instagram nobody searches look the same in a list: here they are told apart.
 */
export type PlaceState = "ok" | "part" | "wait" | "paused" | "fail" | "none"

export interface PlaceSource {
  place: string
  /** Empty — the source serves every brand. */
  brands: string[]
  /** The schedule takes it by itself. */
  automatic: boolean
  failed: boolean
  overdue: boolean
  createdAt: Date
  checkedAt: Date | null
  succeededAt: Date | null
}

export interface PlaceStatus {
  state: PlaceState
  /** When it was last searched with an answer. */
  at: string | null
  /** `part`: the brands not looked for there. */
  missing: string[]
}

/** A new source is taken first but not at once. */
const FIRST_SEARCH_HOURS = 24
const latest = (dates: Array<Date | null>): Date | null => dates.reduce<Date | null>((best, date) => (date && (!best || date > best) ? date : best), null)

function brandState(sources: readonly PlaceSource[], now: Date): Exclude<PlaceState, "part"> {
  if (!sources.length) return "none"
  const automatic = sources.filter((source) => source.automatic)
  if (!automatic.length) return "paused"
  if (automatic.some((source) => source.checkedAt && !source.failed && !source.overdue)) return "ok"
  return automatic.some((source) => !source.checkedAt && now.getTime() - source.createdAt.getTime() < FIRST_SEARCH_HOURS * 3_600_000) ? "wait" : "fail"
}

export function placeStatus(place: string, sources: readonly PlaceSource[], brands: readonly string[], now: Date): PlaceStatus {
  const here = sources.filter((source) => source.place === place)
  const states = brands.map((brand) => ({ brand, state: brandState(here.filter((source) => !source.brands.length || source.brands.includes(brand)), now) }))
  const found = new Set(states.map((one) => one.state))
  const mine = here.filter((source) => !source.brands.length || source.brands.some((brand) => brands.includes(brand)))
  const at = latest(mine.map((source) => source.succeededAt))?.toISOString() ?? null
  if (found.has("ok") || (found.has("wait") && found.size > 1)) {
    const missing = states.filter((one) => one.state !== "ok" && one.state !== "wait").map((one) => one.brand)
    return { state: missing.length ? "part" : "ok", at, missing }
  }
  // What a person can do something about is said first.
  const worst = (["fail", "paused", "wait", "none"] as const).find((state) => found.has(state)) ?? "none"
  return { state: worst, at, missing: [] }
}
