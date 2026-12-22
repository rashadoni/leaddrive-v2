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
 *
 * Pharmacy 443, call 5a000669 (TS-1026, 2026-12-22), three more of the same kind:
 *  - «Karsil tabletka» was looked up, «Karsil, 1 qutu» confirmed aloud, and the line saved under the id of Carbocon,
 *    a product of an earlier lookup: the line's own words and the assistant name one product, the id another —
 *    productsAsWorded;
 *  - «Vasiriva 15, Vasiriva 15.» became «Vasiriva 15 mq, 15 qutu»: the strength as the count — strengthCountedLines;
 *  - her «bir dənə» was heard as «Lüqana», looked up, called not found — and the lookup's first candidate written
 *    all the same («Carbocon № 20 qeyd etdim»): a product nobody named — unaskedLines.
 */
import { labelFormOf, spokenFormOf, spokenWordsApart } from "./name-search"
import { formScore } from "./spoken-forms"
import type { ReaderCandidate, ReaderLookup } from "./zeytun-order-reader"

export type SaidLine = { externalId?: string | null; quantity: number }
/** A line with the caller's words for it, as the model wrote them. */
export type WordedLine = SaidLine & { spoken: string }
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
const brandOf = (item: ReaderCandidate) => (item.nameAz?.trim() || item.name).match(/[\p{L}\p{M}]{3,}/u)?.[0] ?? null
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

const namesItem = (text: string, item: ReaderCandidate) => wordsOf(text).some((word) => brandsOf(item).some((brand) => namesBrand(word, brand)))
/** A sentence in which the assistant writes, counts or asks the count of a product. */
const aboutLine = (sentence: string) => CLAIM.test(sentence) || STATES_COUNT.test(sentence) || ASKS_COUNT.test(sentence)
const sentencesBack = (agentTurns: readonly string[]) => [...agentTurns].reverse().flatMap((turn) => turn.split(/(?<=[.!?])\s+/u).reverse())

/**
 * The lines whose own words, and the assistant's latest words about them, name another product than their id — with
 * the candidate they name. The model looked «Karsil tabletka» up, asked «Karsil 22.5 mq № 80 tablet var, neçə qutu?»,
 * said «Karsil, 1 qutu» — and wrote the line under the id it had saved a moment before, Carbocon's.
 *
 * As strict as productsAsSaid: the words must name no brand of the saved product; the products they do name are one
 * brand, shown by a lookup of this call; of the assistant's sentences that write, count or ask the count of either
 * product, the latest names that brand and not the saved one (a substitute the caller agreed to is confirmed by its
 * own name, and stays); and one candidate alone fits the form and numbers the words and the assistant give.
 */
export function productsAsWorded(lines: readonly WordedLine[], agentTurns: readonly string[], lookups: readonly ReaderLookup[]): SaidCorrection[] {
  const shown = new Map<string, ReaderCandidate>()
  for (const lookup of lookups) for (const item of lookup.candidates) if (!shown.has(item.externalId)) shown.set(item.externalId, item)
  const saved = lines.map((line) => (line.externalId ? shown.get(line.externalId) ?? null : null))
  const sentences = sentencesBack(agentTurns)
  const corrections: SaidCorrection[] = []
  saved.forEach((item, index) => {
    const spoken = lines[index].spoken
    if (!item || namesItem(spoken, item)) return
    const named = [...shown.values()].filter((other) => other.externalId !== item.externalId && !sameBrand(other, item) && namesItem(spoken, other))
    if (!named.length || named.some((other) => !sameBrand(other, named[0]))) return
    // Another line of that brand already: which of the two this one is cannot be told.
    if (saved.some((other, at) => at !== index && other && sameBrand(other, named[0]))) return
    const latest = sentences.find((sentence) => aboutLine(sentence) && (namesItem(sentence, item) || namesItem(sentence, named[0])))
    if (!latest || namesItem(latest, item)) return
    // What is said of it: the line's words, and the assistant's latest sentence about it that gives a form or a number.
    const said = [spoken, sentences.find((sentence) => aboutLine(sentence) && namesItem(sentence, named[0])
      && (wordsOf(sentence).some((word) => spokenFormOf(word)) || numbersOf(sentence.replace(COUNT, " ")).length)) ?? ""]
      .map((text) => ({ forms: [...new Set(wordsOf(text).map((word) => spokenFormOf(word)).filter((form): form is string => Boolean(form)))],
        numbers: numbersOf(text.replace(COUNT, " ")) }))
    const fitting = named.filter((other) => said.every((what) => fits(other, what)))
    if (fitting.length === 1) corrections.push({ index, from: item.externalId, to: fitting[0].externalId })
  })
  return corrections
}

/** A strength on a label: «15 мг», «0,1%», «100 ml». The pack («№ 30») is not one. */
const STRENGTH = /(\d+(?:[.,]\d+)?)\s*(?:мг|мкг|мл|гр|г|ме|ед|mg|mq|mkq|mcg|ml|qr|g|me|iu|%)(?![\p{L}])/giu
const STRENGTH_UNIT = /^(?:mq|mg|mkq|mcg|milliqram|mikroqram|ml|millilitr|qram|qr|faiz|мг|мкг|мл|миллиграмм|грамм|гр|процент)/iu
const COUNT_UNIT = /^(?:qutu|ədəd|eded|dənə|dene|paket|paçka|pəçkə|flakon|ampul|tüb|şüşə|kisə|cüt|штук|упаков|короб|пач|флакон|ампул)/iu
const NUMBER_WORDS: Record<string, number> = { bir: 1, iki: 2, "üç": 3, "dörd": 4, "beş": 5, "altı": 6, yeddi: 7, "səkkiz": 8, doqquz: 9, on: 10,
  iyirmi: 20, otuz: 30, "qırx": 40, "əlli": 50, "altmış": 60, "yetmiş": 70, "səksən": 80, doxsan: 90, "yüz": 100, min: 1000 }
