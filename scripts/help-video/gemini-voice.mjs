#!/usr/bin/env node
/**
 * Narration in the paid voice, as raw sound (24 kHz mono PCM16). It needs nothing but Node, so the production host can speak
 * with the key it already has (.github/workflows/narrate-help-videos.yml): the words go there and the sound comes back, the
 * key goes nowhere.
 *
 *   GEMINI_API_KEY=… node scripts/help-video/gemini-voice.mjs lessons.json out/   → out/<name>.pcm for every {name: text}
 *
 * A name ends with its language («personnel-start.az»), and the voice is always told that language and one manner. Without
 * them it guesses both from every phrase anew: the owner heard some phrases with a Turkish accent, some flat as a machine,
 * every one in another tone (2026-12-27). A text that is a list is a whole lesson, scene by scene, said in one breath with
 * a pause between the scenes — its tone is one, and split-narration.py cuts it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { geminiTtsPcm, geminiTtsRequest, geminiTtsTooShort } from "../lib/gemini-tts.mjs"

const ATTEMPTS = 6
const AT_ONCE = 3
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const MANNER = "a calm, warm and friendly woman showing a colleague how to use a program; lively natural speech at a comfortable, slightly brisk pace; the same even tone, loudness and distance to the microphone from the first word to the last; a person, not an announcer and not a machine"
const TONGUE = {
  az: "always Azerbaijani as spoken in Baku, never Turkish: every word, name and number read the Azerbaijani way, with Azerbaijani vowels and stress",
  ru: "always native Russian as spoken in Moscow: Azerbaijani names read the way a Russian speaker in Baku says them",
  en: "always native American English: Azerbaijani names read clearly, as they are written",
}

/** What the voice is told besides the words. A language nobody chose is an error, not a guess. */
export function narratorStyle(lang) {
  if (!TONGUE[lang]) throw new Error(`no manner is written for "${lang}"`)
  return `${TONGUE[lang]}; ${MANNER}`
}

export const lessonText = (text, pause = process.env.GEMINI_TTS_PAUSE ?? "<long pause>") => (Array.isArray(text) ? text.join(pause ? `\n\n${pause}\n\n` : "\n\n") : text)

export async function geminiPcm(text, lang = "az") {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error("GEMINI_API_KEY is required for the Azerbaijani voice")
  const model = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts"
  const words = lessonText(text)
  const { url, body } = geminiTtsRequest({ model, key, text: words, voice: process.env.GEMINI_TTS_VOICE || "Kore", style: narratorStyle(lang) })
  for (let attempt = 1; ; attempt += 1) {
    const last = attempt === ATTEMPTS
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(300_000) }).catch(() => null)
    if (res?.ok) {
      const pcm = geminiTtsPcm(await res.json(), model)
      if (pcm && !geminiTtsTooShort(pcm, words)) return pcm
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
  if (!phrases || !out) throw new Error("usage: gemini-voice.mjs lessons.json <out>")
  mkdirSync(out, { recursive: true })
  const left = Object.entries(JSON.parse(readFileSync(phrases, "utf8")))
  for (const [name] of left) if (!/^[a-z0-9-]+\.(az|ru|en)$/.test(name)) throw new Error("a name is a lesson and its language: personnel-start.az")
  const speak = async () => {
    for (let one = left.shift(); one; one = left.shift()) {
      const [name, text] = one, from = Date.now()
      const pcm = await geminiPcm(text, name.split(".")[1])
      writeFileSync(join(out, `${name}.pcm`), pcm)
      console.log(`  ${name}: ${(pcm.length / 48_000).toFixed(0)} s, spoken in ${((Date.now() - from) / 1000).toFixed(0)} s`)
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, speak))
}
