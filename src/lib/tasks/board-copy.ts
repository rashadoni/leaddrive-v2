/**
 * «Создать копию» of a folder or a board — the same boards, empty (owner,
 * 2026-12-03, for every tenant: «так как это SaaS, надо продумать универсальное
 * решение»; Zeytun asked for «Cust-Serv / 2027» made from «Cust-Serv / 2026»).
 *
 * Nothing here knows a tenant's naming. A copy suggests a find → replace over
 * every name and task-key prefix of the copied boards: a calendar year found in
 * the names becomes the next one (2026 → 2027, and the short 26 → 27 when the
 * names or keys use it), and the person may type any pair of their own —
 * «Q1 → Q2», «Sprint 5 → Sprint 6», a client's name. Every resulting name and
 * key stays editable on the screen; the server checks the keys again.
 *
 * Pure: shared by the copy window and the copy route.
 */
import { isValidDivisionKey } from "@/lib/tasks/task-key"

export interface Replacement { from: string; to: string }
export interface CopySourceBoard { id: string; name: string; key: string }
export interface CopyPlanRow { sourceId: string; name: string; key: string }

export const BOARD_NAME_MAX = 120
export const BOARD_KEY_MAX = 16

const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9"
const isLetter = (c: string | undefined) => c !== undefined && /\p{L}/u.test(c)

/**
 * `from` stands at `i` as a word of its own: a number is not part of a longer
 * number («26» is not inside «2026» or «126»), a word not part of a longer
 * word. «1.» and «12.» before a month name are other numbers, never a year.
 */
function standsAlone(text: string, i: number, from: string): boolean {
  if (!text.startsWith(from, i)) return false
  const before = text[i - 1]
  const after = text[i + from.length]
  const first = from[0]
  const last = from[from.length - 1]
  if ((isDigit(first) && isDigit(before)) || (isLetter(first) && isLetter(before))) return false
  if ((isDigit(last) && isDigit(after)) || (isLetter(last) && isLetter(after))) return false
  return true
}

const usable = (replacements: readonly Replacement[]) =>
  replacements.filter((r) => r.from.length > 0 && r.from !== r.to).sort((a, b) => b.from.length - a.from.length)

/** Every pair applied at once (2026 → 2027 never then meets a 2027 → 2028). */
export function replaceInName(name: string, replacements: readonly Replacement[]): string {
  const pairs = usable(replacements)
  if (pairs.length === 0) return name
  let out = ""
  let i = 0
  while (i < name.length) {
    const hit = pairs.find((pair) => standsAlone(name, i, pair.from))
    if (hit) {
      out += hit.to
      i += hit.from.length
    } else {
      out += name[i]
      i += 1
    }
  }
  return out
}

export const keyCharacters = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "")

/**
 * A key has no spaces, so «26» in MX2601 is glued to the month. The pair goes
 * where it does not follow a digit (MX2601 → MX2701, CUSTSERV26 → CUSTSERV27);
 * failing that, at the last place it occurs (MX0126 → MX0127). Once per pair.
 */
export function replaceInKey(key: string, replacements: readonly Replacement[]): string {
  const original = key.toUpperCase()
  const picked: Array<{ start: number; end: number; to: string }> = []
  const overlaps = (start: number, end: number) => picked.some((p) => start < p.end && p.start < end)
  for (const pair of usable(replacements)) {
    const from = keyCharacters(pair.from)
    if (!from) continue
    const places: number[] = []
    for (let i = original.indexOf(from); i !== -1; i = original.indexOf(from, i + 1)) {
      if (!overlaps(i, i + from.length)) places.push(i)
    }
    if (places.length === 0) continue
    const at = places.find((i) => !isDigit(original[i - 1])) ?? places[places.length - 1]
    picked.push({ start: at, end: at + from.length, to: keyCharacters(pair.to) })
  }
  picked.sort((a, b) => a.start - b.start)
  let out = ""
  let cursor = 0
  for (const p of picked) {
    out += original.slice(cursor, p.start) + p.to
    cursor = p.end
  }
  return out + original.slice(cursor)
}

