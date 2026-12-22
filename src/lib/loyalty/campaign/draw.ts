/**
 * Receipt campaigns — what the box holds. The server rolls; the phone only
 * shows. A prize that ran out, or reached its day's limit, is simply not drawn:
 * its share of the chance becomes «no prize», it is not given to the others.
 */
import { randomInt } from "node:crypto"
import { FULL_CHANCE, type CampaignPrize } from "./rules"

export function prizeOfRoll(
  prizes: readonly CampaignPrize[],
  won: { inAll: ReadonlyMap<string, number>; today: ReadonlyMap<string, number> },
  roll: number,
): CampaignPrize | null {
  let from = 0
  for (const prize of prizes) {
    if (roll >= from && roll < from + prize.chance) {
      const left = prize.total - (won.inAll.get(prize.id) ?? 0)
      const leftToday = prize.daily - (won.today.get(prize.id) ?? 0)
      return left > 0 && leftToday > 0 ? prize : null
    }
    from += prize.chance
  }
  return null
}

export const newRoll = (): number => randomInt(FULL_CHANCE)

/** No 0/O, 1/I/L, 2/Z, 5/S, 8/B: the code is read aloud at a counter. */
const LETTERS = "ACDEFGHJKMNPQRTUVWXY34679"

export function newPrizeCode(): string {
  const part = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("")
  return `${part()}-${part()}`
}

/** A typed code in the form it is stored in, or null. */
export function readPrizeCode(value: unknown): string | null {
  if (typeof value !== "string") return null
  const typed = value.toUpperCase().replace(/[^A-Z0-9]/g, "")
  return typed.length === 8 && [...typed].every((letter) => LETTERS.includes(letter)) ? `${typed.slice(0, 4)}-${typed.slice(4)}` : null
}
