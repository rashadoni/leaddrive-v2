/**
 * A person's call as two tracks — the parts that need neither a database nor a process:
 * the telephone's audio as numbers, where somebody speaks in a track, what is counted from two tracks, the
 * relay's leave to record one call, the relay's recorder, and what the analysis makes of the measures.
 *
 * Audio here is made, not recorded: a tone is «speech», zeros are silence. What is asserted is behaviour —
 * the times a speaker is found at, the number of times one spoke over the other — never a function's shape.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { decodeMulaw, encodeMulaw, mixTracks, mulawWave, pcm16At16k, speechSpans, PHONE_SAMPLE_RATE } from "@/lib/calls/phone-audio"
import {
  LONG_SILENCE_MS, MAX_UTTERANCE_MS, measureTimeline, readStoredTimed, readStoredTimings, storedTimings, turnAt, turnsOfUtterances, utterancesOf,
} from "@/lib/calls/call-timeline"
import { issueRecordingGrant, operatorCallAnalysisOn, readRecordingGrant } from "@/lib/calls/track-recordings"
import { isPhoneWave } from "@/lib/calls/station-recordings"
import { readWav } from "@/lib/ai/gemini-speech"
import { judgeCall } from "@/lib/call-quality/derive"
import { SIGNAL_KINDS, measuredSignalFact, type CallTurn, type RawCallReading } from "@/lib/call-quality/types"
// The relay's recorder is plain JavaScript beside the relay, shipped as it is; its types are its JSDoc.
import { createRecorder, linearToMulaw } from "../../scripts/softphone-relay/recorder.mjs"

const RATE = PHONE_SAMPLE_RATE

/** A track of `ms` milliseconds: silence with a tone wherever `speech` says so. */
function track(ms: number, speech: Array<[number, number]>, options: { noise?: number; amplitude?: number } = {}): Int16Array {
  const samples = new Int16Array(Math.round(ms * RATE / 1000))
  let seed = 7
  for (let index = 0; index < samples.length; index += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    samples[index] = options.noise ? Math.round(((seed / 0x7fffffff) * 2 - 1) * options.noise) : 0
  }
  for (const [from, to] of speech) {
    for (let index = Math.round(from * RATE / 1000); index < Math.round(to * RATE / 1000); index += 1) {
      samples[index] += Math.round(Math.sin((2 * Math.PI * 440 * index) / RATE) * (options.amplitude ?? 6000))
    }
  }
  return samples
}

describe("telephone audio as numbers", () => {
  it("mu-law keeps a sample within the step of its size, and the relay encodes exactly as the CRM does", () => {
    const samples = Int16Array.from([0, 1, -1, 100, -100, 1000, -1000, 8000, -8000, 20000, -20000, 32767, -32768])
    const back = decodeMulaw(encodeMulaw(samples))
    samples.forEach((sample, index) => {
      expect(Math.abs(back[index] - sample)).toBeLessThanOrEqual(Math.max(8, Math.abs(sample) * 0.07))
    })
    for (let sample = -32768; sample <= 32767; sample += 97) {
      expect(linearToMulaw(sample)).toBe(encodeMulaw(Int16Array.from([sample]))[0])
    }
  })

  it("mixes two tracks into the file a browser plays: 8 kHz mono mu-law, as long as the longer track", () => {
    const customer = track(1000, [[0, 400]])
    const operator = track(1500, [[600, 1400]])
    const wave = mulawWave(encodeMulaw(mixTracks(customer, operator)))
    expect(isPhoneWave(wave)).toBe(true)
    const read = readWav(wave)!
    expect([read.format, read.channels, read.sampleRate, read.bitsPerSample]).toEqual([7, 1, 8000, 8])
    expect(read.seconds).toBeCloseTo(1.5, 5)
    // Both voices are in it: loud where either spoke, quiet where neither did.
    const mixed = decodeMulaw(read.data)
    const loud = (from: number, to: number) => Math.max(...Array.from(mixed.subarray(from * 8, to * 8)).map(Math.abs))
    expect(loud(100, 300)).toBeGreaterThan(4000)
    expect(loud(800, 1200)).toBeGreaterThan(4000)
    expect(loud(450, 550)).toBeLessThan(50)
  })

  it("two voices at once do not wrap around: the sum is clipped", () => {
    const loud = Int16Array.from([30000, -30000])
    expect(Array.from(mixTracks(loud, loud))).toEqual([32767, -32768])
  })

  it("hands the recogniser a stretch at twice the rate, and never reads past the track", () => {
    const samples = Int16Array.from({ length: 800 }, (_, index) => index * 10)
    const pcm = pcm16At16k(samples, 50, 60)
    expect(pcm.length).toBe(80 * 4)
    expect(pcm.readInt16LE(0)).toBe(4000)
    expect(pcm.readInt16LE(2)).toBe(4005)
    expect(pcm16At16k(samples, 90, 500).length).toBe(80 * 4)
    expect(pcm16At16k(samples, -100, 10).length).toBe(80 * 4)
  })
})

