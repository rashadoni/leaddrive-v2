/**
 * The card of a person — a contact, and the lead he was before — as rules without a database or a clock (owner
 * 2026-12-24: «карта контакта либо лида отстала от развития сильно», mock-up docs/mockups/contact-lead-cards — «Давай,
 * строй»). The card says one thing to do now and why, how things stand with the customer, and his path with the company.
 *
 * What was read is `read.ts`; what it means is here, so the screen, the tests and the lead's card say the same.
 */

export type StepCode = "review_call" | "reply" | "pay" | "quote_ask" | "ticket" | "task" | "birthday" | "first_call" | "first_deal"

export interface CardReview { id: string; surveyId: string; surveyName: string; type: string; score: number; max: number; comment: string | null; at: string }
export interface CardMessage { id: string; inbound: boolean; auto: boolean; body: string; author: string | null; at: string }
export interface CardConversation {
  id: string
  channel: string
  /** Whom the reply route is told to write to; the server re-reads it for the channels bound to their conversation. */
  to: string
  /** Since when the customer waits for an answer; null — nobody waits. */
  waitingSince: string | null
  /** Only these channels answer from the card; the others open in the inbox. */
  answerable: boolean
  messages: CardMessage[]
}
export interface CardInvoice { id: string; number: string; status: string; total: number; paid: number; due: number; currency: string; dueDate: string | null; overdueDays: number }
export interface CardMoney { currency: string; total: number; paid: number; due: number; others: Array<{ currency: string; due: number }>; invoices: CardInvoice[] }
export interface CardQuote { id: string; number: string; amount: number; currency: string; state: "draft" | "waiting" | "accepted" | "rejected" | "expired"; sentAt: string | null; viewCount: number; lastViewedAt: string | null; validUntil: string | null; dealId: string | null }
export interface CardStage { name: string; label: string; won: boolean }
export interface CardDeal { id: string; name: string; amount: number; currency: string; stage: string; stageLabel: string; state: "open" | "won" | "lost"; days: number; stages: CardStage[] }
export interface CardTask { id: string; title: string; due: string | null; done: boolean; late: boolean }
export interface CardMeeting { id: string; title: string; host: string | null; startsAt: string; upcoming: boolean }
export interface CardContract { id: string; number: string; title: string; status: string; startDate: string | null; endDate: string | null; daysLeft: number | null; passed: number | null }
export interface CardLoyalty { accountId: string; points: number; tier: string | null; next: { name: string; cost: number; missing: number } | null }
export interface CardTicket { id: string; number: string; subject: string; status: string; late: boolean; at: string }

export type TouchKind = "call" | "message" | "email" | "meeting" | "review" | "event" | "note"
export interface CardTouch { kind: TouchKind; at: string; by: string | null; channel?: string; inbound?: boolean }

/* ── What to do now ── */

export type CardStep =
  | { code: "review_call"; review: CardReview; previous: number | null }
  | { code: "reply"; conversationId: string; channel: string; since: string; text: string }
  | { code: "pay"; invoice: CardInvoice }
  | { code: "quote_ask"; quote: CardQuote; days: number }
  | { code: "ticket"; ticket: CardTicket }
  | { code: "task"; task: CardTask }
  | { code: "birthday"; inDays: number }
  | { code: "first_call" }
  | { code: "first_deal" }

export interface StepsInput {
  now: Date
  reviews: readonly CardReview[]
  conversation: CardConversation | null
  money: CardMoney | null
  quote: CardQuote | null
  tickets: readonly CardTicket[]
  tasks: readonly CardTask[]
  /** Whole days to the birthday, 0 — today; null — not known. */
  birthdayIn: number | null
  /** Any call, message, meeting or answer at all. */
  touched: boolean
  /** The last time the two of them spoke: a talk, a person's message, a meeting held. */
  spokeAt: string | null
  hasPhone: boolean
  createdAt: string
  dealsEver: number | null
  can: { reply: boolean; pay: boolean; deal: boolean }
}

