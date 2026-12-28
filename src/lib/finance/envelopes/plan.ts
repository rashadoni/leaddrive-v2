/**
 * «Ayrılmış pul» (owner 2026-12-28, docs/mockups/funds — «Давай, строй»): the rules of the screen. An envelope is a fund:
 * the money stays on the company's account, the CRM only remembers what it is for — so what matters is how much of the
 * money is free, and whether an envelope fills up by its day. No database and no React: the server, the live forecast of
 * a new envelope and «Biz ödəyirik» count with the same functions.
 */
import { foldText } from "@/lib/finance/bank-statement/model"
import { addDays, dayAt, isoDay } from "@/lib/finance/forecast/weeks"
import { cents } from "@/lib/finance/open-items"

export const ENVELOPE_KINDS = ["tax", "salary", "reserve", "bonus", "leave", "purchase", "loan", "other"] as const
export type EnvelopeKind = (typeof ENVELOPE_KINDS)[number]
export const isEnvelopeKind = (value: unknown): value is EnvelopeKind => (ENVELOPE_KINDS as readonly unknown[]).includes(value)

/** What an envelope takes by itself: a share of every customer payment (0.15 is 15%), or a sum on every 1st. */
export interface EnvelopeRule { id: string; share: number | null; monthly: number | null; active: boolean }

export interface EnvelopeAim {
  sum: number
  /** null — the envelope was made before the screen asked how much. */
  goal: number | null
  /** YYYY-MM-DD: the next day the money is needed; null — no day. */
  due: string | null
  rules: readonly Pick<EnvelopeRule, "share" | "monthly" | "active">[]
  /** Of the goal: what already left the envelope for what it is kept for (`standing`). It is not missing any more. */
  paid?: number
}

const DAY_MS = 86_400_000
export const daysTo = (from: string, to: string): number => Math.round((dayAt(to).getTime() - dayAt(from).getTime()) / DAY_MS)

/** An envelope for every month (taxes, salaries) is due on the same day of the month that comes: a short month takes its last day. */
export function nextDue(dueOn: string | null, repeats: boolean, today: string): string | null {
  if (!dueOn || !repeats || dueOn >= today) return dueOn
  const day = Number(dueOn.slice(8, 10))
  for (let step = 0; ; step++) {
    const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + step]
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    const on = isoDay(new Date(Date.UTC(year, month, Math.min(day, last))))
    if (on >= today) return on
  }
}

/** A payment the envelope was kept for: the day it was made and how much was paid — the envelope may have held less. */
export interface PaidOut { on: string; amount: number }
/**
 * By which day the money is needed now, and how much of it is paid already: what is bought is not saved for again.
 * - For every month: a payment is of the day it is nearest to — a tax paid two days late is of the month behind. Once more
 *   than half of the sum is paid (the sum is a guess, the bill is not), the envelope is on its way to the next month.
 * - For one day, or for a purchase: whatever was paid, whenever. A reserve, and an envelope with no day, are filled again.
 */
export function standing(plan: { kind: EnvelopeKind; goal: number | null; dueOn: string | null; repeats: boolean }, payments: readonly PaidOut[], today: string): { due: string | null; paid: number } {
  const all = (paid: readonly PaidOut[]) => cents(paid.reduce((sum, one) => sum + one.amount, 0))
  const due = nextDue(plan.dueOn, plan.repeats, today)
  if (!plan.repeats) return { due, paid: plan.kind !== "reserve" && (due || plan.kind === "purchase") ? all(payments) : 0 }
  const day = Number(plan.dueOn!.slice(8, 10))
  const [year, month] = [Number(due!.slice(0, 4)), Number(due!.slice(5, 7)) - 1]
  const before = isoDay(new Date(Date.UTC(year, month - 1, Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate()))))
  const paid = all(payments.filter((one) => Math.abs(daysTo(one.on, due!)) < Math.abs(daysTo(one.on, before))))
  return plan.goal && paid > plan.goal / 2 ? { due: nextDue(plan.dueOn, true, addDays(due!, 1)), paid: 0 } : { due, paid }
}

/** The 1sts after `from`, up to and with `to`. */
function firsts(from: string, to: string): number {
  const months = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7))
  return Math.max(0, months(to) - months(from))
}

/** What the rules put in between two days, when customers go on paying as they did: `perDay` — how much a day comes. */
export function addedBy(rules: EnvelopeAim["rules"], perDay: number, from: string, to: string): number {
  if (to <= from) return 0
  return rules.filter((rule) => rule.active).reduce((sum, rule) => sum + (rule.share ? perDay * rule.share * daysTo(from, to) : 0) + (rule.monthly ? rule.monthly * firsts(from, to) : 0), 0)
}