const YEAR = /(?<!\d)((?:19|20)\d{2})(?!\d)/u

function hasToken(text: string, token: string): boolean {
  for (let i = text.indexOf(token); i !== -1; i = text.indexOf(token, i + 1)) {
    if (standsAlone(text, i, token)) return true
  }
  return false
}

/**
 * The pairs the window starts with: the first calendar year in the names
 * becomes the next one. The short year is added only when the names say it
 * as a word or the keys carry it; a following year already named (2026–2027)
 * moves on too, so a span stays a span.
 */
export function suggestReplacements(boards: readonly CopySourceBoard[]): Replacement[] {
  const names = boards.map((board) => board.name)
  const found = names.map((name) => YEAR.exec(name)?.[1]).find(Boolean)
  if (!found) return []
  const year = Number(found)
  const pairs: Replacement[] = [{ from: String(year), to: String(year + 1) }]
  const span = names.some((name) => hasToken(name, String(year + 1)))
  if (span) pairs.push({ from: String(year + 1), to: String(year + 2) })
  const short = (y: number) => String(y % 100).padStart(2, "0")
  const usesShort = (y: number) =>
    names.some((name) => hasToken(name, short(y))) || boards.some((board) => board.key.toUpperCase().includes(short(y)))
  if (usesShort(year)) {
    pairs.push({ from: short(year), to: short(year + 1) })
    if (span && usesShort(year + 1)) pairs.push({ from: short(year + 1), to: short(year + 2) })
  }
  return pairs
}

/**
 * The first free key from `base`: itself, else its trailing number counted
 * up (SALES9 → SALES10), else a number added (SALES → SALES2). Never longer
 * than a key may be.
 */
export function freeKey(base: string, isTaken: (key: string) => boolean): string {
  const clean = keyCharacters(base).slice(0, BOARD_KEY_MAX) || "BOARD"
  if (!isTaken(clean)) return clean
  const numbered = /^(.*?)(\d+)$/u.exec(clean)
  const head = numbered ? numbered[1] : clean
  const width = numbered ? numbered[2].length : 1
  const start = numbered ? Number(numbered[2]) + 1 : 2
  for (let n = start; n < start + 100_000; n += 1) {
    const tail = String(n).padStart(width, "0")
    const candidate = head.slice(0, BOARD_KEY_MAX - tail.length) + tail
    if (!isTaken(candidate)) return candidate
  }
  return clean
}

/** Names and keys for the copy of `boards`, keys free among the org's and each other. */
export function planCopy(
  boards: readonly CopySourceBoard[],
  replacements: readonly Replacement[],
  takenKeys: Iterable<string>,
): CopyPlanRow[] {
  const taken = new Set([...takenKeys].map((key) => key.toUpperCase()))
  const used = new Set<string>()
  return boards.map((board) => {
    const name = replaceInName(board.name, replacements).slice(0, BOARD_NAME_MAX)
    const key = freeKey(replaceInKey(board.key, replacements), (candidate) => taken.has(candidate) || used.has(candidate))
    used.add(key)
    return { sourceId: board.id, name, key }
  })
}

export type CopyRowProblem = "nameEmpty" | "keyInvalid" | "keyTaken" | "keyRepeated"

/** What stops a row from being created, for the window to say before the server does. */
export function copyRowProblems(rows: readonly CopyPlanRow[], takenKeys: Iterable<string>): Array<CopyRowProblem | null> {
  const taken = new Set([...takenKeys].map((key) => key.toUpperCase()))
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.key.toUpperCase(), (counts.get(row.key.toUpperCase()) ?? 0) + 1)
  return rows.map((row) => {
    if (row.name.trim().length === 0) return "nameEmpty"
    const key = row.key.toUpperCase()
    if (!isValidDivisionKey(key)) return "keyInvalid"
    if (taken.has(key)) return "keyTaken"
    if ((counts.get(key) ?? 0) > 1) return "keyRepeated"
    return null
  })
}