describe("where somebody speaks in a track", () => {
  it("finds speech to a few hundredths of a second, and silence that was padded in is nobody speaking", () => {
    const spans = speechSpans(track(10_000, [[1000, 2500], [4000, 4600], [8000, 9500]]))
    expect(spans).toHaveLength(3)
    const expected = [[1000, 2500], [4000, 4600], [8000, 9500]]
    spans.forEach((span, index) => {
      expect(Math.abs(span.from - expected[index][0])).toBeLessThanOrEqual(60)
      expect(Math.abs(span.to - expected[index][1])).toBeLessThanOrEqual(60)
    })
    expect(speechSpans(new Int16Array(80_000))).toEqual([])
  })

  it("a click is not speech, a breath between words does not end it, and a line's own hiss is not speech either", () => {
    // 40 ms of noise at full volume; two words 150 ms apart; a hiss under everything.
    const spans = speechSpans(track(6000, [[500, 540], [2000, 2600], [2750, 3400]], { noise: 60 }))
    expect(spans).toHaveLength(1)
    expect(Math.abs(spans[0].from - 2000)).toBeLessThanOrEqual(60)
    expect(Math.abs(spans[0].to - 3400)).toBeLessThanOrEqual(60)
    expect(speechSpans(track(4000, [], { noise: 90 }))).toEqual([])
  })

  it("on a line that hisses, a party who says little is heard only where they speak, and one who says nothing is not heard at all", () => {
    // The hiss alone is louder than what counts as speech on a quiet line. Taken for speech, it made the whole
    // track one utterance: a party «speaking over» every word of the other, and minutes of noise to recognise.
    const hiss = { noise: 450, amplitude: 4000 }
    const spans = speechSpans(track(120_000, [[30_000, 32_000], [90_000, 91_500]], hiss))
    expect(spans).toHaveLength(2)
    const expected = [[30_000, 32_000], [90_000, 91_500]]
    spans.forEach((span, index) => {
      expect(Math.abs(span.from - expected[index][0])).toBeLessThanOrEqual(80)
      expect(Math.abs(span.to - expected[index][1])).toBeLessThanOrEqual(80)
    })
    expect(speechSpans(track(60_000, [], hiss))).toEqual([])
    // Whoever does most of the talking on the same line is heard as before.
    const talkative = speechSpans(track(60_000, [[2000, 28_000], [31_000, 58_000]], hiss))
    expect(talkative.map((span) => [Math.round(span.from / 1000), Math.round(span.to / 1000)])).toEqual([[2, 28], [31, 58]])
  })

  it("a quiet speaker on a quiet line is still heard", () => {
    const spans = speechSpans(track(4000, [[1000, 2000]], { noise: 12, amplitude: 500 }))
    expect(spans).toHaveLength(1)
  })
})

