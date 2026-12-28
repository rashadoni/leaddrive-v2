/**
 * «Что скоро закончится?» (ERP card 047c; rules B-601–B-607; the owner's drawing docs/mockups/erp-low-stock): how fast an item leaves the warehouse, how many days
 * it lasts, how long the next one travels — and from these when to order and how much, as «Настройка поддержания запасов» of the trade program counts it:
 *
 * - the least — what leaves while the goods are on the way;
 * - the most — the same and the days the stock is kept for;
 * - to order — up to the most, less what is there and what is already coming, in whole packs.
 *
 * Pure, in whole thousandths: the screen, the server and the test count with this.
 */
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"

/** How many days back «leaves in a day» looks, and the days a stock is kept for until somebody says otherwise. */
export const USED_DAYS = 28
export const KEEP_DAYS = 30
/** Nobody has said how long the goods travel and nothing has come yet. */
export const LEAD_DAYS = 7
/** «На этой неделе»: so many days before the day to order. */
export const SOON_DAYS = 7
/** An item that is new counts by the days it has been here, but never by fewer: two sales of the first day are not a habit. */
export const FEWEST_DAYS = 7
export const KEEP_CHOICES = [14, 30, 45, 60] as const
export const DAYS_MAX = 365

export const SUPPLY_GROUPS = ["now", "soon", "coming", "enough"] as const
export type SupplyGroup = (typeof SUPPLY_GROUPS)[number]
export const isSupplyGroup = (text: string): text is SupplyGroup => (SUPPLY_GROUPS as readonly string[]).includes(text)

const WHOLE = 1000n
const upTo = (value: bigint, step: bigint): bigint => (value <= 0n ? 0n : ((value + step - 1n) / step) * step)
/** Thousandths over whole days: «ceil(used × days / of)», to a whole unit — half a packet is not kept. */
const over = (used: bigint, days: number, of: number): bigint => upTo((used * BigInt(days) + BigInt(of) - 1n) / BigInt(of), WHOLE)

export interface SupplyFacts {
  held: string
  /** What left in the last `days` days (at most USED_DAYS). */
  used: string
  days: number
  /** What is asked for or ordered and has not reached the warehouse. */
  coming: string
  leadDays: number
  keepDays: number
  /** «Минимальный запас» and «Максимальный запас» a person named instead of the count. */
  own: { least: string; most: string } | null
  /** So many units in a pack; "0" — sold and bought by the unit. */
  pack: string
}
export interface Supply {
  group: SupplyGroup
  /** What leaves in a day, for the eye. */
  daily: string
  /** Whole days what is there lasts; null — nothing leaves. */
  lasts: number | null
  least: string
  most: string
  /** What to order now; "0.000" — nothing. */
  order: string
  /** The days the shelf stands empty before what is ordered today arrives. */
  empty: number
  /** The days left before it has to be ordered. */
  left: number
}

const units = (text: string) => toUnits(text, SCALE.quantity)
const text = (value: bigint) => fromUnits(value, SCALE.quantity)

/** null — nothing to keep: the item does not leave, nobody named its limits and nothing of it is coming. */
export function supplyOf(facts: SupplyFacts): Supply | null {
  const held = units(facts.held), used = units(facts.used), coming = units(facts.coming), pack = units(facts.pack)
  const days = Math.min(USED_DAYS, Math.max(FEWEST_DAYS, facts.days))
  const leaves = used > 0n
  if (!leaves && !facts.own && coming <= 0n) return null
  const least = facts.own ? units(facts.own.least) : over(leaves ? used : 0n, facts.leadDays, days)
  const most = facts.own ? units(facts.own.most) : over(leaves ? used : 0n, facts.leadDays + facts.keepDays, days)
  const there = held > 0n ? held : 0n
  const lasts = leaves ? Number((there * BigInt(days)) / used) : null
  const due = held + coming <= least && most > 0n
  // The day to order comes when what is there falls to the least; what a person named is looked at the same way.
  const left = due ? 0 : leaves ? Number(((held + coming - least) * BigInt(days)) / used) : SOON_DAYS + 1
  const group: SupplyGroup = due ? "now" : coming > 0n ? "coming" : leaves && left <= SOON_DAYS ? "soon" : "enough"
  const wanted = most - held - coming
  return {
    group, daily: text(leaves ? (used + BigInt(days) / 2n) / BigInt(days) : 0n), lasts, least: text(least), most: text(most),
    order: text(group === "now" || group === "soon" ? upTo(wanted, pack > 0n ? pack : WHOLE) : 0n),
    empty: due && lasts !== null && coming <= 0n ? Math.max(0, facts.leadDays - lasts) : 0, left,
  }
}

/** What a person changed on the screen is brought to whole packs, and never below one. */
export function toPacks(quantity: string, pack: string): string {
  const step = units(pack) > 0n ? units(pack) : WHOLE
  const value = upTo(units(quantity), step)
  return text(value > 0n ? value : step)
}
/** «10 кор. × 12»: whole packs of a quantity; null — it is not bought by packs. */
export const packsIn = (quantity: string, pack: string): number | null => (units(pack) > WHOLE && units(quantity) % units(pack) === 0n ? Number(units(quantity) / units(pack)) : null)

/** How long a supplier's goods travel by the last ones that came: the middle of them, so that one late lorry does not decide. */
export function usualDays(days: readonly number[]): number | null {
  if (!days.length) return null
  const sorted = [...days].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** «Настройка» of an item as it is saved. Empty — the program counts by itself. */
export interface SupplyRules { keepDays: number | null; leadDays: number | null; pack: string | null; own: { least: string; most: string } | null }
export type SupplyProblem = { field: "keepDays" | "leadDays" | "pack" | "least" | "most"; problem: "days" | "quantity" | "below" }
export function supplyProblem(rules: SupplyRules): SupplyProblem | null {
  const daysWrong = (days: number | null, from: number) => days !== null && (!Number.isInteger(days) || days < from || days > DAYS_MAX)
  if (daysWrong(rules.keepDays, 1)) return { field: "keepDays", problem: "days" }
  if (daysWrong(rules.leadDays, 0)) return { field: "leadDays", problem: "days" }
  const quantity = (value: string) => /^\d{1,12}(\.\d{1,3})?$/.test(value)
  if (rules.pack !== null && (!quantity(rules.pack) || units(rules.pack) <= 0n)) return { field: "pack", problem: "quantity" }
  if (rules.own) {
    if (!quantity(rules.own.least)) return { field: "least", problem: "quantity" }
    if (!quantity(rules.own.most) || units(rules.own.most) <= 0n) return { field: "most", problem: "quantity" }
    if (units(rules.own.most) < units(rules.own.least)) return { field: "most", problem: "below" }
  }
  return null
}
