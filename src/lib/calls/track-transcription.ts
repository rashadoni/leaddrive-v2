/**
 * A recorded call becomes a conversation that can be read: who said what, and when.
 *
 * A person's call arrives as two tracks (track-recordings.ts). Once the call is over this job, riding the
 * same tick as the conversation analysis:
 *
 *  1. mixes the tracks into the recording a person plays, and keeps it as any call recording is kept;
 *  2. finds where each side speaks, by the loudness of its own track (phone-audio.ts) — a measurement;
 *  3. has each piece of speech recognised, one piece at a time, and writes the call's transcript in the form
 *     the rest of the CRM already reads — «Müştəri: …» / «Operator: …» — with the time of every line beside it;
 *  4. deletes the two tracks.
 *
 * The speaker of a line is never a model's guess: it is the track the words were on.
 *
 * A job that pays for AI marks its failures (CLAUDE.md, the inbox-learning lesson): a call that could not be
 * transcribed is tried three times, a quarter of an hour apart, then left. That includes a provider that went
 * quiet PART of the way through a call: the pieces before it were paid for, and paying for them again every
 * five minutes is a bill, not a retry. An organization whose AI is not available is passed over without a
 * mark, and so is a call of which the provider read nothing at all — nothing about the call failed and nothing
 * was paid — but that call too waits its quarter of an hour, so the calls behind it get their turn.
 *
 * The recording a person plays does not wait for any of this: it is mixed as soon as both tracks are in,
 * whether or not there is an AI to read them.
 *
 * Call inside `runWithRlsBypass`: it reads every organization's recordings.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { aiKeyOrRefusal, isAiUnavailable, perMinuteCostUsd, UNIT_PRICING } from "@/lib/ai/gateway"
import { GEMINI_TRANSCRIBE_MODEL, pcm16Wav, transcribeGeminiAudio } from "@/lib/ai/gemini-speech"
import { measureTimeline, storedTimings, turnsOfUtterances, utterancesOf, type TimedTurn, type Utterance } from "./call-timeline"
import { decodeMulaw, encodeMulaw, mixTracks, mulawWave, pcm16At16k, speechSpans, PHONE_SAMPLE_RATE } from "./phone-audio"
import { storeStationRecording } from "./station-recordings"
import { deleteTracks, purgeAbandonedTracks, readTracks, TRACK_STALE_MS } from "./track-recordings"

export const TRANSCRIPTION_MAX_ATTEMPTS = 3
export const TRANSCRIPTION_RETRY_AFTER_MS = 15 * 60_000
/**
 * A call the AI handed to a person: the person's part is written after the AI's, and the AI's part comes with
 * the station's call result. Written before it, the person's part would be overwritten by it — so it waits for
 * it, and no longer than this after the tracks are in: a result that never came does not cost the person's part.
 */
export const AI_PART_WAIT_MS = 60 * 60_000
const CALLS_PER_RUN = 4
/** Recordings mixed for playing in one run; no AI is asked for these. */
const MIXES_PER_RUN = 12
/** A provider that stumbled on a piece — this minute's limit, a dropped connection — is asked once more after this. */
const PIECE_RETRY_AFTER_MS = 3_000
const CALLS_PER_ORG = 2
const ORGS_PER_RUN = 20
const RUN_BUDGET_MS = 4 * 60_000
/** Minutes of recordings one run takes on: a long call does not hold the others up past the next tick. */
const RUN_AUDIO_SECONDS = 45 * 60
/** Pieces recognised at once for one call. */
const PIECES_AT_ONCE = 4
/** A little of what is around a piece goes with it: a word's first sound is quieter than the word. */
const PIECE_MARGIN_MS = 120
/** Shorter than this is not sent: nothing is said in it. */
const PIECE_MIN_MS = 200
/** More pieces than this could not be recognised, and the call is not called transcribed. */
const FAILED_PIECES_SHARE = 0.2
const PIECE_TEXT_MAX = 2_000

