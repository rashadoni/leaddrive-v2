/**
 * How well the phone line's catalog search finds what a caller says, measured
 * on a whole 1C balance snapshot instead of the few names of one test call
 * (owner, 2026-11-03: "товаров 9к", not one product at a time).
 *
 * Every product name (its first word, 4+ letters) is said in Azerbaijani Latin
 * as a caller would ("Адефа" → "adefa", «г» → "q"), then misheard four ways:
 * exact, one sound swapped for an alike one (f→x, k→q, l→r…), one letter
 * swapped for an unrelated one, one letter dropped. For each it counts how
 * often an item of that name comes first and is among the five candidates the
 * agent gets. "exact" and "other" also show what a looser search costs.
 *
 *   node --import tsx scripts/zeytun-line/search-benchmark.ts <snapshot> [--misses]
 *   node --import tsx scripts/zeytun-line/search-benchmark.ts <snapshot> --forms [--misses]
 *   node --import tsx scripts/zeytun-line/search-benchmark.ts <snapshot> --typed [--misses]   (written, not said)
 *   node --import tsx scripts/zeytun-line/search-benchmark.ts <snapshot> --latin-x [--misses] (a brand's "x" for «кс»)
 *
 * The snapshot is the line's own file on prod (/var/lib/leaddrive-v2/…/*.snapshot,
 * a JSON header line, then 1C's AvailableBalances response). It is the
 * client's catalog: keep copies out of Git.
 */
import { readFileSync } from "node:fs"
import { performance } from "node:perf_hooks"

import { ZeytunAvailableBalances } from "../../src/lib/voice-agent/pharmacy/zeytun-available-balances"
import { ASSORTMENT_MARGIN, ASSORTMENT_WITHIN } from "../../src/lib/voice-agent/pharmacy/zeytun-assortment-ranking"
import { formKey } from "../../src/lib/voice-agent/pharmacy/zeytun-substitutes"

const AZ_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "q", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ç", ш: "ş", щ: "ş", ъ: "",
  ы: "ı", ь: "", э: "e", ю: "yu", я: "ya",
}
const ALIKE: Record<string, string> = {
  f: "x", x: "h", k: "q", q: "k", g: "k", d: "t", t: "d", s: "z", z: "s", c: "j", l: "r", r: "l", m: "n", n: "m",
  b: "p", p: "b", v: "f", e: "a", a: "e", o: "u", u: "o", i: "y",
}
const OTHER: Record<string, string> = {
  a: "i", b: "s", c: "m", d: "l", e: "u", f: "n", g: "r", h: "b", i: "o", j: "t", k: "m", l: "p", m: "d", n: "z",
  o: "e", p: "r", q: "s", r: "b", s: "k", t: "n", u: "a", v: "s", x: "r", y: "d", z: "p",
}

const latin = (word: string) => Array.from(word.toLowerCase(), (ch) => AZ_LATIN[ch] ?? ch).join("")
const nameWord = (label: string) => (label.match(/^[\p{L}][\p{L}-]{3,}/u)?.[0] ?? "").toLowerCase()

function misheard(word: string): Record<string, string> {
  const at = Math.floor(word.length / 2), ch = word[at]
  const swap = (table: Record<string, string>) => word.slice(0, at) + (table[ch] ?? ch) + word.slice(at + 1)
  return { exact: word, alike: swap(ALIKE), other: swap(OTHER), dropped: word.slice(0, at) + word.slice(at + 1) }
}

/** A seeded random stream (mulberry32): the same simulated pharmacies on every run. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * `--assortment [size]`: the pharmacy's own list (zeytun-pharmacy-assortment.ts) — a MODEL,
 * no real pharmacy history exists yet (2026-11-04: 1C SaleHistory answers empty, the CRM has
 * one confirmed order). Each search gets its own simulated pharmacy: `size` products drawn at
 * random from the catalog, the name searched for either IN the list (one item of it, the
 * pharmacy orders that one) or OUT of it (no item of that name). The same misheard words as
 * above; "in seven" adds the up-to-two products shown after the five. OUT must not be worse
 * than without a list — that is the harm the lift may not do.
 */
