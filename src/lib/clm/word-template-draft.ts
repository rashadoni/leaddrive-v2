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
  /**
   * The contract is typed in a table of two columns — as a rule two languages side by side. `samples` — how each
   * column begins; `taken` — the column read as the text (the other left out; the left unless asked), null when the rows were read whole,
   * cell after cell, which joins the two languages into one line.
   */
  columns?: { samples: [string, string]; taken: 0 | 1 | null } | null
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
  /** Our own name, VÖEN or IBAN as the document writes it, where it told which party we are; null — the role is a guess. */
  roleBy: string | null
  /**
   * Each party as the opening names it with a written value, not a blank: its company name as the file writes it,
   * `""` when only its director or VÖEN is written, null when that party is a blank. Both named — the file is a
   * contract made with a particular client, and its terms may be that client's only.
   */
  named: { a: string | null; b: string | null }
  /** The section of requisites and signatures left out, for «Вернуть». */
  dropped: { title: string; body: string } | null
  /** Appendices after the contract (price protocols, specifications) left out, for «Вернуть»; `count` — how many. */
  appendix: { title: string; body: string; count: number } | null
  skipped: { images: number; comments: number; notes: number; tables: number; headersFooters: boolean; trackedChanges: boolean }
  /**
   * What the page must say aloud, because the template would be wrong without a word (owner 2026-12-08):
   *  - `columns` — the contract is typed in two columns (two languages side by side): read whole, each line is both
   *    languages and the fields are not to be trusted, so one column is read alone — `taken`, the left unless the
   *    page asked for the other — and the page says which, and offers the other and «both together»;
   *  - `extraParties` — parties beyond two (a guarantor, a payer), by the role the opening gives each. The CRM knows
   *    two sides, so what the file writes of a further one is asked of the manager, never filled as the counterparty's;
   *  - `unnamed` — a party the opening gives a role but whose name was not found: it stands in the text as written.
   */
  columns: { samples: [string, string]; taken: 0 | 1 | null } | null
  extraParties: string[]
  unnamed: Array<"a" | "b">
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
/** «… və digər tərəfdən “Bulud Sistem” MMC»: in Azerbaijani the second party follows these words. */
const OTHER_SIDE = /(?:(?:,\s*)?(?:və|и|and)\s+)?(?:digər\s+tərəfdən|с\s+другой\s+стороны|on\s+the\s+other\s+(?:hand|part))/iu
/** A contract number before «saylı» / «nömrəli»: «KM/204/26 saylı Xidmət Müqaviləsi». */
const AZ_NUMBER_TITLE = /^\s*([\p{L}\d][\p{L}\d\-/.]*\d[\p{L}\d\-/.]*)\s+(?:saylı|nömrəli)\s+(?=\S)/iu
const NUMBER_AFTER_AZ = /^\s*(?:saylı|nömrəli)\s+(?:\S+\s+){0,2}müqavil/iu
/** A bracket that only says «fill in» names nothing: the question takes its name from the words around it. */
const GENERIC_FILL = /^(?:doldurul\S*|doldurun|daxil\s+edin|qeyd\s+edin|заполн\S*|вписать|впишите|указать|укажите|tbd|to\s+be\s+(?:filled|completed|confirmed)|fill\s*in|insert|x{2,}|_+|\.+|…+)$/iu
/** A line for a signature: what stands next to it says so. */
const SIGNATURE_AFTER = /^\s*[(\[]?\s*(?:imza|подпис|signature|m\.\s?y\.|м\.\s?п\.)/iu
const SIGNATURE_BEFORE = /(?:imza|подпис|signature|signed)\S*\s*:?\s*$/iu
/**
 * The first line of an appendix after the contract: «… Xidmət Müqaviləsinə Əlavə №1», «Приложение № 1 к Договору».
 * A price protocol is made in the CRM for each contract, so the appendices are left out of the template.
 */
const APPENDIX_LINE =
  /(?:(?:müqavilə\S*|договор\S*|контракт\S*|contract|agreement)\s+(?:əlavə|приложени\S*|appendix|annex|schedule)\s*(?:№|n°|no\.?)?\s*\d+\s*\.?\s*$|^\s*(?:əlavə|приложени\S*|appendix|annex)\s*(?:№|n°|no\.?)\s*\d+(?!\d))/u
const ROLE_RE =
  /(?:именуем\S*\s+(?:в\s+дальнейшем\s+)?|в\s+дальнейшем\s+|далее\s*[-—–]?\s*|bundan\s+sonra\s*[-—–]?\s*|hereinafter\s+(?:referred\s+to\s+as\s+|called\s+)?(?:the\s+)?)[«"“„']\s*([^»"”“'\n]{2,40}?)\s*[»"”']/giu
const NAME_AFTER = /^\s*[»"”']?\s*(?:\(?\s*(?:MMC|ASC|QSC|LLC|Ltd|JSC|АО|ООО)\s*\)?\s*)?,?\s*\(?\s*(?:именуем|далее|в\s+дальнейшем|bundan\s+sonra|hereinafter)/iu
const NAME_BEFORE = /(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|MMC|ASC|QSC|LLC|Ltd|JSC|FŞ)\s*[«"“]?\s*$/u
const DIRECTOR_BEFORE =
  /(?:в\s+лице|represented\s+by)\s*(?:генерального\s+|исполнительного\s+)?(?:директора|руководителя|президента|(?:its\s+|the\s+)?(?:general\s+|managing\s+|executive\s+)?director)?\s*$|direktor\S*\s*$/iu
const DIRECTOR_AFTER = /^\s*[»"”]?\s*şəxsində/iu
const VOEN_BEFORE = /(?:vöen|voen|вöен|воен|инн|tin)\s*[:№]?\s*$/iu
const IBAN_BEFORE = /(?:iban|р\/с|р\/сч|расч[её]тный\s+сч[её]т|hesab(?:\s+nömrəsi)?|h\/h|account(?:\s+number)?)\s*[:№]?\s*$/iu
const ADDRESS_BEFORE = /(?:юридический\s+адрес|адрес|hüquqi\s+ünvan|ünvan|address)\s*:?\s*$/iu
/** Before a side's e-mail in the opening: «e-poçt: ______», «электронная почта ______». */
const EMAIL_BEFORE = /(?:e-?poçt|elektron\s+poçt|e-?mail|эл\.?\s*почт\S*|электронн\S*\s+почт\S*)(?:\s+(?:ünvanı|адрес))?\s*[:–-]?\s*$/iu
/** An e-mail address as a document writes it. */
const EMAIL = "[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}"
/** What joins two addresses of the two sides: «info@firma.az / ______», «a@x.az və b@y.az». */
const PAIR_JOIN = "\\s*(?:[/,;|]|\\s(?:və(?:\\s+ya)?|и|или|and|or)\\s)\\s*"
/**
 * A blank right beside an e-mail address (owner's contract, 2026-12-09: «elektron poçt ünvanlarından
 * (info@firma.az / [DOLDURULMALIDIR]) gələn bildirişlər»). The document writes one address and leaves the other
 * empty: the empty one changes from contract to contract — the client's.
 */
const EMAIL_BESIDE_BEFORE = new RegExp(`${EMAIL}${PAIR_JOIN}$`, "u")
const EMAIL_BESIDE_AFTER = new RegExp(`^${PAIR_JOIN}${EMAIL}`, "u")
const EMAIL_LITERAL = new RegExp(`(?<![A-Za-z0-9._%+-])${EMAIL}`, "gu")
const PAIR_ONLY = new RegExp(`^${PAIR_JOIN}$`, "u")
const AMOUNT_BEFORE =
  /(?:сумм\S*(?:\s+(?:договора|контракта))?|стоимост\S*(?:\s+\S+)?|цен\S*\s+договора|составляет|müqavilənin\s+(?:ümumi\s+)?(?:məbləği|dəyəri)|ümumi\s+məbləğ\S*|total\s+(?:amount|price|value)|contract\s+(?:price|amount|value))[^.\n]{0,20}$/iu
const NUMBER_BEFORE = /(?:договор\S*|контракт\S*|müqavilə\S*|contract|agreement)\s*(?:№|N°|No\.?)\s*$/iu
const END_BEFORE = /(?:(?<!\p{L})(?:до|по)|until|till|through)\s*$/iu
const END_AFTER = /^\s*[»"]?\s*(?:г\.\s*)?(?:-?(?:ci|cı|cu|cü)\s+il(?:in)?\s+)?(?:tarixinədək|tarixədək|qədər|-?dək)/iu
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

/**
 * Lower case that keeps every character where it was, so a position found in it is a position in the text.
 * `toLocaleLowerCase` makes «İ» two characters: in «SİFARİŞÇİ “Bulud Sistem” MMC» every place after it moved by one,
 * and the template cut «“Bulud Sist{{name}}ktor» out of the requisites (a real contract of the owner's, 2026-12-06).
 */
function foldCase(text: string): string {
  let out = ""
  for (const ch of text) {
    const small = ch === "İ" ? "i" : ch.toLowerCase()
    out += small.length === ch.length ? small : ch
  }
  return out
}

const QUOTE_CHARS = "\"'“”«»„‘’"
const QUOTE_EDGES = new RegExp(`^[${QUOTE_CHARS}]+|[${QUOTE_CHARS}]+$`, "gu")

/** A company's legal form written short or in full: «MMC» and «Məhdud Məsuliyyətli Cəmiyyəti» are one name. */
const LEGAL_FORMS: Array<[string, string]> = [
  ["mmc", "məhdud məsuliyyətli cəmiyyəti"],
  ["asc", "açıq səhmdar cəmiyyəti"],
  ["qsc", "qapalı səhmdar cəmiyyəti"],
  ["ооо", "общество с ограниченной ответственностью"],
  ["зао", "закрытое акционерное общество"],
  ["оао", "открытое акционерное общество"],
  ["llc", "limited liability company"],
]
const GAP = "[\\s\\u00a0]+"

/** Our name or director as the document may write it: any quotes or none, any spacing, any case, the legal form short or in full. */
function valuePattern(value: string): RegExp | null {
  let folded = ` ${foldCase(value).replace(/[\s\u00a0]+/gu, " ")} `
  for (const [short, full] of LEGAL_FORMS) folded = folded.split(` ${full} `).join(` ${short} `)
  const words = folded
    .split(" ")
    .map((w) => w.replace(QUOTE_EDGES, ""))
    .filter(Boolean)
  if (words.length === 0) return null
  const quote = `[${QUOTE_CHARS}]?`
  const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const parts = words.map((w) => {
    const form = LEGAL_FORMS.find(([short]) => short === w)
    return form ? `(?:${escape(form[0])}|${form[1].split(" ").map(escape).join(GAP)})` : escape(w)
  })
  return new RegExp(`(?<![\\p{L}\\p{N}])${quote}${parts.join(`${quote}${GAP}${quote}`)}${quote}(?![\\p{L}\\p{N}])`, "gu")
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
/** An Azerbaijani IBAN, whole or in fours — never a character of the next word («…AZN0 S.W.I.F.T»). */
const IBAN_LITERAL = /\bAZ\d{2}[  ]?[A-Z]{4}(?:[  ]?[0-9A-Z]{4}){5}\b/gu
/** Before a bank's own number (in lower case): its correspondent account, its VÖEN. */
const BANK_OWN_BEFORE =
  /(?:m\/h|müxbir\s+hesab\S*|к\/с|корр?\.?\s*сч\S*|корреспондентск\S*\s+сч\S*|correspondent\s+account\S*|(?:bank\S*|банк\S*)\s+(?:vöen|voen|инн|tin)\S*|(?:vöen|voen|инн|tin)\S*\s+(?:bank\S*|банк\S*))\s*[:№]?\s*$/u
const VOEN_LITERAL = /(?<=(?:vöen|voen|вöен|воен|инн|tin)\s*[:№]?\s*)\d{10}\b/giu
/**
 * A company named in the opening of a filled contract: «“NAR TİCARƏT” MMC», «ООО «Ромашка»». The template must not
 * carry the last client's name into every new contract: the name becomes its side's name field.
 */
const LEGAL_FORM_WORDS = "(?:MMC|ASC|QSC|İB|Məhdud\\s+Məsuliyyətli\\s+Cəmiyyəti|Açıq\\s+Səhmdar\\s+Cəmiyyəti|Qapalı\\s+Səhmdar\\s+Cəmiyyəti|LLC|Ltd\\.?|JSC|Inc\\.?|ООО|ОАО|ЗАО|ПАО|АО)"
const QUOTED_NAME = "[«\"“„][^«»\"“”„\\n]{2,60}[»\"”“]"
const COMPANY_LITERAL = new RegExp(`${QUOTED_NAME}\\s*${LEGAL_FORM_WORDS}(?![\\p{L}])|(?<![\\p{L}])${LEGAL_FORM_WORDS}\\s*${QUOTED_NAME}`, "gu")
/**
 * A company named without quotes right before its role: «Gamma Consulting LLC, hereinafter referred to as…», «Alfa
 * MMC (bundan sonra — «İcraçı»)». The words before the legal form begin with a capital; a joining word is not a name.
 */
const COMPANY_BARE =
  /(?<![\p{L}\d])(?!(?:AND|And|BETWEEN|Between|BY|By|THE|The|VƏ|Və|HƏMÇİNİN|Həmçinin)\s)(?:\p{Lu}[\p{L}\d&.'’-]*\s+){1,6}(?:LLC|L\.L\.C\.|Ltd\.?|LLP|PLC|JSC|CJSC|OJSC|Inc\.?|Corp\.?|GmbH|MMC|ASC|QSC)(?=\s*,?\s*\(?\s*(?:hereinafter|bundan\s+sonra))/gu
/** A name in quotes right before its role, whatever stands inside the quotes: «“Beta LLC” (bundan sonra — «Sifarişçi»)». */
const COMPANY_BEFORE_ROLE = new RegExp(`${QUOTED_NAME}(?=\\s*,?\\s*\\(?\\s*(?:hereinafter|bundan\\s+sonra|именуем|далее))`, "gu")
/** A word the opening defines that is no party: «вместе именуемые «Стороны»», «(далее — «Договор»)». */
const NOT_A_PARTY = /^(?:сторон[аы]|tərəf(?:lər)?|part(?:y|ies)|договор|контракт|соглашение|müqavilə|saziş|agreement|contract)$/iu
/** A person named after «Direktor» / «в лице» in the opening: «Direktor Əliyev Rauf Kamal oğlu şəxsində». */
const PERSON_LITERAL =
  /(?<![\p{L}])(?:[Dd]irektor(?:u)?|DİREKTOR|[Dd]irector|[Дд]иректор[а-я]*|в\s+лице(?:\s+[а-я]+){0,2})\s+(\p{Lu}[\p{Ll}'’-]+(?:\s+\p{Lu}[\p{Ll}'’-]+){1,3})(?=\s*(?:oğlu|qızı|şəxsində|,|\(|действующ|acting))/gu

interface Found {
  start: number
  end: number
  found: WordPlace["found"]
  /** A value of a filled contract, classified when found. */
  value?: { kind: "ours"; part: string } | { kind: "other"; part: "voen" | "iban" | "email" } | { kind: "number" } | { kind: "date" } | { kind: "end" } | { kind: "company" } | { kind: "person" }
  dateBlank?: boolean
}

const digitsOnly = (text: string) => text.replace(/[\s ]/g, "")

/** The head's contract number and date as the document writes them, once found: the text repeats them. */
interface Known {
  number?: string
  date?: string
}

function findPlaces(line: Line, zone: Zone, ours: readonly OurValue[], known: Known): Found[] {
  const candidates: Found[] = []
  const folded = foldCase(line.text)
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
    if (value.includes("@")) {
      // our e-mail, in any case, never a piece of another address («sales.info@…»)
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      for (const m of line.text.matchAll(new RegExp(`(?<![A-Za-z0-9._%+-])${escaped}(?![A-Za-z0-9-]|\\.[A-Za-z0-9])`, "giu"))) {
        candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind: "ours", part: our.part } })
      }
    } else if (compact) {
      // VÖEN, IBAN: written with or without spaces
      const target = digitsOnly(value)
      const re = new RegExp(target.split("").map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[ \\u00a0]?"), "gu")
      for (const m of line.text.matchAll(re)) candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind: "ours", part: our.part } })
    } else {
      const pattern = valuePattern(value)
      if (!pattern) continue
      for (const m of folded.matchAll(pattern)) {
        candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind: "ours", part: our.part } })
      }
    }
  }
  // The parties of a filled contract named in the opening. A name that is ours as well is ours, whole.
  if (zone === "opening") {
    const literals: Array<[RegExp, "company" | "person", string]> = [
      [COMPANY_LITERAL, "company", "name"],
      [COMPANY_BARE, "company", "name"],
      [COMPANY_BEFORE_ROLE, "company", "name"],
      [PERSON_LITERAL, "person", "director"],
    ]
    for (const [re, kind, part] of literals) {
      for (const m of line.text.matchAll(re)) {
        const start = (m.index ?? 0) + m[0].length - (m[1] ?? m[0]).length
        const end = (m.index ?? 0) + m[0].length
        const our = candidates.find((c) => c.value?.kind === "ours" && c.value.part === part && c.start < end && start < c.end)
        if (our) {
          our.start = Math.min(our.start, start)
          our.end = Math.max(our.end, end)
          continue
        }
        if (candidates.some((c) => c.start < end && start < c.end)) continue
        candidates.push({ start, end, found: "value", value: { kind } })
      }
    }
  }
  const oursDigits = new Set(ours.map((o) => digitsOnly(o.value)).filter((v) => /^[\dA-Z]+$/.test(v)))
  // A bank's own numbers — its correspondent account, its VÖEN — belong to neither side.
  const bankOwn = (start: number) => BANK_OWN_BEFORE.test(folded.slice(Math.max(0, start - 40), start))
  for (const m of line.text.matchAll(IBAN_LITERAL)) {
    if (oursDigits.has(digitsOnly(m[0])) || bankOwn(m.index ?? 0)) continue
    candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind: "other", part: "iban" } })
  }
  for (const m of line.text.matchAll(VOEN_LITERAL)) {
    if (oursDigits.has(m[0]) || bankOwn(m.index ?? 0)) continue
    candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind: "other", part: "voen" } })
  }
  // A filled contract's two addresses side by side: beside ours, the other one is the client's. An address alone stays
  // as written — it may be ours under another name, or nobody's.
  const ourEmails = candidates.filter((c) => c.value?.kind === "ours" && c.value.part === "email")
  for (const m of line.text.matchAll(EMAIL_LITERAL)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (candidates.some((c) => c.start < end && start < c.end)) continue
    const paired = ourEmails.some((o) => PAIR_ONLY.test(o.end <= start ? line.text.slice(o.end, start) : line.text.slice(end, o.start)))
    if (paired) candidates.push({ start, end, found: "value", value: { kind: "other", part: "email" } })
  }
  // The head's number and date, wherever the text repeats them: «01.10.2026-cı il tarixli KM/204/26 saylı Müqaviləyə».
  for (const [literal, kind] of [[known.number, "number"], [known.date, "date"]] as const) {
    if (!literal) continue
    const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    for (const m of line.text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "gu"))) {
      candidates.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, found: "value", value: { kind } })
    }
  }
  // An end date written out: «15.09.2029-cu il tarixinədək», «до 31.12.2027 г.».
  if (zone === "opening" || zone === "body") {
    for (const m of line.text.matchAll(DATE_LITERAL)) {
      const start = m.index ?? 0
      const end = start + m[0].length
      if (m[0] === known.date) continue
      if (END_BEFORE.test(line.text.slice(Math.max(0, start - 20), start)) || END_AFTER.test(line.text.slice(end, end + 30))) {
        candidates.push({ start, end, found: "value", value: { kind: "end" } })
      }
    }
  }
  if (zone === "number") {
    const m = /(?:№|N°|No\.?)\s*([\p{L}\d][\p{L}\d\-/.]*)/u.exec(line.text)
    if (m && /\d/.test(m[1])) {
      const start = (m.index ?? 0) + m[0].length - m[1].length
      // only a number that cannot be any other figure is looked for in the text: «KM/204/26», not «1»
      if (m[1].length >= 4 && /[^\d]/u.test(m[1])) known.number ??= m[1]
      candidates.push({ start, end: start + m[1].length, found: "value", value: { kind: "number" } })
    }
  }
  if (zone === "place") {
    for (const m of line.text.matchAll(DATE_LITERAL)) {
      known.date ??= m[0].trim()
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
  // an address beside a blank («info@firma.az / ______») is not a word of the question's name
  const b = wordsOf(before.replace(/[«"“(\[]+\s*$/u, "")).filter((w) => !w.includes("@")).map(trimWord).filter((w) => w && /[\p{L}\p{N}]/u.test(w)).slice(-3)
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
    if (v.kind === "end") return { choice: { kind: "field", field: "contract_end_date" } }
    if (v.kind === "company") return { choice: { kind: "side", side: "a", part: "name" }, sideOf: "segment", name: true }
    if (v.kind === "person") return { choice: { kind: "side", side: "a", part: "director" }, sideOf: "segment" }
    if (v.kind === "ours") return { choice: { kind: "side", side: "a", part: v.part }, sideOf: "role", name: v.part === "name" }
    return { choice: { kind: "side", side: "a", part: v.part }, sideOf: zone === "opening" ? "segment" : "other" }
  }
  const ask = (type: WordFieldType = "string"): Classified => {
    const inner = text.replace(/^[[<]|[\]>]$/g, "").trim()
    const generic = GENERIC_FILL.test(foldCase(inner))
    const named = (text.startsWith("[") || text.startsWith("<")) && /\p{L}{2,}/u.test(inner) && !generic ? capitalize(inner) : null
    const marked = place.found === "marked" && !/^[_.…\s]+$/u.test(text) && !generic
    const numeric = marked && /^\d+(?:[.,]\d+)?$/.test(text.trim())
    const kind: WordFieldType = type !== "string" ? type : numeric || NUMBER_AFTER.test(after) ? "number" : "string"
    // named by the words since the previous place: a blank right after «[наименование товара]» is not «товара …»
    const near = prevEnd === null ? before : before.slice(Math.max(0, prevEnd))
    return { choice: { kind: "ask", label: named ?? contextLabel(near, after), type: kind, ...(marked ? { default: text.trim() } : {}) } }
  }
  if (place.found === "blank" && /^[_\s .…]+$/u.test(text) && (SIGNATURE_AFTER.test(after) || SIGNATURE_BEFORE.test(before))) return { choice: { kind: "keep" } }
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
  if (NUMBER_BEFORE.test(before) || NUMBER_AFTER_AZ.test(after)) return { choice: { kind: "field", field: "contract_number" } }
  if (EMAIL_BESIDE_BEFORE.test(before) || EMAIL_BESIDE_AFTER.test(after)) return { choice: { kind: "side", side: "a", part: "email" }, sideOf: "other" }
  if (zone === "opening") {
    // «“Alfa” MMC, e-poçt: ______ (bundan sonra …)»: the role after it does not make the address a name
    if (EMAIL_BEFORE.test(before)) return { choice: { kind: "side", side: "a", part: "email" }, sideOf: "segment" }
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

  // Appendices after the contract's own clauses — a price protocol, a specification — are documents of their own:
  // the CRM makes a contract's protocol itself. A document that is itself an appendix is not cut at its start.
  const isAppendixLine = (p: WordParagraph) => {
    if (p.table !== null) return false
    const text = paragraphText(p).replace(/\s+/gu, " ").trim()
    if (!text || wordsOf(text).length > 25 || /[;:,]$/u.test(text) || (/\.$/u.test(text) && !/\d\s*\.$/u.test(text))) return false
    return APPENDIX_LINE.test(foldCase(text))
  }
  let appendix: WordTemplateDraft["appendix"] = null
  const appendixAt = paragraphs.findIndex((p, i) => isAppendixLine(p) && paragraphs.slice(0, i).filter((x) => headingOf(x)?.number).length >= 3)
  if (appendixAt >= 0) {
    const cut = paragraphs.splice(appendixAt)
    appendix = {
      title: paragraphText(cut[0]).replace(/\s+/gu, " ").trim().slice(0, 120),
      body: cut.map((p) => paragraphText(p).replace(/[ \t\u00a0]+/gu, " ").trim()).filter(Boolean).join("\n"),
      count: cut.filter(isAppendixLine).length,
    }
  }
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
  const known: Known = {}
  const placeMeta = new Map<string, Classified & { at: number; end: number; zone: Zone }>()
  const state = { amount: false, date: false }
  let roles: [string, string] | null = null
  let segmentAt: number | null = null
  /** The roles the opening gives, where each stands in its text. */
  let roleMentions: Array<{ role: string; start: number; end: number }> = []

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
    for (const f of findPlaces(line, zone, input.ours, known)) {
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
      placeMeta.set(id, { ...c, at: offset + f.start, end: offset + f.end, zone })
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
    const azNumber = AZ_NUMBER_TITLE.exec(titleText)
    const numberInTitle = /\s*(№|N°|No\.)\s*(.*)$/u.exec(titleText)
    if (azNumber) {
      numberLine = { text: `№ ${azNumber[1]}`, marks: [] }
      titleText = titleText.slice(azNumber[0].length).trim()
    } else if (numberInTitle) {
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
    const mentions = [...restLine.text.matchAll(ROLE_RE)]
      .map((m) => ({ role: m[1].trim(), start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }))
      .filter((m) => !NOT_A_PARTY.test(m.role))
    const firsts = mentions.filter((m, i) => mentions.findIndex((x) => x.role === m.role) === i)
    roleMentions = firsts
    if (firsts.length >= 2) roles = [firsts[0].role, firsts[1].role]
    // Where the second party begins: «с одной стороны, и …»; else the «, и» / «, və» / «, and» between the first
    // party's role and the second's; else the parties are told apart by their names.
    // A split stands after the first party's words and before the second party's role: «Bir tərəfdən» opens
    // the Azerbaijani opening, so there the second party starts at «digər tərəfdən».
    const splitAt = (at: number) =>
      /\p{L}{3,}/u.test(restLine.text.slice(0, at).replace(SIDE_SPLIT, "")) && (firsts.length < 2 || (at >= firsts[0].end && at <= firsts[1].start))
    const split = SIDE_SPLIT.exec(restLine.text)
    const other = OTHER_SIDE.exec(restLine.text)
    segmentAt = split && splitAt(split.index) ? split.index : other && splitAt(other.index) ? other.index : null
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
  // A party beyond two: a name in the opening that a role of its own follows — «…və «Qamma» ASC (bundan sonra —
  // «Zamin»)». From that name on, what the file writes of a side is that party's: a question named by its role, never
  // the counterparty's field (the counterparty's name would stand in the contract twice).
  const extraParties: string[] = []
  const openingPlaces = places
    .map((p) => ({ p, meta: placeMeta.get(p.id) }))
    .filter((x): x is { p: WordPlace; meta: NonNullable<ReturnType<typeof placeMeta.get>> } => x.meta?.zone === "opening")
  if (roles) {
    const known = new Set(roles)
    const nameAts = openingPlaces.filter((x) => x.meta.name).map((x) => x.meta.at)
    let further: string | null = null
    for (const { p, meta } of openingPlaces) {
      if (meta.name) {
        const nextName = nameAts.find((at) => at > meta.at) ?? Infinity
        const own = roleMentions.find((m) => m.start >= meta.end && m.start < nextName && m.start - meta.end <= 200)
        if (own && !known.has(own.role)) {
          further = own.role
          if (!extraParties.includes(own.role)) extraParties.push(own.role)
        } else if (own) further = null
      }
      if (further === null || p.choice.kind !== "side") continue
      // «Zamin: direktor» — the word the file writes before the place says what it is of that party
      const beside = (p.before.trim().split(/\s+/u).pop() ?? "").replace(/[^\p{L}]+/gu, "")
      p.choice = { kind: "ask", label: meta.name || beside.length < 3 ? further : `${further}: ${beside}`, type: "string" }
    }
  }

  let names = 0
  let lastName: "a" | "b" = "a"
  let role: "a" | "b" | null = null
  let roleBy: string | null = null
  const named: WordTemplateDraft["named"] = { a: null, b: null }
  const nameFound = { a: false, b: false }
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
    if (meta.sideOf === "role" && role === null) {
      role = side
      roleBy = p.text
    }
    if (p.found === "value") named[side] = p.choice.part === "name" ? named[side] || p.text : (named[side] ?? "")
    if (p.choice.part === "name") nameFound[side] = true
    p.choice = { ...p.choice, side }
  }
  const ourRole = role ?? "a"
  for (const p of places) {
    const meta = placeMeta.get(p.id)
    if (!meta || meta.zone === "opening" || p.choice.kind !== "side") continue
    p.choice = { ...p.choice, side: meta.sideOf === "other" ? (ourRole === "a" ? "b" : "a") : ourRole }
  }

  const wholeColumns = Boolean(doc.columns && doc.columns.taken === null)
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
    roleBy,
    named,
    dropped,
    appendix,
    skipped: {
      images: doc.images,
      comments: doc.comments,
      notes: doc.notes,
      tables: doc.tables,
      headersFooters: doc.headersFooters,
      trackedChanges: doc.trackedChanges,
    },
    columns: doc.columns ?? null,
    // read whole, a contract of two columns names every party twice: the page asks for a column first
    extraParties: wholeColumns ? [] : extraParties,
    // the opening names two parties by their roles, and one of them has no name the CRM could make a field of
    unnamed: roles && !wholeColumns ? (["a", "b"] as const).filter((side) => !nameFound[side]) : [],
  }
}
