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
 * A phrase already on disk is kept, so a broken run goes on from where it stopped — and the paid voice may speak elsewhere
 * first: `--lessons az,ru <slug…>` prints {"<slug>.az": [text of every scene]} for gemini-voice.mjs, and `--take <dir> az
 * <slug…>` puts the scenes cut from its sound where the recorder looks for them, if they say today's words.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { said } from "./already-spoken.mjs"
import { geminiPcm } from "./gemini-voice.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const FREE_VOICES = { ru: "ru-RU-SvetlanaNeural", en: "en-US-AvaNeural" }
const FREE_ATTEMPTS = 20
const FREE_PAUSE_MS = 15_000
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** Does a spoken voice still fit the lesson? Scenes taken off the end leave a voice nobody plays; every scene that stays says exactly what was spoken. */
export const stillSays = (spoken, texts) => texts.every((text, i) => spoken[i] === text)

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

/** The raw sound of the paid voice as the film's own kind of file. */
export function pcmToMp3(pcm, file) {
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "pipe:0", "-codec:a", "libmp3lame", "-q:a", "3", "-f", "mp3", file], { input: pcm, maxBuffer: 1 << 28 })
}

const EDGE = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08"
/**
 * The free voice leaves up to a second of silence after its last word. The film counts that second as speech: its presses
 * come late, and with the pause between two scenes it made a hole of more than two and a half seconds (2026-12-28).
 */
export function withoutTails(from, to) {
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", from, "-af", `${EDGE},areverse,${EDGE},areverse`, "-codec:a", "libmp3lame", "-q:a", "3", "-f", "mp3", to])
}

async function gemini(lang, text, file) {
  pcmToMp3(await geminiPcm(text, lang), `${file}.part`)
}

async function free(lang, text, file) {
  writeFileSync(`${file}.txt`, text)
  for (let attempt = 1; attempt <= FREE_ATTEMPTS; attempt += 1) {
    const run = spawnSync("edge-tts", ["--voice", FREE_VOICES[lang], "--rate=+25%", "--file", `${file}.txt`, "--write-media", `${file}.part`], { encoding: "utf8", timeout: 90_000 })
    if (run.error?.code === "ENOENT") throw new Error("edge-tts is not installed (pip install edge-tts)")
    // The service refuses a new Russian phrase about every other time, sometimes with an empty file and no error.
    if (run.status === 0 && existsSync(`${file}.part`) && statSync(`${file}.part`).size > 0 && seconds(`${file}.part`) > text.length * 0.03) {
      rmSync(`${file}.txt`)
      withoutTails(`${file}.part`, `${file}.cut`)
      renameSync(`${file}.cut`, `${file}.part`)
      return
    }
    console.log(`    ${lang}: refused, attempt ${attempt} of ${FREE_ATTEMPTS}`)
    await sleep(FREE_PAUSE_MS)
  }
  throw new Error(`edge-tts refused the phrase ${FREE_ATTEMPTS} times`)
}

const audioDir = (slug, lang) => resolve(ROOT, "video/.tmp-guides/audio", `${slug}.${lang}`)
const sceneName = (i) => `scene-${String(i + 1).padStart(2, "0")}`

/** The words of these lessons, scene by scene, for a voice that speaks somewhere else. */
export function lessonsOf(scenarios, langs, slugs) {
  return Object.fromEntries(langs.flatMap((lang) => slugs.map((slug) => [`${slug}.${lang}`, sceneTexts(scenarios[slug], slug, lang)])))
}

async function main(args) {
  const [mode, from] = args
  if (mode === "--lessons" || mode === "--take") {
    const [langs, ...slugs] = args.slice(mode === "--take" ? 2 : 1)
    if (!langs || !slugs.length) throw new Error("usage: narrate.mjs --lessons <az,ru,en> <slug…> | --take <dir> <lang> <slug…>")
    const lessons = lessonsOf((await import(pathToFileURL(resolve(ROOT, "video/scenarios/overrides.mjs")).href)).default, langs.split(","), slugs)
    if (mode === "--lessons") { process.stdout.write(`${JSON.stringify(lessons)}\n`); return }
    const spoken = said(from)
    for (const [name, texts] of Object.entries(lessons)) {
      if (!spoken[name]) throw new Error(`${name} is not in that run: speak it first`)
      if (!stillSays(spoken[name].texts, texts)) throw new Error(`${name} was spoken with other words: speak it again`)
      const [slug, lang] = name.split("."), dir = audioDir(slug, lang)
      mkdirSync(dir, { recursive: true })
      for (const i of texts.keys()) pcmToMp3(readFileSync(join(from, `${name}.${sceneName(i)}.pcm`)), join(dir, `${sceneName(i)}.mp3`))
    }
    return
  }
  const [langs = "", ...slugs] = args
  if (!langs || !slugs.length) throw new Error("usage: narrate.mjs <az,ru,en> <slug> [slug…]")
  const scenarios = (await import(pathToFileURL(resolve(ROOT, "video/scenarios/overrides.mjs")).href)).default
  for (const lang of langs.split(",")) {
    if (lang !== "az" && !FREE_VOICES[lang]) throw new Error(`no voice is agreed for "${lang}"`)
    for (const slug of slugs) {
      const dir = audioDir(slug, lang)
      mkdirSync(dir, { recursive: true })
      let total = 0
      for (const [i, text] of sceneTexts(scenarios[slug], slug, lang).entries()) {
        const file = join(dir, `${sceneName(i)}.mp3`)
        if (!existsSync(file)) {
          if (lang === "az") await gemini(lang, text, file)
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