export interface SpeechHearing {
  /** One piece of one speaker's speech — a 16 kHz mono WAV — as text; "" when nothing was said in it. Throws when it was not heard. */
  hear(wav: Buffer): Promise<string>
  /** Told once, with the seconds of speech that were recognised, so the spend is written once for the call. */
  heard(seconds: number): void
  model: string
}

/** The organization's recogniser, or the refusal the gateway gave (no key it may use, the month's limit spent). */
export type SpeechHearingFor = (organizationId: string) => Promise<SpeechHearing>

/** The provider's answer to a piece it did not read. */
export class SpeechNotHeardError extends Error {
  constructor(readonly reason: "network" | "http", readonly status?: number) {
    super(status ? `speech_http_${status}` : `speech_${reason}`)
    this.name = "SpeechNotHeardError"
  }
}

/** Words a phone call names that no dictionary has; a nudge to the recogniser, not a filter. */
const CALL_VOCABULARY = ["WhatsApp", "Instagram", "Telegram", "CRM"] as const

/**
 * Google's speech-to-text model through the AI gateway: the organization's Gemini key or the platform's, the
 * month's limit, and the «Расшифровка звонков» line of the spend report. The request is the one checked live
 * on 2026-10-20 (src/lib/ai/gemini-speech.ts): an inline 16 kHz WAV, Azerbaijani, Russian and English as the
 * languages it may hear. How well it hears a telephone line has not been measured: the card shows the
 * recording beside the text for that reason.
 */
export const hearWithGemini: SpeechHearingFor = async (organizationId) => {
  const access = await aiKeyOrRefusal(organizationId, "gemini", "call-transcription")
  if (isAiUnavailable(access)) throw access
  return {
    model: GEMINI_TRANSCRIBE_MODEL,
    async hear(wav) {
      const answer = await transcribeGeminiAudio({ apiKey: access.apiKey, wav, timeoutMs: 45_000, vocabulary: CALL_VOCABULARY })
      if (!answer.ok) throw new SpeechNotHeardError(answer.reason, answer.status)
      return answer.text
    },
    heard(seconds) {
      if (seconds > 0) access.journal({ model: GEMINI_TRANSCRIBE_MODEL, costUsd: perMinuteCostUsd(UNIT_PRICING.geminiTranscribeMinute, seconds) })
    },
  }
}

/** The provider did not read the piece at all — its key refused, the model gone, rate-limited, down, unreachable: not this call's failure. */
function providerDidNotHear(error: unknown): boolean {
  if (!(error instanceof SpeechNotHeardError)) return false
  if (error.reason === "network") return true
  return error.status === 401 || error.status === 403 || error.status === 404 || error.status === 429 || (error.status ?? 0) >= 500
}

const LABEL: Record<TimedTurn["speaker"], string> = { customer: "Müştəri", operator: "Operator" }

/** The transcript as the CRM reads it (src/lib/call-quality/turns.ts): a line a turn, its speaker first. */
export function transcriptOf(turns: readonly TimedTurn[]): string {
  return turns.map((turn) => `${LABEL[turn.speaker]}: ${turn.text.replace(/\s+/gu, " ").trim()}`).join("\n")
}

interface Recognised {
  heard: Array<Utterance & { text: string }>
  /** Pieces the provider answered about and could not read. */
  failed: number
  /** Seconds of speech that were recognised — and paid for. */
  seconds: number
  /** The provider stopped reading; what is in `heard` is only the part before that. */
  silent: boolean
}

