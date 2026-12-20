/**
 * Who spoke when in a call recorded as two tracks, and what can be counted from it.
 *
 * Everything here is read off the speech spans of each track (phone-audio.ts) — a measurement of the audio,
 * not a model's opinion: how long each side spoke, the longest stretch nobody spoke, how often one began
 * speaking over the other. The words come later and from elsewhere; these numbers do not depend on them.
 *
 * Pure: the job (track-transcription.ts) and the tests import it.
 */
import type { Span } from "./phone-audio"

export type TrackSpeaker = "customer" | "operator"

export interface Utterance extends Span {
  speaker: TrackSpeaker
}

/** A pause this short inside one person's speech is a breath, not the end of what they were saying. */
const JOIN_GAP_MS = 700
/** One piece handed to the recogniser is never longer than this. */
export const MAX_UTTERANCE_MS = 20_000
/** The same speaker going on after a pause this long, with nobody else in between, is still one turn. */
const TURN_GAP_MS = 2_500

/** A speaker's speech as the pieces that are recognised: joined over breaths, cut at MAX_UTTERANCE_MS. */
export function utterancesOf(spans: readonly Span[], speaker: TrackSpeaker): Utterance[] {
  const pieces: Utterance[] = []
  for (const span of spans) {
    const last = pieces[pieces.length - 1]
    if (last && span.from - last.to <= JOIN_GAP_MS && span.to - last.from <= MAX_UTTERANCE_MS) {
      last.to = span.to
      continue
    }
    // Speech with no pause in it for longer than a piece may be: cut by the clock.
    for (let from = span.from; from < span.to; from += MAX_UTTERANCE_MS) {
      pieces.push({ speaker, from, to: Math.min(span.to, from + MAX_UTTERANCE_MS) })
    }
  }
  return pieces
}

export interface TimedTurn extends Span {
  speaker: TrackSpeaker
  text: string
}

/**
 * The transcript's turns: the recognised pieces in the order they began, a speaker's consecutive pieces as one
 * turn. A piece in which nothing was recognised (a cough, a door) is not a turn.
 */
export function turnsOfUtterances(pieces: ReadonlyArray<Utterance & { text: string }>): TimedTurn[] {
  const ordered = pieces
    .filter((piece) => piece.text.trim().length > 0)
    .sort((a, b) => a.from - b.from || (a.speaker === "customer" ? -1 : 1))
  const turns: TimedTurn[] = []
  for (const piece of ordered) {
    const last = turns[turns.length - 1]
    if (last && last.speaker === piece.speaker && piece.from - last.to <= TURN_GAP_MS) {
      last.to = Math.max(last.to, piece.to)
      last.text = `${last.text} ${piece.text.trim()}`
      continue
    }
    turns.push({ speaker: piece.speaker, from: piece.from, to: piece.to, text: piece.text.trim() })
  }
  return turns
}

/** What `CallTrackRecording.turns` holds, one entry per transcript line: [speaker (0 customer, 1 operator), from ms, to ms]. */
export type StoredTurnTiming = [0 | 1, number, number]

export function storedTimings(turns: readonly TimedTurn[]): StoredTurnTiming[] {
  return turns.map((turn) => [turn.speaker === "customer" ? 0 : 1, Math.round(turn.from), Math.round(turn.to)])
}

/** The stored timings, or null when they are not what this module wrote — a card then shows no times at all. */
export function readStoredTimings(value: unknown): StoredTurnTiming[] | null {
  if (!Array.isArray(value)) return null
  const timings: StoredTurnTiming[] = []
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 3) return null
    const [speaker, from, to] = entry as unknown[]
    if ((speaker !== 0 && speaker !== 1) || typeof from !== "number" || typeof to !== "number" || !(from >= 0) || !(to >= from)) return null
    timings.push([speaker, from, to])
  }
  return timings
}

/** Measured from the two tracks. Milliseconds unless said otherwise. */
export interface CallTimed {
  version: 1
  duration: number
  customerTalk: number
  operatorTalk: number
  /** The operator's share of the time anybody spoke, 0–100. */
  operatorTalkShare: number
  /** The longest stretch in which nobody spoke, between the first word and the last. */
  longestSilence: { from: number; ms: number } | null
  /** Stretches of LONG_SILENCE_MS and more. */
  longSilences: number
  /** Times the operator began speaking over the customer, and the customer over the operator. */
  operatorInterruptions: number
  customerInterruptions: number
  /** Where the operator first did so. */
  firstOperatorInterruptionAt: number | null
  /** How long the operator took to begin answering once the customer stopped — the middle one of them; null under three. */
  operatorResponse: number | null
}

/** Nobody speaking for this long inside a conversation is worth a look. */
export const LONG_SILENCE_MS = 20_000

/** Word gaps inside one stretch of talking. */
const RUN_GAP_MS = 400
/** Speaking over somebody: they had been talking for a while, went on talking, and it was more than «hə». */
const OVER_AFTER_MS = 600
const OVER_BEFORE_END_MS = 500
const OVER_OWN_MS = 1_200

