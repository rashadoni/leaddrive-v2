/**
 * Calls are analysed by themselves: a few every five minutes, riding the `commitment-escalation` tick of the
 * jobs process (no crontab line of its own — every minute of the schedule already starts fifteen jobs).
 *
 * Which calls: a finished call whose transcript says who spoke — a call the AI operator took, or a person's
 * call that was recorded as two tracks and transcribed (src/lib/calls/track-transcription.ts) — of the last
 * week, not a demo call, that has no analysis yet. Newest first, and no organization takes more than its share
 * of a run, so one busy line does not starve the others.
 *
 * A scheduled job that pays for AI marks its failures too (CLAUDE.md, the inbox-learning lesson of 2026-12-13:
 * one unreadable dialogue was re-read 4 000 times). A call the model could not read is tried again a quarter
 * of an hour later, three times in all, and then left alone. An organization whose AI is not available (no
 * key it may use, the monthly limit spent) or whose provider did not read the call at all (key refused, rate
 * limit, outage) is passed over without a mark: nothing was spent and nothing about the call failed.
 *
 * Call inside `runWithRlsBypass`: it reads the calls of every organization.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { isAiUnavailable } from "@/lib/ai/gateway"
import { DEMO_AUDIT_VIA, PHARMACY_CALLBACK_AUDIT_KEY, PHARMACY_PREVIEW_AUDIT_KEY } from "@/lib/voice-agent/line-or-demo-call"
import { readStoredTimed, readStoredTimings } from "@/lib/calls/call-timeline"
import { tellSupervisorsOfComplaint } from "./complaint-notice"
import { answerChecklist, readChecklist, type ChecklistAnswer } from "./checklist"
import { CallReadingError, judgeCall, type CallTimeline } from "./derive"
import { readCallWithModel, shownWhole, type CallReader } from "./read"
import { scriptedSentencesFor } from "./scripted"
import { enoughToJudge, measureTurns, turnsOfTranscript } from "./turns"
import type { CallQualityVerdict } from "./types"

export const QUALITY_LOOKBACK_DAYS = 7
export const QUALITY_MAX_ATTEMPTS = 3
export const QUALITY_RETRY_AFTER_MS = 15 * 60_000
/** The first analysis has just been written; a transcript may still be growing (a call handed to a person and back). */
export const QUALITY_SETTLE_MS = 2 * 60_000
export const QUALITY_CALLS_PER_RUN = 8
export const QUALITY_CALLS_PER_ORG = 3
const ORGS_PER_RUN = 40
const RUN_BUDGET_MS = 4 * 60_000

export interface CallQualityRun {
  analysed: number
  notEnough: number
  failed: number
  /** Organizations whose AI was not available, or whose provider did not answer, this run. */
  unavailable: number
}

/**
 * Not a demo call. Spelled as three positive cases: `NOT (… = 'demo')` is NULL, not true, for the call that
 * has no audit at all, and would leave every ordinary call out.
 */
export const notDemoCall: Prisma.CallLogWhereInput = {
  OR: [
    { consentAudit: { equals: Prisma.AnyNull } },
    { consentAudit: { path: ["via"], equals: Prisma.AnyNull } },
    { consentAudit: { path: ["via"], not: DEMO_AUDIT_VIA } },
  ],
}

/**
 * A call whose transcript says who spoke — what the analysis can read. The AI operator's call is written that
 * way by the station; a person's call only when it was recorded as two tracks and transcribed from them.
 */
export const speakerLabelledCall: Prisma.CallLogWhereInput = {
  transcription: { not: null },
  OR: [
    { callMode: "ai", status: "completed" },
    { callMode: "human", trackRecording: { is: { state: "transcribed" } } },
  ],
}

function waitingCalls(now: Date): Prisma.CallLogWhereInput {
  return {
    transcription: { not: null },
    createdAt: { gte: new Date(now.getTime() - QUALITY_LOOKBACK_DAYS * 86_400_000) },
    AND: [
      notDemoCall,
      {
        OR: [
          // The AI operator's call, settled: its first analysis written, or the call over, a while ago. The order
          // line's calls get no first analysis at all (they are orders, not sales — call-result stops before it),
          // nor does a call the customer never spoke in; the end of the call is what says the transcript is whole
          // (owner, 2026-12-21: «мне нужно чтоб все звонки попадали»).
          {
            callMode: "ai",
            status: "completed",
            OR: [
              { insightsAt: { not: null, lte: new Date(now.getTime() - QUALITY_SETTLE_MS) } },
              { endedAt: { not: null, lte: new Date(now.getTime() - QUALITY_SETTLE_MS) } },
            ],
          },
          // A person's call: its transcript is whole the moment it is written.
          { callMode: "human", trackRecording: { is: { state: "transcribed" } } },
        ],
      },
      {
        OR: [
          { quality: { is: null } },
          { quality: { is: { status: "failed", attempts: { lt: QUALITY_MAX_ATTEMPTS }, updatedAt: { lte: new Date(now.getTime() - QUALITY_RETRY_AFTER_MS) } } } },
        ],
      },
    ],
  }
}