async function recognise(
  pieces: Utterance[],
  tracks: Record<Utterance["speaker"], Int16Array>,
  hearing: SpeechHearing,
  pause: (ms: number) => Promise<void>,
): Promise<Recognised> {
  const heard: Recognised["heard"] = []
  let failed = 0
  let seconds = 0
  let next = 0
  let silent = false
  async function hearOnceMore(wav: Buffer): Promise<string> {
    try {
      return await hearing.hear(wav)
    } catch (error) {
      if (!providerDidNotHear(error) || silent) throw error
      await pause(PIECE_RETRY_AFTER_MS)
      if (silent) throw error
      return hearing.hear(wav)
    }
  }
  async function worker() {
    while (next < pieces.length && !silent) {
      const piece = pieces[next]
      next += 1
      if (piece.to - piece.from < PIECE_MIN_MS) continue
      const pcm = pcm16At16k(tracks[piece.speaker], piece.from - PIECE_MARGIN_MS, piece.to + PIECE_MARGIN_MS)
      try {
        const text = (await hearOnceMore(pcm16Wav(pcm, PHONE_SAMPLE_RATE * 2))).slice(0, PIECE_TEXT_MAX)
        seconds += pcm.length / 4 / PHONE_SAMPLE_RATE
        heard.push({ ...piece, text })
      } catch (error) {
        if (providerDidNotHear(error)) silent = true
        else failed += 1
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PIECES_AT_ONCE, pieces.length) }, worker))
  // What was recognised was paid for, whatever became of the rest.
  hearing.heard(seconds)
  return { heard, failed, seconds, silent }
}

export interface TrackTranscriptionRun {
  transcribed: number
  noSpeech: number
  failed: number
  /** Organizations whose AI was not available, or whose provider did not answer, this run. */
  unavailable: number
}

interface WaitingRow {
  id: string
  organizationId: string
  callLogId: string
  parts: number
  seconds: number
  call: { recordingUrl: string | null; handoffState: string | null } | null
}
const WAITING_ROW = { id: true, organizationId: true, callLogId: true, parts: true, seconds: true, call: { select: { recordingUrl: true, handoffState: true } } } as const

/**
 * Whether the tracks make the recording a person plays. Not for a call the AI handed to a person: the station
 * records that one whole, the AI's part included, and the tracks are the person's part only — a mix of them
 * would stand in for, or race with, the recording of the whole call.
 */
const mixesTheRecording = (row: WaitingRow) => !row.call?.recordingUrl && !row.call?.handoffState

function waiting(now: Date): Prisma.CallTrackRecordingWhereInput {
  const retryBefore = new Date(now.getTime() - TRANSCRIPTION_RETRY_AFTER_MS)
  return {
    OR: [
      // A call the provider read nothing of carries the note and no attempt: it waits like a failed one.
      { state: "received", OR: [{ lastError: null }, { updatedAt: { lte: retryBefore } }] },
      { state: "failed", attempts: { lt: TRANSCRIPTION_MAX_ATTEMPTS }, updatedAt: { lte: retryBefore }, tracksDeletedAt: null },
    ],
    AND: [{
      OR: [
        { call: { handoffState: null } },
        { call: { conversationOutcome: { not: null } } },
        { closedAt: { lte: new Date(now.getTime() - AI_PART_WAIT_MS) } },
      ],
    }],
  }
}

async function fail(row: WaitingRow, code: string, final = false) {
  await prisma.callTrackRecording.update({
    where: { id: row.id },
    data: { state: "failed", lastError: code, attempts: final ? TRANSCRIPTION_MAX_ATTEMPTS : { increment: 1 } },
  })
}

const errorCode = (error: unknown) => (error instanceof Error && error.name ? error.name.slice(0, 60) : "unknown")

/** Both tracks of a call as samples; null when they are gone or hold nothing. */
async function tracksOf(row: WaitingRow): Promise<Record<Utterance["speaker"], Int16Array> | null> {
  const stored = await readTracks(row.organizationId, row.callLogId, row.parts)
  if (!stored || (stored.customer.length === 0 && stored.operator.length === 0)) return null
  return { customer: decodeMulaw(stored.customer), operator: decodeMulaw(stored.operator) }
}

const mixedWave = (tracks: Record<Utterance["speaker"], Int16Array>) => mulawWave(encodeMulaw(mixTracks(tracks.customer, tracks.operator)))

