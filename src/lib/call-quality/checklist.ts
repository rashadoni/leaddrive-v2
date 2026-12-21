/**
 * The quality checklist of «Söhbət analitikası» — step 2 of docs/module-plans/conversation-analytics.md
 * (owner 2026-12-20: «Шаг 2 плана»). The company writes its own questions about how an operator should talk;
 * for every analysed call the AI answers each one «yes / no / no occasion», and a supervisor may change the
 * answer.
 *
 * What an answer may be believed for:
 *  - a «yes» stands on the operator's own words: its quote is looked up in an operator's turn of the transcript,
 *    and a «yes» with no words there is not a «yes» — it is «unknown» (an AI reviewer leans towards «yes»; one
 *    that has to show the words cannot);
 *  - a «no» needs no quote — it is about what was not said; when the model shows the occasion (the customer's
 *    words that called for it), those words are checked the same way and dropped if they are not there. But a
 *    «no» is a statement about the WHOLE call: when the model was shown only a part of a long one, it cannot
 *    say what was not said, and its «no» is «unknown»;
 *  - «no occasion» and «unknown» never count for or against anybody;
 *  - the one MEASURED question («did not speak over the customer») is answered from the two tracks of a call
 *    that was recorded as two, by the same rule as the signal, and is «unknown» for any other call.
 *
 * The ready questions are general — a shop, a clinic, a bank — and are shown in the reader's language; a
 * question the company wrote is shown as it was written. Every call keeps a copy of the questions it was
 * answered against, so a later edit of the list never rewrites an old call.
 *
 * Pure: the page imports this file. src/__tests__/lib-call-quality-checklist.test.ts.
 */
import { interruptsOften, locateQuote, quoteInText, type CallTimeline } from "./derive"
import { speaksForOperator } from "./turns"
import type { CallTurn } from "./types"

export const CHECKLIST_MAX_QUESTIONS = 12
export const QUESTION_MIN_CHARS = 3
export const QUESTION_MAX_CHARS = 160

/**
 * The ready questions, in the order a conversation goes. `ask` is what the model is asked (English, with the
 * case in which there is no occasion); `measured` — answered by the CRM from the recording, never by the model.
 * A new ready question is a row here, its words in the three languages (`slice2.callQuality.checklist.ready`)
 * and a case in the tests.
 */
export const READY_QUESTIONS = {
  greeting: { measured: false, ask: "greeted the customer and said who they are or which company this is" },
  clarified: { measured: false, ask: "made sure they understood the customer's matter: asked a clarifying question or said the matter back in their own words. No occasion if the customer had no question, request or problem" },
  no_interrupting: { measured: true, ask: "" },
  empathy: { measured: false, ask: "met the customer's dissatisfaction, worry or difficulty with understanding or an apology. No occasion if the customer showed none" },
  hold_warning: { measured: false, ask: "warned the customer before making them wait or going quiet to check something. No occasion if the customer did not have to wait" },
  next_step: { measured: false, ask: "named a concrete next step, or a time, for what remained to be done. No occasion if the matter was settled within the call or there was no matter" },
  farewell: { measured: false, ask: "said goodbye to the customer or thanked them at the end of the conversation" },
} as const satisfies Record<string, { measured: boolean; ask: string }>

export type ReadyKey = keyof typeof READY_QUESTIONS
export const READY_KEYS = Object.keys(READY_QUESTIONS) as ReadyKey[]

export function isReadyKey(value: unknown): value is ReadyKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(READY_QUESTIONS, value)
}

/** A question of the list. A ready one has no text of its own: it is shown by its key, in the reader's language. */
export interface ChecklistQuestion {
  id: string
  text: string
  readyKey: ReadyKey | null
}

const readyQuestion = (key: ReadyKey): ChecklistQuestion => ({ id: `ready:${key}`, text: "", readyKey: key })

/** The list a company has until it writes its own. */
export const READY_CHECKLIST: readonly ChecklistQuestion[] = READY_KEYS.map(readyQuestion)

const CUSTOM_ID = /^q_[a-z0-9]{6,20}$/u

/** One line, single spaces: what is stored and what is compared. */
function tidy(text: string): string {
  return text.replace(/\s+/gu, " ").trim()
}

