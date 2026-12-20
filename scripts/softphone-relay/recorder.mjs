/**
 * A call's two voices, kept apart, on their way to the CRM.
 *
 * The relay is the one place where a person's call exists as two separate
 * streams: what the customer said arrives from the station, what the operator
 * said arrives from their browser. Mixed into one file — which is all the
 * station can record — nobody can tell afterwards who spoke over whom, who was
 * silent, or whose words a sentence was. So when the CRM asks for it, each
 * stream is written to its own track here, on one clock.
 *
 * What this does NOT change about the relay (see relay.mjs):
 *
 *  - it still reports no outcome of a call: a track says what was heard, never
 *    that a call was answered, how long it lasted or how it ended;
 *  - it records only a call the CRM named. The grant comes back with the
 *    ticket's verification, is signed with a secret this process does not
 *    hold, and is good for that one call — a relay that is compromised cannot
 *    file audio under a call it was never given;
 *  - nothing is written to disk and nothing is logged but counts. A part lives
 *    in memory for about a minute and is then posted to the CRM that asked.
 *
 * The audio is G.711 mu-law, the telephone's own eight bits a sample: a
 * minute of both tracks is under a megabyte.
 */

export const SAMPLE_RATE = 8000

/** One part of a recording: this much of each track. */
const DEFAULT_PART_MS = 60_000
/** A track this far behind the clock, and still behind after SETTLE_MS, lost audio that was never made. */
const GAP_MS = 400
const SETTLE_MS = 2_000
/** One track a whole part ahead of the other by this much: the other is padded instead of waited for. */
const LEAD_MS = 5_000
/** An hour of a call is kept; what follows is not recorded. */
const DEFAULT_MAX_PARTS = 60
/** Parts the CRM has not taken yet. More than this and the recording is given up, never the call. */
const DEFAULT_MAX_PENDING = 20
const DEFAULT_RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 20_000, 30_000, 30_000, 30_000, 30_000]
const SEND_TIMEOUT_MS = 20_000
/** Mu-law for a sample of zero. */
const SILENCE = 0xff

const BIAS = 0x84
const CLIP = 32_635

/** One 16-bit linear sample as G.711 mu-law. */
export function linearToMulaw(sample) {
  let value = sample
  let sign = 0
  if (value < 0) {
    value = -value
    sign = 0x80
  }
  if (value > CLIP) value = CLIP
  value += BIAS
  let exponent = 7
  for (let mask = 0x4000; (value & mask) === 0 && exponent > 0; mask >>= 1) exponent -= 1
  const mantissa = (value >> (exponent + 3)) & 0x0f
  return ~(sign | (exponent << 4) | mantissa) & 0xff
}

function track() {
  return { chunks: [], size: 0, written: 0, carry: null, behindSince: null }
}

function append(target, bytes) {
  if (bytes.length === 0) return
  target.chunks.push(bytes)
  target.size += bytes.length
  target.written += bytes.length
}

function take(target, count) {
  const all = target.chunks.length === 1 ? target.chunks[0] : Buffer.concat(target.chunks, target.size)
  const head = all.subarray(0, count)
  const rest = all.subarray(count)
  target.chunks = rest.length > 0 ? [rest] : []
  target.size = rest.length
  return head
}

/**
 * @param {object} options
 * @param {string} options.callId       the relay's own name for the call, for its log only
 * @param {string} options.grant        what the CRM answered to the ticket; sent back with every part
 * @param {string} options.crmOrigin
 * @param {string} options.relaySecret
 * @param {(event: string, detail?: object) => void} options.log
 * @param {number} [options.partMs]            how much of each track goes at a time; a minute
 * @param {number} [options.maxParts]          the hour that is recorded, in parts
 * @param {number} [options.maxPending]        parts that may wait for the CRM before the recording is given up
 * @param {number[]} [options.retryDelaysMs]   the waits between tries of a part the CRM did not take
 * @param {(url: string, init: any) => Promise<{ ok: boolean, status: number }>} [options.fetch]  for a test
 * @param {() => number} [options.clock]       milliseconds; for a test
 * @param {(ms: number) => Promise<unknown>} [options.sleep]  for a test
 */
