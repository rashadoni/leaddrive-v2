import { daysLeft, lastDayOf } from "@/lib/cpq/client-quote"
import type { QuoteStatus } from "@/lib/cpq/types"

/**
 * How a quote stands for the person who opened it: nothing in it yet, nobody named, ready to go, the customer asks,
 * past its last day, on its way, opened, and the three ends.
 */
export type QuoteGroup = "empty" | "client" | "ready" | "question" | "over" | "sent" | "opened" | "accepted" | "rejected" | "expired"

/** What the band can offer. `agreed`, `refused` and `expire` are the steps a person marks; «sent» and «opened» are not. */
export type QuoteAct = "lines" | "client" | "send" | "again" | "answer" | "extend" | "agreed" | "refused" | "expire" | "contract" | "version"

export interface StandingQuote {
  status: QuoteStatus
  /** The saved last day: what the customer's page goes by, not what is being typed. */
  validUntil: string | null
  lineCount: number
  hasClient: boolean
  questions: number
}

/** Days to the last day by the reader's own calendar: 0 — the last day itself, negative — it has passed. */
export const quoteDaysLeft = (validUntil: string | null, today: string) => daysLeft(lastDayOf(validUntil), today)

export function quoteGroup(quote: StandingQuote, today: string): QuoteGroup {
  if (quote.status === "accepted" || quote.status === "rejected" || quote.status === "expired") return quote.status
  if (quote.questions > 0) return "question"
  if (quote.status === "draft" && quote.lineCount === 0) return "empty"
  const left = quoteDaysLeft(quote.validUntil, today)
  if (left !== null && left < 0) return "over"
  if (quote.status !== "draft") return quote.status === "viewed" ? "opened" : "sent"
  return quote.hasClient ? "ready" : "client"
}

/**
 * The buttons of the band, the one to press now first. What is not here of the marked steps stands in «More».
 * Everything but the way to the contract changes something, so a reader without the right to write gets only that.
 */
export function bandActs(group: QuoteGroup, has: { contract: boolean; write: boolean }): QuoteAct[] {
  const acts: Record<QuoteGroup, QuoteAct[]> = {
    empty: ["lines"],
    client: ["client", "send", "agreed"],
    ready: ["send", "agreed"],
    question: ["answer", "agreed", "refused"],
    over: ["extend", "agreed", "refused"],
    sent: ["again", "agreed", "refused"],
    opened: ["agreed", "again", "refused"],
    accepted: ["contract"],
    rejected: ["version"],
    expired: ["version"],
  }
  return acts[group].filter((act) => (act === "contract" ? has.contract : has.write))
}
