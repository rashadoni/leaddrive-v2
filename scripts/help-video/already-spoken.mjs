/**
 * A lesson that has been spoken is not bought twice: a film is made again far oftener than its words change, and the paid
 * voice has a limit for a day. The sound of an earlier run is taken when the words, the voice and its model are the same.
 *
 *   node scripts/help-video/already-spoken.mjs lessons.json <out> <voice> <model> [<sound> …]
 *
 * <sound>: the unpacked `narration` of an earlier run of narrate-help-videos.yml; what it says is written in its said.json.
 * What was found goes to <out>; lessons.json keeps what is left to say.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

export const said = (dir) => (existsSync(join(dir, "said.json")) ? JSON.parse(readFileSync(join(dir, "said.json"), "utf8")) : {})

export function takeSpoken(lessons, out, voice, model, runs) {
  mkdirSync(out, { recursive: true })
  const taken = said(out)
  const left = Object.entries(lessons).filter(([name, texts]) => {
    const run = runs.find((dir) => { const one = said(dir)[name]; return one && one.voice === voice && one.model === model && JSON.stringify(one.texts) === JSON.stringify(texts) })
    if (!run) return true
    for (const file of readdirSync(run).filter((file) => file.startsWith(`${name}.scene-`))) copyFileSync(join(run, file), join(out, file))
    taken[name] = { voice, model, texts }
    return false
  })
  writeFileSync(join(out, "said.json"), JSON.stringify(taken))
  return Object.fromEntries(left)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [file, out, voice, model, ...runs] = process.argv.slice(2)
  if (!model) throw new Error("usage: already-spoken.mjs lessons.json <out> <voice> <model> [<sound> …]")
  const lessons = JSON.parse(readFileSync(file, "utf8")), left = takeSpoken(lessons, out, voice, model, runs)
  writeFileSync(file, JSON.stringify(left))
  console.log(`${Object.keys(lessons).length - Object.keys(left).length} lessons already spoken, ${Object.keys(left).length} to say`)
}