/** Further than this nobody plans, and a forecast says nothing. */
const HORIZON_DAYS = 5 * 366
/** The day the envelope is full; null — not in five years, or it takes nothing by itself. */
export function fullOn(aim: EnvelopeAim, perDay: number, today: string): string | null {
  const need = (aim.goal ?? 0) - (aim.paid ?? 0) - aim.sum
  if (need <= 0) return today
  if (addedBy(aim.rules, perDay, today, addDays(today, HORIZON_DAYS)) < need) return null
  let [low, high] = [1, HORIZON_DAYS]
  while (low < high) {
    const middle = (low + high) >> 1
    if (addedBy(aim.rules, perDay, today, addDays(today, middle)) >= need - 0.005) high = middle; else low = middle + 1
  }
  return addDays(today, low)
}

export interface EnvelopeState {
  /**
   * - `full` — the money is there; `intime` — it will be there by the day; `short` — it will not;
   * - `paid` — it was bought: nothing is left in the envelope, and nothing is missing;
   * - `someday` — no day, and full on `on`; `never` — takes too little by itself, or nothing;
   * - `past` — the day has gone by; `aimless` — nobody said how much is needed.
   */
  id: "full" | "intime" | "short" | "someday" | "never" | "past" | "aimless" | "paid"
  tone: "good" | "wait" | "off"
  on: string | null
  /** To the goal, from today. */
  missing: number
  /** Of `short` and `past`: what will not be there on the day. */
  lack: number
}

/** Bought: nothing is missing and nothing is left inside. */
export const isPaid = (aim: Pick<EnvelopeAim, "sum" | "goal" | "paid">): boolean => !!aim.goal && !!aim.paid && aim.sum < 0.01 && aim.paid > aim.goal - 0.01

export function stateOf(aim: EnvelopeAim, perDay: number, today: string): EnvelopeState {
  if (!aim.goal) return { id: "aimless", tone: "off", on: null, missing: 0, lack: 0 }
  const missing = cents(Math.max(0, aim.goal - (aim.paid ?? 0) - aim.sum))
  if (isPaid(aim)) return { id: "paid", tone: "good", on: today, missing, lack: 0 }
  if (missing === 0) return { id: "full", tone: "good", on: today, missing, lack: 0 }
  const on = fullOn(aim, perDay, today)
  if (!aim.due) return { id: on ? "someday" : "never", tone: "off", on, missing, lack: 0 }
  if (aim.due < today) return { id: "past", tone: "wait", on, missing, lack: missing }
  if (on && on <= aim.due) return { id: "intime", tone: "good", on, missing, lack: 0 }
  return { id: "short", tone: "wait", on, missing, lack: cents(missing - addedBy(aim.rules, perDay, today, aim.due)) }
}

/** The envelope that needs a hand first: the one short by the nearest day. */
export function neediest<T extends EnvelopeAim>(envelopes: readonly T[], perDay: (envelope: T) => number, today: string): { envelope: T; lack: number } | null {
  const short = envelopes.map((envelope) => ({ envelope, state: stateOf(envelope, perDay(envelope), today) })).filter(({ state }) => (state.id === "short" || state.id === "past") && state.lack >= 0.01)
  short.sort((a, b) => a.envelope.due!.localeCompare(b.envelope.due!))
  return short[0] ? { envelope: short[0].envelope, lack: short[0].state.lack } : null
}

export interface ForecastPoint { on: string; sum: number }
/** The columns under a new envelope: the end of each month up to its day (a year when it has none), six at most, the last one always. */
export function forecastPoints(aim: Omit<EnvelopeAim, "goal">, perDay: number, today: string): ForecastPoint[] {
  const end = aim.due && aim.due > today ? aim.due : addDays(today, 365)
  const days: string[] = []
  for (let step = 0; ; step++) {
    const last = isoDay(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) + step, 0)))
    if (last >= end) { days.push(end); break }
    if (last > today) days.push(last)
  }
  const every = Math.ceil(days.length / 6)
  return days.filter((_, index) => (days.length - 1 - index) % every === 0).map((on) => ({ on, sum: cents(aim.sum + addedBy(aim.rules, perDay, today, on)) }))
}

