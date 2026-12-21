/**
 * Conversation analysis of a call — «Söhbət analitikası», step 1 of docs/module-plans/conversation-analytics.md
 * (owner 2026-12-20: «Начать шаг 1»).
 *
 * Three shelves that are never mixed:
 *  - MEASURED — counted from the transcript, a fact (`CallMeasured`);
 *  - SAID — something that was said, with its quote copied from the transcript and checked against it;
 *  - JUDGED — the customer's mood by their words, what the operator did well. An opinion a person may overrule.
 *
 * The operator is judged by what they SAID, never by an emotion read off their voice: that is unreliable on
 * natural speech and, for an employee, forbidden in the EU. The customer's mood is read from their words.
 *
 * Pure data: the page imports this file.
 */
import type { CallTimed } from "@/lib/calls/call-timeline"
import type { RawChecklistAnswer } from "./checklist"

export type { CallTimed } from "@/lib/calls/call-timeline"

/** The customer's mood by their words: -2 very upset … 0 neutral … 2 very pleased. */
export type Mood = -2 | -1 | 0 | 1 | 2
export const MOOD_MIN = -2
export const MOOD_MAX = 2

export type Speaker = "customer" | "operator"

export interface CallTurn {
  speaker: Speaker
  text: string
  /**
   * An operator turn the AI operator said. Read from the transcript's «AI operator:» label; in a call the AI
   * handed to a person both stand on the operator's side, and the person is judged by their own words only.
   */
  ai?: true
}

export type SignalArea = "customer" | "operator" | "good"
export type SignalSeverity = "critical" | "warning" | "info" | "good"
export type SignalStatus = "open" | "confirmed" | "dismissed"

/**
 * Every kind of signal: where it belongs, how urgent it is, whose words its quote is.
 * `from`: "said" — the model found it and quoted it; "course" — derived by code from how the conversation went;
 * "measured" — counted from the two tracks of a call that was recorded as two (src/lib/calls/call-timeline.ts):
 * it has no quote, it has a number and a place in the recording.
 * A new kind is a row here, a label in the three languages (`slice2.callQuality.kinds`) and a case in the tests.
 */
export const SIGNAL_KINDS = {
  /** Says they will complain: the regulator, a court, management, social media. */
  complaint_intent: { area: "customer", severity: "critical", speaker: "customer", from: "said" },
  /** The conversation ended with the customer dissatisfied. Critical when they ended very upset. */
  left_upset: { area: "customer", severity: "warning", speaker: "customer", from: "course" },
  /** Asked for a manager or for a person instead of the one they were talking to. */
  supervisor_requested: { area: "customer", severity: "warning", speaker: "customer", from: "said" },
  /** Says they will leave: close the account, go to a competitor, cancel. */
  leaving_intent: { area: "customer", severity: "warning", speaker: "customer", from: "said" },
  /** Says they have already contacted about the same thing. */
  repeat_contact: { area: "customer", severity: "warning", speaker: "customer", from: "said" },
  /** Insulted or threatened the operator. Not a mark against the operator: a reason to support them. */
  customer_abusive: { area: "customer", severity: "info", speaker: "customer", from: "said" },
  /** Rude, harsh or dismissive words to the customer. */
  rude_language: { area: "operator", severity: "critical", speaker: "operator", from: "said" },
  /** Pushed the customer's problem away: «not our problem», «call somewhere else». */
  passes_responsibility: { area: "operator", severity: "warning", speaker: "operator", from: "said" },
  /** The customer had a request and the conversation ended with neither a solution nor a next step. */
  no_solution: { area: "operator", severity: "warning", speaker: null, from: "course" },
  /** Began speaking over the customer again and again. Measured: only a call recorded as two tracks can say it. */
  operator_interrupts: { area: "operator", severity: "warning", speaker: null, from: "measured" },
  /** Nobody spoke for a long stretch in the middle of the conversation. Worth a look, not a verdict: the operator may have been checking something. */
  long_silence: { area: "operator", severity: "info", speaker: null, from: "measured" },
  /** Began dissatisfied, ended pleased — a call to learn from. */
  saved_call: { area: "good", severity: "good", speaker: "operator", from: "course" },
} as const satisfies Record<string, { area: SignalArea; severity: SignalSeverity; speaker: Speaker | null; from: "said" | "course" | "measured" }>

export type SignalKind = keyof typeof SIGNAL_KINDS
export const SIGNAL_KIND_LIST = Object.keys(SIGNAL_KINDS) as SignalKind[]

/** The kinds the model is asked for; the rest are derived by code. */
export const SAID_SIGNAL_KINDS = SIGNAL_KIND_LIST.filter((kind) => SIGNAL_KINDS[kind].from === "said")

export function isSignalKind(value: unknown): value is SignalKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SIGNAL_KINDS, value)
}

/**
 * What the queue can show. The first five split what waits for a supervisor (`good` and `all` also keep what
 * was already confirmed); the last three are a tile's own calls.
 *
 * A tile is counted and its calls are picked by the SAME test (`TILE_SIGNALS`), so the number on a tile is the
 * number of calls it opens (owner 2026-12-20: «при нажатии на них будет переход?» — «Şikayət niyyəti: 1» used to
 * open every customer signal). A new tile with its own calls is a row here and its label in the three languages.
 */