const AGREES = /(?<![\p{L}])(?:bəli|hə|düzdür|doğrudur|elədir|да|верно)(?![\p{L}])/iu

/** The numbers in a caller's words, «on beş» and «15» alike: [first token, last token, value]. */
function saidNumbers(tokens: readonly string[]): [number, number, number][] {
  const numbers: [number, number, number][] = []
  for (let at = 0; at < tokens.length;) {
    if (/^\d/u.test(tokens[at])) { numbers.push([at, at, Number(tokens[at].replace(",", "."))]); at += 1; continue }
    if (!(tokens[at] in NUMBER_WORDS)) { at += 1; continue }
    const first = at
    let total = 0, part = 0
    for (; at < tokens.length && tokens[at] in NUMBER_WORDS; at += 1) {
      const value = NUMBER_WORDS[tokens[at]]
      if (value === 100) part = (part || 1) * 100
      else if (value === 1000) { total += (part || 1) * 1000; part = 0 } else part += value
    }
    numbers.push([first, at - 1, total + part])
  }
  return numbers
}

/**
 * The lines whose quantity is a strength on their product's label and which the caller said only as that strength:
 * «Vasiriva 15, Vasiriva 15.» written as fifteen boxes of the 15 mg. The station asks the count on the call
 * (fanum-zeytun-inbound.py, count_said — the same rule); this is the order's own check, for the whole call: a count
 * with its unit («15 qutu»), a number on its own, or a yes to the assistant's «15 qutu?» anywhere clears the line.
 * A quantity the caller's words do not hold at all is not judged.
 */
export function strengthCountedLines(lines: readonly WordedLine[], turns: readonly CallTurn[], lookups: readonly ReaderLookup[]): number[] {
  const shown = new Map<string, ReaderCandidate>()
  for (const lookup of lookups) for (const item of lookup.candidates) if (!shown.has(item.externalId)) shown.set(item.externalId, item)
  return lines.flatMap((line, index) => {
    const item = line.externalId ? shown.get(line.externalId) : null
    if (!item || line.quantity < 2) return []
    if (![...labelOf(item).matchAll(STRENGTH)].some((match) => Number(match[1].replace(",", ".")) === line.quantity)) return []
    const names = (word: string | undefined) => Boolean(word) && (brandsOf(item).some((brand) => namesBrand(word!, brand))
      || wordsOf(line.spoken).slice(0, 1).some((own) => apart(word!, own) <= SAME_BRAND))
    let counted = false, strength = false, agent = ""
    for (const turn of turns) {
      if (turn.agent) { agent = turn.text; continue }
      if (AGREES.test(turn.text) && new RegExp(`(?<!\\d)${line.quantity}\\s*${UNIT}`, "iu").test(agent)) counted = true
      const tokens = turn.text.toLocaleLowerCase("az").match(/\d+(?:[.,]\d+)?|[\p{L}\p{M}]+/gu) ?? []
      for (const [first, last, value] of saidNumbers(tokens)) {
        if (value !== line.quantity) continue
        const after = tokens[last + 1] ?? ""
        const worded = first >= 1 && !/^\d/u.test(tokens[first - 1]) && !(tokens[first - 1] in NUMBER_WORDS)
        if (COUNT_UNIT.test(after)) counted = true
        else if (STRENGTH_UNIT.test(after) || /^n?c[iıuü]$/u.test(after)) strength = true
        else if (names(tokens[first - 1]) || (worded && names(tokens[first - 2]))) strength = true
        else counted = true
      }
    }
    return strength && !counted ? [index] : []
  })
}

/** A lookup of a mode of its own (the caller's usual order, promotions, new goods): its products are offered, not looked up by name. */
const MODE_QUERY = /^\s*[\p{L} ]{3,20}:/u

/**
 * The lines for a product nobody named: no word of the caller's, no lookup's own words, and the assistant never asked
 * about it — it only said it was written. «Bir dənə» was heard as «Lüqana», looked up («Lugana»), called not found,
 * and the first candidate of that lookup written: «Carbocon № 20 qeyd etdim». A product the assistant read back in a
 * question («Venadiol ultra gel nəzərdə tutursunuz?») was offered and answered; one of a lookup with a mode of its
 * own was offered as well; neither is judged.
 */
export function unaskedLines(lines: readonly SaidLine[], turns: readonly CallTurn[], lookups: readonly ReaderLookup[]): number[] {
  return lines.flatMap((line, index) => {
    const from = line.externalId ? lookups.filter((lookup) => lookup.candidates.some((item) => item.externalId === line.externalId)) : []
    const item = from[0]?.candidates.find((candidate) => candidate.externalId === line.externalId)
    if (!item || from.some((lookup) => MODE_QUERY.test(lookup.query) || namesItem(lookup.query, item))) return []
    if (turns.some((turn) => !turn.agent && namesItem(turn.text, item))) return []
    const told = turns.filter((turn) => turn.agent).flatMap((turn) => turn.text.split(/(?<=[.!?])\s+/u)).filter((sentence) => namesItem(sentence, item))
    // Never said aloud at all: the line was written before its confirmation — the next save judges it.
    return told.length && told.every((sentence) => !sentence.trimEnd().endsWith("?")) ? [index] : []
  })
}