export function createRecorder(options) {
  const { callId, grant, crmOrigin, relaySecret, log } = options
  const request = options.fetch ?? fetch
  const clock = options.clock ?? (() => performance.now())
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const partSamples = Math.max(1, Math.round((options.partMs ?? DEFAULT_PART_MS) * SAMPLE_RATE / 1000))
  const maxParts = options.maxParts ?? DEFAULT_MAX_PARTS
  const maxPending = options.maxPending ?? DEFAULT_MAX_PENDING
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
  const gapSamples = GAP_MS * SAMPLE_RATE / 1000
  const leadSamples = LEAD_MS * SAMPLE_RATE / 1000

  const startedAt = clock()
  const tracks = { customer: track(), operator: track() }
  const queue = []
  let nextPart = 0
  let sent = 0
  /** No more audio is taken: the call ended, the hour is over, or the recording was given up. */
  let stopped = false
  let abandoned = false
  let pumping = false
  let settle
  const done = new Promise((resolve) => { settle = resolve })

  function abandon(reason) {
    if (abandoned) return
    abandoned = true
    stopped = true
    queue.length = 0
    tracks.customer = track()
    tracks.operator = track()
    log("recording_abandoned", { callId, reason, parts: sent })
    settle({ parts: sent, abandoned: reason })
  }

  async function send(item) {
    const query = `part=${item.part}&last=${item.last ? 1 : 0}&truncated=${item.truncated ? 1 : 0}`
    try {
      const response = await request(`${crmOrigin}/api/internal/softphone/call-audio?${query}`, {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "x-relay-secret": relaySecret,
          "x-recording-grant": grant,
        },
        body: item.body,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      })
      if (response.ok) return "taken"
      // The CRM said no to this recording: asking again changes nothing.
      if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) return "refused"
      return "later"
    } catch {
      return "later"
    }
  }

  /** Parts go one at a time and in order: the CRM takes part N only after part N-1. */
  async function pump() {
    if (pumping) return
    pumping = true
    let attempt = 0
    while (queue.length > 0 && !abandoned) {
      const outcome = await send(queue[0])
      if (abandoned) break
      if (outcome === "taken") {
        const item = queue.shift()
        sent += 1
        attempt = 0
        if (item.last) {
          log("recording_finished", { callId, parts: sent, truncated: item.truncated })
          settle({ parts: sent, abandoned: null })
        }
        continue
      }
      if (outcome === "refused") {
        abandon("refused")
        break
      }
      if (attempt >= retryDelays.length) {
        abandon("crm_unreachable")
        break
      }
      await sleep(retryDelays[attempt])
      attempt += 1
    }
    pumping = false
  }

  function emit(samples, last) {
    const truncated = !last && nextPart + 1 >= maxParts
    const body = Buffer.concat([take(tracks.customer, samples), take(tracks.operator, samples)], samples * 2)
    queue.push({ part: nextPart, body, last: last || truncated, truncated })
    nextPart += 1
    if (truncated) stopped = true
    if (queue.length > maxPending) {
      abandon("backlog")
      return
    }
    void pump()
  }

  function cut() {
    while (!stopped) {
      const { customer, operator } = tracks
      const ahead = customer.size >= operator.size ? customer : operator
      const behind = ahead === customer ? operator : customer
      if (ahead.size < partSamples) return
      if (behind.size < partSamples) {
        // Its partner stopped sending (a frozen tab, a dead leg): the part is
        // not held for audio that is not coming.
        if (ahead.size < partSamples + leadSamples) return
        append(behind, Buffer.alloc(partSamples - behind.size, SILENCE))
      }
      emit(partSamples, false)
    }
  }

  return {
    done,
    /** Audio one half sent: `pbx` is the customer, `browser` the operator. 16-bit linear, 8 kHz, mono. */
    heard(side, chunk) {
      if (stopped) return
      const target = side === "pbx" ? tracks.customer : tracks.operator
      let data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (target.carry) {
        data = Buffer.concat([target.carry, data])
        target.carry = null
      }
      // A TCP read may end in the middle of a sample; its second byte is in the next one.
      if (data.length % 2 === 1) {
        target.carry = Buffer.from(data.subarray(data.length - 1))
        data = data.subarray(0, data.length - 1)
      }
      const samples = data.length / 2
      if (samples > 0) {
        const encoded = Buffer.allocUnsafe(samples)
        for (let index = 0; index < samples; index += 1) encoded[index] = linearToMulaw(data.readInt16LE(index * 2))
        if (nextPart === 0 && tracks.customer.written === 0 && tracks.operator.written === 0) log("recording_started", { callId })
        append(target, encoded)
      }
      // Both tracks run on this process's clock. Late audio catches up by
      // itself (TCP delays, it does not drop); audio that was never made — a
      // tab that froze — leaves the track short for good, and silence fills it.
      const now = clock()
      const expected = Math.floor((now - startedAt) * SAMPLE_RATE / 1000)
      const missing = expected - target.written
      if (missing > gapSamples) {
        if (target.behindSince === null) target.behindSince = now
        else if (now - target.behindSince >= SETTLE_MS) {
          append(target, Buffer.alloc(missing, SILENCE))
          target.behindSince = null
        }
      } else {
        target.behindSince = null
      }
      cut()
    },
    /** The call is over: what is left of both tracks goes as the last part. */
    finish() {
      // Already over the hour or given up: the part that says so is on its way, or nothing is.
      if (stopped) return
      const { customer, operator } = tracks
      if (nextPart === 0 && customer.written === 0 && operator.written === 0) {
        stopped = true
        settle({ parts: 0, abandoned: null })
        return
      }
      let samples = Math.max(customer.size, operator.size)
      append(customer, Buffer.alloc(samples - customer.size, SILENCE))
      append(operator, Buffer.alloc(samples - operator.size, SILENCE))
      // One half may be up to the lead ahead of a whole part (its partner went
      // quiet near the end): that is a whole part and then the rest, never one
      // part longer than a part — the CRM refuses those, and a refusal is the
      // end of the recording.
      while (samples > partSamples && !stopped) {
        emit(partSamples, false)
        samples -= partSamples
      }
      // The hour ran out on that part, or the backlog did: it has been said.
      if (stopped) return
      stopped = true
      const body = Buffer.concat([take(customer, samples), take(operator, samples)], samples * 2)
      queue.push({ part: nextPart, body, last: true, truncated: false })
      nextPart += 1
      void pump()
    },
  }
}
