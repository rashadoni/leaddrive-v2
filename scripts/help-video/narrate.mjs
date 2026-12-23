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
 * A phrase already on disk is kept, so a broken run goes on from where it stopped — and the Azerbaijani phrases may be
 * made elsewhere first: `--phrases az <slug…>` prints them as {"<slug>.az.scene-01": text} for gemini-voice.mjs, and
 * `--take <dir> az <slug…>` puts the sound it made where the recorder looks for it.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { geminiPcm } from "./gemini-voice.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const FREE_VOICES = { ru: "ru-RU-SvetlanaNeural", en: "en-US-AvaNeural" }
const FREE_ATTEMPTS = 20
const FREE_PAUSE_MS = 15_000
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

/** The raw sound of the paid voice as the film's own kind of file. */
export function pcmToMp3(pcm, file) {
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "pipe:0", "-codec:a", "libmp3lame", "-q:a", "3", "-f", "mp3", file], { input: pcm, maxBuffer: 1 << 28 })
}

async function gemini(text, file) {
  pcmToMp3(await geminiPcm(text), `${file}.part`)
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

const audioDir = (slug, lang) => resolve(ROOT, "video/.tmp-guides/audio", `${slug}.${lang}`)
const sceneName = (i) => `scene-${String(i + 1).padStart(2, "0")}`

/** The phrases of these lessons by name, for a voice that speaks somewhere else. */
export function phrasesOf(scenarios, lang, slugs) {
  return Object.fromEntries(slugs.flatMap((slug) => sceneTexts(scenarios[slug], slug, lang).map((text, i) => [`${slug}.${lang}.${sceneName(i)}`, text])))
}

async function main(args) {
  const [mode, from] = args
  if (mode === "--phrases" || mode === "--take") {
    const [lang, ...slugs] = args.slice(mode === "--take" ? 2 : 1)
    if (!lang || !slugs.length) throw new Error("usage: narrate.mjs --phrases <lang> <slug…> | --take <dir> <lang> <slug…>")
    const phrases = phrasesOf((await import(pathToFileURL(resolve(ROOT, "video/scenarios/overrides.mjs")).href)).default, lang, slugs)
    if (mode === "--phrases") { process.stdout.write(`${JSON.stringify(phrases)}\n`); return }
    for (const name of Object.keys(phrases)) {
      const [slug, , scene] = name.split("."), dir = audioDir(slug, lang)
      mkdirSync(dir, { recursive: true })
      pcmToMp3(readFileSync(join(from, `${name}.pcm`)), join(dir, `${scene}.mp3`))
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