/**
 * The recording a person plays, for every call whose tracks are in and that has none yet. No AI is asked, so
 * an organization whose AI is switched off, or whose month's limit is spent, still gets what it turned on:
 * the recording. Oldest first — nearest to the week after which the tracks are deleted.
 */
async function mixWaiting(deadline: number, run: TrackTranscriptionRun): Promise<void> {
  const rows: WaitingRow[] = await prisma.callTrackRecording.findMany({
    where: { state: { in: ["received", "failed"] }, attempts: { lt: TRANSCRIPTION_MAX_ATTEMPTS }, tracksDeletedAt: null, call: { recordingUrl: null, handoffState: null } },
    select: WAITING_ROW,
    orderBy: { lastPartAt: "asc" },
    take: MIXES_PER_RUN,
  })
  for (const row of rows) {
    if (Date.now() > deadline) return
    try {
      const tracks = await tracksOf(row)
      if (!tracks) {
        await fail(row, "tracks_missing", true)
        run.failed += 1
        continue
      }
      await storeStationRecording(row.organizationId, row.callLogId, mixedWave(tracks))
    } catch (error) {
      await fail(row, errorCode(error)).catch(() => undefined)
      run.failed += 1
      console.warn("[call-tracks] recording not mixed", JSON.stringify({ call: row.callLogId, error: errorCode(error) }))
    }
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function runTrackTranscription(
  now: Date = new Date(),
  hearingFor: SpeechHearingFor = hearWithGemini,
  pause: (ms: number) => Promise<void> = wait,
): Promise<TrackTranscriptionRun> {
  const run: TrackTranscriptionRun = { transcribed: 0, noSpeech: 0, failed: 0, unavailable: 0 }
  const deadline = Date.now() + RUN_BUDGET_MS

  // A recording whose parts stopped coming without a last one — the relay was restarted under the call — is
  // taken as far as it got.
  await prisma.callTrackRecording.updateMany({
    where: { state: "receiving", lastPartAt: { lte: new Date(now.getTime() - TRACK_STALE_MS) } },
    data: { state: "received", closedAt: now },
  })

  await mixWaiting(deadline, run)

  const organizations: Array<{ organizationId: string }> = await prisma.callTrackRecording.groupBy({
    by: ["organizationId"],
    where: waiting(now),
    _max: { lastPartAt: true },
    orderBy: { _max: { lastPartAt: "desc" } },
    take: ORGS_PER_RUN,
  })

  let taken = 0
  let audio = 0
  for (const { organizationId } of organizations) {
    if (taken >= CALLS_PER_RUN || audio >= RUN_AUDIO_SECONDS || Date.now() > deadline) break
    // Asked before a single track is read: an organization with no AI to use this month costs the run one lookup.
    let hearing: SpeechHearing
    try {
      hearing = await hearingFor(organizationId)
    } catch (error) {
      run.unavailable += 1
      if (!isAiUnavailable(error)) console.warn("[call-tracks] recogniser not available", JSON.stringify({ organization: organizationId, error: errorCode(error) }))
      continue
    }
    const rows: WaitingRow[] = await prisma.callTrackRecording.findMany({
      where: { ...waiting(now), organizationId },
      select: WAITING_ROW,
      orderBy: { lastPartAt: "desc" },
      take: CALLS_PER_ORG,
    })
    for (const row of rows) {
      if (taken >= CALLS_PER_RUN || audio >= RUN_AUDIO_SECONDS || Date.now() > deadline) break
      try {
        const tracks = await tracksOf(row)
        if (!tracks) {
          await fail(row, "tracks_missing", true)
          run.failed += 1
          continue
        }
        const duration = Math.max(tracks.customer.length, tracks.operator.length) / PHONE_SAMPLE_RATE * 1000
        // Usually there already (mixWaiting); a call that came in since is mixed here.
        if (mixesTheRecording(row)) await storeStationRecording(organizationId, row.callLogId, mixedWave(tracks))

        const spans = { customer: speechSpans(tracks.customer), operator: speechSpans(tracks.operator) }
        const timed = measureTimeline(spans.customer, spans.operator, duration)
        const pieces = [...utterancesOf(spans.customer, "customer"), ...utterancesOf(spans.operator, "operator")].sort((a, b) => a.from - b.from)

        let turns: TimedTurn[] = []
        if (pieces.length > 0) {
          taken += 1
          audio += row.seconds
          const outcome = await recognise(pieces, tracks, hearing, pause)
          if (outcome.silent) {
            // The pieces read before the provider went quiet were paid for: that is an attempt, and there are
            // three. Nothing read at all is the provider's failure and nobody's bill: no attempt, only the wait.
            if (outcome.seconds > 0) await fail(row, "provider_silent")
            else await prisma.callTrackRecording.update({ where: { id: row.id }, data: { lastError: "provider_silent" } })
            run.unavailable += 1
            console.warn("[call-tracks] provider did not hear", JSON.stringify({ organization: organizationId, call: row.callLogId, paidSeconds: Math.round(outcome.seconds) }))
            // The same key will not read this organization's next call either.
            break
          }
          if (outcome.failed > pieces.length * FAILED_PIECES_SHARE) {
            await fail(row, "pieces_not_heard")
            run.failed += 1
            continue
          }
          turns = turnsOfUtterances(outcome.heard)
        }

        const done = turns.length > 0
        const written = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
          // The job's lease keeps two runs off one call; the comparison is for the day the lease is not enough.
          const claimed = await tx.callTrackRecording.updateMany({
            where: { id: row.id, state: { in: ["received", "failed"] } },
            data: {
              state: done ? "transcribed" : "no_speech",
              lastError: null,
              attempts: { increment: 1 },
              turns: storedTimings(turns) as unknown as Prisma.InputJsonValue,
              timed: timed as unknown as Prisma.InputJsonValue,
              transcribedAt: now,
              tracksDeletedAt: now,
            },
          })
          if (claimed.count === 0) return false
          if (done) {
            // A call the AI handed to a person: its transcript already holds the AI's part, written by the station
            // when the AI's leg ended, and the tracks are only the person's part after it. Both stay, in order
            // (owner, 2026-12-21: «мне нужно чтоб все звонки попадали»).
            const call: { transcription: string | null; handoffState: string | null } | null = await tx.callLog.findFirst({
              where: { id: row.callLogId, organizationId },
              select: { transcription: true, handoffState: true },
            })
            const before = call?.handoffState ? call.transcription?.trim() ?? "" : ""
            const transcription = before ? `${before}\n${transcriptOf(turns)}` : transcriptOf(turns)
            await tx.callLog.updateMany({ where: { id: row.callLogId, organizationId }, data: { transcription } })
          }
          return true
        })
        if (!written) continue
        // Only now: until the words are written the tracks are the only copy of who said what.
        await deleteTracks(organizationId, row.callLogId).catch(() => undefined)
        if (done) run.transcribed += 1
        else run.noSpeech += 1
      } catch (error) {
        await fail(row, errorCode(error)).catch(() => undefined)
        run.failed += 1
        console.warn("[call-tracks] call not transcribed", JSON.stringify({ call: row.callLogId, error: errorCode(error) }))
      }
    }
  }

  // Tracks a week old are deleted; a call still waiting on them is told its words will not come, whether or
  // not its organization has an AI to ask today. The recording made of them stays.
  const purged = await purgeAbandonedTracks(now.getTime()).catch(() => null)
  if (purged && purged.calls.length > 0) {
    await prisma.callTrackRecording.updateMany({
      where: { callLogId: { in: purged.calls }, state: { in: ["receiving", "received", "failed"] }, tracksDeletedAt: null },
      data: { state: "failed", attempts: TRANSCRIPTION_MAX_ATTEMPTS, lastError: "tracks_expired", tracksDeletedAt: now },
    })
  }
  return run
}
