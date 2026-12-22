/**
 * What the «Söhbət analitikası» page reads and the one thing it writes: the supervisor's word on a signal.
 *
 * Every read names the organization and the calls this person may see — the rule this page has always had:
 * a manager sees the team's calls, anyone else only their own. The numbers of the tiles and the queue are
 * counted from the same rows, so they cannot disagree with each other.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { isManagerOrAbove } from "@/lib/constants"
import { DEMO_AUDIT_VIA } from "@/lib/voice-agent/line-or-demo-call"
import { readStoredTimings } from "@/lib/calls/call-timeline"
import { isReadyKey, scoreOf, type AnswerValue, type ReadyKey } from "./checklist"
import { QUALITY_LOOKBACK_DAYS, notDemoCall, speakerLabelledCall } from "./run"
import { turnsOfTranscript } from "./turns"
import {
  ATTENTION_SEVERITIES,
  SIGNAL_KINDS,
  SIGNAL_KIND_LIST,
  TILE_SIGNALS,
  TRUST_MIN_REVIEWED,
  isSignalKind,
  isTileFilter,
  measuredSignalFact,
  type BoardFilter,
  type CallQualityResult,
  type CallTurn,
  type Mood,
  type SignalArea,
  type SignalKind,
  type SignalSeverity,
  type SignalStatus,
  type Speaker,
} from "./types"

export const BOARD_MAX_DAYS = 90
export const BOARD_DEFAULT_DAYS = 7
/** Calls shown in the queue; the tiles count all of them. */
export const BOARD_CALLS = 60
/** Signals read for one board. Past it the queue says so instead of showing a part as the whole. */
const SIGNAL_SCAN_CAP = 3000
const TRUST_WINDOW_DAYS = 180

export interface Reader {
  organizationId: string
  role: string
  userId: string
}

/** The calls this person may see here. */
export function callsOf(reader: Reader): Prisma.CallLogWhereInput {
  return isManagerOrAbove(reader.role) ? {} : { userId: reader.userId || "__no_user__" }
}

/**
 * The calls this person may OPEN: their own, and a call a supervisor kept as an example for the team — that
 * is what an example is for. The queue and the tiles still count only their own.
 */
export function openableCallsOf(reader: Reader): Prisma.CallLogWhereInput {
  return isManagerOrAbove(reader.role) ? {} : { OR: [{ userId: reader.userId || "__no_user__" }, { quality: { is: { exampleAt: { not: null } } } }] }
}

/** Who may say «right» or «a mistake» about a signal: the supervisor, not the person the signal is about. */
export function mayReviewSignals(role: string): boolean {
  return isManagerOrAbove(role)
}

const SEVERITY_ORDER: Record<SignalSeverity, number> = { critical: 0, warning: 1, info: 2, good: 3 }

/**
 * Which signal of a call comes first: the most serious; of two equally serious, the one somebody SAID before
 * the one worked out from the course of the conversation («said they would complain» names the call better
 * than «left upset»); then the order of the kinds' list.
 */
export function signalRank(signal: { kind: SignalKind; severity: SignalSeverity }): number {
  return SEVERITY_ORDER[signal.severity] * 100 + (SIGNAL_KINDS[signal.kind].from === "said" ? 0 : 50) + SIGNAL_KIND_LIST.indexOf(signal.kind)
}
const bySignalRank = (a: BoardSignal, b: BoardSignal) => signalRank(a) - signalRank(b)

export interface BoardSignal {
  id: string
  kind: SignalKind
  area: SignalArea
  severity: SignalSeverity
  speaker: Speaker | null
  quote: string | null
  turnIndex: number | null
  status: SignalStatus
  /**
   * For a signal that was measured, not said: its number (times the operator spoke over the customer, seconds
   * nobody spoke) and where in the recording it is, in milliseconds. Null for every other signal.
   */
  measure: { value: number; atMs: number | null } | null
}

export interface BoardCall {
  id: string
  direction: string
  callMode: string
  customer: string
  contactId: string | null
  operator: string | null
  durationSeconds: number | null
  at: string
  summary: string | null
  moodStart: Mood | null
  moodEnd: Mood | null
  signals: BoardSignal[]
}

