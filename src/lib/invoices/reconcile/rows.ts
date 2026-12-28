/** A row of «Üzləşmə»: one customer, what they owe at the end of the period and how their act stands. Pure (rules: rules.ts). */
import { ACT_STATES, balanceOn, notGone, outgrown, standingOf, type ActStanding, type AnswerKind, type Move, type Statement } from "@/lib/invoices/reconcile/rules"

export interface ActSeen {
  id: string; sentAt: string | null; email: string | null; openedAt: string | null; remindedAt: string | null
  answeredAt: string | null; answeredBy: string | null
  /** sent | agreed | differs */
  state: string
  answer: { kind: AnswerKind; amount: number; invoice: string | null } | null
  closing: number; theirs: number | null
}
export interface ReconcileRow extends ActStanding {
  key: string; currency: string; customer: string; email: string | null
  /** What they owe on the last day of the period; below zero — the company owes them. */
  closing: number
  /** What they owed on the last day of the act, as the program knows it now: the answer is weighed against this. */
  ours: number
  act: ActSeen | null
  /** The act they have ends on this day, and the period went on without it. */
  outgrown: string | null
  /** The act is made and its letter did not go. */
  unsent: boolean
}

export interface RowCustomer { key: string; currency: string; name: string; email: string | null; moves: Move[] }

/** `act` — the live act of the period with its last day; one whose letter never left counts as not sent. */
export function rowOfAct(customer: RowCustomer, statement: Statement, act: (ActSeen & { to: string }) | null, today: string): ReconcileRow {
  const ours = act ? balanceOn(customer.moves, act.to) : statement.closing, unsent = !!act && notGone(act.state)
  const old = !!act && !unsent && outgrown(act.to, statement, today)
  const stands = standingOf(act && { state: act.state, closing: act.closing, theirs: act.theirs }, ours, old)
  return {
    key: customer.key, currency: customer.currency, customer: customer.name, email: customer.email, closing: statement.closing, ours, ...stands,
    outgrown: stands.state === "none" && old ? act.to : null, act: unsent ? null : act, unsent,
  }
}

const RANK = new Map(ACT_STATES.map((state, index) => [state, index]))
/** Who does not agree stands first, then who is silent, then who has not got it. */
export const inTurn = (a: ReconcileRow, b: ReconcileRow): number => RANK.get(a.state)! - RANK.get(b.state)! || b.closing - a.closing || a.customer.localeCompare(b.customer, "az")