function runs(spans: readonly Span[]): Span[] {
  const joined: Span[] = []
  for (const span of spans) {
    const last = joined[joined.length - 1]
    if (last && span.from - last.to <= RUN_GAP_MS) last.to = Math.max(last.to, span.to)
    else joined.push({ from: span.from, to: span.to })
  }
  return joined
}

const total = (spans: readonly Span[]) => spans.reduce((sum, span) => sum + (span.to - span.from), 0)

/** Where `speaker` began speaking over `other`. */
function interruptions(speaker: readonly Span[], other: readonly Span[]): number[] {
  const at: number[] = []
  for (const run of speaker) {
    if (run.to - run.from < OVER_OWN_MS) continue
    const over = other.find((theirs) => run.from - theirs.from >= OVER_AFTER_MS && theirs.to - run.from >= OVER_BEFORE_END_MS)
    if (over) at.push(run.from)
  }
  return at
}

export function measureTimeline(customer: readonly Span[], operator: readonly Span[], duration: number): CallTimed {
  const customerRuns = runs(customer)
  const operatorRuns = runs(operator)
  const customerTalk = total(customer)
  const operatorTalk = total(operator)

  // Nobody speaking: the gaps of both tracks taken together.
  const anybody = runs([...customer, ...operator].sort((a, b) => a.from - b.from).map((span) => ({ ...span })).reduce<Span[]>((merged, span) => {
    const last = merged[merged.length - 1]
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to)
    else merged.push(span)
    return merged
  }, []))
  let longestSilence: CallTimed["longestSilence"] = null
  let longSilences = 0
  for (let index = 1; index < anybody.length; index += 1) {
    const ms = anybody[index].from - anybody[index - 1].to
    if (ms >= LONG_SILENCE_MS) longSilences += 1
    if (!longestSilence || ms > longestSilence.ms) longestSilence = { from: anybody[index - 1].to, ms }
  }

  const byOperator = interruptions(operatorRuns, customerRuns)
  const byCustomer = interruptions(customerRuns, operatorRuns)

  // The operator's answer to each stretch of the customer's: from its end to the operator's next word, when
  // the customer did not speak again first.
  const waits: number[] = []
  customerRuns.forEach((run, index) => {
    const nextCustomer = customerRuns[index + 1]?.from ?? Number.POSITIVE_INFINITY
    const answer = operatorRuns.find((theirs) => theirs.from >= run.to)
    if (answer && answer.from < nextCustomer) waits.push(answer.from - run.to)
  })
  waits.sort((a, b) => a - b)

  const spoken = customerTalk + operatorTalk
  return {
    version: 1,
    duration: Math.round(duration),
    customerTalk,
    operatorTalk,
    operatorTalkShare: spoken === 0 ? 0 : Math.round((operatorTalk / spoken) * 100),
    longestSilence,
    longSilences,
    operatorInterruptions: byOperator.length,
    customerInterruptions: byCustomer.length,
    firstOperatorInterruptionAt: byOperator[0] ?? null,
    operatorResponse: waits.length >= 3 ? waits[Math.floor(waits.length / 2)] : null,
  }
}

/** The measures as they were stored, or null when they are not this module's. */
export function readStoredTimed(value: unknown): CallTimed | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const timed = value as Partial<CallTimed>
  const numbers = [timed.duration, timed.customerTalk, timed.operatorTalk, timed.operatorTalkShare, timed.longSilences,
    timed.operatorInterruptions, timed.customerInterruptions]
  if (timed.version !== 1 || numbers.some((entry) => typeof entry !== "number" || !Number.isFinite(entry) || entry < 0)) return null
  const silence = timed.longestSilence
  if (silence !== null && (typeof silence !== "object" || typeof silence?.from !== "number" || typeof silence?.ms !== "number")) return null
  return {
    version: 1,
    duration: timed.duration!,
    customerTalk: timed.customerTalk!,
    operatorTalk: timed.operatorTalk!,
    operatorTalkShare: timed.operatorTalkShare!,
    longestSilence: silence ?? null,
    longSilences: timed.longSilences!,
    operatorInterruptions: timed.operatorInterruptions!,
    customerInterruptions: timed.customerInterruptions!,
    firstOperatorInterruptionAt: typeof timed.firstOperatorInterruptionAt === "number" ? timed.firstOperatorInterruptionAt : null,
    operatorResponse: typeof timed.operatorResponse === "number" ? timed.operatorResponse : null,
  }
}

/** The turn that was being said at a moment of the recording, or the one that began last before it. */
export function turnAt(timings: readonly StoredTurnTiming[], ms: number): number | null {
  let found: number | null = null
  timings.forEach(([, from], index) => {
    if (from <= ms) found = index
  })
  return found ?? (timings.length > 0 ? 0 : null)
}
