/**
 * Telephone audio as numbers: G.711 mu-law both ways, the two tracks of a call mixed into the file a person
 * plays, and where in a track somebody is speaking.
 *
 * A call an operator takes in the browser is recorded as two tracks on one clock (scripts/softphone-relay/
 * recorder.mjs): the customer's and the operator's. That is what makes the rest a measurement instead of a
 * guess — who spoke when is read off each track's own loudness, not asked of a model. Pure: no I/O, no clock.
 */

export const PHONE_SAMPLE_RATE = 8000
/** Samples in a millisecond of telephone audio. */
const PER_MS = PHONE_SAMPLE_RATE / 1000

const BIAS = 0x84
const CLIP = 32_635

const DECODE = (() => {
  const table = new Int16Array(256)
  for (let value = 0; value < 256; value += 1) {
    const inverted = ~value & 0xff
    const exponent = (inverted >> 4) & 0x07
    const mantissa = inverted & 0x0f
    const magnitude = (((mantissa << 3) + BIAS) << exponent) - BIAS
    table[value] = inverted & 0x80 ? -magnitude : magnitude
  }
  return table
})()

export function decodeMulaw(bytes: Uint8Array): Int16Array {
  const samples = new Int16Array(bytes.length)
  for (let index = 0; index < bytes.length; index += 1) samples[index] = DECODE[bytes[index]]
  return samples
}

function mulawOf(sample: number): number {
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
  return ~(sign | (exponent << 4) | ((value >> (exponent + 3)) & 0x0f)) & 0xff
}

export function encodeMulaw(samples: Int16Array): Buffer {
  const bytes = Buffer.allocUnsafe(samples.length)
  for (let index = 0; index < samples.length; index += 1) bytes[index] = mulawOf(samples[index])
  return bytes
}

/** Both voices in one track, as a listener on the line would have heard them. */
export function mixTracks(left: Int16Array, right: Int16Array): Int16Array {
  const length = Math.max(left.length, right.length)
  const mixed = new Int16Array(length)
  for (let index = 0; index < length; index += 1) {
    const sum = (index < left.length ? left[index] : 0) + (index < right.length ? right[index] : 0)
    mixed[index] = sum > 32_767 ? 32_767 : sum < -32_768 ? -32_768 : sum
  }
  return mixed
}

/**
 * An 8 kHz mono mu-law WAVE file — the same file the station makes of a line call
 * (scripts/pbx/fanum-call-recordings.py), which every browser plays: an 18-byte `fmt ` and the `fact` chunk a
 * non-PCM file carries.
 */
export function mulawWave(body: Uint8Array): Buffer {
  const header = Buffer.alloc(58)
  header.write("RIFF", 0, "latin1")
  header.writeUInt32LE(50 + body.length, 4)
  header.write("WAVE", 8, "latin1")
  header.write("fmt ", 12, "latin1")
  header.writeUInt32LE(18, 16)
  header.writeUInt16LE(7, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(PHONE_SAMPLE_RATE, 24)
  header.writeUInt32LE(PHONE_SAMPLE_RATE, 28)
  header.writeUInt16LE(1, 32)
  header.writeUInt16LE(8, 34)
  header.writeUInt16LE(0, 36)
  header.write("fact", 38, "latin1")
  header.writeUInt32LE(4, 42)
  header.writeUInt32LE(body.length, 46)
  header.write("data", 50, "latin1")
  header.writeUInt32LE(body.length, 54)
  return Buffer.concat([header, body])
}

/** A stretch of a track as 16 kHz mono PCM16 — twice the telephone's rate, each new sample halfway between its neighbours. */
export function pcm16At16k(samples: Int16Array, fromMs: number, toMs: number): Buffer {
  const start = Math.max(0, Math.floor(fromMs * PER_MS))
  const end = Math.min(samples.length, Math.ceil(toMs * PER_MS))
  const count = Math.max(0, end - start)
  const pcm = Buffer.alloc(count * 4)
  for (let index = 0; index < count; index += 1) {
    const here = samples[start + index]
    const next = start + index + 1 < samples.length ? samples[start + index + 1] : here
    pcm.writeInt16LE(here, index * 4)
    pcm.writeInt16LE((here + next) >> 1, index * 4 + 2)
  }
  return pcm
}

export interface Span {
  /** Milliseconds from the start of the recording. */
  from: number
  to: number
}

const FRAME_MS = 20
const FRAME = FRAME_MS * PER_MS
/** Quieter than this is never speech, however quiet the line (16-bit scale). */
const FLOOR_RMS = 140
/** Speech is this many times the track's own background. */
const OVER_BACKGROUND = 3.5
/** A steady sound this loud is not a line's background: a hiss is a tenth of it (16-bit scale, about −32 dBFS). */
const NEVER_A_HISS_RMS = 800
/** Three frames in a row begin speech; a click is one. */
const ONSET_FRAMES = 3
/** Speech ends after this long below the lower threshold — the gap between two words is shorter. */
const HANG_MS = 280
/** Shorter than this is a click or a breath. */
const MIN_SPEECH_MS = 140

/** Where somebody speaks in a track, by its loudness against its own background. */
export function speechSpans(samples: Int16Array): Span[] {
  const frames = Math.floor(samples.length / FRAME)
  if (frames === 0) return []
  const loudness = new Float64Array(frames)
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0
    const start = frame * FRAME
    for (let index = start; index < start + FRAME; index += 1) sum += samples[index] * samples[index]
    loudness[frame] = Math.sqrt(sum / FRAME)
  }
  // The background is what the quiet tenth of the track sounds like — of what was heard at all: silence that
  // was padded in, or a microphone that sends nothing between words, is not a background to compare with.
  //
  // When everything heard is about as loud as everything else there is nothing quieter to measure against,
  // and it is one of two things. A line's steady hiss, with the person on it saying little or nothing: then
  // the hiss IS the background, and only what stands well above it is speech — taking it for speech made the
  // whole track one long utterance (a party who «spoke over» every word of the other, and a minute of noise
  // sent to be recognised). Or sound far too loud to be a line's hiss, with digital silence around it: then
  // there is no background at all and the fixed floor decides.
  const heard = Array.from(loudness).filter((value) => value > 1).sort((a, b) => a - b)
  const quiet10 = heard.length > 0 ? heard[Math.floor(heard.length * 0.1)] : 0
  const loud90 = heard.length > 0 ? heard[Math.floor(heard.length * 0.9)] : 0
  const background = loud90 < quiet10 * 4 && quiet10 >= NEVER_A_HISS_RMS ? 0 : quiet10
  const high = Math.max(FLOOR_RMS, background * OVER_BACKGROUND)
  const low = Math.max(FLOOR_RMS * 0.6, high * 0.55)
  const hang = Math.round(HANG_MS / FRAME_MS)

  const spans: Span[] = []
  let open: number | null = null
  let loud = 0
  let quiet = 0
  for (let frame = 0; frame < frames; frame += 1) {
    const value = loudness[frame]
    if (open === null) {
      loud = value >= high ? loud + 1 : 0
      if (loud >= ONSET_FRAMES) {
        open = frame - ONSET_FRAMES + 1
        quiet = 0
      }
    } else if (value < low) {
      quiet += 1
      if (quiet >= hang) {
        spans.push({ from: open * FRAME_MS, to: (frame - quiet + 1) * FRAME_MS })
        open = null
        loud = 0
      }
    } else {
      quiet = 0
    }
  }
  if (open !== null) spans.push({ from: open * FRAME_MS, to: (frames - quiet) * FRAME_MS })
  return spans.filter((span) => span.to - span.from >= MIN_SPEECH_MS)
}
