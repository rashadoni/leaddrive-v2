#!/usr/bin/env node
/**
 * The narration of a film, one file per scene, made before the camera starts:
 *   video/.tmp-guides/audio/<slug>.<lang>/scene-NN.mp3
 * and the recorder lays it over the picture (ENGINE_<LANG>=prerecorded in scripts/produce-guides.mjs).
 *
 *   node scripts/help-video/narrate.mjs az,ru,en personnel-reports [slug…]
 *
 * Whose voice speaks is the owner's decision (AGENTS.md, «Help videos and voiceover»): Azerbaijani — the paid Gemini
 * voice (GEMINI_API_KEY, GEMINI_TTS_MODEL, GEMINI_TTS_VOICE), Russian and English — the free Microsoft neural voices
 * through `edge-tts` at +25 %. A voice that fails stops the run: no phrase is ever finished by another engine.
 * A phrase already on disk is kept, so a broken run goes on from where it stopped.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { geminiTtsPcm, geminiTtsRequest, geminiTtsTooShort } from "../lib/gemini-tts.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const FREE_VOICES = { ru: "ru-RU-SvetlanaNeural", en: "en-US-AvaNeural" }
const FREE_ATTEMPTS = 20
const FREE_PAUSE_MS = 15_000
const PAID_ATTEMPTS = 6
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** The text of every scene of a hand-written lesson, in one language. A scene without words is an error, not silence. */
export function sceneTexts(scenario, slug, lang) {
  if (!scenario?.scenes?.length) throw new Error(`${slug}: no scenes in video/scenarios/overrides.mjs`)
  return scenario.scenes.map((scene, i) => {
    const text = typeof scene.voice === "string" ? scene.voice : scene.voice?.[lang]
    if (!text?.trim()) throw new Error(`${slug}.${lang}: scene ${i + 1} has no text`)
    return text.trim()
  })
}

const seconds = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }))

async function gemini(text, file) {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error("GEMINI_API_KEY is required for the Azerbaijani voice")
  const model = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts"
  const { url, body } = geminiTtsRequest({ model, key, text, voice: process.env.GEMINI_TTS_VOICE || "Kore" })
  for (let attempt = 1; ; attempt += 1) {
    const last = attempt === PAID_ATTEMPTS
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) }).catch(() => null)
    if (res?.ok) {
      const pcm = geminiTtsPcm(await res.json(), model)
      if (pcm && !geminiTtsTooShort(pcm, text)) {
        writeFileSync(`${file}.pcm`, pcm)
        execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", `${file}.pcm`, "-codec:a", "libmp3lame", "-q:a", "3", "-f", "mp3", `${file}.part`])
        rmSync(`${file}.pcm`)
        return
      }
    } else if (last || (res && res.status !== 429 && res.status < 500)) {
      // The address carries the key: only the status and Google's own words are printed.
      throw new Error(`Gemini (${model}) answered ${res ? `${res.status}: ${(await res.text()).slice(0, 300)}` : "nothing"}`)
    }
    if (last) throw new Error(`Gemini (${model}) returned no usable sound`)
    await sleep(res?.status === 429 ? 60_000 : 5_000)
  }
}

async function free(lang, text, file) {
  writeFileSync(`${file}.txt`, text)
  for (let attempt = 1; attempt <= FREE_ATTEMPTS; attempt += 1) {
    const run = spawnSync("edge-tts", ["--voice", FREE_VOICES[lang], "--rate=+25%", "--file", `${file}.txt`, "--write-media", `${file}.part`], { encoding: "utf8", timeout: 90_000 })
    if (run.error?.code === "ENOENT") throw new Error("edge-tts is not installed (pip install edge-tts)")
    // The service refuses a new Russian phrase about every other time, sometimes with an empty file and no error.
    if (run.status === 0 && existsSync(`${file}.part`) && statSync(`${file}.part`).size > 0 && seconds(`${file}.part`) > text.length * 0.03) {
      rmSync(`${file}.txt`)
      return
    }
    console.log(`    ${lang}: refused, attempt ${attempt} of ${FREE_ATTEMPTS}`)
    await sleep(FREE_PAUSE_MS)
  }
  throw new Error(`edge-tts refused the phrase ${FREE_ATTEMPTS} times`)
}

async function main([langs = "", ...slugs]) {
  if (!langs || !slugs.length) throw new Error("usage: narrate.mjs <az,ru,en> <slug> [slug…]")
  const scenarios = (await import(pathToFileURL(resolve(ROOT, "video/scenarios/overrides.mjs")).href)).default
  for (const lang of langs.split(",")) {
    if (lang !== "az" && !FREE_VOICES[lang]) throw new Error(`no voice is agreed for "${lang}"`)
    for (const slug of slugs) {
      const dir = resolve(ROOT, "video/.tmp-guides/audio", `${slug}.${lang}`)
      mkdirSync(dir, { recursive: true })
      let total = 0
      for (const [i, text] of sceneTexts(scenarios[slug], slug, lang).entries()) {
        const file = join(dir, `scene-${String(i + 1).padStart(2, "0")}.mp3`)
        if (!existsSync(file)) {
          if (lang === "az") await gemini(text, file)
          else await free(lang, text, file)
          renameSync(`${file}.part`, file)
        }
        total += seconds(file)
      }
      console.log(`  ${slug}.${lang}: ${total.toFixed(1)} s of narration`)
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2))