export const TILE_SIGNALS = {
  left_upset: (signal: { kind: string; area: string }) => signal.kind === "left_upset",
  complaint: (signal: { kind: string; area: string }) => signal.kind === "complaint_intent",
  conduct: (signal: { kind: string; area: string }) => signal.area === "operator",
} as const
export type TileFilter = keyof typeof TILE_SIGNALS
export const QUEUE_FILTERS = ["attention", "customer", "operator", "good", "all"] as const
export type QueueFilter = (typeof QUEUE_FILTERS)[number]
export type BoardFilter = QueueFilter | TileFilter
export const BOARD_FILTERS: readonly BoardFilter[] = [...QUEUE_FILTERS, ...(Object.keys(TILE_SIGNALS) as TileFilter[])]

export function isTileFilter(value: unknown): value is TileFilter {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(TILE_SIGNALS, value)
}
export function isBoardFilter(value: unknown): value is BoardFilter {
  return typeof value === "string" && (BOARD_FILTERS as readonly string[]).includes(value)
}

/** Whether a signal belongs to what a filter shows — the row a call is listed for. Its status is the server's matter. */
export function signalFitsFilter(signal: { kind: string; area: string }, filter: BoardFilter): boolean {
  if (isTileFilter(filter)) return TILE_SIGNALS[filter](signal)
  if (filter === "good") return signal.area === "good"
  if (filter === "customer" || filter === "operator") return signal.area === filter
  return true
}

/** What the operator did well, each with the words that show it. */
export const GOOD_KINDS = ["empathy", "ownership", "next_step"] as const
export type GoodKind = (typeof GOOD_KINDS)[number]

export const OUTCOMES = ["resolved", "next_step", "unresolved", "unclear"] as const
export type CallOutcomeKind = (typeof OUTCOMES)[number]

export const CONFIDENCES = ["high", "medium", "low"] as const
export type Confidence = (typeof CONFIDENCES)[number]

export interface CallSignal {
  kind: SignalKind
  area: SignalArea
  severity: SignalSeverity
  speaker: Speaker | null
  /** Copied from the transcript; null for a signal about something that was not said. */
  quote: string | null
  /** Position of the quoted turn, from 0. */
  turnIndex: number | null
}

export interface MoodPoint {
  /** Position of the customer's turn, from 0. */
  turn: number
  mood: Mood
}

export interface TurningPoint {
  turn: number
  direction: "down" | "up"
  from: Mood
  to: Mood
  /** What the customer said at this point. */
  customerQuote: string
  /** What the operator had said just before — what happened, not a proven cause. */
  operatorBefore: { turn: number; quote: string } | null
}

/** Counted from the transcript. Words, not seconds: a transcript without timings cannot say how long anyone spoke. */
export interface CallMeasured {
  customerWords: number
  operatorWords: number
  /** The operator's share of all words, 0–100. */
  operatorShare: number
  customerTurns: number
  operatorTurns: number
  /** The operator's longest turn, in words. */
  longestOperatorWords: number
}

/** `call_quality.result`. */
export interface CallQualityResult {
  version: 1
  /** How many turns the transcript had when it was analysed. */
  turns: number
  moods: MoodPoint[]
  turningPoints: TurningPoint[]
  good: Array<{ kind: GoodKind; turn: number; quote: string }>
  measured: CallMeasured
  /** Measured from the two tracks, for a call that was recorded as two; absent for any other. */
  timed?: CallTimed | null
  hadRequest: boolean
  confidence: Confidence
}

/**
 * The operator began speaking over the customer this many times — and more often than once in two minutes of
 * the call — before it is a signal: once or twice in a lively conversation is nothing.
 */
export const INTERRUPTIONS_SIGNAL_MIN = 4
export const INTERRUPTIONS_SIGNAL_EVERY_MS = 120_000

/** The number a measured signal stands on and where in the recording it is — what its row shows instead of a quote. */
export function measuredSignalFact(kind: SignalKind, timed: CallTimed | null | undefined): { value: number; atMs: number | null } | null {
  if (!timed) return null
  if (kind === "operator_interrupts") return { value: timed.operatorInterruptions, atMs: timed.firstOperatorInterruptionAt }
  if (kind === "long_silence" && timed.longestSilence) return { value: Math.round(timed.longestSilence.ms / 1000), atMs: timed.longestSilence.from }
  return null
}

/** What the model answers, before any of it is believed (src/lib/call-quality/derive.ts checks it). */
export interface RawCallReading {
  moods: Array<{ turn: number; mood: number }>
  signals: Array<{ kind: string; turn: number; quote: string }>
  good: Array<{ kind: string; turn: number; quote: string }>
  outcome: string
  hadRequest: boolean
  confidence: string
  /** The company's checklist, question by question (src/lib/call-quality/checklist.ts); absent — none was asked or answered. */
  checklist?: RawChecklistAnswer[] | null
}

export interface CallQualityVerdict {
  status: "analysed" | "not_enough"
  moodStart: Mood | null
  moodEnd: Mood | null
  moodWorst: Mood | null
  outcome: CallOutcomeKind | null
  result: CallQualityResult | null
  signals: CallSignal[]
}

/** Calls that need a supervisor: an unreviewed critical or warning signal. */
export const ATTENTION_SEVERITIES: readonly SignalSeverity[] = ["critical", "warning"]

/** A kind's confirmed share is shown once this many of its signals were reviewed. */
export const TRUST_MIN_REVIEWED = 5
