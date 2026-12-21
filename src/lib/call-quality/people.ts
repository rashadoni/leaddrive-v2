/**
 * «Operatorlar» of «Söhbət analitikası» — step 2 of docs/module-plans/conversation-analytics.md: every operator
 * next to their own team, never next to somebody else's «norm».
 *
 * What makes the comparison fair, and is therefore decided here and not on the screen:
 *  - the checklist's mark is «yes» of what could be answered: «no occasion» and «unknown» count for nobody;
 *  - a call in which the customer insulted the operator does not touch the mark — it is counted apart, as a
 *    reason to support the person;
 *  - the share of DIFFICULT calls (the customer came already dissatisfied) stands next to the mark;
 *  - too few calls is not a low mark: under `PERSON_MIN_CALLS` checked calls the mark is not shown at all;
 *  - the team's line is all the calls together, the AI operator's among them — it is judged by the same list.
 *
 * Nothing here is a consequence: no penalty, no list of «the worst». The table opens by how many calls each
 * took, not by the mark.
 *
 * Pure: no database. src/__tests__/lib-call-quality-checklist.test.ts.
 */
import { isMeasuredQuestion, scoreOf, type ReadyKey } from "./checklist"
import type { SignalKind } from "./types"

/** Checked calls an operator needs before a mark is shown for them. */
export const PERSON_MIN_CALLS = 5
/** «Yes» and «no» a question needs, for one operator, before it is named as a strength or as something to work on. */
export const QUESTION_MIN_ANSWERED = 5
/** A question is a strength from this share up, or this many points above the team. */
const STRENGTH_SHARE = 90
const STRENGTH_ABOVE_TEAM = 10
/** …and something to work on this many points below the team, or under this share. */
const WORK_BELOW_TEAM = 10
const WORK_SHARE = 70
const NAMED_QUESTIONS = 3
const EXAMPLES_SHOWN = 3

export const AI_OPERATOR = "ai"
export const UNKNOWN_OPERATOR = "unknown"

/** One analysed call as the table needs it. */
export interface PersonCall {
  callId: string
  /** The operator's user id, `AI_OPERATOR` for a call the AI operator took, `UNKNOWN_OPERATOR` when nobody is named. */
  operator: string
  at: number
  /** The customer began the call dissatisfied. */
  difficult: boolean
  /** Standing signals of the call — those a supervisor called a mistake are not among them. */
  signals: readonly SignalKind[]
  /** Times the operator spoke over the customer; null for a call that was not measured. */
  interruptions: number | null
  answers: ReadonlyArray<{ questionId: string; readyKey: ReadyKey | null; text: string; answer: string }>
  disputes: { open: number; accepted: number; declined: number }
}

/** A call a supervisor kept as an example for the team. `at` — when the call was. */
export interface ExampleCall {
  callId: string
  operator: string
  at: number
}

export interface QuestionStat {
  questionId: string
  readyKey: ReadyKey | null
  text: string
  yes: number
  no: number
  /** 0–100. */
  share: number
  /** The team's share for the same question; null when the team has too few answers to compare with. */
  teamShare: number | null
}

export interface PersonRow {
  key: string
  calls: number
  /** Calls whose checklist counts for the mark: answered, and not one where the customer was abusive. */
  checkedCalls: number
  yes: number
  no: number
  /** The checklist's mark, 0–100; null — too few calls, or nothing answered. */
  share: number | null
  /** Enough calls for the mark to be shown. */
  enough: boolean
  difficultShare: number
  leftUpsetShare: number
  saved: number
  /** Calls in which the customer insulted or threatened the operator: outside the mark. */
  abusive: number
  /** Per call, over the calls that were measured; null when none was. */
  interruptionsPerCall: number | null
  disputes: { open: number; accepted: number; declined: number }
}

export interface PersonCard {
  key: string
  strengths: QuestionStat[]
  workOn: QuestionStat[]
  /** What was noticed in the operator's own words or in how their calls ended, by kind. */
  signals: Array<{ kind: SignalKind; calls: number }>
  /** Shown when the operator speaks over customers clearly more often than the team does. */
  interruptions: { own: number; team: number } | null
  /** A call of their own worth hearing again: the one with the most «no». */
  ownCall: { callId: string; no: number; at: number } | null
  /** Calls a supervisor kept as examples, a colleague's first. */
  examples: ExampleCall[]
}

export interface PeopleTable {
  rows: PersonRow[]
  team: PersonRow
  cards: Record<string, PersonCard>
}

/** What the card counts by kind. Speaking over the customer is not among them: it has its own line, with its number. */
const OPERATOR_SIGNALS: readonly SignalKind[] = ["rude_language", "passes_responsibility", "no_solution"]

const percent = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100))

function rowOf(key: string, calls: readonly PersonCall[]): PersonRow {
  const counted = calls.filter((call) => !call.signals.includes("customer_abusive"))
  const answers = counted.flatMap((call) => call.answers)
  const { yes, no, share } = scoreOf(answers)
  const checkedCalls = counted.filter((call) => call.answers.some((answer) => answer.answer === "yes" || answer.answer === "no")).length
  const measured = calls.filter((call) => call.interruptions !== null)
  const disputes = { open: 0, accepted: 0, declined: 0 }
  for (const call of calls) {
    disputes.open += call.disputes.open
    disputes.accepted += call.disputes.accepted
    disputes.declined += call.disputes.declined
  }
  const enough = checkedCalls >= PERSON_MIN_CALLS
  return {
    key,
    calls: calls.length,
    checkedCalls,
    yes,
    no,
    share: enough ? share : null,
    enough,
    difficultShare: percent(calls.filter((call) => call.difficult).length, calls.length),
    leftUpsetShare: percent(calls.filter((call) => call.signals.includes("left_upset")).length, calls.length),
    saved: calls.filter((call) => call.signals.includes("saved_call")).length,
    abusive: calls.length - counted.length,
    interruptionsPerCall: measured.length === 0 ? null : Math.round((measured.reduce((sum, call) => sum + (call.interruptions ?? 0), 0) / measured.length) * 10) / 10,
    disputes,
  }
}

