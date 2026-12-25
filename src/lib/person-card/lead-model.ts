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

/** What a line says instead of a number: nothing was filled in, nobody has talked, the source is new or has sold nothing yet. */
export type LeadScoreWord = "empty" | "notYet" | "sourceNew" | "sourceNoDeals"
export interface LeadScoreLine {
  key: string
  /** `points` were added to the score (or taken from it); `of20` and `share` are what the part got on its own scale. */
  kind: "points" | "of20" | "share"
  value: number
  /** 0–100: the length of the bar. Bars of points share one scale, so the longest gave the most. */
  bar: number
  word?: LeadScoreWord
}
export interface LeadScoreReasons { lines: LeadScoreLine[]; /** The points add up to more, or less, than a score can be. */ beyond: "over" | "under" | null }

/** The most one reason gives by the CRM's own rules: what the salesperson concluded, with a talk behind it. */
const MOST_POINTS = 35
const within = (value: number) => Math.min(100, Math.max(0, Math.round(value)))
const numbers = (value: unknown): [string, number | null][] => (value && typeof value === "object" && !Array.isArray(value)
  ? Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, number | null] => entry[1] === null || (typeof entry[1] === "number" && Number.isFinite(entry[1])))
  : [])

/**
 * Why the score is what it is. Points where the scorer kept them: they add up to the score, starting with the 30 every lead
 * gets. Until 2026-12-25 every line stood on a scale of its own, and «100 bal» had a red bar and a zero under it — for a
 * source the CRM simply knew nothing about.
 */
export function scoreReasons(details: unknown): LeadScoreReasons {
  const { points, factors, aiPowered, sourceHistory } = (details ?? {}) as { points?: unknown; factors?: unknown; aiPowered?: unknown; sourceHistory?: { deals?: unknown } | null }
  // The rules of a recalculation Da Vinci did not answer write points already.
  const added = numbers(points).length > 0 ? numbers(points) : aiPowered === false ? numbers(factors) : []
  if (added.length > 0) {
    const lines = added.flatMap(([key, value]): LeadScoreLine[] => {
      // The job title is read from free text: not recognised is not «not filled in», so the line is simply not there.
      if (key === "person" && !value) return []
      return [{ key, kind: "points", value: value ?? 0, bar: within((Math.abs(value ?? 0) / MOST_POINTS) * 100), ...wordOf(key, value, sourceHistory) }]
    })
    const rank = (line: LeadScoreLine) => (line.key === "start" ? Infinity : line.word ? -Infinity : line.value)
    const sum = added.reduce((total, [, value]) => total + (value ?? 0), 0)
    return { lines: lines.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a))), beyond: sum > 100 ? "over" : sum < 0 ? "under" : null }
  }
  const model = aiPowered === true
  const lines = numbers(factors).map(([key, value]): LeadScoreLine => ({
    key, kind: model ? "of20" : "share", value: model ? Math.round(value ?? 0) : within(value ?? 0), bar: within(model ? ((value ?? 0) / 20) * 100 : value ?? 0),
    // Shares written before the points were kept: a zero of the source meant «nothing is known», and looked like a fault.
    ...(!model && key === "sourceQuality" && !value ? { word: "sourceNew" as const } : {}),
  }))
  return { lines: lines.sort((a, b) => Number(Boolean(a.word)) - Number(Boolean(b.word)) || b.bar - a.bar), beyond: null }
}

function wordOf(key: string, value: number | null, history: { deals?: unknown } | null | undefined): { word?: LeadScoreWord } {
  if (key === "sourceQuality" && value === 0 && history?.deals === 0) return { word: "sourceNoDeals" }
  if (value !== null) return {}
  return { word: key === "sourceQuality" ? "sourceNew" : key === "engagementLevel" ? "notYet" : "empty" }
}