async function assortmentRun(feed: ZeytunAvailableBalances, org: string, names: Map<string, string>,
  itemsByWord: Map<string, string[]>, allIds: string[], size: number, within: number, margin: number, every: number) {
  const draw = random(20261104)
  const pick = (exclude: ReadonlySet<string>, include: string | null) => {
    const list = new Set<string>(include ? [include] : [])
    while (list.size < size) {
      const id = allIds[Math.floor(draw() * allIds.length)]
      if (!exclude.has(id)) list.add(id)
    }
    // Most ordered first: where the pharmacy's own product stands in its list is drawn too.
    const ordered = [...list]
    if (include) ordered.splice(0, 1).forEach((id) => ordered.splice(Math.floor(draw() * ordered.length), 0, id))
    return { ordered }
  }
  type Tally = { first: number; two: number; five: number; seven: number; noise: number; n: number }
  const tally: Record<string, Record<"base" | "in" | "out", Tally>> = {}
  const time = { base: 0, prefer: 0, n: 0 }
  const counts = (entry: Tally, result: ReturnType<ZeytunAvailableBalances["search"]>, word: string) => {
    entry.n++
    const five = result.candidates.map((candidate) => nameWord(candidate.name))
    const extra = ("preferredExtra" in result ? result.preferredExtra ?? [] : []).map((candidate) => nameWord(candidate.name))
    if (five[0] === word) entry.first++
    if (five.slice(0, 2).includes(word)) entry.two++
    if (five.includes(word)) entry.five++
    if (five.includes(word) || extra.includes(word)) entry.seven++
    // Products of the list shown after the five that are not what was said: what the agent has to look past.
    if (extra.some((name) => name !== word)) entry.noise++
  }
  let index = 0
  for (const [word, spoken] of names) {
    if (index++ % every) continue
    const own = new Set(itemsByWord.get(word) ?? [])
    for (const [kind, query] of Object.entries(misheard(spoken))) {
      if (kind !== "exact" && query === spoken) continue
      const entry = (tally[kind] ??= { base: { first: 0, two: 0, five: 0, seven: 0, noise: 0, n: 0 }, in: { first: 0, two: 0, five: 0, seven: 0, noise: 0, n: 0 },
        out: { first: 0, two: 0, five: 0, seven: 0, noise: 0, n: 0 } })
      let started = performance.now()
      counts(entry.base, feed.search(org, { text: query }), word)
      time.base += performance.now() - started
      const ordered = [...own][Math.floor(draw() * own.size)]
      started = performance.now()
      counts(entry.in, feed.search(org, { text: query }, undefined, { assortment: pick(own, ordered), within, margin }), word)
      time.prefer += performance.now() - started
      time.n++
      counts(entry.out, feed.search(org, { text: query }, undefined, { assortment: pick(own, null), within, margin }), word)
    }
  }
  const pct = (part: number, n: number) => `${(100 * part / n).toFixed(1)}%`.padStart(6)
  console.log(`assortment MODEL: ${size} random products per pharmacy, every ${every} name, within ${within}, margin ${margin}; ` +
    `${(time.base / time.n).toFixed(2)} ms per search without, ${(time.prefer / time.n).toFixed(2)} ms with a list`)
  console.log("kind      list   first  in two  in five  in seven  other product after the five")
  for (const [kind, entry] of Object.entries(tally)) {
    for (const [mode, row] of Object.entries(entry)) {
      const label = mode === "base" ? "none" : mode === "in" ? "IN" : "OUT"
      console.log(`${kind.padEnd(9)} ${label.padEnd(5)} ${pct(row.first, row.n)}  ${pct(row.two, row.n)}  ${pct(row.five, row.n)}  ${pct(row.seven, row.n)}   ${pct(row.noise, row.n)}  (${row.n})`)
    }
  }
}

/**
 * `--calls <labels.jsonl> <ordered-by-call.txt>`: the model's own lookups on real calls
 * (recognizer-benchmark.ts labels: "expected" product ids, "heardByModel" queries, "order"
 * TS-number), each searched with and without the pharmacy's list. A MODEL as well: the owner's
 * test calls stand for one pharmacy, and its list is what the orders BEFORE the phrase's order
 * held ("providerCallId|TS-number|externalId" lines, read-only from prod; the phrase's own order
 * is never in it). A product is found when an id of it is among the five (or seven) of any
 * query of its phrase, as recognizer-benchmark counts; IN / OUT — whether its id was in the list.
 */
