/**
 * Which machine films which lessons (record-personnel-lessons.yml), and the morning each of them needs.
 *
 *   node scripts/help-video/film-plan.mjs "<lessons>" "<languages>"   → {"include":[{name, lang, clock, lessons}]}
 *   node scripts/help-video/film-plan.mjs --seed <lesson>             → the word personnel-film-seed.mjs takes, or nothing
 *
 * One machine films one language and at most five lessons, so a run of every lesson takes as long as its longest part and
 * one spoilt film is filmed again alone. Lessons where somebody presses «Günü başlat» begin before nine, each on a day of
 * its own; the rest are a picture of the middle of a working day.
 */
import { pathToFileURL } from "node:url"

/** Lessons that begin before anybody has come: `start` — a company on its first day, `morning` — an ordinary one. */
export const MORNING = { "personnel-start": "start", "personnel-time": "morning", "personnel-door": "morning" }
export const BEFORE_NINE = "08:52", MIDDAY = "14:20", PER_MACHINE = 5

export function filmPlan(lessons, languages) {
  const all = lessons.split(" "), langs = languages.split(",")
  if (new Set(all).size !== all.length || new Set(langs).size !== langs.length) throw new Error("the same lesson or language twice")
  const parts = []
  if (all[0].startsWith("warehouse-")) parts.push({ name: "warehouse", clock: "", lessons: all })
  else {
    const mornings = all.filter((one) => one in MORNING), days = all.filter((one) => !(one in MORNING))
    if (mornings.length) parts.push({ name: "morning", clock: BEFORE_NINE, lessons: mornings })
    for (let i = 0; i < days.length; i += PER_MACHINE) parts.push({ name: `day-${i / PER_MACHINE + 1}`, clock: MIDDAY, lessons: days.slice(i, i + PER_MACHINE) })
  }
  return { include: langs.flatMap((lang) => parts.map((part) => ({ ...part, name: `${lang}-${part.name}`, lang, lessons: part.lessons.join(" ") }))) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [first, second] = process.argv.slice(2)
  if (!second) throw new Error('usage: film-plan.mjs "<lessons>" "<languages>" | --seed <lesson>')
  console.log(first === "--seed" ? MORNING[second] ?? "" : JSON.stringify(filmPlan(first, second)))
}