describe("pieces, turns and what is stored of them", () => {
  it("joins a speaker's speech over a breath and never hands the recogniser more than a piece may be", () => {
    const pieces = utterancesOf([{ from: 0, to: 1000 }, { from: 1500, to: 2500 }, { from: 4000, to: 5000 }], "customer")
    expect(pieces).toEqual([{ speaker: "customer", from: 0, to: 2500 }, { speaker: "customer", from: 4000, to: 5000 }])
    const long = utterancesOf([{ from: 0, to: 50_000 }], "operator")
    expect(long.map((piece) => piece.to - piece.from)).toEqual([MAX_UTTERANCE_MS, MAX_UTTERANCE_MS, 10_000])
    // Joining stops where a piece would grow too long.
    const many = utterancesOf(Array.from({ length: 30 }, (_, index) => ({ from: index * 1000, to: index * 1000 + 800 })), "customer")
    expect(many.every((piece) => piece.to - piece.from <= MAX_UTTERANCE_MS)).toBe(true)
    expect(many.length).toBeGreaterThan(1)
  })

  it("tells the conversation in the order it was said; a piece nothing was heard in is not a turn", () => {
    const turns = turnsOfUtterances([
      { speaker: "operator", from: 5000, to: 7000, text: "Salam, buyurun." },
      { speaker: "customer", from: 0, to: 2000, text: " Alo, salam. " },
      { speaker: "customer", from: 2600, to: 4000, text: "Sifarişim gəlməyib." },
      { speaker: "operator", from: 7300, to: 7500, text: "" },
      { speaker: "customer", from: 9000, to: 9500, text: "Bəli." },
      { speaker: "customer", from: 20_000, to: 21_000, text: "Alo?" },
    ])
    expect(turns).toEqual([
      { speaker: "customer", from: 0, to: 4000, text: "Alo, salam. Sifarişim gəlməyib." },
      { speaker: "operator", from: 5000, to: 7000, text: "Salam, buyurun." },
      { speaker: "customer", from: 9000, to: 9500, text: "Bəli." },
      // The same speaker after a long pause begins a new turn.
      { speaker: "customer", from: 20_000, to: 21_000, text: "Alo?" },
    ])
    expect(storedTimings(turns)).toEqual([[0, 0, 4000], [1, 5000, 7000], [0, 9000, 9500], [0, 20_000, 21_000]])
  })

  it("what was stored is read back only if it is what was written", () => {
    expect(readStoredTimings([[0, 0, 4000], [1, 5000, 7000]])).toEqual([[0, 0, 4000], [1, 5000, 7000]])
    for (const broken of [null, "x", [[2, 0, 1]], [[0, 5, 1]], [[0, 1]], [{ from: 0 }], [[0, -1, 4]]]) expect(readStoredTimings(broken)).toBeNull()
    expect(turnAt([[0, 0, 4000], [1, 5000, 7000], [0, 9000, 9500]], 6000)).toBe(1)
    expect(turnAt([[0, 1000, 4000]], 10)).toBe(0)
    expect(turnAt([], 10)).toBeNull()
  })
})

describe("what is counted from two tracks", () => {
  it("how long each spoke, the longest silence, and how fast the operator answers", () => {
    const timed = measureTimeline(
      [{ from: 0, to: 4000 }, { from: 10_000, to: 12_000 }, { from: 40_000, to: 43_000 }],
      [{ from: 4500, to: 8000 }, { from: 13_000, to: 15_000 }, { from: 43_400, to: 50_000 }],
      60_000,
    )
    expect(timed).toMatchObject({
      version: 1, duration: 60_000, customerTalk: 9000, operatorTalk: 12_100, operatorTalkShare: 57,
      longestSilence: { from: 15_000, ms: 25_000 }, longSilences: 1, operatorInterruptions: 0, customerInterruptions: 0,
      // 500, 1000 and 400 ms: the middle one.
      operatorResponse: 500,
    })
    expect(readStoredTimed(JSON.parse(JSON.stringify(timed)))).toEqual(timed)
    expect(readStoredTimed({ ...timed, version: 2 })).toBeNull()
    expect(readStoredTimed({ ...timed, operatorTalk: "long" })).toBeNull()
    expect(readStoredTimed(null)).toBeNull()
  })

  it("speaking over somebody is counted; «hə» while they talk, an answer as they finish and two people starting together are not", () => {
    const customer = [{ from: 0, to: 10_000 }, { from: 20_000, to: 30_000 }, { from: 40_000, to: 44_000 }, { from: 50_000, to: 55_000 }]
    const operator = [
      { from: 3000, to: 6000 },      // over the customer, who goes on: counted
      { from: 24_000, to: 24_500 },  // «hə»: too short to be taking the word
      { from: 43_800, to: 47_000 },  // the customer was finishing: an answer
      { from: 50_100, to: 53_000 },  // both began together
    ]
    const timed = measureTimeline(customer, operator, 60_000)
    expect(timed.operatorInterruptions).toBe(1)
    expect(timed.firstOperatorInterruptionAt).toBe(3000)
    // The customer speaking on over the operator's «hə» is not the customer interrupting.
    expect(timed.customerInterruptions).toBe(0)
  })

  it("a track nobody spoke on counts as nothing, not as a silence", () => {
    const timed = measureTimeline([], [{ from: 1000, to: 3000 }], 5000)
    expect(timed).toMatchObject({ customerTalk: 0, operatorTalkShare: 100, longestSilence: null, longSilences: 0, operatorResponse: null })
    expect(measureTimeline([], [], 5000).operatorTalkShare).toBe(0)
  })
})

