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
 *
 * And a product nobody counted is not ordered (call 7585d3b7, TS-1024, 2026-12-21). «Dufalak 200» was heard as
 * «Qepatrombin 100»; asked «Gepatrombin G məlhəm, neçə qutu edək?», the pharmacy answered «Dufalak, Dufalak…», the
 * assistant went on with Düfalak and never named Gepatrombin again — and saved one box of it: uncountedLines.
 */
import { shownProductName } from "./shown-product-name"
import { labelFormOf, spokenFormOf, spokenWordsApart } from "./name-search"
import { formScore } from "./spoken-forms"
import type { ReaderCandidate, ReaderLookup } from "./zeytun-order-reader"

export type SaidLine = { externalId?: string | null; quantity: number }
export type SaidCorrection = { index: number; from: string; to: string }

/** The assistant says a line is written: «qeyd etdim», «qeydə aldım», «yazdım», «əlavə etdim». */
const CLAIM = /qeyd\s+(etdim|elədim|eləmişəm|etmişəm|olundu|edildi)|qeydə\s+ald[ıi]m|yazd[ıi]m|əlavə\s+etdim/iu
/** The line's later way of saying it: «Trifas 10 mq № 30 neçə qutu edək?» names the product, «Trifas, 2 qutu. Daha?» writes it. */
const UNIT = "(?:qutu|ədəd|dənə|paket|paçka|flakon|şüşə|tüb|tübik|kisə)"
const ASKS_COUNT = new RegExp(`neçə\\s+${UNIT}`, "iu")
const STATES_COUNT = new RegExp(`,\\s*\\d+\\s*${UNIT}(?:\\s|[.!…]|$)`, "iu")
/** A count with its unit is how many, not which: «10 qutu». */
const COUNT = /\d+(?:[.,]\d+)?\s*(?:qutu|ədəd|eded|dənə|paket|flakon|şüşə|tüb|kisə)(?![\p{L}])/giu
const ENDING = /(n[iıuü]n|[iıuü]n|l[əa]r|d[əa]n|d[əa]|[iıuüəa])$/u
/** Two words are one brand, spelling and alphabet aside: «Nurofen» and «Нурофен» are 0.14 apart, «Nurofen» and «Nurofor» 0.29. */
const SAME_BRAND = 0.2

const numbersOf = (text: string) => [...text.matchAll(/\d+(?:[.,]\d+)?/gu)].map((match) => Number(match[0].replace(",", "."))).filter((n) => Number.isFinite(n) && n > 0)
const labelOf = (item: ReaderCandidate) => `${item.nameAz ?? ""} ${item.name}`
const brandOf = (item: ReaderCandidate) => shownProductName(item).match(/[\p{L}\p{M}]{3,}/u)?.[0] ?? null
/** The sound measure takes words in lower case: «Karbakon» and «Карбокон» are 0.25 apart as written, 0.125 as said. */
const low = (word: string) => word.toLowerCase().replaceAll("\u0307", "")
const apart = (left: string, right: string) => spokenWordsApart(low(left), low(right))
const sameBrand = (a: ReaderCandidate, b: ReaderCandidate) => {
  const left = brandOf(a), right = brandOf(b)
  return Boolean(left && right && apart(left, right) <= SAME_BRAND)
}
/** Both of a product's names: «Carbocon» and «Карбокон». */
const brandsOf = (item: ReaderCandidate) => [item.nameAz, item.name].flatMap((name) => name?.match(/[\p{L}\p{M}]{3,}/u)?.[0] ?? [])
const wordsOf = (text: string) => text.match(/[\p{L}\p{M}]{3,}/gu) ?? []
const namesBrand = (word: string, brand: string) => {
  if (apart(word, brand) <= SAME_BRAND) return true
  const stem = word.replace(ENDING, "")
  return stem !== word && Array.from(stem).length >= 3 && apart(stem, brand) <= SAME_BRAND
}
const namesItem = (text: string, item: ReaderCandidate) => wordsOf(text).some((word) => brandsOf(item).some((brand) => namesBrand(word, brand)))

