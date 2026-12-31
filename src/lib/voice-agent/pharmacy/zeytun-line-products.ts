/**
 * Every line of a call's order that names a product Zeytun sells carries that product.
 *
 * Owner's call bc4985f9 (TS-1017, 2026-12-13): the assistant looked all eight products up, the catalog answered
 * every lookup, and the order it saved held eight wordings and not one product. The pharmacy read «(yoxlanılır)»
 * on every line and «Cəmi: 0.00 AZN». Owner: «если у нас в стоке есть, зачем писать что проверяется; в стоке есть
 * — заказ идёт». The model is asked for a 36-character id per line and may leave it out; what it looked up, what
 * the caller said and what is sold are known to the code, so the code fills it in.
 *
 * A line the model gave a product keeps it. A line without one takes, in this order: the product the second
 * reader settled from the conversation; the only catalog product of that name, form and strength; among several,
 * the one this pharmacy buys, then the one pharmacies buy most. The pharmacy reads the exact product and its price
 * and may correct it, the manager confirms the order. A name, a form or a strength the catalog does not have
 * stays words: another product is never put in its place.
 */
import { labelFormOf, spokenFormOf, spokenWordsApart } from "./name-search"
import { formScore } from "./spoken-forms"
import type { ReaderCandidate, ReaderLine, ReaderLookup } from "./zeytun-order-reader"

export type LineProduct = { spoken: string; externalId?: string | null }
export type LineProductSources = {
  lookups: readonly ReaderLookup[]
  /** The second reader's latest lines, if it read the call. */
  read: readonly Pick<ReaderLine, "name" | "externalId">[] | null
  search: (text: string) => readonly ReaderCandidate[]
  /** Whether the catalog sells it now (a sold-out product is known by name only). */
  sold: (externalId: string) => boolean
  /** Products most bought first: the pharmacy's own list, then everybody's. */
  usual: readonly (readonly string[])[]
}

/** One brand, spelling and alphabet aside (zeytun-said-product.ts: «Nurofen» / «Нурофен» 0.14, «Nurofor» 0.29). */
const SAME_WORD = 0.2
/** A count with its unit is how many, not which. */
const COUNT = /\d+(?:[.,]\d+)?\s*(?:qutu|ədəd|eded|dənə|dene|paket|flakon|şüşə|tüb|kisə|упак\w*|шт\w*|короб\w*)(?![\p{L}])/giu
const NOT_A_NAME = /^(qutu|ədəd|eded|dənə|dene|tüb|kisə|şüşə|mq|mg|ml|qr|gr|mkq|olsun|ver|yaz|və)$/iu

const wordsOf = (text: string) => text.replace(/(?<=\p{L})-(?=\p{L})/gu, "").match(/[\p{L}\p{M}]{3,}/gu) ?? []
const nameWords = (text: string) => wordsOf(text).filter((word) => !NOT_A_NAME.test(word) && !spokenFormOf(word))
const numbersOf = (text: string) => [...text.replace(COUNT, " ").replace(/№\s*\d+/gu, " ").matchAll(/\d+(?:[.,]\d+)?/gu)]
  .map((match) => Number(match[0].replace(",", "."))).filter((n) => Number.isFinite(n) && n > 0)
const formsOf = (text: string) => [...new Set((text.match(/[\p{L}\p{M}]+/gu) ?? []).map((word) => spokenFormOf(word)).filter((form): form is string => Boolean(form)))]
const same = (a: string, b: string) => spokenWordsApart(a, b) <= SAME_WORD
/** A label's brand: its first word, in each of 1C's two names. */
const brandsOf = (item: ReaderCandidate) => [item.nameAz, item.name].flatMap((label) => (label ? wordsOf(label).slice(0, 1) : []))

function wants(text: string) {
  return { forms: formsOf(text), numbers: numbersOf(text) }
}