describe("the relay's leave to record one call", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("names one call of one organization, and nothing that was changed, expired or signed elsewhere is read", () => {
    vi.stubEnv("BROWSER_SOFTPHONE_TICKET_SECRET", "s".repeat(40))
    const grant = issueRecordingGrant({ callLogId: "call_1", orgId: "org_1" }, 1_000_000)!
    expect(readRecordingGrant(grant, 1_000_000 + 60_000)).toEqual({ callLogId: "call_1", orgId: "org_1" })
    // Another call's name under the same signature.
    const [, signed] = grant.split(".")
    const forged = `${Buffer.from(JSON.stringify({ c: "call_2", o: "org_1", e: 9e15 })).toString("base64url")}.${signed}`
    expect(readRecordingGrant(forged, 1_000_000)).toBeNull()
    expect(readRecordingGrant(`${grant}x`, 1_000_000)).toBeNull()
    expect(readRecordingGrant(`${grant}.extra`, 1_000_000)).toBeNull()
    expect(readRecordingGrant(grant, 1_000_000 + 4 * 60 * 60_000)).toBeNull()
    expect(readRecordingGrant(null)).toBeNull()
    vi.stubEnv("BROWSER_SOFTPHONE_TICKET_SECRET", "t".repeat(40))
    expect(readRecordingGrant(grant, 1_000_000 + 60_000)).toBeNull()
  })

  it("an installation with no ticket secret records nothing", () => {
    vi.stubEnv("BROWSER_SOFTPHONE_TICKET_SECRET", "")
    expect(issueRecordingGrant({ callLogId: "call_1", orgId: "org_1" })).toBeNull()
  })

  it("the organization's switch is on only when it says so", () => {
    expect(operatorCallAnalysisOn({ operatorCallAnalysis: true })).toBe(true)
    for (const settings of [null, undefined, {}, { operatorCallAnalysis: "true" }, { recordCalls: true }, "x"]) expect(operatorCallAnalysisOn(settings)).toBe(false)
  })
})

