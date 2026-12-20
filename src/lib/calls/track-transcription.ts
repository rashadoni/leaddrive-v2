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
 * transcribed is tried three times, a quarter of an hour apart, then left. An organization whose AI is not
 * available, or whose provider did not answer at all, is passed over without a mark — nothing about the call
 * failed. Call inside `runWithRlsBypass`: it reads every organization's recordings.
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
const CALLS_PER_RUN = 4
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

/** The provider did not read anything at all — its key refused, rate-limited, down, unreachable: not this call's failure. */
function providerDidNotHear(error: unknown): boolean {
  if (!(error instanceof SpeechNotHeardError)) return false
  if (error.reason === "network") return true
  return error.status === 401 || error.status === 403 || error.status === 429 || (error.status ?? 0) >= 500
}

class ProviderSilent extends Error {}

const LABEL: Record<TimedTurn["speaker"], string> = { customer: "Müştəri", operator: "Operator" }

/** The transcript as the CRM reads it (src/lib/call-quality/turns.ts): a line a turn, its speaker first. */
export function transcriptOf(turns: readonly TimedTurn[]): string {
  return turns.map((turn) => `${LABEL[turn.speaker]}: ${turn.text.replace(/\s+/gu, " ").trim()}`).join("\n")
}

async function recognise(pieces: Utterance[], tracks: Record<Utterance["speaker"], Int16Array>, hearing: SpeechHearing) {
  const heard: Array<Utterance & { text: string }> = []
  let failed = 0
  let seconds = 0
  let next = 0
  let silent: unknown = null
  async function worker() {
    while (next < pieces.length && !silent) {
      const piece = pieces[next]
      next += 1
      if (piece.to - piece.from < PIECE_MIN_MS) continue
      const pcm = pcm16At16k(tracks[piece.speaker], piece.from - PIECE_MARGIN_MS, piece.to + PIECE_MARGIN_MS)
      try {
        const text = (await hearing.hear(pcm16Wav(pcm, PHONE_SAMPLE_RATE * 2))).slice(0, PIECE_TEXT_MAX)
        seconds += pcm.length / 4 / PHONE_SAMPLE_RATE
        heard.push({ ...piece, text })
      } catch (error) {
        if (providerDidNotHear(error)) silent = error
        else failed += 1
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PIECES_AT_ONCE, pieces.length) }, worker))
  // What was recognised before the provider went quiet was still paid for.
  hearing.heard(seconds)
  if (silent) throw new ProviderSilent()
  return { heard, failed }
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
}

function waiting(now: Date): Prisma.CallTrackRecordingWhereInput {
  return {
    OR: [
      { state: "received" },
      { state: "failed", attempts: { lt: TRANSCRIPTION_MAX_ATTEMPTS }, updatedAt: { lte: new Date(now.getTime() - TRANSCRIPTION_RETRY_AFTER_MS) }, tracksDeletedAt: null },
    ],
  }
}

async function fail(row: WaitingRow, code: string, final = false) {
  await prisma.callTrackRecording.update({
    where: { id: row.id },
    data: { state: "failed", lastError: code, attempts: final ? TRANSCRIPTION_MAX_ATTEMPTS : { increment: 1 } },
  })
}

export async function runTrackTranscription(now: Date = new Date(), hearingFor: SpeechHearingFor = hearWithGemini): Promise<TrackTranscriptionRun> {
  const run: TrackTranscriptionRun = { transcribed: 0, noSpeech: 0, failed: 0, unavailable: 0 }
  const deadline = Date.now() + RUN_BUDGET_MS

  // A recording whose parts stopped coming without a last one — the relay was restarted under the call — is
  // taken as far as it got.
  await prisma.callTrackRecording.updateMany({
    where: { state: "receiving", lastPartAt: { lte: new Date(now.getTime() - TRACK_STALE_MS) } },
    data: { state: "received", closedAt: now },
  })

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
    const rows: WaitingRow[] = await prisma.callTrackRecording.findMany({
      where: { ...waiting(now), organizationId },
      select: { id: true, organizationId: true, callLogId: true, parts: true, seconds: true },
      orderBy: { lastPartAt: "desc" },
      take: CALLS_PER_ORG,
    })
    let hearing: SpeechHearing | null = null
    for (const row of rows) {
      if (taken >= CALLS_PER_RUN || audio >= RUN_AUDIO_SECONDS || Date.now() > deadline) break
      try {
        const stored = await readTracks(organizationId, row.callLogId, row.parts)
        if (!stored) {
          await fail(row, "tracks_missing", true)
          run.failed += 1
          continue
        }
        const tracks = { customer: decodeMulaw(stored.customer), operator: decodeMulaw(stored.operator) }
        const duration = Math.max(tracks.customer.length, tracks.operator.length) / PHONE_SAMPLE_RATE * 1000
        // The recording a person plays, whatever becomes of the words.
        await storeStationRecording(organizationId, row.callLogId, mulawWave(encodeMulaw(mixTracks(tracks.customer, tracks.operator))))

        const spans = { customer: speechSpans(tracks.customer), operator: speechSpans(tracks.operator) }
        const timed = measureTimeline(spans.customer, spans.operator, duration)
        const pieces = [...utterancesOf(spans.customer, "customer"), ...utterancesOf(spans.operator, "operator")].sort((a, b) => a.from - b.from)

        let turns: TimedTurn[] = []
        if (pieces.length > 0) {
          hearing ??= await hearingFor(organizationId)
          taken += 1
          audio += row.seconds
          const { heard, failed } = await recognise(pieces, tracks, hearing)
          if (failed > pieces.length * FAILED_PIECES_SHARE) {
            await fail(row, "pieces_not_heard")
            run.failed += 1
            continue
          }
          turns = turnsOfUtterances(heard)
        }

        const done = turns.length > 0
        await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
          if (done) {
            await tx.callLog.updateMany({ where: { id: row.callLogId, organizationId }, data: { transcription: transcriptOf(turns) } })
          }
          await tx.callTrackRecording.update({
            where: { id: row.id },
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
        })
        // Only now: until the words are written the tracks are the only copy of who said what.
        await deleteTracks(organizationId, row.callLogId).catch(() => undefined)
        if (done) run.transcribed += 1
        else run.noSpeech += 1
      } catch (error) {
        if (isAiUnavailable(error) || error instanceof ProviderSilent) {
          run.unavailable += 1
          if (error instanceof ProviderSilent) console.warn("[call-tracks] provider did not hear", JSON.stringify({ organization: organizationId }))
          break
        }
        const code = error instanceof Error && error.name ? error.name.slice(0, 60) : "unknown"
        await fail(row, code).catch(() => undefined)
        run.failed += 1
        console.warn("[call-tracks] call not transcribed", JSON.stringify({ call: row.callLogId, error: code }))
      }
    }
  }

  await purgeAbandonedTracks(now.getTime()).catch(() => undefined)
  return run
}
