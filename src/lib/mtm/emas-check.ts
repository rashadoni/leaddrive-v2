/**
 * Personnel → «Əməkdaşlar» → «ƏMAS-dan gətir» (owner 2027-01-02, mock docs/mockups/personnel-emas-import — «Давай, строй»):
 * the company's labour contracts, as the state's ƏMAS gives them in a file, put beside the company's own cards.
 *
 * The rules, and nothing but the rules: no database, no workbook, no clock — the screen and the server read one plan.
 *
 * - A person is known by their FİN. A card without a FİN is known by its name only when something else agrees too (the day
 *   they were born or began, or the position) and nobody else could be meant; otherwise HR is asked («who»).
 * - What a card lacks is filled from the file; what differs is asked, one question at a time, and nothing is guessed.
 *   Department is filled when empty and never asked about: the two systems name units differently.
 * - A labour contract, its change and its end are in force only once signed in ƏMAS (Labour Code, art. 49 as of 1195-VIQD).
 *   So «StaffDrive is right» leaves the card alone and puts a line on the list of what HR must do there themselves.
 * - StaffDrive writes nothing to ƏMAS, and nobody is dismissed or hired again by a file.
 */
import { splitPersonName } from "@/lib/mtm/person-name"

export const EMAS_MAX_ROWS = 5000
/** Cases one request writes: a new person takes about a second. */
export const EMAS_CHUNK = 20
export const EMAS_UNDO_MINUTES = 10

/** One contract as the file writes it. Undefined — the file has no such column; null — the cell is empty or does not read. */
export interface EmasRow {
  row: number
  fin: string
  name: string
  birthDate?: string | null
  ssn?: string | null
  docNumber?: string | null
  position?: string | null
  unit?: string | null
  payCents?: number | null
  contractNumber?: string | null
  signedOn?: string | null
  startedOn?: string | null
  endsOn?: string | null
  workplace?: "main" | "additional" | null
  regime?: "full" | "part" | null
  /** All the days of a year, the additional ones among them. */
  leaveDays?: number | null
  extraDays?: number | null
}
/** A card of the company, as far as a contract has anything to say about it. */
export interface EmasPerson {
  id: string
  name: string
  active: boolean
  /** HR's own card, when the reader is not an administrator: they do not change their own file, salary or leave. */
  own: boolean
  fin: string | null
  birthDate: string | null
  hiredOn: string | null
  leftOn: string | null
  position: string | null
  unit: string | null
  payCents: number | null
  /** A change of salary is written and not in force yet: the card is about to say something else. */
  payWaiting: boolean
  leaveDays: number
  /** What the personal file already holds of what the file could fill. */
  has: { legalName: boolean; ssn: boolean; docNumber: boolean; contractNumber: boolean; signedOn: boolean; term: boolean; regime: boolean; workplace: boolean }
}
export interface EmasCompany {
  people: EmasPerson[]
  /** Whether the reader sees salaries; if not, none is compared, shown or written. */
  seesPay: boolean
  /** Cards HR once said work without a labour contract. */
  outside: ReadonlySet<string>
  /** Names of people who sign in to the program but are not in HR's list: the same person is not added beside themselves unseen. */
  logins: readonly string[]
  today: string
}

export const EMAS_QUESTIONS = ["left", "missing", "who", "pay", "position", "leave", "hired"] as const
export type EmasQuestionKind = (typeof EMAS_QUESTIONS)[number]
/** `emas` — ƏMAS is right; `us` — StaffDrive is. For «missing»: `us` — a contract is still to be made, `outside` — they work without one. */
export type EmasAnswer = "emas" | "us" | "outside"
export type EmasQuestion =
  | { kind: "left"; leftOn: string | null }
  | { kind: "missing"; hiredOn: string | null }
  | { kind: "who"; candidates: Array<{ id: string; name: string; position: string | null; hiredOn: string | null; active: boolean }> }
  | { kind: "pay"; emas: number; ours: number }
  | { kind: "leave"; emas: number; ours: number }
  | { kind: "position"; emas: string; ours: string }
  | { kind: "hired"; emas: string; ours: string }
