import { agentCommentView } from "@/lib/ticketing/chat-transcript"

/** How a ticket stands for the person who opened it: nobody's, past its time, the customer waits, being solved, we wait, solved, closed. */
export type TicketGroup = "free" | "late" | "answer" | "work" | "waiting" | "solved" | "closed"

export interface CardMessage { comment: string; userId: string | null; isInternal: boolean; createdAt: string }

/** The last word the customer or our side said to the other. Notes for the team and what the product wrote itself are not words to the customer. */
export function lastWord(messages: readonly CardMessage[]): { from: "customer" | "team"; at: string } | null {
  let last: { from: "customer" | "team"; at: string } | null = null
  for (const message of messages) {
    if (message.isInternal) continue
    const view = agentCommentView(message)
    if (view.kind === "system") continue
    if (last && last.at > message.createdAt) continue
    const customer = view.kind === "email" || (view.kind === "chat" ? view.role === "customer" : !message.userId)
    last = { from: customer ? "customer" : "team", at: message.createdAt }
  }
  return last
}

export interface StandingTicket { status: string; assignedTo: string | null; slaDueAt: string | null; firstResponseAt: string | null }

export function ticketGroup(ticket: StandingTicket, last: { from: "customer" | "team" } | null, now: number): TicketGroup {
  if (ticket.status === "closed") return "closed"
  if (ticket.status === "resolved") return "solved"
  if (ticket.slaDueAt && Date.parse(ticket.slaDueAt) <= now) return "late"
  if (!ticket.assignedTo) return "free"
  // Without a word in the thread the request itself waits for the first answer.
  if (last ? last.from === "customer" : !ticket.firstResponseAt && ticket.status !== "waiting") return "answer"
  return ticket.status === "waiting" ? "waiting" : "work"
}

/** A length of time in the two units a person says: days and hours, hours and minutes, minutes. */
export function spanOf(ms: number): { days: number; hours: number; minutes: number } {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  return { days: Math.floor(minutes / 1440), hours: Math.floor((minutes % 1440) / 60), minutes: minutes % 60 }
}