export interface BoardTiles {
  /** Finished calls with a transcript that says who spoke — what the analysis can read. */
  readable: number
  /** Calls the analysis has looked at: with a verdict, or set aside as too short to judge. */
  analysed: number
  attention: number
  urgent: number
  leftUpset: number
  saved: number
  complaintIntent: number
  operatorConduct: number
}

export interface BoardTrust {
  kind: SignalKind
  confirmed: number
  dismissed: number
  /** Share confirmed, 0–100; null until enough were reviewed. */
  share: number | null
}

export interface Board {
  days: number
  tiles: BoardTiles
  calls: BoardCall[]
  /** More calls matched than the queue shows. */
  more: boolean
  trust: BoardTrust[]
  mayReview: boolean
}

export type { BoardFilter } from "./types"

// The application's `prisma` is untyped (src/lib/prisma.ts): every read below names the rows it returns.
interface SignalFields {
  id: string
  kind: string
  area: string
  severity: string
  speaker: string | null
  quote: string | null
  turnIndex: number | null
  status: string
}
interface SignalRow extends SignalFields {
  callLogId: string
  call: { createdAt: Date }
}
interface TrustRow {
  kind: string
  status: string
  _count: { _all: number }
}
interface CallFields {
  id: string
  direction: string
  callMode: string
  fromNumber: string
  toNumber: string
  duration: number | null
  createdAt: Date
  contactId: string | null
  userId: string | null
  insights: unknown
  contact: { fullName: string | null } | null
}
interface BoardCallRow extends CallFields {
  quality: { moodStart: number | null; moodEnd: number | null; result: unknown } | null
}
interface AnswerFields {
  id: string
  questionId: string
  position: number
  text: string
  readyKey: string | null
  from: string
  aiAnswer: string
  answer: string
  quote: string | null
  turnIndex: number | null
  measure: number | null
  changedById: string | null
  changedAt: Date | null
  disputeStatus: string | null
  disputeNote: string | null
  disputedAt: Date | null
  disputeReply: string | null
}
interface CardCallRow extends CallFields {
  consentAudit: unknown
  transcription: string | null
  recordingUrl: string | null
  trackRecording: { state: string; turns: unknown } | null
  quality: {
    status: string; moodStart: number | null; moodEnd: number | null; moodWorst: number | null; outcome: string | null; result: unknown
    checklistReviewedById: string | null; checklistReviewedAt: Date | null; exampleAt: Date | null
  } | null
  qualitySignals: SignalFields[]
  qualityAnswers: AnswerFields[]
}

/** `result` is the call's stored analysis: a measured signal reads its number from it. */
const signalView = (row: SignalFields, result: unknown): BoardSignal | null =>
  isSignalKind(row.kind)
    ? {
        id: row.id, kind: row.kind, area: row.area as SignalArea, severity: row.severity as SignalSeverity, speaker: row.speaker as Speaker | null,
        quote: row.quote, turnIndex: row.turnIndex, status: row.status as SignalStatus,
        measure: measuredSignalFact(row.kind, (result as CallQualityResult | null)?.timed),
      }
    : null

function customerOf(call: { direction: string; fromNumber: string; toNumber: string; contact: { fullName: string | null } | null }): string {
  return call.contact?.fullName?.trim() || (call.direction === "outbound" ? call.toNumber : call.fromNumber)
}

function summaryOf(insights: unknown): string | null {
  const summary = (insights as { summary?: unknown } | null)?.summary
  return typeof summary === "string" && summary.trim() ? summary : null
}

function trustOf(rows: TrustRow[]): BoardTrust[] {
  const byKind = new Map<SignalKind, { confirmed: number; dismissed: number }>()
  for (const row of rows) {
    if (!isSignalKind(row.kind)) continue
    const entry = byKind.get(row.kind) ?? { confirmed: 0, dismissed: 0 }
    if (row.status === "confirmed") entry.confirmed += row._count._all
    if (row.status === "dismissed") entry.dismissed += row._count._all
    byKind.set(row.kind, entry)
  }
  return [...byKind.entries()]
    .map(([kind, { confirmed, dismissed }]) => {
      const reviewed = confirmed + dismissed
      return { kind, confirmed, dismissed, share: reviewed >= TRUST_MIN_REVIEWED ? Math.round((confirmed / reviewed) * 100) : null }
    })
    .sort((a, b) => b.confirmed + b.dismissed - (a.confirmed + a.dismissed))
}

