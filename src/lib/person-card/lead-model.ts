/**
 * What a lead's card asks for, as rules (owner 2026-12-24, the second card of docs/mockups/contact-lead-cards). The old
 * card offered one thing from the first minute to the last — «Sövdələşməyə çevir» — to somebody nobody had called yet.
 * Now it goes the lead's own way: answer, call, meet, make the deal, open the deal.
 */
import { REPLY_AFTER_MINUTES, type CardConversation, type CardStep, type CardTask, type CardTicket } from "./model"

export type LeadStep =
  | Extract<CardStep, { code: "reply" | "ticket" | "task" }>
  /** Waits for the first call since this moment. */
  | { code: "lead_call"; since: string }
  | { code: "add_phone" }
  | { code: "meet" }
  | { code: "convert"; why: "qualified" | "met" | "spoken" }
  | { code: "open_deal"; deal: { id: string; name: string } }

export interface LeadStepsInput {
  now: Date
  status: string
  createdAt: string
  hasPhone: boolean
  spokeAt: string | null
  conversation: CardConversation | null
  tasks: readonly CardTask[]
  tickets: readonly CardTicket[]
  meetingAhead: boolean
  meetingHeld: boolean
  deal: { id: string; name: string } | null
  can: { reply: boolean; meet: boolean; convert: boolean; edit: boolean }
}

const DAY = 86_400_000

export function leadSteps(input: LeadStepsInput): LeadStep[] {
  const { now } = input
  const steps: LeadStep[] = []
  const talk = input.conversation
  if (input.can.reply && talk?.waitingSince && now.getTime() - Date.parse(talk.waitingSince) >= REPLY_AFTER_MINUTES * 60_000) {
    const asked = talk.messages.find((message) => message.inbound && message.at >= talk.waitingSince!)
    steps.push({ code: "reply", conversationId: talk.id, channel: talk.channel, since: talk.waitingSince, text: asked?.body ?? "" })
  }
  const closed = input.status === "converted" || input.status === "lost"
  if (input.status === "converted" && input.deal) steps.push({ code: "open_deal", deal: input.deal })

  if (!closed && input.spokeAt === null) {
    if (input.hasPhone) steps.push({ code: "lead_call", since: input.createdAt })
    else if (!talk && input.can.edit) steps.push({ code: "add_phone" })
  }
  const late = input.tickets.find((ticket) => ticket.late)
  if (late) steps.push({ code: "ticket", ticket: late })

  // Ready means somebody said so — the status — or he has already come to a meeting.
  const ready = input.status === "qualified" || input.meetingHeld
  if (!closed && input.can.convert && ready) steps.push({ code: "convert", why: input.status === "qualified" ? "qualified" : "met" })
  else if (!closed && input.spokeAt !== null && !input.meetingAhead) {
    if (input.can.meet) steps.push({ code: "meet" })
    else if (input.can.convert) steps.push({ code: "convert", why: "spoken" })
  }

  const task = input.tasks.find((row) => row.late) ?? input.tasks.find((row) => !row.done && row.due !== null && Date.parse(row.due) - now.getTime() < DAY)
  if (task) steps.push({ code: "task", task })
  return steps
}

/** The way of a lead, in order. `lost` stands beside it, not on it. */
export const LEAD_WAY = ["new", "contacted", "qualified", "converted"] as const

export interface LeadScoreLine { key: string; /** 0–100 of what this part can give. */ value: number }

/** What a part can give at most where it is written in points: a recalculation by Da Vinci (each of 20) and its rules. */
const RULE_POINTS: Record<string, number> = { email: 15, phone: 10, company: 10, source: 20, priority: 15, value: 10, status: 20, notes: 5 }

/**
 * Every part of the score, strongest first, on one scale. The automatic scorer writes shares of a hundred; a recalculation
 * writes points and marks itself with `aiPowered` — shown as they are, «Mənbə: 20%» stood beside a source that could not
 * have been better.
 */
export function scoreParts(details: unknown): LeadScoreLine[] {
  const { factors, aiPowered } = (details ?? {}) as { factors?: unknown; aiPowered?: unknown }
  if (!factors || typeof factors !== "object" || Array.isArray(factors)) return []
  const most = (key: string) => (typeof aiPowered !== "boolean" ? 100 : aiPowered ? 20 : RULE_POINTS[key] ?? 20)
  return Object.entries(factors as Record<string, unknown>)
    .filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]))
    .map(([key, value]) => ({ key, value: Math.min(100, Math.max(0, Math.round((value / most(key)) * 100))) })).sort((a, b) => b.value - a.value)
}

/** The four parts that say most: the two strongest and the two weakest. */
export function scoreLines(details: unknown): LeadScoreLine[] {
  const lines = scoreParts(details)
  return lines.length <= 4 ? lines : [...lines.slice(0, 2), ...lines.slice(-2)]
}
