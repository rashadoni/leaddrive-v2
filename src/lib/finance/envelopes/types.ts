/** What «Ayrılmış pul» shows (store.ts). Sums are in the currency's own units. */
import type { EnvelopeKind, EnvelopeRule } from "./plan"

export interface EnvelopeView {
  id: string
  name: string
  kind: EnvelopeKind
  currency: string
  sum: number
  goal: number | null
  /** Of the goal: already paid out of it, for this day. */
  paid: number
  /** The next day it is needed by; of a monthly one — of the month that comes, or the one after when this one is paid. */
  due: string | null
  /** The day as it was written. */
  dueOn: string | null
  repeats: boolean
  rules: EnvelopeRule[]
}

/** How much of the money of a currency is free. */
export interface FreeMoney {
  currency: string
  /** On the accounts and in the cash desk; null — no statement was uploaded and nobody counted the desk. */
  cash: number | null
  /** The oldest of the statements it is counted from. */
  on: string | null
  /** Accounts no statement speaks for. */
  unknown: number
  desk: boolean
  setAside: number
  free: number | null
}

/** How customers paid lately: what a share of every payment brings in. */
export interface Pace { perDay: number; monthly: number }

/** What moved an envelope. */
export type MoveHow =
  | { kind: "share"; who: string | null; sum: number; percent: number; number: string }
  | { kind: "month"; month: string }
  /** A person; `mine` — the reader. */
  | { kind: "hand"; by: string | null; mine: boolean }
  /** The bank had already sent it. */
  | { kind: "bank"; who: string | null; category: string | null; on: string }
  /** A payment written on «Biz ödəyirik». */
  | { kind: "paid"; who: string; what: string; href: string }
  /** The customer's payment was deleted, and its share went back. */
  | { kind: "lost" }
  /** Moved before this screen: said as it was written then. */
  | { kind: "note"; text: string | null }

export interface EnvelopeMove { id: string; envelopeId: string; on: string; amount: number; how: MoveHow }

/** The bank sent money an envelope was kept for: is it to be taken from there? */
export interface EnvelopeAsk { lineId: string; envelopeId: string; envelope: string; /** What the bank sent. */ sum: number; /** What the envelope can give of it. */ take: number; currency: string; on: string; who: string | null; category: string | null; what: string | null }

/** What the CRM itself knows of how much will be needed. */
export interface EnvelopeHints {
  /** The VAT of a month by the electronic invoices, and the day it is due. */
  tax: { sum: number; month: string; due: string } | null
  /** What salaries usually take and when. */
  salary: { sum: number; day: number; due: string } | null
}

export interface EnvelopeBoard {
  today: string
  /** The company's own currency first. */
  money: FreeMoney[]
  envelopes: EnvelopeView[]
  pace: Record<string, Pace>
  asks: EnvelopeAsk[]
  moves: EnvelopeMove[]
  closed: { id: string; name: string; kind: EnvelopeKind; on: string }[]
  hints: EnvelopeHints
}

export interface EnvelopeCard {
  today: string
  envelope: EnvelopeView
  open: boolean
  money: FreeMoney
  pace: Pace
  asks: EnvelopeAsk[]
  moves: EnvelopeMove[]
  /** Of this month: what its rules put in, and from how many payments or 1sts. */
  thisMonth: { sum: number; count: number }
  /** What was in it at the end of each of the last months, the oldest first. */
  past: { on: string; sum: number }[]
  hints: EnvelopeHints
}

export type EnvelopeRefusal =
  | "NOT_FOUND"
  | "CLOSED"
  | "NAME_REQUIRED" | "GOAL_INVALID" | "DAY_INVALID" | "SHARE_INVALID" | "MONTHLY_INVALID" | "AMOUNT_INVALID"
  /** More than is free on the accounts; more than the envelope holds. */
  | "NOT_ENOUGH_FREE" | "NOT_ENOUGH"
  /** Answered, taken back or changed by somebody meanwhile. */
  | "MOVED"
  /** Longer than ten minutes ago, or by somebody else. */
  | "UNDO_LATE"
