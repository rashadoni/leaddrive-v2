/**
 * From what the model read in a call to what the CRM believes of it.
 *
 * Nothing the model says is taken on trust:
 *  - a QUOTE is looked up in the transcript, in a turn of the speaker the signal is about, and stored as the
 *    transcript's own words; a quote that is not there drops its signal — a supervisor is never shown words
 *    nobody said;
 *  - a MOOD is kept only for a turn the customer really spoke, on the scale;
 *  - what follows from the course of the conversation — «left upset», «saved», «no solution», the turning
 *    points and what the operator had said before each — is worked out here, not asked of the model.
 *
 * Pure: no database, no model. src/__tests__/lib-call-quality.test.ts.
 */
import { LONG_SILENCE_MS, turnAt, type CallTimed, type StoredTurnTiming } from "@/lib/calls/call-timeline"
import {
  CONFIDENCES,
  GOOD_KINDS,
  INTERRUPTIONS_SIGNAL_EVERY_MS,
  INTERRUPTIONS_SIGNAL_MIN,
  MOOD_MAX,
  MOOD_MIN,
  OUTCOMES,
  SIGNAL_KINDS,
  isSignalKind,
  type CallOutcomeKind,
  type CallQualityVerdict,
  type CallSignal,
  type CallTurn,
  type Confidence,
  type GoodKind,
  type Mood,
  type MoodPoint,
  type RawCallReading,
  type SignalKind,
  type Speaker,
  type TurningPoint,
} from "./types"
import { enoughToJudge, measureTurns, speaksForOperator } from "./turns"

/** The model answered, but nothing in the answer can be used. Counted as a failed attempt. */
export class CallReadingError extends Error {
  constructor(public readonly code: "no_moods" | "not_an_answer") {
    super(`call reading unusable: ${code}`)
    this.name = "CallReadingError"
  }
}

export const QUOTE_MAX_CHARS = 240
/** Letters and digits a quote must have to be looked up: «yox» would be found in any conversation. */
const QUOTE_MIN_FOLDED = 6
const TURNING_POINTS_MAX = 4

/** One character as it is compared: no case, no diacritics, the dotless and the dotted i as one, «ə» as «e». */
function foldChar(char: string): string {
  return char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i").replace(/ə/g, "e").replace(/[^\p{L}\p{N}]/gu, "")
}

/** The letters and digits of a text, each with the position it came from. */
function folded(text: string): { letters: string; at: number[] } {
  let letters = ""
  const at: number[] = []
  let position = 0
  for (const char of text) {
    const kept = foldChar(char)
    letters += kept
    // One position per unit of `letters`, so an index found in it is an index into `at` — also for a letter
    // outside the basic plane, which is two units long.
    for (let unit = 0; unit < kept.length; unit += 1) at.push(position)
    position += char.length
  }
  return { letters, at }
}

/** A quote must be this much of a sentence to be called a piece of it: two words of it are any sentence's. */
const SCRIPT_MIN_FOLDED = 12

/**
 * Whether a quote is a piece of a sentence the company told its AI to say (scripted.ts): the same letters in the
 * same order, whatever the case and the punctuation. The whole quote must lie within one sentence.
 */
export function withinScript(quote: string, sentences: readonly string[]): boolean {
  const letters = folded(quote).letters
  if (letters.length < SCRIPT_MIN_FOLDED) return false
  return sentences.some((sentence) => folded(sentence).letters.includes(letters))
}

/**
 * The transcript's own words for a quote: the same letters and digits in the same order, whatever the model did
 * to case, punctuation and spaces. A quote stitched with «…» is looked up by its longest part. Null — not there.
 */