async function callsRun(feed: ZeytunAvailableBalances, org: string, labelsPath: string, historyPath: string) {
  const number = (order: string) => Number(order.replace(/^TS-/u, ""))
  const orders = readFileSync(historyPath, "utf8").split("\n").filter(Boolean).map((line) => line.split("|"))
  // The list as the CRM keeps it: products of the earlier orders, most often ordered first.
  const before = (order: string) => {
    const counts = new Map<string, number>()
    for (const [, ts, id] of orders) if (number(ts) < number(order)) counts.set(id, (counts.get(id) ?? 0) + 1)
    return [...counts].sort(([, a], [, b]) => b - a).map(([id]) => id)
  }
  const within = Number(process.env.WITHIN ?? ASSORTMENT_WITHIN), margin = Number(process.env.MARGIN ?? ASSORTMENT_MARGIN)
  type Tally = { first: number; five: number; seven: number; noise: number; n: number }
  const tally: Record<string, Tally> = {}
  const add = (key: string, first: boolean, five: boolean, seven: boolean, noise: boolean) => {
    const entry = (tally[key] ??= { first: 0, five: 0, seven: 0, noise: 0, n: 0 })
    entry.n++; if (first) entry.first++; if (five) entry.five++; if (seven) entry.seven++; if (noise) entry.noise++
  }
  const misses: string[] = []
  for (const line of readFileSync(labelsPath, "utf8").split("\n").filter(Boolean)) {
    const label = JSON.parse(line) as { order?: string; expected: string[]; heardByModel?: string | string[]; use?: boolean }
    const queries = [label.heardByModel ?? []].flat().filter(Boolean)
    if (label.use === false || !label.expected.length || !queries.length || !label.order || !/^TS-\d+(?:\.\d+)?$/u.test(label.order)) continue
    const list = before(label.order)
    for (const expected of label.expected) {
      const side = list.includes(expected) ? "IN" : "OUT"
      for (const [mode, assortment] of [["none", null], ["list", { ordered: list }]] as const) {
        let first = false, five = false, seven = false, noise = false
        for (const text of queries) {
          const result = feed.search(org, { text }, undefined, { assortment, within, margin })
          const ids = result.candidates.map((candidate) => candidate.externalId)
          const extra = (result.preferredExtra ?? []).map((candidate) => candidate.externalId)
          first ||= ids[0] === expected; five ||= ids.includes(expected); seven ||= ids.includes(expected) || extra.includes(expected)
          noise ||= extra.some((id) => id !== expected)
        }
        add(`${side} ${mode}`, first, five, seven, noise)
        if (mode === "list" && !five) misses.push(`${side} ${queries.join(" / ")}${seven ? " (after the five)" : ""}`)
      }
    }
  }
  const pct = (part: number, n: number) => `${part}/${n}`.padStart(7)
  console.log(`calls MODEL: the owner's test calls as one pharmacy, its list = orders before the phrase's order`)
  console.log(`within ${within}, margin ${margin}`)
  console.log("product  list   first  in five  in seven  other product after the five")
  for (const key of ["IN none", "IN list", "OUT none", "OUT list"]) {
    const row = tally[key]
    if (row) console.log(`${key.padEnd(14)} ${pct(row.first, row.n)}  ${pct(row.five, row.n)}  ${pct(row.seven, row.n)}   ${pct(row.noise, row.n)}`)
  }
  if (process.env.MISSES) for (const miss of misses) console.log(`    not in five: ${miss}`)
}


