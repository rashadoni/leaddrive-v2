/**
 * A call's stored transcript as turns, and what can be counted from them.
 *
 * `CallLog.transcription` of a call the AI operator took is written line by line as «Müştəri: …» / «AI operator: …»
 * (formatVoiceTranscript, src/lib/voice-agent/post-call.ts). A transcript of a person's call written the same way with
 * «Operator: …» reads here too. A transcript with no speaker labels gives no turns: who said what is not guessed.
 *
 * Pure: the page imports `measureTurns` through the card's data, the job imports both.
 */
import type { CallMeasured, CallTurn, Speaker } from "./types"

const AI_LABEL = "AI operator: "

const LABELS: ReadonlyArray<readonly [string, Speaker]> = [
  ["Müştəri: ", "customer"],
  [AI_LABEL, "operator"],
  ["Operator: ", "operator"],
]

/**
 * Both the AI and a person spoke on the operator's side: a call the AI handed to a person, the person's part
 * written after the AI's (src/lib/calls/track-transcription.ts). What is said about «the operator» is then said
 * about the person, and only their own turns may stand for it.
 */
export function handedToPerson(turns: readonly CallTurn[]): boolean {
  return turns.some((turn) => turn.speaker === "operator" && turn.ai) && turns.some((turn) => turn.speaker === "operator" && !turn.ai)
}

/** Whether this operator turn may stand for what the operator did: never the AI's, in a call a person took over. */
export function speaksForOperator(turns: readonly CallTurn[], turn: CallTurn | undefined): boolean {
  return Boolean(turn && turn.speaker === "operator" && !(turn.ai && handedToPerson(turns)))
}

/** Turns of a speaker-labelled transcript; a line with no label continues the turn before it. */
export function turnsOfTranscript(transcript: string | null | undefined): CallTurn[] {
  const turns: CallTurn[] = []
  for (const line of (transcript ?? "").split("\n")) {
    const label = LABELS.find(([prefix]) => line.startsWith(prefix))
    if (label) {
      const text = line.slice(label[0].length).trim()
      if (text) turns.push(label[0] === AI_LABEL ? { speaker: label[1], text, ai: true } : { speaker: label[1], text })
    } else if (line.trim() && turns.length > 0) {
      turns[turns.length - 1].text += ` ${line.trim()}`
    }
  }
  return turns
}

export function wordsOf(text: string): number {
  return text.split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
}

export function measureTurns(turns: readonly CallTurn[]): CallMeasured {
  let customerWords = 0
  let operatorWords = 0
  let customerTurns = 0
  let operatorTurns = 0
  let longestOperatorWords = 0
  for (const turn of turns) {
    const words = wordsOf(turn.text)
    if (turn.speaker === "customer") {
      customerWords += words
      customerTurns += 1
    } else {
      operatorWords += words
      operatorTurns += 1
      longestOperatorWords = Math.max(longestOperatorWords, words)
    }
  }
  const all = customerWords + operatorWords
  return {
    customerWords,
    operatorWords,
    operatorShare: all === 0 ? 0 : Math.round((operatorWords / all) * 100),
    customerTurns,
    operatorTurns,
    longestOperatorWords,
  }
}

/**
 * Too little was said to judge anything: the verdict is «not enough», never a low mark. A call where the
 * customer said a few words (a wrong number, a dropped line) would otherwise be read as a silent, cold customer.
 */
export const MIN_CUSTOMER_WORDS = 8
export const MIN_CUSTOMER_TURNS = 2

export function enoughToJudge(measured: CallMeasured): boolean {
  return measured.customerWords >= MIN_CUSTOMER_WORDS && measured.customerTurns >= MIN_CUSTOMER_TURNS && measured.operatorTurns >= 1
}
