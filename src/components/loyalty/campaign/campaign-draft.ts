/** What is typed in the campaign's form, how it becomes the rules the server reads, and which step a problem belongs to. */
import type { CampaignState } from "@/lib/loyalty/campaign/admin"
import { chanceFromPercent, readCampaignRules, type RulesProblem } from "@/lib/loyalty/campaign/rules"

export interface Draft {
  name: string
  startsOn: string
  endsOn: string
  collectUntil: string
  minItems: string
  dailyReceipts: string
  collectNote: string
  /** `typing` — a printed name not yet turned into a chip: it counts as written. */
  products: Array<{ id?: string; name: string; printed: string[]; typing: string }>
  prizes: Array<{ id?: string; name: string; total: string; chance: string; daily: string }>
  stores: Array<{ id?: string; name: string }>
}

export const STEPS = ["days", "products", "prizes", "stores", "go"] as const
export type StepKey = (typeof STEPS)[number]
export type Problem = { what: RulesProblem; row?: number }

export const NEW_PRODUCT = { name: "", printed: [], typing: "" }
export const NEW_PRIZE = { name: "", total: "", chance: "", daily: "" }

const two = (value: number) => String(value).padStart(2, "0")
export const localDay = (at = new Date()) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
export function addDays(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(at.getTime())) return day
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}
/** Days from one to the other, both counted; null while either is not chosen. */
export function daysBetween(from: string, to: string): number | null {
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000
  return Number.isFinite(days) && days >= 0 ? days + 1 : null
}

/** How long prizes wait for their winners after the campaign, until the person says otherwise. */
export const COLLECT_DAYS = 14
const FIRST_LENGTH = 30

const percent = (chance: number) => String(chance / 100).replace(".", ",")

export function draftOf(state: CampaignState | null): Draft {
  if (!state) {
    const startsOn = localDay()
    const endsOn = addDays(startsOn, FIRST_LENGTH - 1)
    return { name: "", startsOn, endsOn, collectUntil: addDays(endsOn, COLLECT_DAYS), minItems: "3", dailyReceipts: "3", collectNote: "", products: [NEW_PRODUCT], prizes: [NEW_PRIZE], stores: [] }
  }
  // A change waiting for approval is what the next one goes on from: read from the old rules, it would silently undo it.
  const rules = state.pending?.rules ?? state.rules
  return {
    name: state.name,
    startsOn: rules.startsOn,
    endsOn: rules.endsOn,
    collectUntil: rules.collectUntil,
    minItems: String(rules.minItems),
    dailyReceipts: String(rules.dailyReceipts),
    collectNote: state.collectNote,
    products: rules.products.map((product) => ({ id: product.id, name: product.name, printed: [...product.printed], typing: "" })),
    prizes: rules.prizes.map((prize) => ({ id: prize.id, name: prize.name, total: String(prize.total), chance: percent(prize.chance), daily: String(prize.daily) })),
    stores: state.stores.map((store) => ({ id: store.id, name: store.name })),
  }
}

export const splitNames = (value: string) => value.split(/[;,\n]/).map((name) => name.trim()).filter(Boolean)

/** Every printed name of a product, the one still being typed included. */
export const printedOf = (row: Draft["products"][number]) => [...new Set([...row.printed, ...splitNames(row.typing)])]
/** An empty row is not a mistake: it is not sent. */
const productWritten = (row: Draft["products"][number]) => Boolean(row.name.trim()) || printedOf(row).length > 0
const prizeWritten = (row: Draft["prizes"][number]) => [row.name, row.total, row.chance, row.daily].some((value) => value.trim())

export function bodyOf(draft: Draft) {
  return {
    ...draft,
    products: draft.products.filter(productWritten).map((row) => ({ id: row.id, name: row.name, printed: printedOf(row) })),
    prizes: draft.prizes
      .filter(prizeWritten)
      .map((row) => ({ id: row.id, name: row.name, total: row.total, chance: chanceFromPercent(row.chance) ?? -1, daily: row.daily })),
    stores: draft.stores.filter((row) => row.name.trim()),
  }
}

/** Rules in which nothing is wrong: one step's own fields are put among them, so the one rule function judges the step alone. */
const GOOD = { startsOn: "2027-01-01", endsOn: "2027-01-01", collectUntil: "2027-01-01", minItems: 1, dailyReceipts: 1, products: [{ name: "a", printed: [] }], prizes: [{ name: "a", total: 1, chance: 1, daily: 1 }] }

export function stepProblem(step: StepKey, draft: Draft): Problem | null {
  const body = bodyOf(draft)
  if (step === "days" && !draft.name.trim()) return { what: "name" }
  const part =
    step === "days" ? { startsOn: body.startsOn, endsOn: body.endsOn, collectUntil: body.collectUntil }
    : step === "products" ? { minItems: body.minItems, dailyReceipts: body.dailyReceipts, products: body.products }
    : step === "prizes" ? { prizes: body.prizes }
    : {}
  if (step === "stores" && body.stores.length > 500) return { what: "stores" }
  const checked = readCampaignRules({ ...GOOD, ...part })
  if (checked.ok) return null
  // The rule function counts the rows it was given; the screen counts the empty ones between them too.
  const written = step === "products" ? draft.products.map(productWritten) : draft.prizes.map(prizeWritten)
  const row = checked.row === undefined ? undefined : written.flatMap((yes, index) => (yes ? [index] : []))[checked.row]
  return { what: checked.problem, row }
}

const STEP_OF: Record<RulesProblem, StepKey> = {
  name: "days", days: "days", collect: "days",
  minItems: "products", dailyReceipts: "products", products: "products", product_name: "products",
  prizes: "prizes", prize_name: "prizes", prize_total: "prizes", prize_chance: "prizes", prize_daily: "prizes", chance_sum: "prizes",
  stores: "stores",
}
export const stepOf = (problem: Problem): StepKey => STEP_OF[problem.what]

/** The first thing that keeps the whole campaign from being saved. */
export function firstProblem(draft: Draft): Problem | null {
  for (const step of STEPS) {
    const problem = stepProblem(step, draft)
    if (problem) return problem
  }
  return null
}

/** How many accepted receipts the prize lasts for on average, and how soon its daily limit could empty it. */
export function prizeLasts(row: { total: string; chance: string; daily: string }): { receipts: number | null; days: number | null } {
  const total = Number(row.total)
  const chance = chanceFromPercent(row.chance)
  const daily = Number(row.daily)
  return {
    receipts: total > 0 && chance ? Math.round(total / (chance / 10_000)) : null,
    days: total > 0 && daily > 0 ? Math.ceil(total / daily) : null,
  }
}

// ── A campaign being made survives a look at another page: kept in this tab until it is saved or thrown away. ──
const KEPT = "ld-new-campaign"
export function keepDraft(draft: Draft | null) {
  try {
    if (draft) sessionStorage.setItem(KEPT, JSON.stringify(draft))
    else sessionStorage.removeItem(KEPT)
  } catch {
    // A browser that keeps nothing: the form still works, it only forgets.
  }
}
export function keptDraft(): Draft | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Draft | null
    return kept && Array.isArray(kept.products) && Array.isArray(kept.prizes) && Array.isArray(kept.stores) ? kept : null
  } catch {
    return null
  }
}