/**
 * The verdict, its signals and the checklist's answers, replacing whatever an earlier attempt left. One
 * transaction: a call is never shown half analysed.
 */
async function storeVerdict(call: { id: string; organizationId: string }, verdict: CallQualityVerdict, answers: readonly ChecklistAnswer[], model: string | null, at: Date) {
  const fields = {
    status: verdict.status,
    lastError: null,
    moodStart: verdict.moodStart,
    moodEnd: verdict.moodEnd,
    moodWorst: verdict.moodWorst,
    outcome: verdict.outcome,
    ...(verdict.result ? { result: verdict.result as unknown as Prisma.InputJsonValue } : {}),
    operatorInterruptions: verdict.result?.timed?.operatorInterruptions ?? null,
    model,
    analysedAt: at,
  }
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const row = await tx.callQuality.upsert({
      where: { callLogId: call.id },
      create: { organizationId: call.organizationId, callLogId: call.id, attempts: 1, ...fields },
      update: { attempts: { increment: 1 }, ...fields },
      select: { id: true },
    })
    await tx.callQualitySignal.deleteMany({ where: { qualityId: row.id } })
    if (verdict.signals.length > 0) {
      await tx.callQualitySignal.createMany({
        data: verdict.signals.map((signal) => ({
          organizationId: call.organizationId,
          callLogId: call.id,
          qualityId: row.id,
          kind: signal.kind,
          area: signal.area,
          severity: signal.severity,
          speaker: signal.speaker,
          quote: signal.quote,
          turnIndex: signal.turnIndex,
        })),
      })
    }
    await tx.callQualityAnswer.deleteMany({ where: { qualityId: row.id } })
    if (answers.length > 0) {
      await tx.callQualityAnswer.createMany({
        data: answers.map((answer) => ({
          organizationId: call.organizationId,
          callLogId: call.id,
          qualityId: row.id,
          questionId: answer.questionId,
          position: answer.position,
          text: answer.text,
          readyKey: answer.readyKey,
          from: answer.from,
          aiAnswer: answer.answer,
          answer: answer.answer,
          quote: answer.quote,
          turnIndex: answer.turnIndex,
          measure: answer.measure,
        })),
      })
    }
  })
}

async function storeFailure(call: { id: string; organizationId: string }, code: string) {
  await prisma.callQuality.upsert({
    where: { callLogId: call.id },
    create: { organizationId: call.organizationId, callLogId: call.id, status: "failed", attempts: 1, lastError: code },
    update: { status: "failed", attempts: { increment: 1 }, lastError: code },
  })
}

/**
 * The provider never read the call: its key was refused, it is rate-limited or down, or it could not be
 * reached. Nothing is wrong with the call and nothing was paid for, so the call keeps its attempts — an
 * outage of half an hour must not leave every call of that half hour without an analysis for good. A request
 * that timed out is not one of these: the call may be what is too long, and a call tried forever is the
 * unbounded retry this job must not have.
 */
function providerDidNotRead(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const { status, name } = error as { status?: unknown; name?: unknown }
  if (typeof status === "number") return status === 401 || status === 403 || status === 429 || status >= 500
  return name === "APIConnectionError"
}

/** A short name for what went wrong — never the model's text or the customer's words. */
function failureCode(error: unknown): string {
  if (error instanceof CallReadingError) return error.code
  if (error instanceof Error && error.name) return error.name.slice(0, 60)
  return "unknown"
}

/**
 * What was measured from the call's two tracks, when it has them and they still fit its transcript: the times
 * are one a line, and a transcript with another number of lines is not the one they were measured for.
 */
export function timelineOf(recording: { timed: unknown; turns: unknown } | null, turns: number): CallTimeline | null {
  const timed = readStoredTimed(recording?.timed)
  const timings = readStoredTimings(recording?.turns)
  return timed && timings && timings.length === turns ? { timed, timings } : null
}