describe("the relay's recorder", () => {
  /** A CRM that keeps what it is posted; `answers` are its statuses in turn (200 once they run out). */
  function crm(answers: number[] = []) {
    const posts: Array<{ url: string; headers: Record<string, string>; body: Buffer }> = []
    const fetch = vi.fn(async (url: string, init: { headers: Record<string, string>; body: Buffer }) => {
      const status = answers.shift() ?? 200
      if (status === 0) throw new Error("connect ECONNREFUSED")
      if (status === 200) posts.push({ url, headers: init.headers, body: Buffer.from(init.body) })
      return { ok: status === 200, status }
    })
    return { posts, fetch }
  }
  const pcm = (value: number, samples: number) => {
    const buffer = Buffer.alloc(samples * 2)
    for (let index = 0; index < samples; index += 1) buffer.writeInt16LE(value, index * 2)
    return buffer
  }
  const part = (post: { body: Buffer }) => {
    const half = post.body.length / 2
    return { customer: decodeMulaw(post.body.subarray(0, half)), operator: decodeMulaw(post.body.subarray(half)) }
  }
  function recorder(server: ReturnType<typeof crm>, over: Record<string, unknown> = {}) {
    const clock = { now: 0 }
    const events: Array<[string, Record<string, unknown>]> = []
    const made = createRecorder({
      callId: "call-1", grant: "grant.signature", crmOrigin: "http://crm.test", relaySecret: "relay-secret", partMs: 1000,
      log: (event: string, detail?: object) => { events.push([event, { ...detail }]) },
      fetch: server.fetch, clock: () => clock.now, sleep: async () => undefined, ...over,
    })
    /** Both halves send 20 ms frames for `ms`, in step with the clock. */
    const talk = (ms: number, customer: number | null, operator: number | null) => {
      for (let at = 0; at < ms; at += 20) {
        clock.now += 20
        if (customer !== null) made.heard("pbx", pcm(customer, 160))
        if (operator !== null) made.heard("browser", pcm(operator, 160))
      }
    }
    return { made, clock, events, talk }
  }

  it("keeps the customer and the operator apart, a part at a time, with the call's grant on every part", async () => {
    const server = crm()
    const { made, talk, events } = recorder(server)
    talk(2500, 1000, -2000)
    made.finish()
    expect(await made.done).toEqual({ parts: 3, abandoned: null })

    expect(server.posts.map((post) => post.url)).toEqual([
      "http://crm.test/api/internal/softphone/call-audio?part=0&last=0&truncated=0",
      "http://crm.test/api/internal/softphone/call-audio?part=1&last=0&truncated=0",
      "http://crm.test/api/internal/softphone/call-audio?part=2&last=1&truncated=0",
    ])
    for (const post of server.posts) {
      expect(post.headers).toMatchObject({ "x-relay-secret": "relay-secret", "x-recording-grant": "grant.signature", "content-type": "application/octet-stream" })
    }
    expect(server.posts.map((post) => post.body.length)).toEqual([16_000, 16_000, 8000])
    for (const post of server.posts) {
      const { customer, operator } = part(post)
      expect(customer.every((sample) => Math.abs(sample - 1000) < 40)).toBe(true)
      expect(operator.every((sample) => Math.abs(sample + 2000) < 80)).toBe(true)
    }
    // The log says that a call was recorded, never what was said in it.
    expect(events.map(([event]) => event)).toEqual(["recording_started", "recording_finished"])
    expect(JSON.stringify(events)).not.toMatch(/grant|secret/)
  })

  it("a sample cut in two by the network is put back together", async () => {
    const server = crm()
    const { made, clock } = recorder(server)
    const audio = pcm(1000, 8000)
    for (let at = 0; at < audio.length; at += 333) {
      clock.now += 20
      made.heard("pbx", audio.subarray(at, at + 333))
      made.heard("browser", audio.subarray(at, at + 333))
    }
    made.finish()
    await made.done
    const all = Buffer.concat(server.posts.map((post) => post.body.subarray(0, post.body.length / 2)))
    expect(all.length).toBe(8000)
    expect(decodeMulaw(all).every((sample) => Math.abs(sample - 1000) < 40)).toBe(true)
  })

  it("an operator whose tab froze leaves silence in their own track, and both tracks stay on one clock", async () => {
    const server = crm()
    const { made, talk } = recorder(server, { partMs: 10_000 })
    talk(1000, 1000, -2000)
    // Four seconds of the customer alone: the operator's browser sent nothing.
    talk(4000, 1000, null)
    talk(5000, 1000, -2000)
    made.finish()
    await made.done
    const customer = Buffer.concat(server.posts.map((post) => post.body.subarray(0, post.body.length / 2)))
    const operator = decodeMulaw(Buffer.concat(server.posts.map((post) => post.body.subarray(post.body.length / 2))))
    expect(customer.length).toBe(80_000)
    expect(operator.length).toBe(80_000)
    const silent = Array.from(operator).filter((sample) => sample === 0).length
    // The four seconds that were never spoken, give or take the settling margin.
    expect(silent).toBeGreaterThan(3.5 * 8000)
    expect(silent).toBeLessThan(4.5 * 8000)
    // What the operator said after the freeze is where it was said: the last second is all theirs.
    expect(Array.from(operator.subarray(72_000)).every((sample) => Math.abs(sample + 2000) < 80)).toBe(true)
  })

  it("a call that ends while one half is ahead still goes in parts no longer than a part", async () => {
    // The operator's tab went quiet; the customer talked on, and the call ended before the wait for the
    // operator ran out. What was left went as ONE part of four and a half seconds: the CRM refuses a part
    // longer than a part, and a refusal ends the recording — the last minute of the call, or all of it.
    const server = crm()
    const { made, talk } = recorder(server)
    talk(500, 1000, -2000)
    talk(4000, 1000, null)
    made.finish()
    expect(await made.done).toEqual({ parts: 5, abandoned: null })
    expect(server.posts.map((post) => post.body.length)).toEqual([16_000, 16_000, 16_000, 16_000, 8000])
    expect(server.posts.map((post) => new URL(post.url).searchParams.get("last"))).toEqual(["0", "0", "0", "0", "1"])
    const customer = decodeMulaw(Buffer.concat(server.posts.map((post) => post.body.subarray(0, post.body.length / 2))))
    const operator = decodeMulaw(Buffer.concat(server.posts.map((post) => post.body.subarray(post.body.length / 2))))
    expect(customer.length).toBe(36_000)
    expect(customer.every((sample) => Math.abs(sample - 1000) < 40)).toBe(true)
    // The operator's half second, then the silence of the four seconds they sent nothing.
    expect(Array.from(operator.subarray(0, 4000)).every((sample) => Math.abs(sample + 2000) < 80)).toBe(true)
    expect(Array.from(operator.subarray(4000)).every((sample) => sample === 0)).toBe(true)
  })

  it("and where the hour runs out on one of those parts, that part says so and is the last", async () => {
    const server = crm()
    const { made, talk } = recorder(server, { maxParts: 3 })
    talk(500, 1000, -2000)
    talk(4000, 1000, null)
    made.finish()
    expect(await made.done).toEqual({ parts: 3, abandoned: null })
    expect(server.posts.map((post) => post.url.split("?")[1])).toEqual(["part=0&last=0&truncated=0", "part=1&last=0&truncated=0", "part=2&last=1&truncated=1"])
    expect(server.posts.every((post) => post.body.length === 16_000)).toBe(true)
  })

  it("the CRM being away for a moment loses nothing; parts still arrive in order", async () => {
    const server = crm([503, 0, 200, 429, 200])
    const { made, talk } = recorder(server)
    talk(2000, 500, 500)
    made.finish()
    expect(await made.done).toEqual({ parts: 3, abandoned: null })
    expect(server.posts.map((post) => new URL(post.url).searchParams.get("part"))).toEqual(["0", "1", "2"])
  })

  it("a recording the CRM refuses is given up at once, and one it cannot reach after the retries", async () => {
    const refused = crm([403])
    const first = recorder(refused)
    first.talk(1500, 500, 500)
    expect(await first.made.done).toEqual({ parts: 0, abandoned: "refused" })
    expect(refused.fetch).toHaveBeenCalledTimes(1)
    // Nothing more is taken or sent after that.
    first.talk(3000, 500, 500)
    first.made.finish()
    expect(refused.fetch).toHaveBeenCalledTimes(1)
    expect(first.events.map(([event]) => event)).toContain("recording_abandoned")

    const away = crm(Array.from({ length: 50 }, () => 502))
    const second = recorder(away, { retryDelaysMs: [1, 1, 1] })
    second.talk(1500, 500, 500)
    expect(await second.made.done).toEqual({ parts: 0, abandoned: "crm_unreachable" })
    expect(away.fetch).toHaveBeenCalledTimes(4)
  })

  it("records an hour and says that it stopped there", async () => {
    const server = crm()
    const { made, talk } = recorder(server, { maxParts: 3 })
    talk(5000, 500, 500)
    made.finish()
    expect(await made.done).toEqual({ parts: 3, abandoned: null })
    expect(server.posts.map((post) => post.url.split("?")[1])).toEqual(["part=0&last=0&truncated=0", "part=1&last=0&truncated=0", "part=2&last=1&truncated=1"])
  })

  it("a call in which nothing was heard posts nothing", async () => {
    const server = crm()
    const { made } = recorder(server)
    made.finish()
    expect(await made.done).toEqual({ parts: 0, abandoned: null })
    expect(server.fetch).not.toHaveBeenCalled()
  })
})

