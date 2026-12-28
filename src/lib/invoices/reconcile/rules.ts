/**
 * «Üzləşmə» (owner 2026-12-28, docs/mockups/customer-reconciliation — «Давай, строй»): what was invoiced to a customer and
 * paid by them in a period, what is left, and whether the customer sees the same. The rules are here and nowhere else — the
 * list, the card, the letter, the file and the customer's own page count by them. Pure.
 *
 * A balance is what the customer owes: below zero, the company owes the customer.
 */

const KINDS = ["invoice", "payment", "advance"] as const
export type MoveKind = (typeof KINDS)[number]
/** One line of the act. `number` — the invoice, also of its payment; an advance has none. The amount is never negative. */
export interface Move { id: string; day: string; kind: MoveKind; number: string | null; amount: number }
export interface Statement { from: string; to: string; opening: number; closing: number; charged: number; paid: number; lines: Move[] }

const cents = (value: number) => Math.round(value * 100) / 100
export const signed = (move: Pick<Move, "kind" | "amount">): number => (move.kind === "invoice" ? move.amount : -move.amount)
const same = (a: number, b: number) => Math.abs(a - b) < 0.005

/** What the customer owes at the end of a day. */
export const balanceOn = (moves: readonly Move[], day: string): number => cents(moves.reduce((sum, move) => (move.day <= day ? sum + signed(move) : sum), 0))

/** The act of a period: the balance it begins with, every line of it, the balance it ends with. */
export function statementOf(moves: readonly Move[], from: string, to: string): Statement {
  const lines = moves.filter((move) => move.day >= from && move.day <= to)
    // Of one day the invoice stands first, then its payment, then what was paid over it.
    .sort((a, b) => a.day.localeCompare(b.day) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || (a.number ?? "").localeCompare(b.number ?? "") || a.id.localeCompare(b.id))
  const opening = cents(moves.reduce((sum, move) => (move.day < from ? sum + signed(move) : sum), 0))
  const charged = cents(lines.reduce((sum, move) => (move.kind === "invoice" ? sum + move.amount : sum), 0))
  const paid = cents(lines.reduce((sum, move) => (move.kind === "invoice" ? sum : sum + move.amount), 0))
  return { from, to, opening, closing: cents(opening + charged - paid), charged, paid, lines }
}

/** The balance after each line, as the card draws it beside the line. */
export function running(statement: Statement): number[] {
  let now = statement.opening
  return statement.lines.map((move) => (now = cents(now + signed(move))))
}

/** What was owed at the end of each month of the year; null — the month has not begun. The month that runs is as of `to`. */
export function monthEnds(moves: readonly Move[], to: string): (number | null)[] {
  const year = to.slice(0, 4), month = Number(to.slice(5, 7))
  return Array.from({ length: 12 }, (_, index) => (index + 1 > month ? null : balanceOn(moves, index + 1 === month ? to : `${year}-${String(index + 1).padStart(2, "0")}-31`)))
}

// ─── Periods ─────────────────────────────────────────────────────────────────

export interface Period { id: string; year: number; quarter: number | null; from: string; to: string }
/** How far back an act may be asked for. */
const YEARS_BACK = 5
const two = (value: number) => String(value).padStart(2, "0")
const LAST = ["03-31", "06-30", "09-30", "12-31"]

/** «2026» or «2026-4»; one that runs ends today: an act says nothing of days that have not come. Null — there is no such period yet. */
export function periodOf(id: string, today: string): Period | null {
  const [, y, q] = /^(\d{4})(?:-([1-4]))?$/.exec(id) ?? []
  if (!y) return null
  const year = Number(y), quarter = q ? Number(q) : null
  const from = quarter ? `${y}-${two(quarter * 3 - 2)}-01` : `${y}-01-01`
  const end = `${y}-${LAST[(quarter ?? 4) - 1]}`
  if (from > today || year < Number(today.slice(0, 4)) - YEARS_BACK) return null
  return { id, year, quarter, from, to: end < today ? end : today }
}

/** The four a person asks for: this year and the last one, this quarter and the last one. */
export function periodsOf(today: string): Period[] {
  const year = Number(today.slice(0, 4)), quarter = Math.ceil(Number(today.slice(5, 7)) / 3)
  const before = quarter === 1 ? `${year - 1}-4` : `${year}-${quarter - 1}`
  return [`${year}`, `${year}-${quarter}`, before, `${year - 1}`].map((id) => periodOf(id, today)!)
}
/** In the first months of a year everybody reconciles the year that has ended. */
export const firstPeriod = (today: string): Period => (Number(today.slice(5, 7)) <= 3 ? periodOf(String(Number(today.slice(0, 4)) - 1), today)! : periodOf(today.slice(0, 4), today)!)

// ─── The act and the answer ──────────────────────────────────────────────────