/** What the tiles count: calls, by the signals that stand. The weekly report counts with the same function. */
export function countSignalTiles(rows: ReadonlyArray<{ callLogId: string; kind: string; area: string; severity: string; status: string }>): Omit<BoardTiles, "readable" | "analysed"> {
  // A signal the supervisor called a mistake is not counted anywhere.
  const standing = rows.filter((row) => row.status !== "dismissed")
  const callsWith = (test: (row: (typeof rows)[number]) => boolean) => new Set(standing.filter(test).map((row) => row.callLogId)).size
  const open = (row: (typeof rows)[number]) => row.status === "open"
  return {
    attention: callsWith((row) => open(row) && ATTENTION_SEVERITIES.includes(row.severity as SignalSeverity)),
    urgent: callsWith((row) => open(row) && row.severity === "critical"),
    leftUpset: callsWith(TILE_SIGNALS.left_upset),
    saved: callsWith((row) => row.kind === "saved_call"),
    complaintIntent: callsWith(TILE_SIGNALS.complaint),
    operatorConduct: callsWith(TILE_SIGNALS.conduct),
  }
}

export async function readBoard(input: Reader & { days: number; filter: BoardFilter; now?: Date }): Promise<Board> {
  const now = input.now ?? new Date()
  const days = Math.min(Math.max(Math.trunc(input.days) || BOARD_DEFAULT_DAYS, 1), BOARD_MAX_DAYS)
  const callWhere: Prisma.CallLogWhereInput = {
    organizationId: input.organizationId,
    createdAt: { gte: new Date(now.getTime() - days * 86_400_000) },
    ...callsOf(input),
  }

  const readableWhere: Prisma.CallLogWhereInput = { ...callWhere, AND: [speakerLabelledCall, notDemoCall] }

  const [readable, analysed, signalRows, trustRows]: [number, number, SignalRow[], TrustRow[]] = await Promise.all([
    prisma.callLog.count({ where: readableWhere }),
    // Of the calls the analysis can read — the same calls, so «analysed» never exceeds «readable».
    prisma.callQuality.count({ where: { organizationId: input.organizationId, status: { in: ["analysed", "not_enough"] }, call: readableWhere } }),
    prisma.callQualitySignal.findMany({
      where: { organizationId: input.organizationId, call: callWhere },
      select: { id: true, callLogId: true, kind: true, area: true, severity: true, speaker: true, quote: true, turnIndex: true, status: true, call: { select: { createdAt: true } } },
      orderBy: { createdAt: "desc" },
      take: SIGNAL_SCAN_CAP,
    }),
    // How often the supervisors agreed with each kind — the organization's, so only for those who review.
    mayReviewSignals(input.role)
      ? prisma.callQualitySignal.groupBy({
          by: ["kind", "status"],
          where: { organizationId: input.organizationId, status: { in: ["confirmed", "dismissed"] }, reviewedAt: { gte: new Date(now.getTime() - TRUST_WINDOW_DAYS * 86_400_000) } },
          _count: { _all: true },
        })
      : [],
  ])

  const open = (row: SignalRow) => row.status === "open"
  const tiles: BoardTiles = { readable, analysed, ...countSignalTiles(signalRows) }

  const wanted = (row: SignalRow): boolean => {
    // A tile's calls are picked by the test that counted the tile: its number is the number of rows.
    if (isTileFilter(input.filter)) return row.status !== "dismissed" && TILE_SIGNALS[input.filter](row)
    if (input.filter === "all") return row.status !== "dismissed"
    if (input.filter === "good") return row.area === "good" && row.status !== "dismissed"
    if (!open(row) || !ATTENTION_SEVERITIES.includes(row.severity as SignalSeverity)) return false
    return input.filter === "attention" || row.area === input.filter
  }
  const byCall = new Map<string, { worst: number; at: number }>()
  for (const row of signalRows) {
    if (!wanted(row)) continue
    const entry = byCall.get(row.callLogId) ?? { worst: 9, at: row.call.createdAt.getTime() }
    entry.worst = Math.min(entry.worst, SEVERITY_ORDER[row.severity as SignalSeverity] ?? 9)
    byCall.set(row.callLogId, entry)
  }
  const ordered = [...byCall.entries()].sort((a, b) => a[1].worst - b[1].worst || b[1].at - a[1].at)
  const shown = ordered.slice(0, BOARD_CALLS).map(([id]) => id)

  const callRows: BoardCallRow[] = shown.length === 0 ? [] : await prisma.callLog.findMany({
    where: { ...callWhere, id: { in: shown } },
    select: {
      id: true, direction: true, callMode: true, fromNumber: true, toNumber: true, duration: true, createdAt: true, contactId: true, userId: true, insights: true,
      contact: { select: { fullName: true } },
      quality: { select: { moodStart: true, moodEnd: true, result: true } },
    },
  })
  const operatorIds = [...new Set(callRows.map((call) => call.userId).filter((id): id is string => Boolean(id)))]
  const operators: Array<{ id: string; name: string | null }> = operatorIds.length === 0 ? [] : await prisma.user.findMany({
    where: { organizationId: input.organizationId, id: { in: operatorIds } },
    select: { id: true, name: true },
  })
  const operatorName = new Map(operators.map((user) => [user.id, user.name]))
  const callById = new Map(callRows.map((call) => [call.id, call]))

  const calls: BoardCall[] = shown.flatMap((id) => {
    const call = callById.get(id)
    if (!call) return []
    const signals = signalRows
      .filter((row) => row.callLogId === id && row.status !== "dismissed")
      .flatMap((row) => signalView(row, call.quality?.result) ?? [])
      .sort(bySignalRank)
    return [{
      id: call.id,
      direction: call.direction,
      callMode: call.callMode,
      customer: customerOf(call),
      contactId: call.contactId,
      operator: call.userId ? operatorName.get(call.userId) ?? null : null,
      durationSeconds: call.duration,
      at: call.createdAt.toISOString(),
      summary: summaryOf(call.insights),
      moodStart: (call.quality?.moodStart ?? null) as Mood | null,
      moodEnd: (call.quality?.moodEnd ?? null) as Mood | null,
      signals,
    }]
  })

  return { days, tiles, calls, more: ordered.length > BOARD_CALLS || signalRows.length >= SIGNAL_SCAN_CAP, trust: trustOf(trustRows), mayReview: mayReviewSignals(input.role) }
}

