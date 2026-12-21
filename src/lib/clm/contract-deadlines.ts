/**
 * «Сроки и обязательства» of a contract (owner 2026-12-02, mock «Договор после подписи», «Давай»).
 *
 * A deadline (a `ContractMilestone` row) says who does what by when, who of our people watches it and
 * how early to remind them. Besides a plain day, a real contract has two other kinds:
 *   - every month («акт и e-qaimə до 5-го»): «Готово» moves the day by a month, the row stays open;
 *   - after an event («счёт на 30 % — когда закончена интеграция», «ответ на претензию — 10 рабочих
 *     дней»): no day until somebody says the event happened; then the day is that day plus the days.
 * An obligation of the other side (`party = counterparty`) is watched by our person the same way.
 *
 * The rules live here so the card, the deadlines page, the routes and the reminder job agree.
 */

export const DEFAULT_REMIND_DAYS = 7
export const MAX_REMIND_DAYS = 90
const DAY_MS = 86_400_000

export type DeadlineParty = "ours" | "counterparty"

export interface DeadlineRow {
  status: string
  dueAt: Date | string | null
  repeat: string | null
  eventText: string | null
  eventAt: Date | string | null
  afterEventDays: number | null
  afterEventWorkingDays: boolean
  remindDaysBefore: number | null
}

const asDate = (value: Date | string | null): Date | null => (value === null ? null : new Date(value))

/** The day (00:00 UTC) a moment falls on. */
export function startOfDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
}

export function isOpen(row: Pick<DeadlineRow, "status">): boolean {
  return row.status === "pending" || row.status === "in_progress"
}

/** Still waiting for its event: there is no day yet. */
export function isWaitingForEvent(row: Pick<DeadlineRow, "dueAt" | "eventText" | "eventAt">): boolean {
  return row.dueAt === null && row.eventText !== null && row.eventAt === null
}

/** `days` days after `from`; working days skip Saturday and Sunday. */
export function addDays(from: Date, days: number, working: boolean): Date {
  const start = startOfDay(from)
  if (!working) return new Date(start.getTime() + days * DAY_MS)
  let at = start
  let left = days
  while (left > 0) {
    at = new Date(at.getTime() + DAY_MS)
    const weekday = at.getUTCDay()
    if (weekday !== 0 && weekday !== 6) left--
  }
  return at
}

const lastDayOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()

/**
 * The same day next month; a day the month does not have becomes its last day. `day` is the day of the month
 * the deadline is due on when the current date was already cut short (the 31st, standing on 28 February).
 */
export function nextMonthly(due: Date, day: number = due.getUTCDate()): Date {
  const year = due.getUTCFullYear()
  const month = due.getUTCMonth() + 1
  return new Date(Date.UTC(year, month, Math.min(day, lastDayOfMonth(year, month)), due.getUTCHours(), due.getUTCMinutes()))
}

/**
 * The day of the month a monthly deadline is due on. One set on the 31st is due on 28 February — and counted
 * from that date it would stay on the 28th for good. So «Готово» keeps the day it was set on (`kept`, the row's
 * `metadata.monthlyDay`), believed only while the current date is that day or its month's last one: a date a
 * person has since moved by hand is the new day.
 */
export function monthlyDay(due: Date, kept: unknown): number {
  const day = due.getUTCDate()
  if (typeof kept !== "number" || !Number.isInteger(kept) || kept > 31) return day
  return day === Math.min(kept, lastDayOfMonth(due.getUTCFullYear(), due.getUTCMonth())) ? kept : day
}

export type DeadlineState = "done" | "cancelled" | "waiting" | "overdue" | "soon" | "later"

/** Where a deadline stands today: overdue is a day that has passed; soon — inside its reminder window. */
export function deadlineState(row: DeadlineRow, now: Date): DeadlineState {
  if (row.status === "completed") return "done"
  if (row.status === "cancelled") return "cancelled"
  const due = asDate(row.dueAt)
  if (!due) return "waiting"
  const today = startOfDay(now).getTime()
  const day = startOfDay(due).getTime()
  if (day < today) return "overdue"
  const remind = row.remindDaysBefore ?? DEFAULT_REMIND_DAYS
  return day - today <= remind * DAY_MS ? "soon" : "later"
}

