/**
 * Receipt campaigns — what a campaign's rules are and when they are complete.
 * Pure and safe for the browser: the staff's form and the server use the same
 * `readCampaignRules`, so a form cannot accept what the server refuses.
 */

export type CampaignStatus = "draft" | "active" | "paused" | "finished"

export interface CampaignProduct {
  id: string
  name: string
  /** How the product is printed on receipts; a receipt is matched by these and by the name. */
  printed: string[]
}

export interface CampaignPrize {
  id: string
  name: string
  /** How many there are in the whole campaign. */
  total: number
  /** Hundredths of a percent, 0–10000: the chance that one accepted receipt wins this prize. */
  chance: number
  /** How many may be won in one day. */
  daily: number
}

export interface CampaignStore {
  id: string
  name: string
}

export interface CampaignRules {
  startsOn: string
  endsOn: string
  collectUntil: string
  minItems: number
  dailyReceipts: number
  products: CampaignProduct[]
  prizes: CampaignPrize[]
}

export const MAX_PRODUCTS = 200
export const MAX_PRIZES = 20
export const MAX_STORES = 500
export const FULL_CHANCE = 10_000

export type RulesProblem =
  | "name"
  | "days"
  | "collect"
  | "minItems"
  | "dailyReceipts"
  | "products"
  | "product_name"
  | "prizes"
  | "prize_name"
  | "prize_total"
  | "prize_chance"
  | "prize_daily"
  | "chance_sum"
  | "stores"

const ID = /^[a-z0-9]{1,12}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function dayInZone(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : ""
}

function whole(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN
  return Number.isInteger(number) && number >= min && number <= max ? number : null
}

/** Never one that was used before: a new prize must not inherit the wins of a removed one, nor a new store its printed QR. */
function newId(prefix: string): string {
  const letters = crypto.getRandomValues(new Uint8Array(8))
  return prefix + [...letters].map((value) => "abcdefghijkmnpqrstuvwxyz23456789"[value % 32]).join("")
}

/** The id the row already has, else a new one: a prize keeps its id through every edit, its wins are counted by it. */
function withIds<T extends { id: string }>(rows: Array<Omit<T, "id"> & { id: unknown }>, prefix: string): T[] {
  const taken = new Set<string>()
  return rows.map((row) => {
    const id = typeof row.id === "string" && ID.test(row.id) && !taken.has(row.id) ? row.id : newId(prefix)
    taken.add(id)
    return { ...row, id } as T
  })
}

const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row)) : []

export function readStores(value: unknown): CampaignStore[] | null {
  const rows = list(value).map((row) => ({ id: row.id, name: text(row.name, 120) })).filter((row) => row.name)
  return rows.length <= MAX_STORES ? withIds<CampaignStore>(rows, "s") : null
}

export function readCampaignRules(body: Record<string, unknown>): { ok: true; rules: CampaignRules } | { ok: false; problem: RulesProblem; row?: number } {
  const { startsOn, endsOn, collectUntil } = body
  if (!isDay(startsOn) || !isDay(endsOn) || startsOn > endsOn) return { ok: false, problem: "days" }
  if (!isDay(collectUntil) || collectUntil < endsOn) return { ok: false, problem: "collect" }
  const minItems = whole(body.minItems, 1, 100)
  if (minItems === null) return { ok: false, problem: "minItems" }
  const dailyReceipts = whole(body.dailyReceipts, 1, 50)
  if (dailyReceipts === null) return { ok: false, problem: "dailyReceipts" }

  const products = list(body.products).map((row) => ({
    id: row.id,
    name: text(row.name, 120),
    printed: [...new Set((Array.isArray(row.printed) ? row.printed : []).map((name) => text(name, 80)).filter((name) => receiptWords(name).length > 0))].slice(0, 20),
  }))
  if (products.length === 0 || products.length > MAX_PRODUCTS) return { ok: false, problem: "products" }
  const nameless = products.findIndex((product) => receiptWords(product.name).length === 0)
  if (nameless >= 0) return { ok: false, problem: "product_name", row: nameless }

  const prizes = list(body.prizes)
  if (prizes.length === 0 || prizes.length > MAX_PRIZES) return { ok: false, problem: "prizes" }
  const read: Array<Omit<CampaignPrize, "id"> & { id: unknown }> = []
  for (const [row, prize] of prizes.entries()) {
    const name = text(prize.name, 120)
    if (!name) return { ok: false, problem: "prize_name", row }
    const total = whole(prize.total, 1, 1_000_000)
    if (total === null) return { ok: false, problem: "prize_total", row }
    const chance = whole(prize.chance, 0, FULL_CHANCE)
    if (chance === null) return { ok: false, problem: "prize_chance", row }
    const daily = whole(prize.daily, 1, 1_000_000)
    if (daily === null) return { ok: false, problem: "prize_daily", row }
    read.push({ id: prize.id, name, total, chance, daily })
  }
  if (read.reduce((sum, prize) => sum + prize.chance, 0) > FULL_CHANCE) return { ok: false, problem: "chance_sum" }

  return {
    ok: true,
    rules: {
      startsOn,
      endsOn,
      collectUntil,
      minItems,
      dailyReceipts,
      products: withIds<CampaignProduct>(products, "t"),
      prizes: withIds<CampaignPrize>(read, "p"),
    },
  }
}