describe("what the analysis makes of the measures", () => {
  const turns: CallTurn[] = [
    { speaker: "customer", text: "Salam, sifarişim hələ gəlməyib, nə vaxt çatacaq deyə bilərsiniz?" },
    { speaker: "operator", text: "Salam, bir dəqiqə, indi yoxlayıram." },
    { speaker: "customer", text: "Yaxşı, gözləyirəm, amma artıq üç gündür gözləyirəm." },
    { speaker: "operator", text: "Sabah günortaya qədər çatdırılacaq." },
  ]
  const reading: RawCallReading = { moods: [{ turn: 1, mood: 0 }, { turn: 3, mood: -1 }], signals: [], good: [], outcome: "next_step", hadRequest: true, confidence: "high" }
  const timings = [[0, 0, 4000], [1, 4500, 7000], [0, 30_000, 34_000], [1, 34_500, 37_000]] as Array<[0 | 1, number, number]>
  const timed = (over: Record<string, unknown>) => ({
    version: 1 as const, duration: 240_000, customerTalk: 8000, operatorTalk: 5000, operatorTalkShare: 38, longestSilence: null, longSilences: 0,
    operatorInterruptions: 0, customerInterruptions: 0, firstOperatorInterruptionAt: null, operatorResponse: 500, ...over,
  })

  it("an operator who kept speaking over the customer is a signal with its number and its place, not a quote", () => {
    const verdict = judgeCall(turns, reading, { timings, timed: timed({ operatorInterruptions: 5, firstOperatorInterruptionAt: 31_000 }) })
    const signal = verdict.signals.find((entry) => entry.kind === "operator_interrupts")!
    expect(signal).toMatchObject({ area: "operator", severity: "warning", quote: null, speaker: null, turnIndex: 2 })
    expect(verdict.result!.timed!.operatorInterruptions).toBe(5)
    expect(measuredSignalFact("operator_interrupts", verdict.result!.timed)).toEqual({ value: 5, atMs: 31_000 })
  })

  it("once or twice in a lively conversation is nothing, and neither is four times in a call of half an hour", () => {
    const kinds = (over: Record<string, unknown>) => judgeCall(turns, reading, { timings, timed: timed(over) }).signals.map((signal) => signal.kind)
    expect(kinds({ operatorInterruptions: 3 })).not.toContain("operator_interrupts")
    expect(kinds({ operatorInterruptions: 4, duration: 30 * 60_000 })).not.toContain("operator_interrupts")
    expect(kinds({ operatorInterruptions: 4 })).toContain("operator_interrupts")
  })

  it("a long silence is worth a look — and says how long and where", () => {
    const verdict = judgeCall(turns, reading, { timings, timed: timed({ longestSilence: { from: 7000, ms: LONG_SILENCE_MS + 3000 }, longSilences: 1 }) })
    expect(verdict.signals.find((entry) => entry.kind === "long_silence")).toMatchObject({ severity: "info", quote: null, turnIndex: 1 })
    expect(measuredSignalFact("long_silence", verdict.result!.timed)).toEqual({ value: 23, atMs: 7000 })
    const short = judgeCall(turns, reading, { timings, timed: timed({ longestSilence: { from: 7000, ms: LONG_SILENCE_MS - 1 } }) })
    expect(short.signals.map((signal) => signal.kind)).not.toContain("long_silence")
  })

  it("a call with no tracks has no measured signals and no measures: nothing is shown as a zero", () => {
    const verdict = judgeCall(turns, reading)
    expect(verdict.signals.filter((signal) => SIGNAL_KINDS[signal.kind].from === "measured")).toEqual([])
    expect(verdict.result).not.toHaveProperty("timed")
    expect(measuredSignalFact("operator_interrupts", undefined)).toBeNull()
  })
})
