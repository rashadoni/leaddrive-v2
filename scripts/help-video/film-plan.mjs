/**
 * Which machine films which lessons (record-personnel-lessons.yml), and the morning each of them needs.
 *
 *   node scripts/help-video/film-plan.mjs "<lessons>" "<languages>"   → {"include":[{name, lang, clock, lessons}]}
 *   node scripts/help-video/film-plan.mjs --seed <lesson>             → the word personnel-film-seed.mjs takes, or nothing
 *   node scripts/help-video/film-plan.mjs --more <lesson>             → what the film needs beyond its section's example, or nothing
 *   node scripts/help-video/film-plan.mjs --stage <lesson>            → the state of the example the film begins from
 *
 * One machine films one language and at most five lessons, so a run of every lesson takes as long as its longest part and
 * one spoilt film is filmed again alone. Lessons where somebody presses «Günü başlat» begin before nine, each on a day of
 * its own; the reports are read when the day is over — at half past two everybody is hours short of today; the rest are a
 * picture of the middle of a working day.
 */
import { pathToFileURL } from "node:url"

/** Films that need more than the example of their section (owner-money-film-seed.mjs): they are filmed in a run of their own. */
export const OWNER_MONEY = ["finance-forecast", "finance-what-if", "finance-letter", "finance-expenses", "finance-discount", "warehouse-profit"]

/** One run films one section: each has a company of its own; «Mühasibat uçotu» — the warehouse's company with three months of books; «Merçendayzinq» — merch-film-seed.mjs. */
export const sectionOf = (lesson) => (/^(warehouse-.+|invoice-shipment|procurement(-[a-z-]+)?)$/.test(lesson) ? "warehouse" : /^accounting(-.+)?$/.test(lesson) ? "accounting" : /^(finance(-.+)?|invoices)$/.test(lesson) ? "finance" : ["mtm-merchandising", "mtm-setup"].includes(lesson) ? "merch" : "personnel")

/**
 * What a film needs beyond the example of its section: «finance» and «warehouse» — owner-money-film-seed.mjs, the rest —
 * finance-more-film-seed.mjs, the two of the workshop — workshop-film-seed.mjs, the four of the shelves, the suppliers and the limits — shelf-film-seed.mjs, the eight of «Təchizat» and its reports — procurement-film-seed.mjs. Films that need different things are filmed on different machines of one run.
 */
export const MORE = { ...Object.fromEntries(OWNER_MONEY.map((lesson) => [lesson, sectionOf(lesson)])), "accounting-forms": "forms", "finance-e-qaime": "eqaime", "finance-e-qaime-auto": "eqaime", "finance-e-qaime-send": "eqsend", "finance-presentation": "eqsend", "finance-trailer": "eqsend", "finance-trailer-analytics": "finance", "warehouse-trailer-analytics": "warehouse", "warehouse-trailer": "shelf", "warehouse-trailer-supply": "shelf", "finance-whatsapp": "whatsapp", "finance-funds": "funds", "finance-recurring": "monthly", "finance-reconcile": "reconcile", "warehouse-production": "workshop", "warehouse-output-cost": "made", "warehouse-supply": "shelf", "warehouse-labels": "shelf", "warehouse-reserved": "kept", "warehouse-prices": "dearer", "procurement-suppliers": "buying", "procurement-settings": "limits", ...Object.fromEntries(["procurement", "procurement-panel", "procurement-orders", "procurement-budgets", "procurement-tenders", "procurement-info", "procurement-auctions", "procurement-supplier-card"].map((lesson) => [lesson, "tenders"])), "procurement-reports": "reported", "accounting-assets": "assets", "accounting-no-vat": "novat", "accounting-accountable": "accountable", "accounting-opening-currency": "dollars", "accounting-currency": "abroad", "accounting-landed": "abroad" }

/** Lessons that begin before anybody has come: `start` — a company on its first day, `morning` — an ordinary one. */
export const MORNING = { "personnel-start": "start", "personnel-time": "morning", "personnel-door": "morning" }
export const EVENING = ["personnel-reports"]
/** The word the seed takes: a morning, a year with somebody gone and its months of pay approved, such a year of a company that keeps its books here, or merch-film-seed.mjs's company on its first day; `modules` — a company with every module and nothing in it, for the film of the menu; `roles` — six people and the sections a role is about. */
export const SEEDS = { ...MORNING, "personnel-analytics": "year", "personnel-wages": "books", "personnel-trailerwages": "books", "mtm-setup": "new", "all-modules": "modules", "settings-roles": "roles" }
/** The state of the example a film begins from (accounting-film-seed.mjs): the first balances are entered on books that have nothing yet. */
export const stageOf = (lesson) => (sectionOf(lesson) !== "accounting" ? "ready" : ["accounting-start", "accounting-assets", "accounting-no-vat", "accounting-opening-currency"].includes(lesson) ? "begin" : "books")
export const BEFORE_NINE = "08:52", MIDDAY = "14:20", AFTER_SIX = "18:20", PER_MACHINE = 5

export function filmPlan(lessons, languages) {
  const all = lessons.split(" "), langs = languages.split(",")
  if (new Set(all).size !== all.length || new Set(langs).size !== langs.length) throw new Error("the same lesson or language twice")
  const parts = [], section = sectionOf(all[0])
  if (all.some((one) => sectionOf(one) !== section)) throw new Error("lessons of two sections: they are filmed in two runs")
  if (new Set(all.map((one) => OWNER_MONEY.includes(one))).size > 1) throw new Error("the films about the owner's money are filmed in a run of their own")
  if (section === "warehouse") for (const more of new Set(all.map((one) => MORE[one]))) {
    const same = all.filter((one) => MORE[one] === more)
    for (let i = 0; i < same.length; i += more === "tenders" ? 4 : same.length) parts.push({ name: parts.length ? `warehouse-${parts.length + 1}` : "warehouse", clock: "", lessons: more === "tenders" ? same.slice(i, i + 4) : same })
  }
  else if (section === "finance" || section === "accounting") {
    for (const more of new Set(all.map((one) => MORE[one]))) {
      const same = all.filter((one) => MORE[one] === more)
      for (let i = 0; i < same.length; i += PER_MACHINE) parts.push({ name: `${section}-${parts.length + 1}`, clock: MIDDAY, lessons: same.slice(i, i + PER_MACHINE) })
    }
  }
  else {
    const mornings = all.filter((one) => one in MORNING), evenings = all.filter((one) => EVENING.includes(one)), days = all.filter((one) => !(one in MORNING) && !EVENING.includes(one))
    if (mornings.length) parts.push({ name: "morning", clock: BEFORE_NINE, lessons: mornings })
    for (let i = 0; i < days.length; i += PER_MACHINE) parts.push({ name: `day-${i / PER_MACHINE + 1}`, clock: MIDDAY, lessons: days.slice(i, i + PER_MACHINE) })
    if (evenings.length) parts.push({ name: "evening", clock: AFTER_SIX, lessons: evenings })
  }
  return { include: langs.flatMap((lang) => parts.map((part) => ({ ...part, name: `${lang}-${part.name}`, lang, lessons: part.lessons.join(" ") }))) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [first, second] = process.argv.slice(2)
  if (!second) throw new Error('usage: film-plan.mjs "<lessons>" "<languages>" | --seed <lesson> | --more <lesson> | --stage <lesson>')
  console.log(first === "--seed" ? SEEDS[second] ?? "" : first === "--stage" ? stageOf(second) : first === "--more" ? MORE[second] ?? "" : JSON.stringify(filmPlan(first, second)))
}