// The form of an item as the benchmark judges it: 1C's item kind, the same
// reading as substitutes (zeytun-substitutes.ts formKey), plus the kinds that
// reading leaves out. Kept apart from the search's own table on purpose: the
// answer key must not be the rule it grades.
const KIND_FORM: Record<string, string> = { "пакет": "sachet", "масло": "oil", "шампунь": "shampoo", "мыло": "soap", "аэрозоль": "spray" }
const kindForm = (kind: string) => formKey(kind) ?? KIND_FORM[kind.trim().toLowerCase()] ?? null
// What a pharmacy says for each form: 1C's own Azerbaijani word (the
// НаименованиеАз group most items of that kind carry, snapshot 2026-11-04)
// first, then the words callers use instead (plan 4.2: paket, tablet, sirop…).
const SAID: Record<string, string[]> = {
  tablet: ["həb", "tablet"], capsule: ["kapsul"], ampoule: ["ampula"], suppository: ["şam"],
  "vaginal-suppository": ["vaginal şam"], drops: ["damcı"], "eye-drops": ["göz damcısı"], "nasal-drops": ["burun damcısı"],
  "ear-drops": ["qulaq damcısı"], syrup: ["şərbət", "sirop"], "pediatric-syrup": ["pediatrik şərbət"],
  suspension: ["suspenziya"], sachet: ["saşe", "paket"], powder: ["toz", "poroşok"], granules: ["granula"],
  cream: ["krem"], gel: ["gel"], ointment: ["məlhəm"], "eye-ointment": ["göz məlhəmi"], spray: ["sprey"],
  "nasal-spray": ["burun spreyi"], "throat-spray": ["boğaz spreyi"], solution: ["məhlul"], vial: ["flakon"],
  effervescent: ["fışıldayan həb"], chewable: ["çeynəmə həbi"], lozenge: ["pastilka"], patch: ["plastır"],
  infusion: ["infuziya"], oil: ["yağ"], shampoo: ["şampun"], soap: ["sabun"],
}
const STRENGTH_IN = /(\d+(?:[.,]\d+)?)\s*(mkq|mcg|мкг|mg|mq|мг|ml|мл|%|me|ме|ед)(?![\p{L}])/giu
const strengths = (label: string) => new Set([...label.matchAll(STRENGTH_IN)].map((match) => Number(match[1].replace(",", "."))))

/**
 * `--forms`: "brand + form (+ strength)", the way a pharmacy names one
 * variant of a product it orders (plan 4.2, "не тот товар"). Every brand (the
 * name's first word, said as above) that 1C sells in more than one form is
 * asked for each of its forms in each word a caller uses for it; "+ dose" adds
 * the strength of one item of that form (number only, as said: "Parasetamol
 * şam 50"). Right = an item of that brand and form (and strength) comes first
 * / is among the five.
 */
type Goods = { Номенклатура: { Наименование: string; Guid: string; ВидНоменклатуры: { Наименование: string } } }[]

/** Every item's brand, form and strengths, and the forms (with strengths) each brand is sold in. */
function brandForms(goods: Goods) {
  const items = new Map<string, { brand: string; form: string | null; strengths: Set<number> }>()
  const brands = new Map<string, Map<string, Set<number>>>()
  for (const row of goods) {
    const item = row.Номенклатура, brand = nameWord(item.Наименование), form = kindForm(item.ВидНоменклатуры.Наименование)
    const amounts = strengths(item.Наименование)
    items.set(item.Guid.toLowerCase(), { brand, form, strengths: amounts })
    if (!brand || !form) continue
    const forms = brands.get(brand) ?? new Map<string, Set<number>>()
    forms.set(form, new Set([...(forms.get(form) ?? []), ...amounts]))
    brands.set(brand, forms)
  }
  return { items, brands }
}

function formsRun(feed: ZeytunAvailableBalances, org: string, goods: Goods, misses: boolean) {
  const { items, brands } = brandForms(goods)
  type Tally = { first: number; five: number; n: number; misses: string[] }
  const tally = new Map<string, Tally>()
  const count = (key: string, query: string, right: (id: string) => boolean) => {
    const entry = tally.get(key) ?? { first: 0, five: 0, n: 0, misses: [] }
    tally.set(key, entry)
    const ids = feed.search(org, { text: query }).candidates.map((candidate) => candidate.externalId)
    entry.n++
    if (ids[0] !== undefined && right(ids[0])) entry.first++
    if (ids.some(right)) entry.five++
    else if (entry.misses.length < 8) {
      entry.misses.push(`${query} -> ${ids.slice(0, 3).map((id) => { const item = items.get(id)!; return `${item.brand}/${item.form}` }).join(", ")}`)
    }
  }
  for (const [brand, forms] of brands) {
    if (forms.size < 2) continue
    const spoken = latin(brand)
    for (const [form, amounts] of forms) {
      for (const word of SAID[form] ?? []) {
        const of = (id: string) => { const item = items.get(id); return item?.brand === brand && item.form === form }
        count(`${word}`, `${spoken} ${word}`, of)
        // The brand misheard as in the main mode: the form must not pull the
        // search to another brand, nor be lost when the brand is unsure.
        for (const [kind, heard] of Object.entries(misheard(spoken))) {
          if (kind !== "exact" && heard !== spoken) count(`~ misheard ${kind}`, `${heard} ${word}`, of)
        }
        // One strength per form: the smallest, said as a bare number.
        const amount = [...amounts].sort((a, b) => a - b)[0]
        if (amount !== undefined) count(`${word} + dose`, `${spoken} ${word} ${String(amount).replace(".", ",")}`, (id) => of(id) && items.get(id)!.strengths.has(amount))
      }
    }
  }
  const sum = (dose: boolean) => [...tally].filter(([key]) => !key.startsWith("~") && key.endsWith("+ dose") === dose)
    .reduce((total, [, entry]) => ({ first: total.first + entry.first, five: total.five + entry.five, n: total.n + entry.n }), { first: 0, five: 0, n: 0 })
  const line = (label: string, entry: { first: number; five: number; n: number }) =>
    `${label.padEnd(26)} first ${(100 * entry.first / entry.n).toFixed(1).padStart(5)}%  in five ${(100 * entry.five / entry.n).toFixed(1).padStart(5)}%  (${entry.n})`
  console.log(`brands with more than one form: ${[...brands.values()].filter((forms) => forms.size > 1).length}`)
  console.log(line("ALL brand + form", sum(false)))
  console.log(line("ALL brand + form + dose", sum(true)))
  for (const [key, entry] of [...tally].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(line(key, entry))
    if (misses) for (const miss of entry.misses) console.log(`    ${miss}`)
  }
}