function choose(spoken: string, sources: LineProductSources, taken: ReadonlySet<string>): string | null {
  const [brand, ...more] = nameWords(spoken)
  if (!brand) return null
  const ofBrand = (items: readonly ReaderCandidate[]) => items.filter((item) => brandsOf(item).some((word) => same(brand, word)))
  const asked = sources.lookups.filter((lookup) => nameWords(lookup.query).some((word) => same(brand, word)))
  const pool = new Map<string, ReaderCandidate>()
  for (const item of ofBrand([...asked.flatMap((lookup) => lookup.candidates), ...sources.search(spoken)])) {
    if (!pool.has(item.externalId) && !taken.has(item.externalId) && sources.sold(item.externalId)) pool.set(item.externalId, item)
  }
  // «Nurofen 3 qutu» on the list, «Nurofen 200 mg tablet» in the lookup: which one was said to the lookup.
  let said = wants(spoken)
  if (!said.forms.length && !said.numbers.length) {
    for (const lookup of asked) {
      const query = wants(lookup.query)
      if (query.forms.length || query.numbers.length) said = query
    }
  }
  let fit = [...pool.values()].filter((item) => {
    const written = [...`${item.nameAz ?? ""} ${item.name}`.matchAll(/\d+(?:[.,]\d+)?/gu)].map((match) => Number(match[0].replace(",", ".")))
    // «0,2 qr» is the label's «200 мг», and the other way round.
    return said.numbers.every((n) => written.some((w) => w === n || w === n * 1000 || w * 1000 === n))
  })
  if (said.forms.length) {
    const scored = fit.map((item) => ({ item, score: formScore(labelFormOf(item.name) ?? (item.nameAz ? labelFormOf(item.nameAz) : null),
      { forms: said.forms, kinds: [], strengths: [] }) }))
    const best = Math.max(0, ...scored.map((row) => row.score))
    fit = best ? scored.filter((row) => row.score === best).map((row) => row.item) : []
  }
  // «Aspirin kardio»: the variants that carry the caller's other words, when any does.
  const named = fit.map((item) => ({ item, words: more.filter((word) => wordsOf(`${item.nameAz ?? ""} ${item.name}`).some((own) => same(word, own))).length }))
  const most = Math.max(0, ...named.map((row) => row.words))
  fit = named.filter((row) => row.words === most).map((row) => row.item)
  if (fit.length <= 1) return fit[0]?.externalId ?? null
  for (const list of sources.usual) {
    const first = list.find((id) => fit.some((item) => item.externalId === id))
    if (first) return first
  }
  // Nobody bought any of them lately: the catalog's own best match for the words.
  return fit[0].externalId
}

/** The lines with a product in each the catalog can answer; the same array when nothing was missing one. */
/**
 * «… — dəqiqləşdirin»: our own voice service (station-live-chain.ts) asked which variant the pharmacy meant and got no
 * answer. Choosing one here would put a product nobody confirmed into the order; the manager reads the pharmacy's words.
 */
export const UNDECIDED_LINE = /(?<!\p{L})dəqiqləşdirin(?!\p{L})/u

export function lineProducts<T extends LineProduct>(lines: readonly T[], sources: LineProductSources): { lines: T[]; filled: number } {
  const taken = new Set(lines.flatMap((line) => (line.externalId ? [line.externalId] : [])))
  let filled = 0
  const out = lines.map((line) => {
    if (line.externalId || UNDECIDED_LINE.test(line.spoken)) return line
    const brand = nameWords(line.spoken)[0]
    const read = brand ? (sources.read ?? []).filter((row) => nameWords(row.name)[0] && same(brand, nameWords(row.name)[0])) : []
    // The reader's product of that name, when the list has that name once.
    const alone = lines.filter((other) => nameWords(other.spoken)[0] && brand && same(brand, nameWords(other.spoken)[0])).length === 1
    const settled = alone && read.length === 1 && read[0].externalId && !taken.has(read[0].externalId) && sources.sold(read[0].externalId) ? read[0].externalId : null
    const id = settled ?? choose(line.spoken, sources, taken)
    if (!id) return line
    taken.add(id)
    filled++
    return { ...line, externalId: id }
  })
  return { lines: out, filled }
}