/** What the assistant's latest confirmation says about the brand: its form words and numbers; null when it says none. */
function saidAbout(brand: string, agentTurns: readonly string[]): { forms: string[]; numbers: number[] } | null {
  for (const [back, turn] of [...agentTurns].reverse().entries()) {
    for (const sentence of turn.split(/(?<=[.!?])\s+/u).reverse()) {
      // A question counts only once the call went on after it: the answer to the last one («yox, şərbət») is not heard yet.
      if (!CLAIM.test(sentence) && !STATES_COUNT.test(sentence) && !(back > 0 && ASKS_COUNT.test(sentence))) continue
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

export type CallTurn = { agent: boolean; text: string }
/** An answer to «neçə qutu?»: a number in digits or words, a count word, or a plain yes or «write it». */
const COUNTED = /\d|(?<!\p{L})(?:bir|birc[əe]|iki|üç|dörd|beş|altı|yeddi|səkkiz|doqquz|on|iyirmi|otuz|q[ıi]rx|əlli|yüz|dənə|ədəd|qutu|cüt|bəli|hə|aha|olar|olsun|eləyin|edin|edək|yaz\p{L}*|qeyd|один|одн\p{L}*|два|две|три|четыре|пять|десять|да|пишите)(?!\p{L})/iu

/** «iki qutu», «10 qutu» in one phrase with the product's name: it was counted before the question. */
const COUNT_SAID = new RegExp(`(?:\\d|(?<!\\p{L})(?:bir|iki|üç|dörd|beş|altı|yeddi|səkkiz|doqquz|on|iyirmi|otuz|qırx|əlli|yüz))\\s+${UNIT}`, "iu")

/**
 * The lines the assistant asked «neçə qutu?» about, got words but no count and no yes, and never named again: their
 * indexes. The caller corrected the product, and what it corrected stayed on the order. Only for a call that went on
 * after the question; silence (nothing recognized) is no answer either way and leaves the line.
 */
export function uncountedLines(lines: readonly SaidLine[], turns: readonly CallTurn[], lookups: readonly ReaderLookup[]): number[] {
  const shown = new Map<string, ReaderCandidate>()
  for (const lookup of lookups) for (const item of lookup.candidates) if (!shown.has(item.externalId)) shown.set(item.externalId, item)
  const brands = lines.map((line) => { const item = line.externalId ? shown.get(line.externalId) : null; return item ? brandOf(item) : null })
  const names = (text: string, brand: string) => (text.match(/[\p{L}\p{M}]+/gu) ?? []).some((word) => namesBrand(word, brand))
  return brands.flatMap((brand, index) => {
    if (!brand || brands.some((other, at) => at !== index && other && spokenWordsApart(other, brand) <= SAME_BRAND)) return []
    const named = turns.flatMap((turn, at) => (turn.agent && names(turn.text, brand) ? [at] : []))
    const asked = named.at(-1)
    if (asked === undefined) return []
    // Every sentence of that turn about it is the question: «Naksoder 1 flakon qeyd etdim. Sefekon-D neçə qutu?» wrote it.
    const about = turns[asked].text.split(/(?<=[.!?])\s+/u).filter((sentence) => names(sentence, brand))
    if (!about.length || about.some((sentence) => !ASKS_COUNT.test(sentence) || CLAIM.test(sentence) || STATES_COUNT.test(sentence))) return []
    const next = turns.findIndex((turn, at) => at > asked && turn.agent)
    if (next < 0) return []
    const answer = turns.slice(asked + 1, next).map((turn) => turn.text).join(" ").trim()
    // The caller said the product again after the question, or before it with a count: it wants it.
    if (!/\p{L}{3,}/u.test(answer) || COUNTED.test(answer) || names(answer, brand)) return []
    if (turns.slice(0, asked).some((turn) => !turn.agent && names(turn.text, brand) && COUNT_SAID.test(turn.text))) return []
    return [index]
  })
}

/**
 * The product the line's own words name, when the saved one is another (call 5a000669, TS-1026, 2026-12-22): asked
 * which form of Blemaren, the pharmacy said «kapsul tabletka», the model wrote Carbocon; the pharmacy said «Karsil,
 * Karsil», the assistant answered «Karsil 22.5 mq № 80 … Karsil, 1 qutu» — and the save kept Carbocon's id under the
 * words «Karsil tabletka». The line becomes the product its words and the assistant's last word about it name: only
 * when the assistant last spoke of that product, not the saved one, and exactly one candidate of the call's lookups
 * is that product as the assistant described it.
 */
export function productsNamedOver(lines: readonly (SaidLine & { spoken: string })[], agentTurns: readonly string[],
  lookups: readonly ReaderLookup[]): SaidCorrection[] {
  const shown = new Map<string, ReaderCandidate>()
  for (const lookup of lookups) for (const item of lookup.candidates) if (!shown.has(item.externalId)) shown.set(item.externalId, item)
  const corrections: SaidCorrection[] = []
  lines.forEach((line, index) => {
    const item = line.externalId ? shown.get(line.externalId) : undefined
    const saved = item ? brandOf(item) : null
    if (!item || !saved) return
    const words = (line.spoken.match(/[\p{L}\p{M}]{4,}/gu) ?? []).filter((word) => !spokenFormOf(word))
    if (!words.length || words.some((word) => namesBrand(word, saved))) return
    const word = words[0]
    const named = [...shown.values()].filter((other) => { const brand = brandOf(other); return Boolean(brand && namesBrand(word, brand)) })
    const spokenBrand = named.length ? brandOf(named[0]) : null
    if (!spokenBrand) return
    // The assistant's last word about either product is about the one the line names.
    const last = [...agentTurns].reverse().find((turn) => (turn.match(/[\p{L}\p{M}]+/gu) ?? [])
      .some((w) => namesBrand(w, saved) || namesBrand(w, spokenBrand)))
    if (!last || (last.match(/[\p{L}\p{M}]+/gu) ?? []).some((w) => namesBrand(w, saved))) return
    // As it described it: the latest of its words about that product with a form or numbers.
    // (Each turn alone and as answered: its question counts — the call went on after it.)
    const described = [...agentTurns].reverse().map((turn) => saidAbout(spokenBrand, [turn, ""])).find(Boolean) ?? null
    const fitting = described ? named.filter((other) => fits(other, described)) : named
    if (fitting.length === 1 && !lines.some((other) => other.externalId === fitting[0].externalId)) {
      corrections.push({ index, from: item.externalId, to: fitting[0].externalId })
    }
  })
  return corrections
}

const NUMBER_WORDS: Record<string, number> = { bir: 1, iki: 2, "üç": 3, "dörd": 4, "beş": 5, "altı": 6, yeddi: 7, "səkkiz": 8, doqquz: 9,
  on: 10, iyirmi: 20, otuz: 30, "qırx": 40, "əlli": 50, "yüz": 100, "один": 1, "одну": 1, "два": 2, "две": 2, "три": 3, "четыре": 4, "пять": 5 }
/** «bir dənə», «2 qutu», «iki», «on beş»: a count said alone; null for anything else. */
function bareCount(text: string): number | null {
  const words = text.toLowerCase().replace(/[.,!?…]/gu, " ").split(/\s+/u).filter(Boolean)
  if (!words.length || words.length > 4) return null
  let total = 0, any = false
  for (const word of words) {
    if (new RegExp(`^${UNIT}$`, "iu").test(word)) continue
    if (/^\d{1,4}$/u.test(word)) { total += Number(word); any = true; continue }
    if (word in NUMBER_WORDS) { total += NUMBER_WORDS[word]; any = true; continue }
    return null
  }
  return any && total > 0 ? total : null
}
const countWord = (n: number) => Object.entries(NUMBER_WORDS).filter(([, value]) => value === n).map(([word]) => word)

export type DoseCount = { index: number; quantity: number | null }

/**
 * A strength taken for a count (call 5a000669, TS-1026): «Vasiriva 15, Vasiriva 15» was written as Vasiriva 15 mg,
 * 15 boxes (391 AZN); the pharmacy said «bir dənə», the assistant «Anlamadım». A line whose quantity is a number of
 * its own product's strength, which the caller never said as a count, is not that many: the count the caller said
 * right after the assistant stated it (quantity), else unknown (null — the manager checks it).
 */
export function dosesAsCounts(lines: readonly (SaidLine & { spoken: string })[], turns: readonly CallTurn[],
  labelOf: (externalId: string) => string | null): DoseCount[] {
  const names = (text: string, brand: string) => (text.match(/[\p{L}\p{M}]+/gu) ?? []).some((word) => namesBrand(word, brand))
  return lines.flatMap((line, index): DoseCount[] => {
    const label = line.externalId ? labelOf(line.externalId) : null
    const quantity = line.quantity
    if (!label || quantity < 2 || !numbersOf(label).includes(quantity)) return []
    const brand = (label.match(/[\p{L}\p{M}]{3,}/u)?.[0]) ?? null
    const spokenBrand = (line.spoken.match(/[\p{L}\p{M}]{3,}/u)?.[0]) ?? null
    const about = (text: string) => Boolean((brand && names(text, brand)) || (spokenBrand && names(text, spokenBrand)))
    const said = new RegExp(`(?:(?<!\\d)${quantity}(?!\\d)|(?<!\\p{L})(?:${countWord(quantity).join("|") || "\\b\\B"})(?!\\p{L}))\\s*${UNIT}`, "iu")
    const caller = turns.filter((turn) => !turn.agent)
    if (caller.some((turn) => said.test(turn.text))) return []
    // An answer to «neçə qutu?» about it with that number is a count too.
    for (const [at, turn] of turns.entries()) {
      if (!turn.agent || !about(turn.text) || !ASKS_COUNT.test(turn.text)) continue
      const answer = turns.slice(at + 1).find((next) => !next.agent)
      if (answer && bareCount(answer.text) === quantity) return []
    }
    // The caller's count right after the assistant stated the wrong one.
    const statesIt = new RegExp(`(?<!\\d)${quantity}\\s*${UNIT}`, "iu")
    let stated = -1
    turns.forEach((turn, at) => { if (turn.agent && about(turn.text) && statesIt.test(turn.text)) stated = at })
    const answer = stated >= 0 ? turns.slice(stated + 1).find((next) => !next.agent) : undefined
    const corrected = answer ? bareCount(answer.text) : null
    return [{ index, quantity: corrected !== null && corrected !== quantity ? corrected : null }]
  })
}

/** A lookup of a mode of its own (the caller's usual order, promotions, new goods): its products are offered, not looked up by name. */
const MODE_QUERY = /^\s*[\p{L} ]{3,20}:/u
/**
 * Whether words name a product at all, as loosely as the search finds one: «Probiotik Kids» is Probiocsin kids by its
 * second word, «Vasilyeva» is Васирива (0.22 apart), «Mezinforte» is Mezim forte said in one word. Every word of the
 * name before its first bracket counts, a form word aside; «Lugana» and Carbocon are 0.81 apart.
 */
const NAMED_LOOSELY = 0.3
const nameWordsOf = (item: ReaderCandidate) => [item.nameAz, item.name].flatMap((name) => wordsOf((name ?? "").split("(")[0]))
  .filter((word) => !spokenFormOf(word))
function saysName(text: string, item: ReaderCandidate): boolean {
  const names = nameWordsOf(item)
  return wordsOf(text).some((word) => names.some((name) => {
    if (apart(word, name) <= NAMED_LOOSELY) return true
    const stem = word.replace(ENDING, "")
    if (stem !== word && Array.from(stem).length >= 3 && apart(stem, name) <= NAMED_LOOSELY) return true
    // Two words said as one: the word begins with the name.
    const letters = Array.from(low(word)), length = Array.from(low(name)).length
    return length >= 4 && letters.length >= length + 2 && apart(letters.slice(0, length).join(""), name) <= NAMED_LOOSELY
  }))
}

/**
 * The lines for a product nobody named (the same call, TS-1026): no word of the caller's, no lookup's own words, and
 * the assistant never asked about it — it only said it was written. «Bir dənə» was heard as «Lüqana», looked up
 * («Lugana»), called not found, and the first candidate of that lookup written: «Carbocon № 20 qeyd etdim» (the lookup
 * found it by its maker, «Via Luigi Razza»). A product the assistant read back in a question («Venadiol ultra gel
 * nəzərdə tutursunuz?») was offered and answered; one of a lookup with a mode of its own was offered as well; neither
 * is judged. Named is as loose as the search is (saysName): over 156 recorded stand calls and their 667 written lines
 * the brand alone, at the strictness of the checks above, called 14 right lines unnamed — this calls none.
 */
export function unaskedLines(lines: readonly SaidLine[], turns: readonly CallTurn[], lookups: readonly ReaderLookup[]): number[] {
  return lines.flatMap((line, index) => {
    const from = line.externalId ? lookups.filter((lookup) => lookup.candidates.some((item) => item.externalId === line.externalId)) : []
    const item = from[0]?.candidates.find((candidate) => candidate.externalId === line.externalId)
    if (!item || from.some((lookup) => MODE_QUERY.test(lookup.query) || saysName(lookup.query, item))) return []
    if (turns.some((turn) => !turn.agent && saysName(turn.text, item))) return []
    const told = turns.filter((turn) => turn.agent).flatMap((turn) => turn.text.split(/(?<=[.!?])\s+/u)).filter((sentence) => namesItem(sentence, item))
    // Never said aloud at all: the line was written before its confirmation — the next save judges it.
    return told.length && told.every((sentence) => !sentence.trimEnd().endsWith("?")) ? [index] : []
  })
}