// A name typed in Latin by someone who reads it the Russian way (Цитрамон → tsitramon, Шалфей → shalfey,
// «г» → g): not the Azerbaijani spelling the speech side assumes.
const RU_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "",
  ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
}
// Azerbaijani letters typed on a keyboard that has none.
const PLAIN: Record<string, string> = { ə: "e", ş: "s", ç: "c", ı: "i", ğ: "g", ö: "o", ü: "u" }
const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
/** The key to the right on a phone keyboard (to the left at a row's end): a thumb's commonest slip. */
const neighbourKey = (ch: string) => {
  for (const row of KEY_ROWS) {
    const at = row.indexOf(ch)
    if (at >= 0) return row[at + 1] ?? row[at - 1]
  }
  return ch
}
const plain = (word: string) => Array.from(word, (ch) => PLAIN[ch] ?? ch).join("")
const ruLatin = (word: string) => Array.from(word.toLowerCase(), (ch) => RU_LATIN[ch] ?? ch).join("")
const isCyrillic = (word: string) => /[Ѐ-ӿ]/u.test(word)

/** One name as a pharmacy might type it in a chat: the script, the transliteration, slips and shortcuts. */
function typed(word: string): Record<string, string> {
  const az = latin(word), at = Math.floor(az.length / 2)
  const variants: Record<string, string> = { "az latin": az }
  if (isCyrillic(word)) {
    const mid = Math.floor(word.length / 2)
    variants.cyrillic = word
    variants["cyrillic, letter dropped"] = word.slice(0, mid) + word.slice(mid + 1)
    variants["russian-style latin"] = ruLatin(word)
  }
  variants["no az letters"] = plain(az)
  variants["next key"] = az.slice(0, at) + neighbourKey(az[at]) + az.slice(at + 1)
  variants["two swapped"] = az.slice(0, at - 1) + az[at] + az[at - 1] + az.slice(at + 1)
  variants["letter doubled"] = az.slice(0, at) + az[at] + az.slice(at)
  variants["letter dropped"] = az.slice(0, at) + az.slice(at + 1)
  if (az.length >= 7) variants["first five letters"] = az.slice(0, 5)
  const third = Math.floor(az.length / 3), twoThirds = Math.floor((2 * az.length) / 3)
  if (twoThirds - third >= 2) {
    variants["two slips"] = az.slice(0, third) + neighbourKey(az[third]) + az.slice(third + 1, twoThirds) + az.slice(twoThirds + 1)
  }
  variants["with quantity"] = `${az} 10`
  // A variant equal to the plain Latin name measures nothing new.
  for (const [kind, text] of Object.entries(variants)) if (kind !== "az latin" && text === az) delete variants[kind]
  return variants
}