export type CallCardState =
  | "analysed" | "not_enough" | "failed" | "waiting" | "unreadable" | "outside"
  | "transcribing" | "untranscribed" | "no_speech"

/** What to say about a call's analysis. Never «on its way» for a call the job will not take. */
function cardState(call: CardCallRow, turns: CallTurn[], now: Date): CallCardState {
  // A person's call that was recorded as two tracks: first it has to become words.
  const recording = call.callMode === "ai" ? null : call.trackRecording?.state ?? null
  if (recording && recording !== "transcribed") {
    return recording === "failed" ? "untranscribed" : recording === "no_speech" ? "no_speech" : "transcribing"
  }
  if (turns.length === 0) return "unreadable"
  if (call.quality) return call.quality.status as CallCardState
  const demo = (call.consentAudit as { via?: unknown } | null)?.via === DEMO_AUDIT_VIA
  const old = call.createdAt.getTime() < now.getTime() - QUALITY_LOOKBACK_DAYS * 86_400_000
  const taken = call.callMode === "ai" || recording === "transcribed"
  return !taken || demo || old ? "outside" : "waiting"
}

/** One question of the checklist as it stands for a call. */
export interface CardAnswer {
  id: string
  questionId: string
  /** A ready question is shown by its key, in the reader's language; any other by `text`. */
  readyKey: ReadyKey | null
  text: string
  from: "said" | "measured"
  /** What stands: the AI's answer until a supervisor changed it. */
  answer: AnswerValue
  aiAnswer: AnswerValue
  quote: string | null
  turnIndex: number | null
  /** For the measured question: the number it stands on. */
  measure: number | null
  /** A supervisor changed the AI's answer. */
  changed: { at: string; by: string | null } | null
  /** The operator's disagreement; null — none, or the reader is neither the operator nor a supervisor. */
  dispute: { status: "open" | "accepted" | "declined"; note: string; reply: string | null; at: string } | null
}