/** Letters and digits only, no case: «Sağollaşdı.» and «sağollaşdı» are one question. */
function folded(text: string): string {
  return tidy(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
}

export type ChecklistProblem = "TOO_MANY" | "TEXT_SHORT" | "TEXT_LONG" | "DUPLICATE" | "NOT_A_QUESTION"

export type ChecklistInput = Array<{ id?: unknown; text?: unknown; readyKey?: unknown }>

/**
 * The list as it will be stored, or what is wrong with it and where. A ready question is kept by its key and
 * once; a question of the company's own keeps its id across saves (its answers of earlier calls stay its own)
 * and gets a new one when it is new. An empty list is a list: the company asks nothing.
 */
export function checklistFromInput(input: unknown, newId: () => string):
  | { ok: true; questions: ChecklistQuestion[] }
  | { ok: false; problem: ChecklistProblem; index: number } {
  if (!Array.isArray(input)) return { ok: false, problem: "NOT_A_QUESTION", index: 0 }
  if (input.length > CHECKLIST_MAX_QUESTIONS) return { ok: false, problem: "TOO_MANY", index: CHECKLIST_MAX_QUESTIONS }
  const questions: ChecklistQuestion[] = []
  const ids = new Set<string>()
  const texts = new Set<string>()
  for (const [index, entry] of (input as ChecklistInput).entries()) {
    if (!entry || typeof entry !== "object") return { ok: false, problem: "NOT_A_QUESTION", index }
    if (entry.readyKey !== undefined && entry.readyKey !== null) {
      if (!isReadyKey(entry.readyKey)) return { ok: false, problem: "NOT_A_QUESTION", index }
      const ready = readyQuestion(entry.readyKey)
      if (ids.has(ready.id)) return { ok: false, problem: "DUPLICATE", index }
      ids.add(ready.id)
      questions.push(ready)
      continue
    }
    if (typeof entry.text !== "string") return { ok: false, problem: "NOT_A_QUESTION", index }
    const text = tidy(entry.text)
    if ([...text].length < QUESTION_MIN_CHARS) return { ok: false, problem: "TEXT_SHORT", index }
    if ([...text].length > QUESTION_MAX_CHARS) return { ok: false, problem: "TEXT_LONG", index }
    const key = folded(text)
    if (!key) return { ok: false, problem: "TEXT_SHORT", index }
    if (texts.has(key)) return { ok: false, problem: "DUPLICATE", index }
    texts.add(key)
    let id = typeof entry.id === "string" && CUSTOM_ID.test(entry.id) && !ids.has(entry.id) ? entry.id : ""
    while (!id || ids.has(id)) id = newId()
    ids.add(id)
    questions.push({ id, text, readyKey: null })
  }
  return { ok: true, questions }
}

/**
 * The list an organization's settings hold (`settings.callQuality.checklist.questions`). Nothing saved — the
 * ready list. Whatever is stored is read as carefully as input: a question that cannot be one is left out.
 */
export function readChecklist(settings: unknown): { questions: ChecklistQuestion[]; own: boolean } {
  const stored = (settings as { callQuality?: { checklist?: { questions?: unknown } } } | null)?.callQuality?.checklist?.questions
  if (!Array.isArray(stored)) return { questions: [...READY_CHECKLIST], own: false }
  const questions: ChecklistQuestion[] = []
  const ids = new Set<string>()
  for (const entry of stored.slice(0, CHECKLIST_MAX_QUESTIONS) as ChecklistInput) {
    if (!entry || typeof entry !== "object") continue
    if (isReadyKey(entry.readyKey)) {
      const ready = readyQuestion(entry.readyKey)
      if (!ids.has(ready.id)) questions.push(ready)
      ids.add(ready.id)
    } else if (typeof entry.id === "string" && CUSTOM_ID.test(entry.id) && typeof entry.text === "string" && tidy(entry.text) && !ids.has(entry.id)) {
      questions.push({ id: entry.id, text: tidy(entry.text).slice(0, QUESTION_MAX_CHARS * 2), readyKey: null })
      ids.add(entry.id)
    }
  }
  return { questions, own: true }
}

export const isMeasuredQuestion = (question: { readyKey: ReadyKey | null }): boolean =>
  question.readyKey !== null && READY_QUESTIONS[question.readyKey].measured

/** What the model is asked: the questions it can answer from the words, numbered from 1 in the list's order. */
export function askedQuestions(questions: readonly ChecklistQuestion[]): Array<{ n: number; question: ChecklistQuestion; ask: string }> {
  return questions
    .filter((question) => !isMeasuredQuestion(question))
    .map((question, index) => ({ n: index + 1, question, ask: question.readyKey ? READY_QUESTIONS[question.readyKey].ask : question.text }))
}

export const ANSWER_VALUES = ["yes", "no", "na", "unknown"] as const
export type AnswerValue = (typeof ANSWER_VALUES)[number]
/** What a supervisor may set: a person always knows which of the three it is. */
export const DECIDED_ANSWERS = ["yes", "no", "na"] as const
export type DecidedAnswer = (typeof DECIDED_ANSWERS)[number]

export function isDecidedAnswer(value: unknown): value is DecidedAnswer {
  return typeof value === "string" && (DECIDED_ANSWERS as readonly string[]).includes(value)
}

/** One answer of the model, before any of it is believed. `q` is the question's number among those asked. */
export interface RawChecklistAnswer {
  q: number
  answer: string
  turn: number
  quote: string
}

/** An answer as it is stored for a call (`call_quality_answers`). */
export interface ChecklistAnswer {
  questionId: string
  position: number
  /** The question as it was asked: the company's words, or "" for a ready question (shown by `readyKey`). */
  text: string
  readyKey: ReadyKey | null
  from: "said" | "measured"
  answer: AnswerValue
  /** The transcript's own words: the operator's for a «yes», whoever's showed the occasion for a «no». */
  quote: string | null
  turnIndex: number | null
  /** For the measured question: the number it stands on. */
  measure: number | null
}

/**
 * A greeting or a goodbye is a word or two («Salam», «Пока»): shorter than a quote has to be to be looked for
 * across a whole call. So short words stand only in the very turn the model named, and only an operator's.
 */
const SHORT_QUOTE_MIN_LETTERS = 3

function operatorWords(turns: readonly CallTurn[], turn: number, quote: string): { turn: number; quote: string } | null {
  const found = locateQuote(turns, "operator", turn, quote)
  if (found) return found
  const named = turns[turn]
  if (!named || !speaksForOperator(turns, named)) return null
  const short = quoteInText(named.text, quote, SHORT_QUOTE_MIN_LETTERS)
  return short ? { turn, quote: short } : null
}

/**
 * The answers of one call. `raw` is what the model said (null — it said nothing about the checklist: every
 * question it would have answered is «unknown», none is guessed). `sawAll` false — the model was shown a part
 * of the call (`shownWhole` in read.ts): what it found stands, what it did not find proves nothing.
 */
export function answerChecklist(
  questions: readonly ChecklistQuestion[],
  raw: readonly RawChecklistAnswer[] | null | undefined,
  turns: readonly CallTurn[],
  timeline: CallTimeline | null,
  sawAll = true,
): ChecklistAnswer[] {
  const asked = new Map(askedQuestions(questions).map((entry) => [entry.question.id, entry.n]))
  const byNumber = new Map<number, RawChecklistAnswer>()
  for (const entry of raw ?? []) {
    const n = Number(entry?.q)
    if (Number.isInteger(n) && !byNumber.has(n)) byNumber.set(n, entry)
  }
  return questions.map((question, position): ChecklistAnswer => {
    const base = { questionId: question.id, position, text: question.text, readyKey: question.readyKey }
    if (isMeasuredQuestion(question)) {
      if (!timeline) return { ...base, from: "measured", answer: "unknown", quote: null, turnIndex: null, measure: null }
      return { ...base, from: "measured", answer: interruptsOften(timeline.timed) ? "no" : "yes", quote: null, turnIndex: null, measure: timeline.timed.operatorInterruptions }
    }
    const said = byNumber.get(asked.get(question.id) ?? -1)
    const unknown: ChecklistAnswer = { ...base, from: "said", answer: "unknown", quote: null, turnIndex: null, measure: null }
    if (!said) return unknown
    const turn = Number(said.turn) - 1
    const quote = typeof said.quote === "string" ? said.quote : ""
    if (said.answer === "yes") {
      // The operator's own words, or it is not a «yes».
      const found = quote ? operatorWords(turns, turn, quote) : null
      return found ? { ...base, from: "said", answer: "yes", quote: found.quote, turnIndex: found.turn, measure: null } : unknown
    }
    if (said.answer === "no") {
      // Nobody can say what was not said in the turns they were not shown.
      if (!sawAll) return unknown
      // The occasion, if the model showed one — in whoever's turn it was said.
      const found = quote ? locateQuote(turns, null, turn, quote) : null
      return { ...base, from: "said", answer: "no", quote: found?.quote ?? null, turnIndex: found?.turn ?? null, measure: null }
    }
    if (said.answer === "na") return { ...base, from: "said", answer: "na", quote: null, turnIndex: null, measure: null }
    return unknown
  })
}

export interface ChecklistScore {
  yes: number
  no: number
  /** «Yes» of what could be answered, 0–100; null when nothing could. */
  share: number | null
}

/** «5 of 7»: only what was answered «yes» or «no» counts — neither «no occasion» nor «unknown» is a mark. */
export function scoreOf(answers: ReadonlyArray<{ answer: string }>): ChecklistScore {
  let yes = 0
  let no = 0
  for (const { answer } of answers) {
    if (answer === "yes") yes += 1
    else if (answer === "no") no += 1
  }
  return { yes, no, share: yes + no === 0 ? null : Math.round((yes / (yes + no)) * 100) }
}

/** A dispute's note and a supervisor's reply: a sentence or two, not a letter. */
export const DISPUTE_NOTE_MIN_CHARS = 3
export const DISPUTE_NOTE_MAX_CHARS = 500

/** The supervisor's agreement with the AI is shown once this many answers of checked calls were looked at. */
export const AGREEMENT_MIN_ANSWERS = 20