// Form words a chat has and speech does not: shortcuts, and the whole word without Azerbaijani
// letters. Each is compared with the word as SAID (above) for the same brand and form.
const TYPED_FORMS: Record<string, string[]> = {
  tablet: ["tab", "tabl", "heb", "таб"], capsule: ["kaps", "caps", "капс"], ampoule: ["amp", "амп"],
  suppository: ["sam", "supp", "свеч"], drops: ["damci"], syrup: ["serbet", "sir"], suspension: ["susp"],
  powder: ["poroshok"], sachet: ["sase"], ointment: ["melhem", "maz"], solution: ["mehlul", "р-р"], vial: ["flak"],
}

/**
 * `--typed`: the names as written in a chat instead of said (owner 2026-11-28, before orders over
 * WhatsApp are built: «если будут писать как попало — будет ли распознавать»). The search alone,
 * called with the word exactly as typed — the model reading the message may still repair a word, so
 * this is the floor. Names: a product of that name first / among the five candidates. Forms: a brand
 * sold in several forms, asked with a typed form word, against the spoken word of the same form.
 */
/** `--typed` searches as the chat order agent does (typed: true); TYPED=0 measures the spoken search on the same words. */
const TYPED = process.env.TYPED !== "0"

function typedRun(feed: ZeytunAvailableBalances, org: string, names: Map<string, string>, goods: Goods, misses: boolean) {
  type Tally = { first: number; five: number; n: number; misses: string[] }
  const tally = new Map<string, Tally>()
  const add = (key: string, query: string, first: boolean, five: boolean, got: () => string) => {
    const entry = tally.get(key) ?? { first: 0, five: 0, n: 0, misses: [] }
    tally.set(key, entry)
    entry.n++
    if (first) entry.first++
    if (five) entry.five++
    else if (entry.misses.length < 8) entry.misses.push(`${query} -> ${got()}`)
  }
  for (const [word] of names) {
    for (const [kind, query] of Object.entries(typed(word))) {
      const got = feed.search(org, { text: query }, undefined, { typed: TYPED }).candidates.map((candidate) => nameWord(candidate.name))
      add(`name: ${kind}`, query, got[0] === word, got.includes(word), () => `(${word}) ${got.slice(0, 3).join(", ")}`)
    }
  }
  const { items, brands } = brandForms(goods)
  for (const [brand, forms] of brands) {
    if (forms.size < 2) continue
    for (const form of forms.keys()) {
      const of = (id: string) => { const item = items.get(id); return item?.brand === brand && item.form === form }
      const ask = (key: string, word: string) => {
        const query = `${latin(brand)} ${word}`
        const ids = feed.search(org, { text: query }, undefined, { typed: TYPED }).candidates.map((candidate) => candidate.externalId)
        add(key, query, ids[0] !== undefined && of(ids[0]), ids.some(of),
          () => ids.slice(0, 3).map((id) => { const item = items.get(id)!; return `${item.brand}/${item.form}` }).join(", "))
      }
      if (!TYPED_FORMS[form] || !SAID[form]) continue
      ask("form: as said", SAID[form][0])
      for (const word of TYPED_FORMS[form]) ask(`form typed: ${word}`, word)
    }
  }
  const line = (label: string, entry: Tally) =>
    `${label.padEnd(34)} first ${(100 * entry.first / entry.n).toFixed(1).padStart(5)}%  in five ${(100 * entry.five / entry.n).toFixed(1).padStart(5)}%  (${entry.n})`
  for (const [key, entry] of tally) {
    console.log(line(key, entry))
    if (misses) for (const miss of entry.misses) console.log(`    ${miss}`)
  }
}

/**
 * `--latin-x`: the two readings of a Latin "x" (name-search.ts, xAsKs). 1C writes a brand's "x" as «кс» — Nosmax
 * is «Носмакс» — while the line's model and a pharmacy typing an order often keep the brand's own spelling (call
 * 5a000669, 2026-12-22: "Nosmax sprey" found nothing). Names with «кс» written with "x" are the gain; the same
 * names with "ks" and the names with «х» written the Azerbaijani way ("Bronxo") must stay where they were.
 */