export const EMAS_FILLS = ["fin", "legalName", "birthDate", "ssn", "docNumber", "contractNumber", "signedOn", "term", "regime", "workplace", "hired", "position", "unit", "pay"] as const
export type EmasFill = (typeof EMAS_FILLS)[number]

export interface EmasCase {
  /** `r<row>` — a contract of the file; `a<card>` — a card no contract speaks of. */
  id: string
  row: number | null
  group: "same" | "new" | "ask"
  agentId: string | null
  name: string
  position: string | null
  unit: string | null
  /** The last three signs: whole it is never sent to the screen. */
  fin: string | null
  startedOn: string | null
  payCents: number | null
  fills: EmasFill[]
  questions: EmasQuestion[]
  /** HR said themselves who this is («who» answered). */
  linked: boolean
  /** Somebody who signs in to the program has this very name. */
  namesake: boolean
}
export interface EmasPlan {
  cases: EmasCase[]
  notes: {
    /** Further contracts of a person who has several: the main place of work is the one compared. */
    doubled: number
    payWaiting: number
    /** So many working people are missing that the file is probably one page of the register, not all of it. */
    partial: boolean
  }
}

// ── Names ────────────────────────────────────────────────────────────────────────────────────────────────────

export const foldEmas = (value: string | null | undefined) => (value ?? "").normalize("NFKC").toLocaleLowerCase("az").replace(/[^\p{L}\p{N}]+/gu, "")
const PATRONYMIC = new Set(["oğlu", "qızı", "oglu", "qizi"])
const words = (name: string) => name.trim().split(/\s+/).filter(Boolean)

