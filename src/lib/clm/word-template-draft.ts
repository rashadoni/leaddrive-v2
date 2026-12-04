/**
 * A contract template made from a company's own Word contract (owner 2026-12-03, mock «Шаблон из Word» — «Давай»).
 *
 * The .docx is read on the server (word-template-read.ts) into paragraphs; this module — pure, so tested without a
 * file — turns them into the template page's clauses and lists the places that can become fields:
 *   - the document's title is the opening's title, «№ …» and the place-and-date line its head — the sheet shows
 *     them as on paper (template-model.ts, `splitHeader`), and a numbered heading starts a clause;
 *   - blanks «______», «"__" ______ 20__ г.», [ … ], < … >, dot leaders and text highlighted in Word are places;
 *     what stands beside them («№», «в лице», «VÖEN», «составляет … манат», «до») says which field the CRM fills,
 *     the rest are questions the wizard asks, named by the words around them;
 *   - in a filled contract our own name, VÖEN, IBAN, director and bank as «Наши реквизиты» write them, the number
 *     after «№» and the date of the head become fields too; another company's VÖEN and IBAN are the
 *     counterparty's. Other figures stay text — the CRM does not guess;
 *   - the parties of the opening («именуемое в дальнейшем «Поставщик»», «bundan sonra — «Sifarişçi»») are the two
 *     sides: a place of the first side is ours or the counterparty's by the page's «Кто вы в этом договоре?»;
 *   - the requisites-and-signatures section at the end is left out — the wizard writes both sides' requisites
 *     itself — and kept for «Вернуть».
 *
 * Every place stands in the text as `{{__wN}}` until the template is saved; template-word-import.ts resolves the
 * person's choices into the stored `{{field}}` text. Nothing here is saved.
 */

/** A run of a paragraph's text; `marked` — highlighted in Word. Tabs are "\t", line breaks "\n". */
export interface WordPiece {
  text: string
  marked: boolean
}

export interface WordParagraph {
  pieces: WordPiece[]
  align: string | null
  /** Every run with text is bold. */
  bold: boolean
  /** Styled as a heading or the document's title. */
  heading: boolean
  /** An item of a Word list. */
  list: { level: number; ordered: boolean } | null
  /** The table the row belongs to (a row is one paragraph, its cells joined); null outside tables. */
  table: number | null
}

export interface WordDocument {
  paragraphs: WordParagraph[]
  images: number
  comments: number
  notes: number
  tables: number
  headersFooters: boolean
  trackedChanges: boolean
}

export type WordFieldType = "string" | "number" | "date"

/** What goes where a place stands. */
export type WordChoice =
  /** A standard field the CRM fills (standard-fields.ts). */
  | { kind: "field"; field: string }
  /** A side's field: ours or the counterparty's by the page's role answer. `side` — the party of the opening. */
  | { kind: "side"; side: "a" | "b"; part: string }
  /** A question the wizard asks. `label` null — named by the page («Поле N»); `labelKey` — a word the page says. */
  | { kind: "ask"; label: string | null; labelKey?: "city"; type: WordFieldType; default?: string }
  /** The document's own text stays. */
  | { kind: "keep" }

export interface WordPlace {
  id: string
  /** The text in the document. */
  text: string
  /** The words around it in its paragraph. */
  before: string
  after: string
  /** How it was found: a blank, text highlighted in Word, or a value of a filled contract. */
  found: "blank" | "marked" | "value"
  choice: WordChoice
  /** A blank in brackets right after another place — an amount in words. */
  note?: "in_words"
}

export interface WordTemplateDraft {
  name: string
  contractType: string | null
  clauses: Array<{ title: string; body: string }>
  places: WordPlace[]
  /** The parties as the opening names them, the first and the second; null when it names no two. */
  roles: [string, string] | null
  /** Which party we are, as far as the document says (our own name in the opening); "a" otherwise. */
  role: "a" | "b"
  /** The section of requisites and signatures left out, for «Вернуть». */
  dropped: { title: string; body: string } | null
  skipped: { images: number; comments: number; notes: number; tables: number; headersFooters: boolean; trackedChanges: boolean }
}

export const WORD_PLACE_PREFIX = "__w"
export const MAX_WORD_PLACES = 300
export const MAX_WORD_CLAUSES = 200

/** Our requisites as «Наши реквизиты» write them: `part` is the standard field without `our_`. */
export interface OurValue {
  part: string
  value: string
}

// ─── Words ───────────────────────────────────────────────────────────────────

