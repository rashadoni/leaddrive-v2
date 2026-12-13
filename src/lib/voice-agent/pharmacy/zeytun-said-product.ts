/**
 * The order holds the product the assistant said it wrote (owner 2026-12-13: «почему по постфактум решаешь и не
 * можешь найти лучшее решение» — the class of mistake, not the call).
 *
 * Call b01eda41 (TS-1015, 2026-12-12): asked which Nurofen, the pharmacy chose tablets; the assistant said
 * «Nurofen 200 mq № 10-u qeyd etdim», and the line it saved carried the id of the suspension — the first candidate
 * of its lookup. The voice model writes a 36-character id per line and names the product from memory; the two can
 * part, and the pharmacy has agreed to what it heard. A rule in the prompt does not hold the model, so the code
 * decides: when the assistant's own confirmation of a product names a form or numbers the saved candidate does
 * not have, and exactly one other candidate of the same lookup has them all, the line is that candidate.
 *
 * Strict on purpose — a line is changed only on the assistant's words about that product, a contradiction in
 * them, and a single candidate that fits. Anything less leaves the line as the model saved it.
 */
import { labelFormOf, spokenFormOf, spokenWordsApart } from "./name-search"
import { formScore } from "./spoken-forms"
import type { ReaderCandidate, ReaderLookup } from "./zeytun-order-reader"

export type SaidLine = { externalId?: string | null; quantity: number }
export type SaidCorrection = { index: number; from: string; to: string }

/** The assistant says a line is written: «qeyd etdim», «qeydə aldım», «yazdım», «əlavə etdim». */
const CLAIM = /qeyd\s+(etdim|elədim|eləmişəm|etmişəm|olundu|edildi)|qeydə\s+ald[ıi]m|yazd[ıi]m|əlavə\s+etdim/iu
/** A count with its unit is how many, not which: «10 qutu». */
const COUNT = /\d+(?:[.,]\d+)?\s*(?:qutu|ədəd|eded|dənə|paket|flakon|şüşə|tüb|kisə)(?![\p{L}])/giu
const ENDING = /(n[iıuü]n|[iıuü]n|l[əa]r|d[əa]n|d[əa]|[iıuüəa])$/u
/** Two words are one brand, spelling and alphabet aside: «Nurofen» and «Нурофен» are 0.14 apart, «Nurofen» and «Nurofor» 0.29. */
const SAME_BRAND = 0.2

const numbersOf = (text: string) => [...text.matchAll(/\d+(?:[.,]\d+)?/gu)].map((match) => Number(match[0].replace(",", "."))).filter((n) => Number.isFinite(n) && n > 0)
const labelOf = (item: ReaderCandidate) => `${item.nameAz ?? ""} ${item.name}`
const brandOf = (item: ReaderCandidate) => (item.nameAz?.trim() || item.name).match(/[\p{L}\p{M}]{3,}/u)?.[0] ?? null
const sameBrand = (a: ReaderCandidate, b: ReaderCandidate) => {
  const left = brandOf(a), right = brandOf(b)
  return Boolean(left && right && spokenWordsApart(left, right) <= SAME_BRAND)
}
const namesBrand = (word: string, brand: string) => {
  if (spokenWordsApart(word, brand) <= SAME_BRAND) return true
  const stem = word.replace(ENDING, "")
  return stem !== word && Array.from(stem).length >= 3 && spokenWordsApart(stem, brand) <= SAME_BRAND
}

/** What the assistant's latest confirmation says about the brand: its form words and numbers; null when it says none. */
function saidAbout(brand: string, agentTurns: readonly string[]): { forms: string[]; numbers: number[] } | null {
  for (const turn of [...agentTurns].reverse()) {
    for (const sentence of turn.split(/(?<=[.!?])\s+/u).reverse()) {
      if (!CLAIM.test(sentence)) continue
      // «Nurofen həb və Enterol kapsul qeyd etdim»: each product's own part of the sentence.
      const part = sentence.split(/,(?!\d)|\s+və\s+/u).find((piece) => (piece.match(/[\p{L}\p{M}]+/gu) ?? []).some((word) => namesBrand(word, brand)))
      if (!part) continue
      const words = part.match(/[\p{L}\p{M}]+/gu) ?? []
      const forms = [...new Set(words.map((word) => spokenFormOf(word)).filter((form): form is string => Boolean(form)))]
      const numbers = numbersOf(part.replace(COUNT, " "))
      return forms.length || numbers.length ? { forms, numbers } : null
    }
  }
  return null
}

function fits(item: ReaderCandidate, said: { forms: string[]; numbers: number[] }): boolean {
  if (said.forms.length) {
    const form = (item.nameAz ? labelFormOf(item.nameAz) : null) ?? labelFormOf(item.name)
    if (formScore(form, { forms: said.forms, kinds: [], strengths: [] }) === 0) return false
  }
  const written = numbersOf(labelOf(item))
  // «0,2 qr» is the label's «200 мг», and the other way round.
  return said.numbers.every((n) => written.some((w) => w === n || w === n * 1000 || w * 1000 === n))
}

/**
 * The lines whose saved product is not the one the assistant confirmed aloud, with the candidate that is.
 * `agentTurns` — the assistant's replies in order; `lookups` — the call's lookups with what the catalog answered.
 */
export function productsAsSaid(lines: readonly SaidLine[], agentTurns: readonly string[], lookups: readonly ReaderLookup[]): SaidCorrection[] {
  const shown = new Map<string, ReaderCandidate>()
  for (const lookup of lookups) for (const item of lookup.candidates) if (!shown.has(item.externalId)) shown.set(item.externalId, item)
  const saved = lines.map((line) => (line.externalId ? shown.get(line.externalId) ?? null : null))
  const corrections: SaidCorrection[] = []
  saved.forEach((item, index) => {
    if (!item) return
    const brand = brandOf(item)
    // Two lines of one brand (tablets and a syrup of it): whose confirmation is whose cannot be told.
    if (!brand || saved.some((other, at) => at !== index && other && sameBrand(other, item))) return
    const said = saidAbout(brand, agentTurns)
    if (!said || fits(item, said)) return
    const others = [...shown.values()].filter((other) => other.externalId !== item.externalId && sameBrand(other, item) && fits(other, said)
      && lookups.some((lookup) => lookup.candidates.some((c) => c.externalId === item.externalId) && lookup.candidates.some((c) => c.externalId === other.externalId)))
    if (others.length === 1) corrections.push({ index, from: item.externalId, to: others[0].externalId })
  })
  return corrections
}