/** Whole days from today to the deadline's day (negative — that many days late); null without a day. */
export function daysLeft(row: Pick<DeadlineRow, "dueAt">, now: Date): number | null {
  const due = asDate(row.dueAt)
  if (!due) return null
  return Math.round((startOfDay(due).getTime() - startOfDay(now).getTime()) / DAY_MS)
}

/** Is it time to remind about this open deadline? Its day is within its window, or has passed. */
export function dueForReminder(row: DeadlineRow, now: Date): boolean {
  if (!isOpen(row)) return false
  const state = deadlineState(row, now)
  return state === "overdue" || state === "soon"
}

/**
 * What «Готово» writes. A monthly deadline moves to its next day — past today, so a deadline
 * forgotten for months comes back once, not once per missed month — and stays open; any other closes.
 * `keptDay` is the day of the month kept by the last «Готово» (see `monthlyDay`); the answer carries it on.
 */
export function doneChange(row: DeadlineRow, now: Date, keptDay?: unknown):
  | { kind: "next"; dueAt: Date; monthlyDay: number }
  | { kind: "close"; completedAt: Date } {
  const due = asDate(row.dueAt)
  if (row.repeat === "monthly" && due) {
    const day = monthlyDay(due, keptDay)
    let next = nextMonthly(due, day)
    const today = startOfDay(now).getTime()
    while (startOfDay(next).getTime() <= today) next = nextMonthly(next, day)
    return { kind: "next", dueAt: next, monthlyDay: day }
  }
  return { kind: "close", completedAt: now }
}

/** What «Наступило» writes: the event happened now, the day is counted from today. */
export function eventChange(row: DeadlineRow, now: Date): { eventAt: Date; dueAt: Date } {
  return { eventAt: now, dueAt: addDays(now, row.afterEventDays ?? 0, row.afterEventWorkingDays) }
}

export type DeadlineGroup = "overdue" | "week" | "month" | "later" | "waiting"

/** The deadlines page's groups: overdue, the next seven days, the rest of this month, later, waiting for an event. */
export function deadlineGroup(row: DeadlineRow, now: Date): DeadlineGroup | null {
  if (!isOpen(row)) return null
  const due = asDate(row.dueAt)
  if (!due) return "waiting"
  const left = daysLeft(row, now)!
  if (left < 0) return "overdue"
  if (left <= 7) return "week"
  const sameMonth = due.getUTCFullYear() === now.getUTCFullYear() && due.getUTCMonth() === now.getUTCMonth()
  return sameMonth ? "month" : "later"
}

export interface UrgentDeadline<T> {
  row: T
  state: "overdue" | "soon"
  /** Whole days to the day; negative — that many days late. */
  days: number
}

/**
 * The one deadline a contract's card names in «Что сделать сейчас»: the longest overdue, else the nearest
 * inside its reminder window. Null when nothing is overdue or near — then the card offers its usual step.
 */
export function urgentDeadline<T extends DeadlineRow>(rows: readonly T[], now: Date): UrgentDeadline<T> | null {
  let best: UrgentDeadline<T> | null = null
  for (const row of rows) {
    if (!isOpen(row)) continue
    const state = deadlineState(row, now)
    if (state !== "overdue" && state !== "soon") continue
    const days = daysLeft(row, now)!
    // overdue before soon; among either, the earliest day
    if (!best || (state === "overdue" && best.state === "soon") || (state === best.state && days < best.days)) best = { row, state, days }
  }
  return best
}