export interface CardChecklist {
  answers: CardAnswer[]
  yes: number
  no: number
  /** A supervisor went through the list: what they did not change, they agreed with. */
  reviewed: { at: string; by: string | null } | null
  /** The reader is a supervisor: may change an answer and decide a disagreement. */
  mayChange: boolean
  /** The reader is the person who took this call: may disagree with an answer. */
  mayDispute: boolean
}

export interface CallCard {
  id: string
  direction: string
  callMode: string
  customer: string
  contactId: string | null
  operator: string | null
  durationSeconds: number | null
  at: string
  hasRecording: boolean
  summary: string | null
  topics: string[]
  /**
   * analysed | not_enough | failed | waiting (its turn will come) | unreadable (the text does not say who
   * spoke) | outside (a call the analysis does not take: a person's that was not recorded as two tracks, a
   * demo, older than its window) | transcribing (recorded, its words are on their way) | untranscribed (its
   * words could not be made out) | no_speech (recorded, and nobody spoke).
   */
  state: CallCardState
  /** When each turn was said, in milliseconds of the recording — [from, to] a turn; null when the call has no such times. */
  timings: Array<[number, number]> | null
  moodStart: Mood | null
  moodEnd: Mood | null
  moodWorst: Mood | null
  outcome: string | null
  result: CallQualityResult | null
  /** The transcript grew after it was analysed: the turn numbers of the analysis may no longer fit it. */
  transcriptChanged: boolean
  turns: CallTurn[]
  signals: BoardSignal[]
  mayReview: boolean
  /** The company's checklist as answered for this call; null — the call has none (not analysed, or analysed before the list). */
  checklist: CardChecklist | null
  /** A supervisor kept the call as an example for the team. */
  example: boolean
  /** The reader took this call themselves. */
  mine: boolean
}

const ANSWERS: readonly string[] = ["yes", "no", "na", "unknown"]
const asAnswer = (value: string): AnswerValue => (ANSWERS.includes(value) ? (value as AnswerValue) : "unknown")

function checklistView(call: CardCallRow, reader: Reader, nameOf: Map<string, string | null>): CardChecklist | null {
  if (call.quality?.status !== "analysed" || call.qualityAnswers.length === 0) return null
  const supervisor = mayReviewSignals(reader.role)
  const own = call.callMode !== "ai" && Boolean(reader.userId) && call.userId === reader.userId
  const answers = [...call.qualityAnswers].sort((a, b) => a.position - b.position).map((row): CardAnswer => {
    const status = row.disputeStatus
    return {
      id: row.id,
      questionId: row.questionId,
      readyKey: isReadyKey(row.readyKey) ? row.readyKey : null,
      text: row.text,
      from: row.from === "measured" ? "measured" : "said",
      answer: asAnswer(row.answer),
      aiAnswer: asAnswer(row.aiAnswer),
      quote: row.quote,
      turnIndex: row.turnIndex,
      measure: row.measure,
      changed: row.changedAt ? { at: row.changedAt.toISOString(), by: row.changedById ? nameOf.get(row.changedById) ?? null : null } : null,
      // What an operator wrote to their supervisor is theirs and the supervisor's, not a visitor's of an example.
      dispute: (supervisor || own) && row.disputedAt && (status === "open" || status === "accepted" || status === "declined")
        ? { status, note: row.disputeNote ?? "", reply: row.disputeReply, at: row.disputedAt.toISOString() }
        : null,
    }
  })
  const { yes, no } = scoreOf(answers)
  const reviewedAt = call.quality.checklistReviewedAt
  return {
    answers,
    yes,
    no,
    reviewed: reviewedAt ? { at: reviewedAt.toISOString(), by: call.quality.checklistReviewedById ? nameOf.get(call.quality.checklistReviewedById) ?? null : null } : null,
    mayChange: supervisor,
    mayDispute: own && !supervisor,
  }
}