interface QuestionCount {
  readyKey: ReadyKey | null
  text: string
  at: number
  yes: number
  no: number
}

/** «Yes» and «no» by question over calls that count for the mark; the question's words are those of its latest call. */
function byQuestion(calls: readonly PersonCall[]): Map<string, QuestionCount> {
  const counts = new Map<string, QuestionCount>()
  for (const call of calls) {
    if (call.signals.includes("customer_abusive")) continue
    for (const answer of call.answers) {
      if (answer.answer !== "yes" && answer.answer !== "no") continue
      const entry = counts.get(answer.questionId) ?? { readyKey: answer.readyKey, text: answer.text, at: 0, yes: 0, no: 0 }
      if (call.at >= entry.at) {
        entry.readyKey = answer.readyKey
        entry.text = answer.text
        entry.at = call.at
      }
      if (answer.answer === "yes") entry.yes += 1
      else entry.no += 1
      counts.set(answer.questionId, entry)
    }
  }
  return counts
}

function cardOf(key: string, calls: readonly PersonCall[], all: readonly PersonCall[], row: PersonRow, team: PersonRow, kept: readonly ExampleCall[]): PersonCard {
  const teamCounts = byQuestion(all)
  const stats: QuestionStat[] = []
  for (const [questionId, own] of byQuestion(calls)) {
    if (own.yes + own.no < QUESTION_MIN_ANSWERED) continue
    const whole = teamCounts.get(questionId)
    const teamAnswered = whole ? whole.yes + whole.no : 0
    stats.push({
      questionId,
      readyKey: own.readyKey,
      text: own.text,
      yes: own.yes,
      no: own.no,
      share: percent(own.yes, own.yes + own.no),
      // The team without this operator would be fairer still; with them it is the number the table shows.
      teamShare: whole && teamAnswered >= QUESTION_MIN_ANSWERED ? percent(whole.yes, teamAnswered) : null,
    })
  }
  const above = (stat: QuestionStat) => (stat.teamShare === null ? 0 : stat.share - stat.teamShare)
  const own = row.interruptionsPerCall
  const whole = team.interruptionsPerCall
  const interruptions = own !== null && whole !== null && own >= 1 && own >= whole * 1.5 ? { own, team: whole } : null
  // Said once: when the card names how often they speak over customers, the measured question says nothing
  // more — neither as something to work on nor, by its «yes» in most calls, as a strength next to that line.
  const named = stats.filter((stat) => !(interruptions && isMeasuredQuestion(stat)))
  const weak = named
    .filter((stat) => stat.no > 0 && (stat.share < WORK_SHARE || above(stat) <= -WORK_BELOW_TEAM))
    .sort((a, b) => above(a) - above(b) || a.share - b.share)
  const workOn = weak.slice(0, NAMED_QUESTIONS)
  // Every weak question is kept out of the strengths, not only the three that are named: «45 % against the
  // team's 30» is ahead of the team and still nothing to praise.
  const isWeak = new Set(weak.map((stat) => stat.questionId))
  const strengths = named
    .filter((stat) => !isWeak.has(stat.questionId) && (stat.share >= STRENGTH_SHARE || above(stat) >= STRENGTH_ABOVE_TEAM))
    .sort((a, b) => b.share - a.share || above(b) - above(a))
    .slice(0, NAMED_QUESTIONS)

  const signals = OPERATOR_SIGNALS
    .map((kind) => ({ kind, calls: calls.filter((call) => call.signals.includes(kind)).length }))
    .filter((entry) => entry.calls > 0)

  let ownCall: PersonCard["ownCall"] = null
  for (const call of calls) {
    if (call.signals.includes("customer_abusive")) continue
    const no = call.answers.filter((answer) => answer.answer === "no").length
    if (no === 0) continue
    if (!ownCall || no > ownCall.no || (no === ownCall.no && call.at > ownCall.at)) ownCall = { callId: call.callId, no, at: call.at }
  }

  const examples = [...kept]
    .sort((a, b) => Number(a.operator === key) - Number(b.operator === key) || b.at - a.at)
    .slice(0, EXAMPLES_SHOWN)

  return { key, strengths, workOn, signals, interruptions, ownCall, examples }
}

/** Every operator's line, the team's, and what each operator's card says. Rows open by the number of calls. */
export function peopleTable(calls: readonly PersonCall[], examples: readonly ExampleCall[] = []): PeopleTable {
  const byOperator = new Map<string, PersonCall[]>()
  for (const call of calls) {
    const list = byOperator.get(call.operator) ?? []
    list.push(call)
    byOperator.set(call.operator, list)
  }
  const team = rowOf("team", calls)
  const rows: PersonRow[] = []
  const cards: Record<string, PersonCard> = {}
  for (const [key, own] of byOperator) {
    const row = rowOf(key, own)
    rows.push(row)
    cards[key] = cardOf(key, own, calls, row, team, examples)
  }
  const last = (row: PersonRow) => Number(row.key === UNKNOWN_OPERATOR)
  rows.sort((a, b) => last(a) - last(b) || b.calls - a.calls || a.key.localeCompare(b.key))
  return { rows, team, cards }
}