/** The share, in whole per cent, that would fill it in time; null — more than `max`, or nobody pays yet. */
export function shareToReach(need: number, perDay: number, today: string, due: string, max = 100): number | null {
  const comes = perDay * daysTo(today, due)
  if (!(need > 0) || !(comes > 0)) return null
  const percent = Math.ceil((need / comes) * 100 - 1e-9)
  return percent <= max ? percent : null
}
/** The sum of every 1st that would; null — no 1st is left before the day. */
export function monthlyToReach(need: number, today: string, due: string): number | null {
  const times = firsts(today, due)
  return need > 0 && times > 0 ? Math.ceil(need / times / 10 - 1e-9) * 10 : null
}

// ─── Which envelope a payment is of ──────────────────────────────────────────

/** Folded as the bank's words are: without case and without the marks of Azerbaijani letters. */
const WORDS: Partial<Record<EnvelopeKind, RegExp>> = {
  tax: /(^|[^\p{L}])(vergi|налог|tax(es|ation)?(?!\p{L})|dsmf)|^(edv|ндс|vat)(?!\p{L})/u,
  salary: /(^|[^\p{L}])(maas|emek ?haqq|зарплат|заработн|salar|payroll|wages)/u,
  bonus: /(^|[^\p{L}])(mukafat|преми|bonus)/u,
  leave: /(^|[^\p{L}])(mezuniyyet|отпуск|vacation|annual leave)/u,
  loan: /(^|[^\p{L}])(kredit|кредит|loan(?!\p{L}))/u,
}
/** An envelope named before it had a kind: «Tax Reserve», «Maaş fondu». */
export function kindOfName(name: string): EnvelopeKind {
  const text = foldText(name)
  if (/ehtiyat|резерв|reserve|emergency|fors/u.test(text) && !WORDS.tax!.test(text)) return "reserve"
  return (Object.keys(WORDS) as EnvelopeKind[]).find((kind) => WORDS[kind]!.test(text)) ?? "other"
}

export interface EnvelopeOf { id: string; name: string; kind: EnvelopeKind; currency: string; sum: number; due: string | null }
/** What is known of a payment: to whom, what for, and the bank's own word for it (`tax`, `salary`). */
export interface PaymentWords { who?: string | null; what?: string | null; category?: string | null; currency: string }

/**
 * The envelope the payment is taken from: by the bank's word, by what the payment is called, or by the envelope's own name.
 * An empty envelope gives nothing. Null — nothing says so, and nobody is asked.
 */
export function envelopeFor<T extends EnvelopeOf>(payment: PaymentWords, envelopes: readonly T[]): T | null {
  const text = foldText([payment.what, payment.who, payment.category].filter(Boolean).join(" "))
  const has = (word: string) => new RegExp(`(^|[^\\p{L}\\d])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(text)
  const named = (name: string) => { const words = foldText(name).split(/[^\p{L}\d]+/u).filter((word) => word.length >= 4); return words.length > 0 && words.every(has) }
  const open = envelopes.filter((one) => one.currency === payment.currency && one.sum > 0)
  const said = (Object.keys(WORDS) as EnvelopeKind[]).filter((kind) => kind === payment.category || WORDS[kind]!.test(text))
  // «Maaş mükafatı»: the narrower word wins over the bank's «salary».
  const kind = said.find((one) => one === "bonus" || one === "leave") ?? said[0]
  // An envelope called by its kind («Maaş») is found by the kind: its name says nothing more.
  const fits = open.filter((one) => !WORDS[one.kind]?.test(foldText(one.name)) && named(one.name))
  const pick = fits.length > 0 ? fits : open.filter((one) => one.kind === kind)
  return [...pick].sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.sum - a.sum)[0] ?? null
}

// ─── The colours ─────────────────────────────────────────────────────────────

const PAINT: Record<EnvelopeKind, string> = { tax: "#ff9b4a", salary: "#ffd166", reserve: "#7fd6a4", bonus: "#f0786a", leave: "#c9d36f", purchase: "#e3c9a8", loan: "#d98f6c", other: "#c6b8ab" }
/** A colour an envelope: its kind's own, and while there are free ones no two alike. */
export function paint(envelopes: readonly { id: string; kind: EnvelopeKind }[]): Map<string, string> {
  const free = new Set(Object.values(PAINT))
  const colours = new Map<string, string>()
  const give = (id: string, colour: string) => { colours.set(id, colour); free.delete(colour) }
  for (const one of envelopes) if (free.has(PAINT[one.kind])) give(one.id, PAINT[one.kind])
  for (const one of envelopes) if (!colours.has(one.id)) give(one.id, [...free][0] ?? PAINT[one.kind])
  return colours
}