/** «RƏHİMOV RAUF KAMİL OĞLU» → «Rəhimov Rauf Kamil oğlu»; a name not in capitals is left as written. */
export function emasName(raw: string): string {
  return words(raw).map((word) => {
    const lower = word.toLocaleLowerCase("az")
    if (PATRONYMIC.has(lower)) return lower
    if (word !== word.toLocaleUpperCase("az")) return word
    return lower.replace(/(^|[-'’])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toLocaleUpperCase("az"))
  }).join(" ")
}
/** The card's name, «Ad Soyad»: the father's name is the document's, the order is the product's. */
export function emasCardName(raw: string): string {
  const all = words(emasName(raw)), end = PATRONYMIC.has(all.at(-1)?.toLocaleLowerCase("az") ?? "") && all.length > 3 ? all.slice(0, -2) : all
  if (end.length !== 2) return end.join(" ")
  const { firstName, lastName } = splitPersonName(end.join(" "))
  // Neither word is known for a surname: with the father's name after them they stand as a document writes them, the surname first.
  if (end.length < all.length && firstName === end[0] && splitPersonName(`${end[1]} ${end[0]}`).firstName === end[1]) return `${end[1]} ${end[0]}`
  return `${firstName} ${lastName}`
}
const nameSet = (name: string) => new Set(words(name).map(foldEmas).filter((word) => word && !PATRONYMIC.has(word)))
/** Every word of the shorter name is in the longer one, in any order: «Rauf Rəhimov» is «RƏHİMOV RAUF KAMİL OĞLU». */
export function sameEmasName(a: string, b: string): boolean {
  const [short, long] = [nameSet(a), nameSet(b)].sort((x, y) => x.size - y.size)
  return short.size >= 2 && [...short].every((word) => long.has(word))
}

// ── The plan ─────────────────────────────────────────────────────────────────────────────────────────────────

/** One contract for a person: the main place of work, else the one that began last. */
function oneEach(rows: readonly EmasRow[]): { rows: EmasRow[]; doubled: number } {
  const best = new Map<string, EmasRow>()
  const better = (a: EmasRow, b: EmasRow) => (a.workplace === "main") !== (b.workplace === "main") ? a.workplace === "main" : (a.startedOn ?? "") > (b.startedOn ?? "")
  for (const row of rows) { const held = best.get(row.fin); if (!held || better(row, held)) best.set(row.fin, row) }
  const kept = new Set(best.values())
  return { rows: rows.filter((row) => kept.has(row)), doubled: rows.length - kept.size }
}

const agrees = (row: EmasRow, person: EmasPerson) =>
  Boolean((row.birthDate && row.birthDate === person.birthDate) || (row.startedOn && row.startedOn === person.hiredOn) || (row.position && person.position && foldEmas(row.position) === foldEmas(person.position)))

/** `links` — what HR answered to «who is this»: row → a card, or `new`. */
export function planEmas(all: readonly EmasRow[], company: EmasCompany, links: Readonly<Record<string, string>> = {}): EmasPlan {
  const { rows, doubled } = oneEach(all), { people, seesPay, today } = company
  const byFin = new Map(people.filter((one) => one.fin).map((one) => [one.fin!, one])), byId = new Map(people.map((one) => [one.id, one]))
  const nameless = people.filter((one) => !one.fin), taken = new Set<string>(), matched = new Map<number, EmasPerson | null>(), linked = new Set<number>()
  const candidates = new Map<number, EmasPerson[]>()
  for (const row of rows) { const held = byFin.get(row.fin); if (held) { matched.set(row.row, held); taken.add(held.id) } }
  for (const row of rows) {
    if (matched.has(row.row)) continue
    const said = links[String(row.row)]
    if (said === "new") { matched.set(row.row, null); linked.add(row.row); continue }
    const card = said ? byId.get(said) : undefined
    if (card && !card.fin && !taken.has(card.id)) { matched.set(row.row, card); taken.add(card.id); linked.add(row.row); continue }
    const alike = nameless.filter((one) => sameEmasName(one.name, row.name))
    // Somebody who left long ago is meant only when nobody who works has the name.
    candidates.set(row.row, alike.some((one) => one.active) ? alike.filter((one) => one.active) : alike)
  }
  const named = new Map<string, number>()
  for (const list of candidates.values()) for (const one of list) named.set(one.id, (named.get(one.id) ?? 0) + 1)
  for (const row of rows) {
    const list = (candidates.get(row.row) ?? []).filter((one) => !taken.has(one.id))
    if (matched.has(row.row)) continue
    if (!list.length) { matched.set(row.row, null); continue }
    if (list.length === 1 && named.get(list[0].id) === 1 && agrees(row, list[0])) { matched.set(row.row, list[0]); taken.add(list[0].id); continue }
    candidates.set(row.row, list)
  }

  let payWaiting = 0
  const logins = new Set(company.logins.map((name) => [...nameSet(name)].sort().join(" "))), cases: EmasCase[] = [], maybe = new Set<string>()
  for (const row of rows) {
    const base = { id: `r${row.row}`, row: row.row, name: emasCardName(row.name), position: row.position ?? null, unit: row.unit ?? null, fin: `••••${row.fin.slice(-3)}`, startedOn: row.startedOn ?? null,
      payCents: seesPay ? row.payCents ?? null : null, linked: linked.has(row.row), namesake: false }
    const person = matched.get(row.row)
    if (person === undefined) {
      const list = candidates.get(row.row)!
      for (const one of list) maybe.add(one.id)
      cases.push({ ...base, group: "ask", agentId: null, fills: [], questions: [{ kind: "who", candidates: list.map(({ id, name, position, hiredOn, active }) => ({ id, name, position, hiredOn, active })) }] })
      continue
    }
    if (person === null) {
      cases.push({ ...base, group: "new", agentId: null, fills: [], questions: [], namesake: logins.has([...nameSet(emasCardName(row.name))].sort().join(" ")) })
      continue
    }
    const shown = { ...base, name: person.name, position: person.position ?? row.position ?? null, unit: person.unit ?? row.unit ?? null, agentId: person.id }
    // What HR may not change on their own card is neither filled nor asked.
    if (person.own) { cases.push({ ...shown, payCents: null, group: "same", fills: [], questions: [] }); continue }
    const fills: EmasFill[] = [], questions: EmasQuestion[] = []
    if (!person.active) questions.push({ kind: "left", leftOn: person.leftOn })
    else {
      const { has } = person
      if (!person.fin) fills.push("fin")
      if (!has.legalName) fills.push("legalName")
      if (row.birthDate && !person.birthDate && row.birthDate <= today) fills.push("birthDate")
      if (row.ssn && !has.ssn) fills.push("ssn")
      if (row.docNumber && !has.docNumber) fills.push("docNumber")
      if (row.contractNumber && !has.contractNumber) fills.push("contractNumber")
      if (row.signedOn && !has.signedOn) fills.push("signedOn")
      if (row.endsOn !== undefined && !has.term) fills.push("term")
      if (row.regime && !has.regime) fills.push("regime")
      if (row.workplace && !has.workplace) fills.push("workplace")
      if (row.startedOn && !person.hiredOn && row.startedOn <= today) fills.push("hired")
      if (row.position && !person.position) fills.push("position")
      if (row.unit && !person.unit) fills.push("unit")
      if (seesPay && row.payCents) {
        if (person.payWaiting) payWaiting += 1
        else if (person.payCents === null) fills.push("pay")
        else if (person.payCents !== row.payCents) questions.push({ kind: "pay", emas: row.payCents, ours: person.payCents })
      }
      if (row.position && person.position && foldEmas(row.position) !== foldEmas(person.position)) questions.push({ kind: "position", emas: row.position, ours: person.position })
      if (row.leaveDays && row.leaveDays !== person.leaveDays) questions.push({ kind: "leave", emas: row.leaveDays, ours: person.leaveDays })
      if (row.startedOn && person.hiredOn && row.startedOn !== person.hiredOn) questions.push({ kind: "hired", emas: row.startedOn, ours: person.hiredOn })
    }
    cases.push({ ...shown, group: questions.length ? "ask" : "same", fills, questions })
  }
  const working = people.filter((one) => one.active), missing = working.filter((one) => !taken.has(one.id) && !maybe.has(one.id) && !company.outside.has(one.id))
  for (const one of missing) cases.push({ id: `a${one.id}`, row: null, group: "ask", agentId: one.id, name: one.name, position: one.position, unit: one.unit, fin: one.fin ? `••••${one.fin.slice(-3)}` : null, startedOn: one.hiredOn, payCents: null,
    fills: [], questions: [{ kind: "missing", hiredOn: one.hiredOn }], linked: false, namesake: false })
  return { cases, notes: { doubled, payWaiting, partial: missing.length > 5 && missing.length * 5 > working.length } }
}

/** The questions in the order they are put: what may cost the company a fine first. */
export function emasQuestionsOf(cases: readonly EmasCase[]): Array<{ case: EmasCase; question: EmasQuestion; key: string }> {
  const list = cases.flatMap((one) => one.questions.map((question) => ({ case: one, question, key: `${one.id}:${question.kind}` })))
  return list.sort((a, b) => EMAS_QUESTIONS.indexOf(a.question.kind) - EMAS_QUESTIONS.indexOf(b.question.kind))
}

/** Which of the two lists of the last screen an answer goes to: written here, done by HR in ƏMAS, or done by HR on the card. */
export function emasOutcome(kind: EmasQuestionKind, answer: EmasAnswer): "written" | "emas" | "card" {
  if (answer === "outside") return "written"
  if (answer === "us") return "emas"
  return kind === "left" || kind === "hired" ? "card" : "written"
}
/** A line of what is left to do by hand, in ƏMAS or on the card. `value` — what it should say there. */
export interface EmasTodo { where: "emas" | "card"; kind: EmasQuestionKind; agentId: string | null; name: string; value: string | number | null }