const LETTER = /\p{L}/u
const SIDE_SPLIT = /(с\s+одной\s+стороны|bir\s+tərəfdən|on\s+the\s+one\s+(?:hand|part))/iu
const ROLE_RE =
  /(?:именуем\S*\s+(?:в\s+дальнейшем\s+)?|в\s+дальнейшем\s+|далее\s*[-—–]?\s*|bundan\s+sonra\s*[-—–]?\s*|hereinafter\s+(?:referred\s+to\s+as\s+|called\s+)?(?:the\s+)?)[«"“„']\s*([^»"”“'\n]{2,40}?)\s*[»"”']/giu
const NAME_AFTER = /^\s*[»"”']?\s*(?:\(?\s*(?:MMC|ASC|QSC|LLC|Ltd|JSC|АО|ООО)\s*\)?\s*)?,?\s*\(?\s*(?:именуем|далее|в\s+дальнейшем|bundan\s+sonra|hereinafter)/iu
const NAME_BEFORE = /(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|MMC|ASC|QSC|LLC|Ltd|JSC|FŞ)\s*[«"“]?\s*$/u
const DIRECTOR_BEFORE =
  /(?:в\s+лице|represented\s+by)\s*(?:генерального\s+|исполнительного\s+)?(?:директора|руководителя|президента|director|the\s+director)?\s*$|direktor\S*\s*$/iu
const DIRECTOR_AFTER = /^\s*[»"”]?\s*şəxsində/iu
const VOEN_BEFORE = /(?:vöen|voen|вöен|воен|инн|tin)\s*[:№]?\s*$/iu
const IBAN_BEFORE = /(?:iban|р\/с|р\/сч|расч[её]тный\s+сч[её]т|hesab(?:\s+nömrəsi)?|h\/h|account(?:\s+number)?)\s*[:№]?\s*$/iu
const ADDRESS_BEFORE = /(?:юридический\s+адрес|адрес|hüquqi\s+ünvan|ünvan|address)\s*:?\s*$/iu
const AMOUNT_BEFORE =
  /(?:сумм\S*(?:\s+(?:договора|контракта))?|стоимост\S*(?:\s+\S+)?|цен\S*\s+договора|составляет|müqavilənin\s+(?:ümumi\s+)?(?:məbləği|dəyəri)|ümumi\s+məbləğ\S*|total\s+(?:amount|price|value)|contract\s+(?:price|amount|value))[^.\n]{0,20}$/iu
const NUMBER_BEFORE = /(?:договор\S*|контракт\S*|müqavilə\S*|contract|agreement)\s*(?:№|N°|No\.?)\s*$/iu
const END_BEFORE = /(?:(?<!\p{L})(?:до|по)|until|till|through)\s*$/iu
const END_AFTER = /^\s*[»"]?\s*(?:г\.\s*)?(?:tarixinədək|tarixədək|qədər|-?dək)/iu
const CITY_BEFORE = /(?:(?<!\p{L})г\.|город|şəhər)\s*$/iu
const CITY_AFTER = /^\s*şəhəri/iu
const NUMBER_AFTER =
  /^\s*[»"]?\s*(?:\([^)]{0,40}\)\s*)?(?:%|процент|faiz|дн|день|дней|рабоч|банковск|календарн|месяц|мес(?!\p{L})|лет|год|gün|iş\s+gün|ay(?!\p{L})|il(?!\p{L})|days?|months?|years?|working|banking|calendar|percent)/iu
const CITY_LINE = /^\s*(?:г\.|город|baku|баку|bakı|\S+\s+şəhəri|city\s+of)/iu
const REQUISITES_TITLE = /(реквизит|юридические\s+адреса|адреса\s+и|подпис|rekvizit|ünvanlar|imza|requisites|bank\s+details|signatures|addresses\s+of)/iu
const REQUISITES_ROW = /(vöen|voen|инн|iban|hesab|р\/с|м\.\s?п\.|m\.\s?y\.|подпис|imza|signature|(?<!\p{L})банк|\bbank)/iu

const TYPE_WORDS: Array<[RegExp, string]> = [
  [/поставк|təchizat|tədarük|supply/iu, "supply"],
  [/купли|продаж|alqı|satqı|\bsale|purchase/iu, "sale"],
  [/аренд|icar|lease|rent/iu, "lease"],
  [/подряд|podrat|\bworks\b/iu, "works"],
  [/займ|заём|заем|borc|loan/iu, "loan"],
  [/конфиденц|məxfi|non-disclosure|\bnda\b/iu, "nda"],
  [/лиценз|lisenz|licen[cs]e/iu, "license"],
  [/обслуживан|maintenance|texniki\s+xidmət/iu, "maintenance"],
  [/услуг|xidmət|service/iu, "service_agreement"],
]

function wordsOf(text: string): string[] {
  return text.split(/\s+/u).filter((w) => w.length > 0)
}

function isUpper(text: string): boolean {
  const letters = [...text].filter((ch) => LETTER.test(ch))
  if (letters.length < 3) return false
  const upper = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase())
  return upper.length / letters.length >= 0.8
}

/** Lower case without a locale: «İ» is «i», not «i» with a combining dot (which no word list would match). */
function lower(text: string): string {
  return text.replace(/İ/gu, "i").toLowerCase()
}

function sentenceCase(text: string): string {
  if (!isUpper(text)) return text
  const small = lower(text)
  return small.charAt(0).toUpperCase() + small.slice(1)
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1)
}

// ─── Places in a line ────────────────────────────────────────────────────────

/** A paragraph's text and the ranges highlighted in Word. */
interface Line {
  text: string
  marks: Array<[number, number]>
}

function lineOf(paragraph: WordParagraph): Line {
  let text = ""
  const marks: Array<[number, number]> = []
  for (const piece of paragraph.pieces) {
    // A `{{` in the document's own words would read as a field.
    const value = piece.text.replace(/\{\{/g, "{").replace(/\}\}/g, "}")
    if (piece.marked && value.trim()) {
      const last = marks[marks.length - 1]
      if (last && last[1] === text.length) last[1] += value.length
      else marks.push([text.length, text.length + value.length])
    }
    text += value
  }
  return { text, marks }
}

function joinLines(lines: Line[], separator: string): Line {
  let text = ""
  const marks: Array<[number, number]> = []
  lines.forEach((line, i) => {
    if (i > 0) text += separator
    for (const [a, b] of line.marks) marks.push([a + text.length, b + text.length])
    text += line.text
  })
  return { text, marks }
}

const DATE_BLANK = /[«"“]\s*_{1,}\s*[»"”]\s*_{2,}\s*(?:(?:20|19)?_{2,4}|\d{4})?\s*(?:г\.|года|г(?!\p{L})|-?(?:ci|cı|cu|cü)\s+il|il)?|_{1,2}\s*[./]\s*_{1,2}\s*[./]\s*(?:20)?_{2,4}(?:\s*г\.)?/gu
const DATE_LITERAL =
  /[«"“]?\d{1,2}[»"”]?\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря|yanvar|fevral|mart|aprel|may|iyun|iyul|avqust|sentyabr|oktyabr|noyabr|dekabr|january|february|march|april|june|july|august|september|october|november|december)\s+\d{4}(?:\s*(?:г\.|года|-?(?:ci|cı|cu|cü)\s+il|il))?|\b\d{1,2}[./]\d{1,2}[./]\d{2,4}(?:\s*г\.)?/giu
const BLANK_PATTERNS: RegExp[] = [
  DATE_BLANK,
  /\(\s*_{3,}\s*\)/gu,
  /_{3,}(?:[  ]*_+)*/gu,
  /\[[^\]\n]{0,60}\]/gu,
  /<[^>\n]{1,60}>/gu,
  /\.{5,}|…{2,}/gu,
  /[«"“][  ]{2,}[»"”]/gu,
]
const IBAN_LITERAL = /\bAZ\d{2}[  ]?[A-Z]{4}(?:[  ]?[0-9A-Z]){20}\b/gu
const VOEN_LITERAL = /(?<=(?:vöen|voen|вöен|воен|инн|tin)\s*[:№]?\s*)\d{10}\b/giu

interface Found {
  start: number
  end: number
  found: WordPlace["found"]
  /** A value of a filled contract, classified when found. */
  value?: { kind: "ours"; part: string } | { kind: "other"; part: "voen" | "iban" } | { kind: "number" } | { kind: "date" }
  dateBlank?: boolean
}

const digitsOnly = (text: string) => text.replace(/[\s ]/g, "")

function findPlaces(line: Line, zone: Zone, ours: readonly OurValue[]): Found[] {
  const candidates: Found[] = []
  for (const [start, end] of line.marks) {
    const raw = line.text.slice(start, end)
    const lead = raw.length - raw.trimStart().length
    const trail = raw.length - raw.trimEnd().length
    candidates.push({ start: start + lead, end: end - trail, found: "marked" })
  }
  BLANK_PATTERNS.forEach((pattern, i) => {
    for (const m of line.text.matchAll(pattern)) {
      const text = m[0]
      // brackets with a single letter or a number — a list mark or a reference, not a blank
      if (text.startsWith("[") && !/^\[\s*\]$|_|…|\.\.\.|\p{L}{2,}/u.test(text)) continue
      if (text.startsWith("<") && !/\p{L}{2,}|_|…/u.test(text)) continue
      const start = m.index ?? 0
      candidates.push({ start, end: start + text.length, found: "blank", dateBlank: i === 0 })
    }
  })
  for (const our of ours) {
    const value = our.value.trim()
    if (value.length < 3) continue
    const compact = /^[\dA-Z\s]+$/.test(value) && /\d/.test(value)
    if (compact) {
      // VÖEN, IBAN: written with or without spaces
      const target = digitsOnly(value)
      const re = new RegExp(target.split("").map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[ \\u00a0]?"), "gu")
      for (const m of line.text.matchAll(re)) candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind: "ours", part: our.part } })
    } else {
      const lower = line.text.toLocaleLowerCase()
      const needle = value.toLocaleLowerCase()
      let at = lower.indexOf(needle)
      while (at >= 0) {
        candidates.push({ start: at, end: at + needle.length, found: "value", value: { kind: "ours", part: our.part } })
        at = lower.indexOf(needle, at + needle.length)
      }
    }
  }
  const oursDigits = new Set(ours.map((o) => digitsOnly(o.value)).filter((v) => /^[\dA-Z]+$/.test(v)))
  for (const m of line.text.matchAll(IBAN_LITERAL)) {
    if (oursDigits.has(digitsOnly(m[0]))) continue
    candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind: "other", part: "iban" } })
  }
  for (const m of line.text.matchAll(VOEN_LITERAL)) {
    if (oursDigits.has(m[0])) continue
    candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind: "other", part: "voen" } })
  }
  if (zone === "number") {
    const m = /(?:№|N°|No\.?)\s*([\p{L}\d][\p{L}\d\-/.]*)/u.exec(line.text)
    if (m && /\d/.test(m[1])) {
      const start = (m.index ?? 0) + m[0].length - m[1].length
      candidates.push({ start, end: start + m[1].length, found: "value", value: { kind: "number" } })
    }
  }
  if (zone === "place") {
    for (const m of line.text.matchAll(DATE_LITERAL)) {
      candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind: "date" } })
      break
    }
  }
  // Earlier first; at one start the longer; a highlighted range wins over what lies inside it.
  candidates.sort((x, y) => x.start - y.start || y.end - y.start - (x.end - x.start))
  const kept: Found[] = []
  for (const c of candidates) {
    if (c.end <= c.start) continue
    const overlap = kept.find((k) => c.start < k.end && k.start < c.end)
    if (!overlap) {
      kept.push(c)
      continue
    }
    // A blank inside a highlighted range is that range; a value inside a blank cannot be.
    if (overlap.found !== "marked" && c.found === "marked" && c.start <= overlap.start && c.end >= overlap.end) {
      kept.splice(kept.indexOf(overlap), 1, c)
    }
  }
  return kept.sort((x, y) => x.start - y.start)
}

