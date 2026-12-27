/**
 * A phrase that has been spoken is not bought twice: a lesson filmed again keeps most of its words, and the paid voice has a
 * limit for a day. The sound of an earlier run is taken by its text, wherever the phrase stands in the lesson now.
 *
 *   node scripts/help-video/already-spoken.mjs phrases.json <out> <sound>=<checkout> [<sound>=<checkout> …]
 *
 * <sound>: the unpacked `phrases-az` of an earlier run of narrate-help-videos.yml; <checkout>: the repository as that run saw
 * it — the texts are read there. What was found goes to <out> under its name of today; phrases.json keeps what is left to say.
 */
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

/** text → the file that says it. A lesson the old checkout no longer names is skipped: nothing is guessed. */
export async function spokenIn(sound, checkout) {
  const read = (path) => import(pathToFileURL(resolve(checkout, path)).href)
  const [{ phrasesOf }, { default: scenarios }] = await Promise.all([read("scripts/help-video/narrate.mjs"), read("video/scenarios/overrides.mjs")])
  const files = readdirSync(sound).filter((name) => name.endsWith(".pcm")), slugs = [...new Set(files.map((name) => name.split(".")[0]))].filter((slug) => scenarios[slug])
  const phrases = phrasesOf(scenarios, "az", slugs)
  return new Map(files.map((name) => [phrases[name.slice(0, -4)], join(sound, name)]).filter(([text]) => text))
}

export async function takeSpoken(phrases, out, runs) {
  const known = new Map()
  for (const run of runs) { const at = run.indexOf("="); for (const [text, file] of await spokenIn(run.slice(0, at), run.slice(at + 1))) if (!known.has(text)) known.set(text, file) }
  mkdirSync(out, { recursive: true })
  const left = Object.entries(phrases).filter(([name, text]) => { const file = known.get(text); if (file) copyFileSync(file, join(out, `${name}.pcm`)); return !file })
  return Object.fromEntries(left)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [file, out, ...runs] = process.argv.slice(2)
  if (!out) throw new Error("usage: already-spoken.mjs phrases.json <out> [<sound>=<checkout> …]")
  const phrases = JSON.parse(readFileSync(file, "utf8")), left = await takeSpoken(phrases, out, runs)
  writeFileSync(file, JSON.stringify(left))
  console.log(`${Object.keys(phrases).length - Object.keys(left).length} phrases already spoken, ${Object.keys(left).length} to say`)
}
