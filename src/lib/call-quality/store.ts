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
function callsOf(reader: Reader): Prisma.CallLogWhereInput {
  return isManagerOrAbove(reader.role) ? {} : { userId: reader.userId || "__no_user__" }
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
function signalRank(signal: { kind: SignalKind; severity: SignalSeverity }): number {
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
interface CardCallRow extends CallFields {
  consentAudit: unknown
  transcription: string | null
  recordingUrl: string | null
  trackRecording: { state: string; turns: unknown } | null
  quality: { status: string; moodStart: number | null; moodEnd: number | null; moodWorst: number | null; outcome: string | null; result: unknown } | null
  qualitySignals: SignalFields[]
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

  // A signal the supervisor called a mistake is not counted anywhere.
  const standing = signalRows.filter((row) => row.status !== "dismissed")
  const callsWith = (test: (row: SignalRow) => boolean) => new Set(standing.filter(test).map((row) => row.callLogId)).size
  const open = (row: SignalRow) => row.status === "open"
  const tiles: BoardTiles = {
    readable,
    analysed,
    attention: callsWith((row) => open(row) && ATTENTION_SEVERITIES.includes(row.severity as SignalSeverity)),
    urgent: callsWith((row) => open(row) && row.severity === "critical"),
    leftUpset: callsWith(TILE_SIGNALS.left_upset),
    saved: callsWith((row) => row.kind === "saved_call"),
    complaintIntent: callsWith(TILE_SIGNALS.complaint),
    operatorConduct: callsWith(TILE_SIGNALS.conduct),
  }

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
}

export async function readCallCard(input: Reader & { callId: string; now?: Date }): Promise<CallCard | null> {
  const call: CardCallRow | null = await prisma.callLog.findFirst({
    where: { id: input.callId, organizationId: input.organizationId, ...callsOf(input) },
    select: {
      id: true, direction: true, callMode: true, fromNumber: true, toNumber: true, duration: true, createdAt: true, contactId: true, userId: true,
      insights: true, transcription: true, recordingUrl: true, consentAudit: true,
      trackRecording: { select: { state: true, turns: true } },
      contact: { select: { fullName: true } },
      quality: { select: { status: true, moodStart: true, moodEnd: true, moodWorst: true, outcome: true, result: true } },
      qualitySignals: { select: { id: true, kind: true, area: true, severity: true, speaker: true, quote: true, turnIndex: true, status: true } },
    },
  })
  if (!call) return null
  const operatorRow: { name: string | null } | null = call.userId
    ? await prisma.user.findFirst({ where: { id: call.userId, organizationId: input.organizationId }, select: { name: true } })
    : null
  const operator = operatorRow?.name ?? null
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