export const ACT_STATES = ["differs", "waiting", "none", "agreed"] as const
export type ActState = (typeof ACT_STATES)[number]
export interface ActFacts { state: string; closing: number; theirs: number | null }
export interface ActStanding {
  state: ActState
  /** The customer named another balance, and ours has become the same since. */
  settled: boolean
  /** What was sent is not what the program says of that very day any more. */
  stale: boolean
  difference: number
}

/** Its letter is leaving this moment, or the mail did not take it: the customer has nothing yet. */
export const notGone = (state: string): boolean => state === "made" || state === "failed"

/** The period is over and more was invoiced or paid in it than the act tells of: it was sent before the end, and another is due. */
export const outgrown = (actTo: string, statement: Pick<Statement, "to" | "lines">, today: string): boolean => statement.to < today && statement.lines.some((move) => move.day > actTo)

/** How things stand: `now` — the balance of the act's last day as the program knows it today; `old` — the act is outgrown. */
export function standingOf(act: ActFacts | null, now: number, old = false): ActStanding {
  const stands = standsBy(act, now)
  return old && stands.state !== "differs" ? { state: "none", settled: false, stale: false, difference: 0 } : stands
}
function standsBy(act: ActFacts | null, now: number): ActStanding {
  if (!act || notGone(act.state)) return { state: "none", settled: false, stale: false, difference: 0 }
  const stale = !same(act.closing, now)
  if (act.state === "agreed") return { state: "agreed", settled: false, stale, difference: 0 }
  if (act.state === "differs" && act.theirs !== null) {
    const settled = same(act.theirs, now)
    return { state: settled ? "agreed" : "differs", settled, stale, difference: settled ? 0 : cents(Math.abs(now - act.theirs)) }
  }
  return { state: "waiting", settled: false, stale, difference: 0 }
}

/** A customer is reminded once a day at most: twenty hours, so that «tomorrow morning» counts. */
export const REMIND_AFTER_HOURS = 20
/** Whether the customer may be written to about it now. */
export function mayRemind(act: { state: string; email: string | null; sentAt: Date | string | null; remindedAt: Date | string | null }, now: Date): boolean {
  const last = act.remindedAt ?? act.sentAt
  return act.state === "sent" && !!act.email && !!last && now.getTime() - new Date(last).getTime() >= REMIND_AFTER_HOURS * 3_600_000
}

export const ANSWER_KINDS = ["payment", "invoice", "balance"] as const
export type AnswerKind = (typeof ANSWER_KINDS)[number]
export const NAME_MAX = 120
export const REPLY_MAX = 1000
const SUM_MAX = 1e11
export type ActAnswerProblem = "KIND" | "NAME" | "SUM" | "INVOICE" | "SAME"
export type ActAnswer = { kind: "yes"; name: string } | { kind: AnswerKind; name: string; amount: number; invoice: string | null; theirs: number }

/** What the customer sent from the page, read against the act they saw. */
export function readActAnswer(asked: { kind?: unknown; name?: unknown; amount?: unknown; invoice?: unknown }, act: { closing: number; lines: readonly Move[] }): ActAnswer | ActAnswerProblem {
  const name = typeof asked.name === "string" ? asked.name.replace(/\s+/g, " ").trim() : ""
  const kind = asked.kind
  if (kind !== "yes" && !(ANSWER_KINDS as readonly unknown[]).includes(kind)) return "KIND"
  if (kind === "invoice") {
    const line = act.lines.find((move) => move.kind === "invoice" && move.id === asked.invoice)
    if (!line) return "INVOICE"
    if (name.length < 2 || name.length > NAME_MAX) return "NAME"
    return { kind, name, amount: line.amount, invoice: line.number, theirs: cents(act.closing - line.amount) }
  }
  if (kind !== "yes") {
    const amount = typeof asked.amount === "number" ? cents(asked.amount) : Number.NaN
    if (!Number.isFinite(amount) || amount < 0 || amount > SUM_MAX || (kind === "payment" && amount === 0)) return "SUM"
    // Where the company owes the customer, «our balance» is what is owed to them.
    const theirs = kind === "payment" ? cents(act.closing - amount) : act.closing < 0 ? -amount : amount
    if (same(theirs, act.closing)) return "SAME"
    if (name.length < 2 || name.length > NAME_MAX) return "NAME"
    return { kind: kind as AnswerKind, name, amount, invoice: null, theirs }
  }
  return name.length < 2 || name.length > NAME_MAX ? "NAME" : { kind, name }
}

/** The customer in an address of the CRM: a name of any letters becomes one of plain letters. */
export function keyInAddress(key: string): string {
  if (!key.startsWith("n:")) return key.replace(":", "-")
  const bytes = new TextEncoder().encode(key.slice(2))
  return `n-${btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`
}
export function keyFromAddress(value: string): string | null {
  const [, kind, rest] = /^([cpn])-([\w-]{1,600})$/.exec(value) ?? []
  if (!kind) return null
  if (kind !== "n") return `${kind}:${rest}`
  try {
    const bytes = Uint8Array.from(atob(rest.replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0))
    return `n:${new TextDecoder("utf-8", { fatal: true }).decode(bytes)}`
  } catch { return null }
}