/** Open deadlines first by their day (waiting ones last), then the closed ones, the latest closed first. */
export function sortDeadlines<T extends DeadlineRow & { completedAt?: Date | string | null }>(rows: readonly T[]): T[] {
  const rank = (row: T) => (isOpen(row) ? (row.dueAt === null ? 1 : 0) : 2)
  return [...rows].sort((a, b) => {
    const byRank = rank(a) - rank(b)
    if (byRank !== 0) return byRank
    if (rank(a) === 0) return new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime()
    if (rank(a) === 2) return new Date(b.completedAt ?? 0).getTime() - new Date(a.completedAt ?? 0).getTime()
    return 0
  })
}

export interface DeadlineInput {
  label: string
  party: DeadlineParty
  when: "date" | "monthly" | "event"
  dueAt: string | null
  eventText: string | null
  afterEventDays: number | null
  afterEventWorkingDays: boolean
  remindDaysBefore: number | null
  clauseRef: string | null
}

/** Why a deadline as entered cannot be saved; null when it can. */
export function deadlineInputProblem(input: Pick<DeadlineInput, "label" | "when" | "dueAt" | "eventText" | "remindDaysBefore" | "afterEventDays">):
  | "label" | "date" | "event" | "remind" | "days" | null {
  if (!input.label.trim()) return "label"
  if ((input.when === "date" || input.when === "monthly") && !input.dueAt) return "date"
  if (input.when === "event" && !input.eventText?.trim()) return "event"
  if (input.remindDaysBefore !== null && (input.remindDaysBefore < 0 || input.remindDaysBefore > MAX_REMIND_DAYS)) return "remind"
  if (input.afterEventDays !== null && (input.afterEventDays < 0 || input.afterEventDays > 365)) return "days"
  return null
}

/** The columns a deadline entered as `input` writes. */
export function deadlineColumns(input: DeadlineInput) {
  const event = input.when === "event"
  return {
    label: input.label.trim(),
    party: input.party,
    repeat: input.when === "monthly" ? "monthly" : null,
    dueAt: event ? null : input.dueAt ? new Date(input.dueAt) : null,
    eventText: event ? input.eventText!.trim() : null,
    eventAt: null,
    afterEventDays: event ? input.afterEventDays ?? 0 : null,
    afterEventWorkingDays: event ? input.afterEventWorkingDays : false,
    remindDaysBefore: input.remindDaysBefore,
    clauseRef: input.clauseRef?.trim() || null,
  }
}

/** An obligation the contract AI found in the text, as the add form gets it. */
export interface FoundObligation {
  label: string
  party: string
  dueDateText: string
  condition: string
}

/**
 * The add form filled from a found obligation: what to do, the clause number if the text names one,
 * and «N (working) days» read from its deadline text. Whose it is and the day stay the person's call:
 * the AI's «party» names the contract's roles («Supplier»), not us.
 */
export function draftFromObligation(found: FoundObligation): Pick<DeadlineInput, "label" | "when" | "eventText" | "afterEventDays" | "afterEventWorkingDays" | "clauseRef"> {
  const text = `${found.dueDateText} ${found.condition}`
  const days = /(\d{1,3})\s*(?:\([^)]*\)\s*)?(iş\s+gün|рабоч\w*\s+дн|business\s+day|working\s+day|gün|дн|day)/i.exec(text)
  const clause = /(?:^|[\s(])(\d{1,2}(?:\.\d{1,2}){1,3})\.?(?=[\s,)]|$)/.exec(`${found.label} ${found.condition} ${found.dueDateText}`)
  const condition = found.condition.trim()
  return {
    label: found.label.trim(),
    when: days || condition ? "event" : "date",
    eventText: condition || (days ? found.dueDateText.trim() : null),
    afterEventDays: days ? Number(days[1]) : null,
    afterEventWorkingDays: days ? /iş\s+gün|рабоч|business|working/i.test(days[2]) : false,
    clauseRef: clause ? clause[1] : null,
  }
}

/** A found obligation already among the deadlines — the card does not offer it again. */
export function alreadyAdded(found: FoundObligation, labels: readonly string[]): boolean {
  const key = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, " ").trim()
  const wanted = key(found.label)
  return labels.some((label) => key(label) === wanted)
}