/** The sentences the AI of this call was told to say; none on a person's call — a person's words are no one's script. */
function scriptedOf(call: { callMode: string | null; consentAudit: unknown; channelConfigId: string | null }, organizationSettings: unknown,
  channels: ReadonlyArray<{ id: string; settings: unknown }>): string[] {
  if (call.callMode !== "ai") return []
  const audit = (call.consentAudit && typeof call.consentAudit === "object" ? call.consentAudit : {}) as Record<string, unknown>
  const orderLine = audit[PHARMACY_PREVIEW_AUDIT_KEY] !== undefined || audit[PHARMACY_CALLBACK_AUDIT_KEY] !== undefined
  const channelSettings = channels.find((channel) => channel.id === call.channelConfigId)?.settings ?? null
  return scriptedSentencesFor({ orderLine, organizationSettings, channelSettings })
}

export async function runCallQuality(now: Date = new Date(), reader: CallReader = readCallWithModel): Promise<CallQualityRun> {
  const run: CallQualityRun = { analysed: 0, notEnough: 0, failed: 0, unavailable: 0 }
  const deadline = Date.now() + RUN_BUDGET_MS
  const where = waitingCalls(now)
  const organizations: Array<{ organizationId: string }> = await prisma.callLog.groupBy({
    by: ["organizationId"],
    where,
    _max: { createdAt: true },
    orderBy: { _max: { createdAt: "desc" } },
    take: ORGS_PER_RUN,
  })

  let read = 0
  for (const { organizationId } of organizations) {
    if (read >= QUALITY_CALLS_PER_RUN || Date.now() > deadline) break
    // The organization's checklist as it is now: a call is answered against the list of the day it is analysed.
    const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
    const { questions } = readChecklist(organization?.settings)
    const calls: Array<{ id: string; organizationId: string; createdAt: Date; userId: string | null; transcription: string | null; callMode: string | null; consentAudit: unknown;
      channelConfigId: string | null; trackRecording: { timed: unknown; turns: unknown } | null }> = await prisma.callLog.findMany({
      where: { ...where, organizationId },
      select: { id: true, organizationId: true, createdAt: true, userId: true, transcription: true, callMode: true, consentAudit: true, channelConfigId: true,
        trackRecording: { select: { timed: true, turns: true } } },
      orderBy: { createdAt: "desc" },
      take: QUALITY_CALLS_PER_ORG,
    })
    // What the AI of each call was told to say: its VoIP channel's texts (scripted.ts).
    const channelIds = [...new Set(calls.filter((call) => call.callMode === "ai").map((call) => call.channelConfigId).filter((id): id is string => Boolean(id)))]
    const channels: Array<{ id: string; settings: unknown }> = channelIds.length
      ? await prisma.channelConfig.findMany({ where: { id: { in: channelIds }, organizationId }, select: { id: true, settings: true } })
      : []
    for (const call of calls) {
      if (read >= QUALITY_CALLS_PER_RUN || Date.now() > deadline) break
      const turns = turnsOfTranscript(call.transcription)
      const timeline = timelineOf(call.trackRecording, turns.length)
      if (!enoughToJudge(measureTurns(turns))) {
        // Nothing to ask the model: too little was said. Costs nothing, so it does not count against the run.
        await storeVerdict(call, judgeCall(turns, null), [], null, now)
        run.notEnough += 1
        continue
      }
      try {
        read += 1
        const { reading, model } = await reader(call.organizationId, turns, questions)
        const verdict = judgeCall(turns, reading, timeline, scriptedOf(call, organization?.settings, channels))
        // A call that was not judged gets no checklist either: «not enough» is not seven «no».
        const answers = verdict.status === "analysed" ? answerChecklist(questions, reading.checklist, turns, timeline, shownWhole(turns)) : []
        await storeVerdict(call, verdict, answers, model, now)
        await tellSupervisorsOfComplaint(call, verdict.signals, organization?.settings, now)
        run.analysed += 1
      } catch (error) {
        if (isAiUnavailable(error) || providerDidNotRead(error)) {
          // Not this call's failure: leave the organization for this run, with no mark on the call.
          run.unavailable += 1
          read -= 1
          if (!isAiUnavailable(error)) console.warn("[call-quality] provider did not read", JSON.stringify({ organization: call.organizationId, error: failureCode(error) }))
          break
        }
        await storeFailure(call, failureCode(error))
        run.failed += 1
        console.warn("[call-quality] call not analysed", JSON.stringify({ call: call.id, error: failureCode(error) }))
      }
    }
  }
  return run
}
