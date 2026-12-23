#!/usr/bin/env node
/**
 * One phrase of narration in the paid Azerbaijani voice, as raw sound (24 kHz mono PCM16). It needs nothing but Node, so
 * the production host can speak the phrases with the key it already has (.github/workflows/narrate-help-videos.yml): the
 * phrases go there and the sound comes back, the key goes nowhere.
 *
 *   GEMINI_API_KEY=… node scripts/help-video/gemini-voice.mjs phrases.json out/   → out/<name>.pcm for every {name: text}
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { geminiTtsPcm, geminiTtsRequest, geminiTtsTooShort } from "../lib/gemini-tts.mjs"

const ATTEMPTS = 6
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

export async function geminiPcm(text) {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error("GEMINI_API_KEY is required for the Azerbaijani voice")
  const model = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts"
  const { url, body } = geminiTtsRequest({ model, key, text, voice: process.env.GEMINI_TTS_VOICE || "Kore" })
  for (let attempt = 1; ; attempt += 1) {
    const last = attempt === ATTEMPTS
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) }).catch(() => null)
    if (res?.ok) {
      const pcm = geminiTtsPcm(await res.json(), model)
      if (pcm && !geminiTtsTooShort(pcm, text)) return pcm
    } else if (last || (res && res.status !== 429 && res.status < 500)) {
      // The address carries the key: only the status and Google's own words are printed.
      throw new Error(`Gemini (${model}) answered ${res ? `${res.status}: ${(await res.text()).slice(0, 300)}` : "nothing"}`)
    }
    if (last) throw new Error(`Gemini (${model}) returned no usable sound`)
    await sleep(res?.status === 429 ? 60_000 : 5_000)
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [phrases, out] = process.argv.slice(2)
  if (!phrases || !out) throw new Error("usage: gemini-voice.mjs phrases.json <out>")
  mkdirSync(out, { recursive: true })
  for (const [name, text] of Object.entries(JSON.parse(readFileSync(phrases, "utf8")))) {
    if (!/^[a-z0-9.-]+$/.test(name)) throw new Error("a phrase's name is letters, digits, dots and dashes")
    writeFileSync(join(out, `${name}.pcm`), await geminiPcm(text))
    console.log(`  ${name}: spoken`)
  }
}