function latinXRun(feed: ZeytunAvailableBalances, org: string, names: Map<string, string>, misses: boolean) {
  const sets: [string, [string, string][]][] = [
    ["«кс» written x", [...names.keys()].filter((word) => word.includes("кс")).map((word) => [word, latin(word.replace(/кс/gu, "\u0000")).replace(/\u0000/gu, "x")])],
    ["«кс» written ks", [...names].filter(([word]) => word.includes("кс"))],
    ["«х» written x (az)", [...names].filter(([word]) => /[а-яё]х/u.test(word))],
  ]
  for (const typed of [false, true]) {
    for (const [kind, list] of sets) {
      let first = 0, five = 0
      const missed: string[] = []
      for (const [word, query] of list) {
        const got = feed.search(org, { text: query }, undefined, { typed }).candidates.map((candidate) => nameWord(candidate.name))
        if (got[0] === word) first++
        if (got.includes(word)) five++
        else if (missed.length < 15) missed.push(`${query} (${word}) -> ${got.slice(0, 3).join(", ")}`)
      }
      console.log(`${typed ? "typed " : "said  "} ${kind.padEnd(20)} first ${(100 * first / list.length).toFixed(1).padStart(5)}%  in five ${(100 * five / list.length).toFixed(1).padStart(5)}%  (${list.length})`)
      if (misses) for (const miss of missed) console.log(`    ${miss}`)
    }
  }
}

async function main() {
  const args = process.argv.slice(2)
  const [path, flag] = args
  if (!path) throw new Error("usage: search-benchmark.ts <snapshot> [--misses | --forms [--misses] | --typed [--misses] | --latin-x [--misses] | --assortment [size] | --calls <labels.jsonl> <ordered-by-call.txt>]")
  const raw = readFileSync(path), newline = raw.indexOf(10)
  const goods = (JSON.parse(raw.subarray(newline + 1).toString()) as
    { data: { goods: { Номенклатура: { Наименование: string; Guid: string; ВидНоменклатуры: { Наименование: string } } }[] } }).data.goods
  const org = "benchmark"
  const feed = await ZeytunAvailableBalances.build(raw.subarray(newline + 1), { organizationId: org, observedAt: new Date().toISOString(), source: "attachment" })
  const names = new Map<string, string>()
  for (const row of goods) {
    const word = nameWord(row.Номенклатура.Наименование)
    if (word && !names.has(word)) names.set(word, latin(word))
  }
  if (flag === "--calls") return callsRun(feed, org, args[2], args[3])
  if (flag === "--forms") return formsRun(feed, org, goods, args[2] === "--misses")
  if (flag === "--typed") return typedRun(feed, org, names, goods, args[2] === "--misses")
  if (flag === "--latin-x") return latinXRun(feed, org, names, args[2] === "--misses")
  if (flag === "--assortment") {
    const itemsByWord = new Map<string, string[]>(), allIds: string[] = []
    for (const item of feed.labels(org)) {
      allIds.push(item.externalId)
      const word = nameWord(item.name)
      if (word && names.has(word)) itemsByWord.set(word, [...(itemsByWord.get(word) ?? []), item.externalId])
    }
    // For a sweep: WITHIN=0.4 tries another slack; EVERY=3 searches every third name.
    return assortmentRun(feed, org, names, itemsByWord, allIds, Number(args[2] ?? 200), Number(process.env.WITHIN ?? ASSORTMENT_WITHIN),
      Number(process.env.MARGIN ?? ASSORTMENT_MARGIN), Number(process.env.EVERY ?? 1))
  }
  const tally: Record<string, { first: number; five: number; n: number; misses: string[] }> = {}
  const started = Date.now()
  for (const [word, spoken] of names) {
    for (const [kind, query] of Object.entries(misheard(spoken))) {
      if (kind !== "exact" && query === spoken) continue
      const entry = (tally[kind] ??= { first: 0, five: 0, n: 0, misses: [] })
      entry.n++
      const got = feed.search(org, { text: query }).candidates.map((candidate) => nameWord(candidate.name))
      if (got[0] === word) entry.first++
      if (got.includes(word)) entry.five++
      else if (entry.misses.length < 15) entry.misses.push(`${query} (${word}) -> ${got.slice(0, 3).join(", ")}`)
    }
  }
  const searches = Object.values(tally).reduce((sum, entry) => sum + entry.n, 0)
  console.log(`names: ${names.size}, searches: ${searches}, ${((Date.now() - started) / searches).toFixed(2)} ms per search`)
  for (const [kind, entry] of Object.entries(tally)) {
    console.log(`${kind.padEnd(8)} first ${(100 * entry.first / entry.n).toFixed(1)}%  in five ${(100 * entry.five / entry.n).toFixed(1)}%  (${entry.n})`)
    if (flag === "--misses") for (const miss of entry.misses) console.log(`    ${miss}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