const DAY = 86_400_000
const HOUR = 3_600_000
const at = (iso: string): number => new Date(iso).getTime()

/** A score that asks for a call: 0–6 of ten, 1–2 of five, 1–3 of seven — the bottom of its own scale. */
export function lowScore(review: Pick<CardReview, "score" | "max" | "type">): boolean {
  if (review.type === "nps") return review.score <= 6
  return review.score / review.max <= 0.45
}
export function highScore(review: Pick<CardReview, "score" | "max" | "type">): boolean {
  if (review.type === "nps") return review.score >= 9
  return review.score / review.max >= 0.8
}

/** An unhappy answer older than this is history, not a reason to call today. */
export const REVIEW_FRESH_DAYS = 45
/** A quote the customer holds longer than this without an answer is asked about. */
export const QUOTE_SILENT_DAYS = 2
/** A new acquaintance: the card still suggests the first call and the first deal. */
export const NEW_PERSON_DAYS = 30
/** Nobody waits for an answer the minute he wrote. */
export const REPLY_AFTER_MINUTES = 5

/** The newest answer, when it was unhappy, is fresh and nobody has spoken to him since. */
export function unhappyReview(reviews: readonly CardReview[], spokeAt: string | null, now: Date): CardReview | null {
  const last = reviews[0]
  if (!last || !lowScore(last)) return null
  if (now.getTime() - at(last.at) > REVIEW_FRESH_DAYS * DAY) return null
  return spokeAt && at(spokeAt) > at(last.at) ? null : last
}

/** What the card asks for, the most pressing first. Each is something this person can actually do here. */
export function cardSteps(input: StepsInput): CardStep[] {
  const { now } = input
  const steps: CardStep[] = []
  const review = unhappyReview(input.reviews, input.spokeAt, now)
  if (review) steps.push({ code: "review_call", review, previous: input.reviews.find((row) => row.id !== review.id && row.type === review.type)?.score ?? null })

  const talk = input.conversation
  if (input.can.reply && talk?.waitingSince && now.getTime() - at(talk.waitingSince) >= REPLY_AFTER_MINUTES * 60_000) {
    const asked = talk.messages.find((message) => message.inbound && message.at >= talk.waitingSince!)
    steps.push({ code: "reply", conversationId: talk.id, channel: talk.channel, since: talk.waitingSince, text: asked?.body ?? "" })
  }

  const late = input.tickets.find((ticket) => ticket.late)
  if (late) steps.push({ code: "ticket", ticket: late })

  const owed = input.can.pay ? input.money?.invoices.find((invoice) => invoice.overdueDays > 0) : undefined
  if (owed) steps.push({ code: "pay", invoice: owed })

  const quote = input.quote
  if (quote?.state === "waiting" && quote.sentAt) {
    const days = Math.floor((now.getTime() - at(quote.sentAt)) / DAY)
    const asked = input.spokeAt !== null && at(input.spokeAt) > at(quote.lastViewedAt ?? quote.sentAt) && now.getTime() - at(input.spokeAt) < QUOTE_SILENT_DAYS * DAY
    if (days >= QUOTE_SILENT_DAYS && !asked) steps.push({ code: "quote_ask", quote, days })
  }

  const task = input.tasks.find((row) => row.late) ?? input.tasks.find((row) => !row.done && row.due !== null && at(row.due) - now.getTime() < DAY)
  if (task) steps.push({ code: "task", task })

  if (input.birthdayIn !== null && input.birthdayIn <= 1) steps.push({ code: "birthday", inDays: input.birthdayIn })

  if (steps.length === 0) {
    const young = now.getTime() - at(input.createdAt) < NEW_PERSON_DAYS * DAY
    if (!input.touched && input.hasPhone) steps.push({ code: "first_call" })
    else if (young && input.touched && input.can.deal && input.dealsEver === 0) steps.push({ code: "first_deal" })
  }
  return steps
}

/* ── How things stand ── */