// ─── What a place is ─────────────────────────────────────────────────────────

/** Where in the document a line stands: the head's number line, its place-and-date line, the opening, a clause. */
type Zone = "number" | "place" | "opening" | "body"

const trimWord = (w: string) => w.replace(/^[^\p{L}\p{N}%]+|[^\p{L}\p{N}%]+$/gu, "")

/** A question's name from the words around a blank: «оплачивает товар в течение … банковских дней». */
export function contextLabel(before: string, after: string): string | null {
  const b = wordsOf(before.replace(/[«"“(\[]+\s*$/u, "")).map(trimWord).filter((w) => w && /[\p{L}\p{N}]/u.test(w)).slice(-3)
  const a = wordsOf(after.replace(/^\s*[»"”)\]]+/u, "")).map(trimWord).filter((w) => w && /[\p{L}\p{N}%]/u.test(w)).slice(0, 2)
  if (b.length === 0 && a.length === 0) return null
  const label = [b.join(" "), "…", a.join(" ")].filter(Boolean).join(" ").trim()
  return capitalize(label).slice(0, 80)
}

interface Classified {
  choice: WordChoice
  /** A side place the opening's parties decide. */
  sideOf?: "segment" | "role" | "other"
  note?: "in_words"
  /** The opening's first name place, the second, …: who the side's other places belong to. */
  name?: boolean
}

function classify(text: string, before: string, after: string, place: Found, zone: Zone, state: { amount: boolean; date: boolean }, prevEnd: number | null): Classified {
  if (place.value) {
    const v = place.value
    if (v.kind === "number") return { choice: { kind: "field", field: "contract_number" } }
    if (v.kind === "date") {
      state.date = true
      return { choice: { kind: "field", field: "contract_date" } }
    }
    if (v.kind === "ours") return { choice: { kind: "side", side: "a", part: v.part }, sideOf: "role", name: v.part === "name" }
    return { choice: { kind: "side", side: "a", part: v.part }, sideOf: zone === "opening" ? "segment" : "other" }
  }
  const ask = (type: WordFieldType = "string"): Classified => {
    const inner = text.replace(/^[[<]|[\]>]$/g, "").trim()
    const named = (text.startsWith("[") || text.startsWith("<")) && /\p{L}{2,}/u.test(inner) ? capitalize(inner) : null
    const marked = place.found === "marked" && !/^[_.…\s]+$/u.test(text)
    const numeric = marked && /^\d+(?:[.,]\d+)?$/.test(text.trim())
    const kind: WordFieldType = type !== "string" ? type : numeric || NUMBER_AFTER.test(after) ? "number" : "string"
    // named by the words since the previous place: a blank right after «[наименование товара]» is not «товара …»
    const near = prevEnd === null ? before : before.slice(Math.max(0, prevEnd))
    return { choice: { kind: "ask", label: named ?? contextLabel(near, after), type: kind, ...(marked ? { default: text.trim() } : {}) } }
  }
  // «(________) манат» right after the amount: the amount in words, which the CRM does not write.
  if (/^\(\s*_+\s*\)$/u.test(text) && prevEnd !== null && /^\s*$/u.test(before.slice(prevEnd))) return { choice: { kind: "keep" }, note: "in_words" }
  if (zone === "number") return { choice: { kind: "field", field: "contract_number" } }
  const isDate = place.dateBlank === true || DATE_BLANK.test(text)
  DATE_BLANK.lastIndex = 0
  if (zone === "place") {
    if (isDate) {
      state.date = true
      return { choice: { kind: "field", field: "contract_date" } }
    }
    if (CITY_BEFORE.test(before) || CITY_AFTER.test(after) || before.trim() === "") return { choice: { kind: "ask", label: null, labelKey: "city", type: "string" } }
    return ask()
  }
  if (isDate) {
    if (END_BEFORE.test(before) || END_AFTER.test(after)) return { choice: { kind: "field", field: "contract_end_date" } }
    if (!state.date && zone === "opening") {
      state.date = true
      return { choice: { kind: "field", field: "contract_date" } }
    }
    return ask("date")
  }
  if (NUMBER_BEFORE.test(before)) return { choice: { kind: "field", field: "contract_number" } }
  if (zone === "opening") {
    if (NAME_AFTER.test(after) || NAME_BEFORE.test(before)) return { choice: { kind: "side", side: "a", part: "name" }, sideOf: "segment", name: true }
    if (DIRECTOR_BEFORE.test(before) || DIRECTOR_AFTER.test(after)) return { choice: { kind: "side", side: "a", part: "director" }, sideOf: "segment" }
    if (VOEN_BEFORE.test(before)) return { choice: { kind: "side", side: "a", part: "voen" }, sideOf: "segment" }
    if (IBAN_BEFORE.test(before)) return { choice: { kind: "side", side: "a", part: "iban" }, sideOf: "segment" }
    if (ADDRESS_BEFORE.test(before)) return { choice: { kind: "side", side: "a", part: "address" }, sideOf: "segment" }
  }
  if (!state.amount && AMOUNT_BEFORE.test(before) && !/^\s*%/u.test(after)) {
    state.amount = true
    return { choice: { kind: "field", field: "contract_amount" } }
  }
  return ask()
}

// ─── The document ────────────────────────────────────────────────────────────

interface Section {
  heading: WordParagraph | null
  /** The heading's clause number: its own («3.») or its place in a Word list. */
  number: string | null
  title: string
  paragraphs: WordParagraph[]
}

function paragraphText(p: WordParagraph): string {
  return p.pieces.map((piece) => piece.text).join("")
}

const MANUAL_NUMBER = /^\s*(\d{1,2})\.(?!\d)\s*(\S.*)$/u
const ARTICLE = /^\s*(?:статья|раздел|maddə|bölmə|article|section)\s+(\d{1,2})\.?\s*(.*)$/iu

function headingOf(p: WordParagraph): { number: string | null; text: string; listed: boolean } | null {
  if (p.table !== null) return null
  const text = paragraphText(p).replace(/\s+/gu, " ").trim()
  if (!text || text.length > 120) return null
  const words = wordsOf(text).length
  if (words > 12) return null
  const strong = p.bold || isUpper(text)
  const plain = !/[.;:,]$/u.test(text) || /^\d+\.$/u.test(text)
  const manual = MANUAL_NUMBER.exec(text) ?? ARTICLE.exec(text)
  if (manual) {
    if (p.heading || strong || (words <= 8 && plain)) return { number: manual[1], text, listed: false }
    return null
  }
  if (p.list) {
    if (p.list.ordered && p.list.level === 0 && (p.heading || strong || (words <= 8 && plain))) return { number: null, text, listed: true }
    return null
  }
  if (p.heading || (strong && (plain || isUpper(text)))) return { number: null, text, listed: false }
  return null
}

/** The paragraph as a line of the clause: a Word list item gets the number Word would show. */
function bodyLine(p: WordParagraph, numbering: { clause: string | null; counters: number[]; base: number | null }): Line {
  const line = lineOf(p)
  if (!p.list) return line
  if (!p.list.ordered) return { text: `– ${line.text}`, marks: line.marks.map(([a, b]) => [a + 2, b + 2] as [number, number]) }
  if (numbering.base === null) numbering.base = p.list.level
  const depth = Math.max(0, p.list.level - numbering.base)
  numbering.counters = numbering.counters.slice(0, depth + 1)
  while (numbering.counters.length < depth + 1) numbering.counters.push(0)
  numbering.counters[depth] += 1
  const label = numbering.clause ? `${[numbering.clause, ...numbering.counters].join(".")}.` : `${numbering.counters.join(".")})`
  const shift = label.length + 1
  return { text: `${label} ${line.text}`, marks: line.marks.map(([a, b]) => [a + shift, b + shift] as [number, number]) }
}

/** Builds the template page's clauses and places from the document. */
export function wordTemplateDraft(doc: WordDocument, input: { fileName: string; ours: readonly OurValue[] }): WordTemplateDraft {
  const paragraphs = doc.paragraphs.filter((p) => paragraphText(p).trim() !== "")
  const fileTitle = input.fileName.replace(/\.docx$/iu, "").replace(/[_]+/gu, " ").trim() || "Word"

  // Sections at the headings.
  const sections: Section[] = []
  let listHeadings = 0
  let current: Section = { heading: null, number: null, title: "", paragraphs: [] }
  for (const p of paragraphs) {
    const heading = headingOf(p)
    if (heading) {
      if (current.heading || current.paragraphs.length > 0) sections.push(current)
      let number = heading.number
      let title = heading.text
      if (heading.listed) {
        listHeadings += 1
        number = String(listHeadings)
        title = `${number}. ${heading.text}`
      }
      current = { heading: p, number, title, paragraphs: [] }
    } else {
      current.paragraphs.push(p)
    }
  }
  if (current.heading || current.paragraphs.length > 0) sections.push(current)

  // The requisites and signatures at the end: the wizard writes them itself.
  let dropped: WordTemplateDraft["dropped"] = null
  const tail = sections.findIndex((s, i) => i > 0 && i >= sections.length - 2 && REQUISITES_TITLE.test(s.title))
  const droppedSections = tail >= 0 ? sections.splice(tail) : []
  // A last table of VÖEN, bank and signatures after the last clause is the same thing.
  const last = sections[sections.length - 1]
  let droppedRows: WordParagraph[] = []
  if (last && last.paragraphs.length > 0) {
    const table = last.paragraphs[last.paragraphs.length - 1].table
    if (table !== null) {
      const rows = last.paragraphs.filter((p) => p.table === table)
      const startsAt = last.paragraphs.findIndex((p) => p.table === table)
      if (rows.some((p) => REQUISITES_ROW.test(paragraphText(p))) && last.paragraphs.slice(startsAt).every((p) => p.table === table)) {
        droppedRows = last.paragraphs.splice(startsAt)
      }
    }
  }
  if (droppedSections.length > 0 || droppedRows.length > 0) {
    const lines = [
      ...droppedRows.map((p) => paragraphText(p)),
      ...droppedSections.flatMap((s, i) => [...(i > 0 ? [s.title] : []), ...s.paragraphs.map((p) => paragraphText(p))]),
    ]
    dropped = {
      title: droppedSections[0]?.title ?? "",
      body: lines.map((l) => l.replace(/[ \t ]+/gu, " ").trim()).filter(Boolean).join("\n"),
    }
  }

  const places: WordPlace[] = []
  const placeMeta = new Map<string, Classified & { at: number; zone: Zone }>()
  const state = { amount: false, date: false }
  let roles: [string, string] | null = null
  let segmentAt: number | null = null

  /** The words next to a place the panel shows — cut between words, not inside one. */
  const nearText = (text: string, max: number, keep: "start" | "end"): string => {
    const flat = text.replace(/\s+/gu, " ")
    if (flat.length <= max) return keep === "end" ? flat.trimStart() : flat.trimEnd()
    if (keep === "end") {
      const cut = flat.slice(-max)
      return (flat[flat.length - max - 1] === " " ? cut : cut.replace(/^\S*/u, "")).trimStart()
    }
    const cut = flat.slice(0, max)
    return (flat[max] === " " ? cut : cut.replace(/\S*$/u, "")).trimEnd()
  }
  /** A line as body text, its places standing as `{{__wN}}`. `offset` places the line in the opening's text. */
  const render = (line: Line, zone: Zone, offset = 0): string => {
    let out = ""
    let at = 0
    let prevEnd: number | null = null
    for (const f of findPlaces(line, zone, input.ours)) {
      if (places.length >= MAX_WORD_PLACES) break
      const text = line.text.slice(f.start, f.end)
      const before = line.text.slice(0, f.start).split("\n").pop() ?? ""
      const after = line.text.slice(f.end).split("\n")[0] ?? ""
      const c = classify(text, before, after, f, zone, state, prevEnd === null ? null : prevEnd - (f.start - before.length))
      const id = `${WORD_PLACE_PREFIX}${places.length + 1}`
      places.push({
        id,
        text: text.replace(/\s+/gu, " ").trim(),
        before: nearText(before, 60, "end"),
        after: nearText(after, 40, "start"),
        found: f.found,
        choice: c.choice,
        ...(c.note ? { note: c.note } : {}),
      })
      placeMeta.set(id, { ...c, at: offset + f.start, zone })
      out += line.text.slice(at, f.start) + `{{${id}}}`
      at = f.end
      prevEnd = f.end
    }
    return out + line.text.slice(at)
  }
  const tidy = (body: string) =>
    body
      .split("\n")
      .map((l) => l.replace(/[ \t ]+/gu, " ").trim())
      .filter((l) => l !== "")
      .join("\n")

  const clauses: Array<{ title: string; body: string }> = []
  let name = fileTitle
  let contractType: string | null = null

  // The opening: the part before the first numbered clause — its title, the head and the parties.
  const first = sections[0]
  const hasOpening = first && first.number === null && (sections.length > 1 || !first.heading || first.paragraphs.length > 0)
  if (first && hasOpening) {
    const opening = sections.shift()!
    let paras = [...opening.paragraphs]
    let titleText = opening.heading ? opening.title : ""
    if (!titleText && paras.length > 0) {
      const candidate = paragraphText(paras[0]).replace(/\s+/gu, " ").trim()
      if (wordsOf(candidate).length <= 12 && !ROLE_RE.test(candidate)) {
        titleText = candidate
        paras = paras.slice(1)
      }
      ROLE_RE.lastIndex = 0
    }
    // «ДОГОВОР ПОСТАВКИ № ___»: the number goes to the head.
    let numberLine: Line | null = null
    const numberInTitle = /\s*(№|N°|No\.)\s*(.*)$/u.exec(titleText)
    if (numberInTitle) {
      numberLine = { text: `№ ${numberInTitle[2].trim()}`, marks: [] }
      if (!numberInTitle[2].trim()) numberLine = { text: "№ ______", marks: [] }
      titleText = titleText.slice(0, numberInTitle.index).replace(/[\s,]+$/u, "")
      // highlighted runs of the title are not carried into the number line
    } else {
      const at = paras.findIndex((p, i) => i < 3 && /^\s*(?:№|N°|No\.)/u.test(paragraphText(p)) && wordsOf(paragraphText(p)).length <= 6)
      if (at >= 0) {
        numberLine = lineOf(paras[at])
        paras.splice(at, 1)
      }
    }
    const placeAt = paras.findIndex((p, i) => {
      if (i > 2) return false
      const text = paragraphText(p)
      if (wordsOf(text).length > 14) return false
      DATE_BLANK.lastIndex = 0
      DATE_LITERAL.lastIndex = 0
      const dated = DATE_BLANK.test(text) || DATE_LITERAL.test(text)
      DATE_BLANK.lastIndex = 0
      DATE_LITERAL.lastIndex = 0
      return dated || CITY_LINE.test(text)
    })
    let placeLine: Line | null = null
    if (placeAt >= 0) {
      const raw = lineOf(paras[placeAt])
      // «г. Баку <tabs> «__» ____ 2026 г.» — the gap between place and date reads as a comma.
      placeLine = { text: raw.text.replace(/(\S)[  ]*(?:\t+|[  ]{5,})[  ]*(?=\S)/gu, (_m, ch: string) => (ch === "," ? ", " : `${ch}, `)), marks: raw.marks }
      if (placeLine.text.length !== raw.text.length) placeLine = { text: placeLine.text, marks: [] }
      paras.splice(placeAt, 1)
    }

    const restLine = joinLines(paras.map(lineOf), "\n")
    roles = null
    const mentions = [...restLine.text.matchAll(ROLE_RE)].map((m) => ({ role: m[1].trim(), start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }))
    const firsts = mentions.filter((m, i) => mentions.findIndex((x) => x.role === m.role) === i)
    if (firsts.length >= 2) roles = [firsts[0].role, firsts[1].role]
    // Where the second party begins: «с одной стороны, и …»; else the «, и» / «, və» / «, and» between the first
    // party's role and the second's; else the parties are told apart by their names.
    const split = SIDE_SPLIT.exec(restLine.text)
    segmentAt = split ? split.index : null
    if (segmentAt === null && firsts.length >= 2) {
      const between = restLine.text.slice(firsts[0].end, firsts[1].start)
      const joins = [...between.matchAll(/,\s*(?:и|а\s+также|və|and)\s/giu)]
      const last = joins[joins.length - 1]
      if (last) segmentAt = firsts[0].end + (last.index ?? 0) + 1
    }

    const numberBody = numberLine ? tidy(render(numberLine, "number")) : null
    const placeBody = placeLine ? tidy(render(placeLine, "place")) : null
    const restBody = tidy(render(restLine, "opening"))
    const head = numberBody && placeBody && numberBody.startsWith("№") ? `${numberBody}\n\n${placeBody}\n\n${restBody}` : [numberBody, placeBody, restBody].filter(Boolean).join("\n")
    name = titleText ? sentenceCase(titleText) : fileTitle
    clauses.push({ title: titleText || fileTitle, body: head })
  }

  for (const section of sections) {
    if (clauses.length >= MAX_WORD_CLAUSES) break
    const numbering = { clause: section.number, counters: [] as number[], base: null as number | null }
    const body = tidy(render(joinLines(section.paragraphs.map((p) => bodyLine(p, numbering)), "\n"), "body"))
    clauses.push({ title: section.title || fileTitle, body })
  }

  // The sides. In the opening a place before «с одной стороны» is the first party's, after it the second's;
  // without those words a place belongs to the name before it (the first name — the first party, the next — the
  // second). Which party we are: where our own name or VÖEN stands there. Our values elsewhere are ours,
  // another company's VÖEN or IBAN elsewhere — the counterparty's.
  let names = 0
  let lastName: "a" | "b" = "a"
  let role: "a" | "b" | null = null
  for (const p of places) {
    const meta = placeMeta.get(p.id)
    if (!meta || meta.zone !== "opening" || p.choice.kind !== "side") continue
    let side: "a" | "b"
    if (segmentAt !== null) side = meta.at < segmentAt ? "a" : "b"
    else if (meta.name) side = names === 0 ? "a" : "b"
    else side = lastName
    if (meta.name) {
      names += 1
      lastName = side
    }
    if (meta.sideOf === "role" && role === null) role = side
    p.choice = { ...p.choice, side }
  }
  const ourRole = role ?? "a"
  for (const p of places) {
    const meta = placeMeta.get(p.id)
    if (!meta || meta.zone === "opening" || p.choice.kind !== "side") continue
    p.choice = { ...p.choice, side: meta.sideOf === "other" ? (ourRole === "a" ? "b" : "a") : ourRole }
  }

  for (const [re, type] of TYPE_WORDS) {
    if (re.test(lower(name))) {
      contractType = type
      break
    }
  }

  return {
    name: name.slice(0, 255),
    contractType,
    clauses,
    places,
    roles,
    role: ourRole,
    dropped,
    skipped: {
      images: doc.images,
      comments: doc.comments,
      notes: doc.notes,
      tables: doc.tables,
      headersFooters: doc.headersFooters,
      trackedChanges: doc.trackedChanges,
    },
  }
}