export function readCampaignName(value: unknown): string | null {
  return text(value, 120) || null
}

/** Where and how a prize is collected, in the company's own words. */
export function readCollectNote(value: unknown): string | null {
  return text(value, 400) || null
}

/** «2,5» → 250 hundredths of a percent; null when it is not a chance. */
export function chanceFromPercent(value: string): number | null {
  const typed = value.trim().replace(",", ".")
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(typed)) return null
  const chance = Math.round(Number(typed) * 100)
  return chance <= FULL_CHANCE ? chance : null
}

export function percentText(chance: number, locale: string): string {
  return (chance / 100).toLocaleString(locale === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: 2 })
}

export interface RulesChange {
  what: "startsOn" | "endsOn" | "collectUntil" | "minItems" | "dailyReceipts" | "product_added" | "product_removed" | "product_changed" | "prize_added" | "prize_removed" | "prize_total" | "prize_chance" | "prize_daily" | "prize_name"
  name?: string
  from?: string | number
  to?: string | number
}

/** What a proposed change alters, row by row — the second person approves this, not a form. */
export function rulesChanges(before: CampaignRules, after: CampaignRules): RulesChange[] {
  const changes: RulesChange[] = []
  for (const what of ["startsOn", "endsOn", "collectUntil", "minItems", "dailyReceipts"] as const) {
    if (before[what] !== after[what]) changes.push({ what, from: before[what], to: after[what] })
  }
  const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((row) => [row.id, row]))
  const oldProducts = byId(before.products)
  const newProducts = byId(after.products)
  for (const product of after.products) {
    const old = oldProducts.get(product.id)
    if (!old) changes.push({ what: "product_added", name: product.name })
    else if (old.name !== product.name || old.printed.join("\n") !== product.printed.join("\n")) changes.push({ what: "product_changed", name: product.name })
  }
  for (const product of before.products) if (!newProducts.has(product.id)) changes.push({ what: "product_removed", name: product.name })
  const oldPrizes = byId(before.prizes)
  const newPrizes = byId(after.prizes)
  for (const prize of after.prizes) {
    const old = oldPrizes.get(prize.id)
    if (!old) {
      changes.push({ what: "prize_added", name: prize.name, to: prize.total })
      continue
    }
    if (old.name !== prize.name) changes.push({ what: "prize_name", name: old.name, to: prize.name })
    if (old.total !== prize.total) changes.push({ what: "prize_total", name: prize.name, from: old.total, to: prize.total })
    if (old.chance !== prize.chance) changes.push({ what: "prize_chance", name: prize.name, from: old.chance, to: prize.chance })
    if (old.daily !== prize.daily) changes.push({ what: "prize_daily", name: prize.name, from: old.daily, to: prize.daily })
  }
  for (const prize of before.prizes) if (!newPrizes.has(prize.id)) changes.push({ what: "prize_removed", name: prize.name })
  return changes
}

/** A prize someone has won stays, and there are never fewer of it than were won. */
export function belowWon(prizes: CampaignPrize[], won: ReadonlyMap<string, number>): string | null {
  const totals = new Map(prizes.map((prize) => [prize.id, prize.total]))
  for (const [id, count] of won) if (count > 0 && (totals.get(id) ?? 0) < count) return id
  return null
}

/**
 * A printed line as words: Azerbaijani letters to plain Latin, digits apart from
 * letters, so «100Q», «100 q» and «100q.» are the same two words.
 */
export function receiptWords(value: string): string[] {
  return value
    .normalize("NFC")
    .toLocaleLowerCase("az")
    .replace(/[əıöüşçğ]/g, (letter) => ({ ə: "e", ı: "i", ö: "o", ü: "u", ş: "s", ç: "c", ğ: "g" })[letter] ?? letter)
    .replace(/(\d)(?=\p{L})|(\p{L})(?=\d)/gu, "$1$2 ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

/** The campaign product a printed line names, or null: its words, in order, stand in the line. The longest name wins. */
export function productOfLine(line: string, products: readonly CampaignProduct[]): string | null {
  const words = receiptWords(line)
  let best: { id: string; length: number } | null = null
  for (const product of products) {
    for (const name of [product.name, ...product.printed]) {
      const wanted = receiptWords(name)
      if (wanted.length === 0 || wanted.length > words.length || (best && wanted.length <= best.length)) continue
      const at = words.findIndex((_, start) => wanted.every((word, offset) => words[start + offset] === word))
      if (at >= 0) best = { id: product.id, length: wanted.length }
    }
  }
  return best?.id ?? null
}