export function quoteInText(text: string, quote: string, minLetters: number = QUOTE_MIN_FOLDED): string | null {
  const source = folded(text)
  const parts = quote.split(/…|\.{3,}/u).map((part) => folded(part).letters).filter((part) => part.length >= minLetters)
  parts.sort((a, b) => b.length - a.length)
  for (const part of parts) {
    const start = source.letters.indexOf(part)
    if (start < 0) continue
    const from = source.at[start]
    const last = source.at[start + part.length - 1]
    // The whole last character, and the closing punctuation that belongs to the phrase.
    let to = last + [...text.slice(last)][0].length
    while (to < text.length && /[.!?»”")]/u.test(text[to])) to += 1
    return clip(text.slice(from, to).trim())
  }
  return null
}

/** No longer than a quote may be, and never cut through the middle of a character: half of one cannot be stored. */
function clip(text: string): string {
  if (text.length <= QUOTE_MAX_CHARS) return text
  const cut = text.slice(0, QUOTE_MAX_CHARS)
  const last = cut.charCodeAt(cut.length - 1)
  return `${(last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut).trimEnd()}…`
}

/**
 * Where the quote stands: the named turn if it is that speaker's and holds it, else that speaker's first turn
 * that does. `speaker` null — whoever said it (the occasion a checklist's «no» points at may be either side's words).
 * The operator's words, in a call the AI handed to a person, are the person's: the AI's turns are not looked in.
 */
export function locateQuote(turns: readonly CallTurn[], speaker: Speaker | null, turn: number, quote: string): { turn: number; quote: string } | null {
  const order = [turn, ...turns.map((_, index) => index).filter((index) => index !== turn)]
  for (const index of order) {
    const candidate = turns[index]
    if (!candidate || (speaker && candidate.speaker !== speaker)) continue
    if (speaker === "operator" && !speaksForOperator(turns, candidate)) continue
    const found = quoteInText(candidate.text, quote)
    if (found) return { turn: index, quote: found }
  }
  return null
}

/** Half-way values go toward neutral: «a little upset on average» is not rounded up into an alarm. */
function roundTowardNeutral(value: number): Mood {
  const whole = Math.ceil(Math.abs(value) - 0.5)
  return (Math.sign(value) * Math.max(0, whole) || 0) as Mood
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

function moodsOf(raw: RawCallReading["moods"], turns: readonly CallTurn[]): MoodPoint[] {
  const seen = new Set<number>()
  const points: MoodPoint[] = []
  for (const entry of raw) {
    const turn = Number(entry?.turn) - 1
    const mood = Number(entry?.mood)
    if (!Number.isInteger(turn) || !Number.isInteger(mood)) continue
    if (mood < MOOD_MIN || mood > MOOD_MAX) continue
    if (turns[turn]?.speaker !== "customer" || seen.has(turn)) continue
    seen.add(turn)
    points.push({ turn, mood: mood as Mood })
  }
  return points.sort((a, b) => a.turn - b.turn)
}

/** How the customer began and ended: the first and the last third of what they said, not one polite goodbye. */
export function moodEnds(points: readonly MoodPoint[]): { start: Mood; end: Mood; worst: Mood } {
  const moods = points.map((point) => point.mood)
  const third = Math.max(1, Math.floor(moods.length / 3))
  return {
    start: roundTowardNeutral(mean(moods.slice(0, third))),
    end: roundTowardNeutral(mean(moods.slice(-third))),
    worst: Math.min(...moods) as Mood,
  }
}

function operatorBefore(turns: readonly CallTurn[], turn: number): { turn: number; quote: string } | null {
  for (let index = turn - 1; index >= 0; index -= 1) {
    if (speaksForOperator(turns, turns[index])) return { turn: index, quote: clip(turns[index].text) }
  }
  return null
}

/** Where the customer's mood moved by a step or more, the largest moves first, then told in order. */
export function turningPointsOf(points: readonly MoodPoint[], turns: readonly CallTurn[]): TurningPoint[] {
  const moves: TurningPoint[] = []
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1].mood
    const to = points[index].mood
    if (from === to) continue
    const turn = points[index].turn
    moves.push({
      turn,
      direction: to < from ? "down" : "up",
      from,
      to,
      customerQuote: clip(turns[turn].text),
      operatorBefore: operatorBefore(turns, turn),
    })
  }
  return moves
    .map((move, order) => ({ move, order }))
    .sort((a, b) => Math.abs(b.move.to - b.move.from) - Math.abs(a.move.to - a.move.from) || a.order - b.order)
    .slice(0, TURNING_POINTS_MAX)
    .map(({ move }) => move)
    .sort((a, b) => a.turn - b.turn)
}

const signalOf = (kind: SignalKind, quote: string | null, turnIndex: number | null, severity = SIGNAL_KINDS[kind].severity): CallSignal => ({
  kind,
  area: SIGNAL_KINDS[kind].area,
  severity,
  speaker: SIGNAL_KINDS[kind].speaker,
  quote,
  turnIndex,
})

/** What was measured from a call's two tracks, and when each of its turns was said. */
export interface CallTimeline {
  timed: CallTimed
  timings: readonly StoredTurnTiming[]
}

/**
 * The operator began speaking over the customer often enough to say so: several times, and more often than
 * once in two minutes of the call. One rule for the signal and for the checklist's measured question.
 */
export function interruptsOften(timed: CallTimed): boolean {
  return timed.operatorInterruptions >= INTERRUPTIONS_SIGNAL_MIN && timed.operatorInterruptions >= timed.duration / INTERRUPTIONS_SIGNAL_EVERY_MS
}

/** The signals that are counted, not read: from the two tracks of a call that has them. */
function measuredSignals({ timed, timings }: CallTimeline): CallSignal[] {
  const signals: CallSignal[] = []
  if (interruptsOften(timed)) {
    signals.push(signalOf("operator_interrupts", null, timed.firstOperatorInterruptionAt === null ? null : turnAt(timings, timed.firstOperatorInterruptionAt)))
  }
  if (timed.longestSilence && timed.longestSilence.ms >= LONG_SILENCE_MS) {
    signals.push(signalOf("long_silence", null, turnAt(timings, timed.longestSilence.from)))
  }
  return signals
}

/**
 * `scripted` — on a call the AI took, the sentences it was told to say word for word (scripted.ts): a signal about
 * the operator quoting one of them is the company's own wording, not a fault, and is dropped.
 */
export function judgeCall(turns: readonly CallTurn[], raw: RawCallReading | null, timeline: CallTimeline | null = null,
  scripted: readonly string[] = []): CallQualityVerdict {
  const measured = measureTurns(turns)
  if (!enoughToJudge(measured)) {
    return { status: "not_enough", moodStart: null, moodEnd: null, moodWorst: null, outcome: null, result: null, signals: [] }
  }
  if (!raw || typeof raw !== "object") throw new CallReadingError("not_an_answer")

  const moods = moodsOf(Array.isArray(raw.moods) ? raw.moods : [], turns)
  if (moods.length === 0) throw new CallReadingError("no_moods")
  const { start, end, worst } = moodEnds(moods)
  const turningPoints = turningPointsOf(moods, turns)

  const outcome: CallOutcomeKind = (OUTCOMES as readonly string[]).includes(raw.outcome) ? (raw.outcome as CallOutcomeKind) : "unclear"
  const hadRequest = raw.hadRequest === true

  let dropped = 0
  const good: Array<{ kind: GoodKind; turn: number; quote: string }> = []
  for (const entry of Array.isArray(raw.good) ? raw.good : []) {
    if (!(GOOD_KINDS as readonly string[]).includes(entry?.kind) || good.some((kept) => kept.kind === entry.kind)) continue
    const found = locateQuote(turns, "operator", Number(entry.turn) - 1, String(entry.quote ?? ""))
    if (found) good.push({ kind: entry.kind as GoodKind, ...found })
    else dropped += 1
  }

  const signals: CallSignal[] = []
  for (const entry of Array.isArray(raw.signals) ? raw.signals : []) {
    if (!isSignalKind(entry?.kind) || SIGNAL_KINDS[entry.kind].from !== "said") continue
    if (signals.some((kept) => kept.kind === entry.kind)) continue
    const speaker = SIGNAL_KINDS[entry.kind].speaker
    const found = speaker ? locateQuote(turns, speaker, Number(entry.turn) - 1, String(entry.quote ?? "")) : null
    if (!found) dropped += 1
    // Not a quote the model made up, so the reading is no less trusted — only not the operator's doing.
    else if (SIGNAL_KINDS[entry.kind].area === "operator" && withinScript(found.quote, scripted)) continue
    else signals.push(signalOf(entry.kind, found.quote, found.turn))
  }

  if (end <= -1) {
    const last = [...moods].reverse().find((point) => point.mood <= -1) ?? moods[moods.length - 1]
    signals.push(signalOf("left_upset", clip(turns[last.turn].text), last.turn, end === -2 ? "critical" : "warning"))
  }
  if (worst <= -1 && end >= 1) {
    const worstAt = moods.find((point) => point.mood === worst)!.turn
    const recovery = turningPoints.find((point) => point.direction === "up" && point.turn > worstAt)
    signals.push(signalOf("saved_call", recovery?.operatorBefore?.quote ?? null, recovery?.operatorBefore?.turn ?? null))
  }
  if (hadRequest && outcome === "unresolved" && !good.some((entry) => entry.kind === "next_step")) {
    signals.push(signalOf("no_solution", null, null))
  }
  if (timeline) signals.push(...measuredSignals(timeline))

  const kept = signals.filter((signal) => SIGNAL_KINDS[signal.kind].from === "said").length + good.length
  const said: Confidence = (CONFIDENCES as readonly string[]).includes(raw.confidence) ? (raw.confidence as Confidence) : "medium"
  // A reading whose quotes were mostly not in the transcript is not one to lean on.
  const confidence: Confidence = dropped > 0 && dropped >= kept ? "low" : said

  return {
    status: "analysed",
    moodStart: start,
    moodEnd: end,
    moodWorst: worst,
    outcome,
    result: { version: 1, turns: turns.length, moods, turningPoints, good, measured, ...(timeline ? { timed: timeline.timed } : {}), hadRequest, confidence },
    signals,
  }
}
