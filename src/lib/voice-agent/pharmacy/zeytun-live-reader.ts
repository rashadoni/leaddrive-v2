/**
 * Plan task 17, step 2 (owner 2026-12-07, «Да, начни»): the second reader keeps the order while the
 * call goes on.
 *
 * After each answer of the assistant the station sends the conversation so far (action "listen");
 * the reader (zeytun-order-reader.ts) reads it in the background, one reading at a time per call, the
 * newest conversation next. The final save of the call takes the lines the reader has and the voice
 * model's list lacks (zeytun-inbound-pilot.ts), so the order the pharmacy and the managers get at the
 * end of the call is whole — without the voice model saving after every line, which costs a pass of it
 * on every product. The reading after the call (call-result) stays: it adds what the last reading missed.
 *
 * In the line process's memory only, per call, for the length of a call: nothing of it is written.
 *
 * Not after every answer (owner 2026-12-20, «начни все»: the call's cost). Each reading reads the whole
 * conversation so far, so reading after every answer cost a call more the longer it went — $0.15 of TS-1022's
 * $0.79. A reading starts at most every READ_EVERY_MS; an answer in between waits for that and is read with
 * whatever came after it. What the last reading did not see, the reading after the call adds.
 */
import { createOrderReader, type ReaderCandidate, type ReaderGenerate, type ReaderLine, type ReaderLookup } from "./zeytun-order-reader"

export type LiveOrderReader = {
  /** A lookup the assistant made in the call: its words and the catalog's first candidates. */
  lookedUp(callId: string, query: string, candidates: readonly ReaderCandidate[]): void
  /**
   * The conversation so far (seq: the station's count of it). False: not taken — an older one, or the
   * reader is not on. The reading runs behind; nothing waits for it here.
   */
  heard(callId: string, seq: number, transcript: string, read: LiveReading): boolean
  /** The lines of the call's latest reading, waiting at most waitMs for one running now; null: none yet. */
  lines(callId: string, waitMs: number): Promise<ReaderLine[] | null>
  /** The call's lookups so far, whether or not the station sent the conversation. */
  lookups(callId: string): readonly ReaderLookup[]
  /** The conversation as last heard and the call's lookups (zeytun-said-product.ts); null: nothing heard yet. */
  said(callId: string): { transcript: string; lookups: readonly ReaderLookup[] } | null
}

/** What a reading of one call needs: its organization's text model and its catalog. */
export type LiveReading = { generate: ReaderGenerate; search: (name: string) => ReaderCandidate[] }

type CallState = { seq: number; transcript: string; read: LiveReading | null; lookups: ReaderLookup[]
  lines: ReaderLine[] | null; readSeq: number; running: Promise<void> | null; again: boolean; at: number
  started: number | null; timer: ReturnType<typeof setTimeout> | null }

export const LIVE_READER_MAX_CALLS = 64
export const LIVE_READER_MAX_LOOKUPS = 60
/** A call not heard of this long is forgotten (the station's ceiling is 15 minutes). */
export const LIVE_READER_FORGET_MS = 30 * 60_000
/** The least time between the starts of two readings of one call. */
export const READ_EVERY_MS = 40_000

export function createLiveOrderReader(options: { clock?: () => number; log?: (fields: Record<string, unknown>) => void
  readEveryMs?: number } = {}): LiveOrderReader {
  const clock = options.clock ?? Date.now
  const every = options.readEveryMs ?? READ_EVERY_MS
  const calls = new Map<string, CallState>()
  const state = (callId: string) => {
    const now = clock()
    const forget = (id: string, call: CallState) => {
      if (call.timer) clearTimeout(call.timer)
      calls.delete(id)
    }
    for (const [id, call] of calls) if (now - call.at > LIVE_READER_FORGET_MS && !call.running) forget(id, call)
    let call = calls.get(callId)
    if (!call) {
      call = { seq: 0, transcript: "", read: null, lookups: [], lines: null, readSeq: 0, running: null, again: false, at: now,
        started: null, timer: null }
      calls.set(callId, call)
      // The oldest calls go first; one whose reading runs is kept until it ends.
      for (const [id, old] of calls) {
        if (calls.size <= LIVE_READER_MAX_CALLS) break
        if (id !== callId && !old.running) forget(id, old)
      }
    }
    call.at = now
    return call
  }
  // The newest conversation is read now, or when READ_EVERY_MS has passed since the last reading started.
  const schedule = (callId: string, call: CallState) => {
    if (call.running || call.timer) {
      call.again = true
      return
    }
    const wait = call.started === null ? 0 : call.started + every - clock()
    if (wait > 0) {
      call.timer = setTimeout(() => {
        call.timer = null
        run(callId, call)
      }, wait)
      return
    }
    run(callId, call)
  }
  const run = (callId: string, call: CallState) => {
    call.again = false
    const seq = call.seq, transcript = call.transcript, read = call.read
    if (!read) return
    call.started = clock()
    call.running = (async () => {
      const started = clock()
      let lines: ReaderLine[] | null = null
      try {
        lines = await createOrderReader(read.generate, read.search)(transcript, call.lookups)
      } catch {
        lines = null
      }
      // An older reading never replaces a newer one; no answer keeps what there was.
      if (lines && seq >= call.readSeq) {
        call.lines = lines
        call.readSeq = seq
      }
      options.log?.({ call: callId, seq, ms: clock() - started, lines: lines?.length ?? null,
        resolved: lines?.filter((line) => line.externalId).length ?? null })
    })().finally(() => {
      call.running = null
      if (call.again && call.seq > seq) schedule(callId, call)
    })
  }
  return {
    lookedUp(callId, query, candidates) {
      const call = state(callId)
      if (!query.trim() || !candidates.length || call.lookups.length >= LIVE_READER_MAX_LOOKUPS) return
      call.lookups.push({ query: query.slice(0, 240), candidates: candidates.slice(0, 5).map((item) => ({ externalId: item.externalId,
        name: item.name, ...(item.nameAz ? { nameAz: item.nameAz } : {}) })) })
    },
    heard(callId, seq, transcript, read) {
      const call = state(callId)
      if (seq <= call.seq || !transcript.trim()) return false
      call.seq = seq
      call.transcript = transcript
      call.read = read
      schedule(callId, call)
      return true
    },
    async lines(callId, waitMs) {
      const call = calls.get(callId)
      if (!call) return null
      if (call.running && waitMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([call.running, new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMs) })])
        clearTimeout(timer)
      }
      return call.lines
    },
    lookups: (callId) => calls.get(callId)?.lookups ?? [],
    said(callId) {
      const call = calls.get(callId)
      return call?.transcript ? { transcript: call.transcript, lookups: call.lookups } : null
    },
  }
}