export type MoodReasonCode = "review_low" | "review_talked" | "review_high" | "waiting" | "overdue" | "ticket" | "silent" | "recent" | "meeting"
export interface MoodReason { code: MoodReasonCode; good: boolean; points: number; value?: number }
export interface Mood { score: number; level: "bad" | "watch" | "good"; reasons: MoodReason[] }

/** Nobody has been in touch for this long: the customer is cooling. */
export const SILENT_DAYS = 60

const START = 75

/**
 * 0–100 from what the card itself shows, every part named beside the number. Null while nothing is known about the
 * person: a number out of nothing would be read as knowledge.
 */
export function cardMood(input: Pick<StepsInput, "now" | "reviews" | "conversation" | "money" | "tickets" | "spokeAt" | "touched"> & { lastTouchAt: string | null; meetingAhead: boolean }): Mood | null {
  const known = input.touched || input.reviews.length > 0 || (input.money?.invoices.length ?? 0) > 0 || input.meetingAhead
  if (!known) return null
  const { now } = input
  const reasons: MoodReason[] = []
  const last = input.reviews[0]
  if (last && now.getTime() - at(last.at) <= 180 * DAY) {
    if (lowScore(last)) {
      reasons.push(unhappyReview(input.reviews, input.spokeAt, now) ? { code: "review_low", good: false, points: -30, value: last.score } : { code: "review_talked", good: true, points: -8, value: last.score })
    } else if (highScore(last)) reasons.push({ code: "review_high", good: true, points: 15, value: last.score })
  }
  const waiting = input.conversation?.waitingSince
  if (waiting && now.getTime() - at(waiting) >= HOUR) reasons.push({ code: "waiting", good: false, points: -15, value: Math.floor((now.getTime() - at(waiting)) / HOUR) })
  const overdue = Math.max(0, ...(input.money?.invoices ?? []).map((invoice) => invoice.overdueDays))
  if (overdue > 0) reasons.push({ code: "overdue", good: false, points: -15, value: overdue })
  if (input.tickets.length > 0) reasons.push({ code: "ticket", good: false, points: -10, value: input.tickets.length })
  if (input.lastTouchAt) {
    const days = Math.floor((now.getTime() - at(input.lastTouchAt)) / DAY)
    if (days >= SILENT_DAYS) reasons.push({ code: "silent", good: false, points: -15, value: days })
    else if (days <= 14) reasons.push({ code: "recent", good: true, points: 5, value: days })
  }
  if (input.meetingAhead) reasons.push({ code: "meeting", good: true, points: 5 })
  const score = Math.min(100, Math.max(5, START + reasons.reduce((sum, reason) => sum + reason.points, 0)))
  return { score, level: score < 50 ? "bad" : score < 75 ? "watch" : "good", reasons: [...reasons].sort((a, b) => a.points - b.points) }
}

/* ── The path ── */

export type PathCode = "came" | "lead" | "event" | "met" | "spoke" | "quote" | "deal" | "won" | "lost" | "review" | "agreed"
export interface PathPoint { code: PathCode; at: string; tone: "done" | "now" | "bad"; text?: string; amount?: number; currency?: string; score?: number }

export const PATH_MAX = 6

/** The first thing that happened and the latest ones, oldest first; at most six, so the line stays readable. */
export function cardPath(points: readonly PathPoint[]): PathPoint[] {
  const sorted = [...points].sort((a, b) => at(a.at) - at(b.at))
  const kept = sorted.length <= PATH_MAX ? sorted : [sorted[0], ...sorted.slice(-(PATH_MAX - 1))]
  return kept.map((point, index) => (index === kept.length - 1 && point.tone === "done" ? { ...point, tone: "now" } : point))
}

/** The last time anything passed between the customer and the company, whoever began it. */
export function lastTouch(touches: readonly CardTouch[], now: Date): CardTouch | null {
  return touches.reduce<CardTouch | null>((best, touch) => {
    const moment = at(touch.at)
    if (Number.isNaN(moment) || moment > now.getTime()) return best
    return !best || moment > at(best.at) ? touch : best
  }, null)
}