export async function readCallCard(input: Reader & { callId: string; now?: Date }): Promise<CallCard | null> {
  const call: CardCallRow | null = await prisma.callLog.findFirst({
    where: { id: input.callId, organizationId: input.organizationId, ...openableCallsOf(input) },
    select: {
      id: true, direction: true, callMode: true, fromNumber: true, toNumber: true, duration: true, createdAt: true, contactId: true, userId: true,
      insights: true, transcription: true, recordingUrl: true, consentAudit: true,
      trackRecording: { select: { state: true, turns: true } },
      contact: { select: { fullName: true } },
      quality: { select: { status: true, moodStart: true, moodEnd: true, moodWorst: true, outcome: true, result: true, checklistReviewedById: true, checklistReviewedAt: true, exampleAt: true } },
      qualitySignals: { select: { id: true, kind: true, area: true, severity: true, speaker: true, quote: true, turnIndex: true, status: true } },
      qualityAnswers: {
        select: {
          id: true, questionId: true, position: true, text: true, readyKey: true, from: true, aiAnswer: true, answer: true, quote: true, turnIndex: true, measure: true,
          changedById: true, changedAt: true, disputeStatus: true, disputeNote: true, disputedAt: true, disputeReply: true,
        },
      },
    },
  })
  if (!call) return null
  // The operator, and the supervisors named on the checklist — one read for all of them.
  const named = new Set<string>()
  if (call.userId) named.add(call.userId)
  if (call.quality?.checklistReviewedById) named.add(call.quality.checklistReviewedById)
  for (const answer of call.qualityAnswers) if (answer.changedById) named.add(answer.changedById)
  const people: Array<{ id: string; name: string | null }> = named.size === 0 ? [] : await prisma.user.findMany({
    where: { organizationId: input.organizationId, id: { in: [...named] } },
    select: { id: true, name: true },
  })
  const nameOf = new Map(people.map((user) => [user.id, user.name]))
  const operator = call.userId ? nameOf.get(call.userId) ?? null : null
  const turns = turnsOfTranscript(call.transcription)
  const result = call.quality?.status === "analysed" ? (call.quality.result as unknown as CallQualityResult | null) : null
  const topics = (call.insights as { topics?: unknown } | null)?.topics
  // One time a line of the transcript: with another number of lines they are not this transcript's.
  const stored = call.callMode === "ai" ? null : readStoredTimings(call.trackRecording?.turns)
  const timings = stored && stored.length === turns.length && turns.length > 0 ? stored.map(([, from, to]): [number, number] => [from, to]) : null
  return {
    id: call.id,
    direction: call.direction,
    callMode: call.callMode,
    customer: customerOf(call),
    contactId: call.contactId,
    operator,
    durationSeconds: call.duration,
    at: call.createdAt.toISOString(),
    hasRecording: Boolean(call.recordingUrl),
    summary: summaryOf(call.insights),
    topics: Array.isArray(topics) ? topics.filter((topic): topic is string => typeof topic === "string").slice(0, 8) : [],
    state: cardState(call, turns, input.now ?? new Date()),
    timings,
    moodStart: (call.quality?.moodStart ?? null) as Mood | null,
    moodEnd: (call.quality?.moodEnd ?? null) as Mood | null,
    moodWorst: (call.quality?.moodWorst ?? null) as Mood | null,
    outcome: call.quality?.outcome ?? null,
    result,
    transcriptChanged: Boolean(result && result.turns !== turns.length),
    turns,
    signals: call.qualitySignals.flatMap((row) => signalView(row, call.quality?.result) ?? []).sort(bySignalRank),
    mayReview: mayReviewSignals(input.role),
    checklist: checklistView(call, input, nameOf),
    example: Boolean(call.quality?.exampleAt),
    mine: Boolean(input.userId) && call.userId === input.userId,
  }
}

/**
 * The supervisor's word on one signal: «right», «a mistake», or back to undecided. Only a signal of this
 * organization, on a call this person may see. False — no such signal for them.
 */
export async function reviewSignal(input: Reader & { signalId: string; status: SignalStatus; now?: Date }): Promise<boolean> {
  const decided = input.status !== "open"
  const changed: { count: number } = await prisma.callQualitySignal.updateMany({
    where: { id: input.signalId, organizationId: input.organizationId, call: callsOf(input) },
    data: { status: input.status, reviewedById: decided ? input.userId : null, reviewedAt: decided ? input.now ?? new Date() : null },
  })
  return changed.count === 1
}
