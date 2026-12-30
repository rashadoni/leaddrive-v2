/**
 * «Оборудование» (ERP card 047h, rules B-641–B-650; the owner's drawing docs/mockups/erp-equipment): what a thing the company works with costs, how it wears
 * out month by month and what is left of it. Pure: the screens draw the years ahead with the same count the month writes into the books.
 *
 * The arithmetic is the program's own (note 38 §3): of a declining balance the year takes a part of what was left on the first of January, a month is a
 * twelfth of it to the kopeck, and the last month of the year takes the rest.
 */
import { z } from "zod"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { MONTH, monthBy } from "@/lib/erp/vat-offset"

/** What the thing is: its picture, and the accounts its cost and its wear stand on (rule B-642). */
export const ASSET_KINDS = ["machine", "vehicle", "computer", "building", "other"] as const
export type AssetKind = (typeof ASSET_KINDS)[number]
export const ASSET_ACCOUNTS: Record<AssetKind, { cost: string; wear: string }> = {
  machine: { cost: "111.03", wear: "112.01.3" }, vehicle: { cost: "111.04", wear: "112.01.4" }, computer: { cost: "111.03", wear: "112.01.3" },
  building: { cost: "111.02", wear: "112.01.1" }, other: { cost: "111.05", wear: "112.01.5" },
}
/** Where it works: whose expense its wear is (rule B-643). The workshop's goes into the cost of what it makes at the close of the month. */
export const ASSET_PLACES = ["making", "office", "sales"] as const
export type AssetPlace = (typeof ASSET_PLACES)[number]
export const PLACE_ACCOUNTS: Record<AssetPlace, string> = { making: "202.03.1", office: "721.05", sales: "711.04" }
/** «Статья затрат» the wear stands by, as in the program. */
export const WEAR_ARTICLE = { id: "supplied:wear", name: "Amortizasiya" } as const
/** «Azalan qalıq üsulu» and «Xətti üsul». */
export const WEAR_METHODS = ["balance", "linear"] as const
export type WearMethod = (typeof WEAR_METHODS)[number]
/** Why it leaves: broken, not found at the count, sold (rule B-648). */
export const LEAVE_REASONS = ["broken", "lost", "sold"] as const
export type LeaveReason = (typeof LEAVE_REASONS)[number]
/** «Əsas vəsaitlərin satışı və xaricolmaları»: what was not worn out yet when the thing broke or was lost. */
export const LEAVE_ACCOUNT = "731.01.1"
/** A percent a year with two places: 20 → 2000. */
const PERCENT = 2
/** Percent in hundredths times months, over a whole year of a hundred percent. */
const YEAR = 120_000n
export const percentUnits = (text: string) => toUnits(text, PERCENT)

/** How it wears out from a month on; the first terms stand from the first month of wear. */
export interface WearTerm { from: string; method: WearMethod; percent: string }
export interface WearOf {
  cost: string
  /** Worn before it came into these books. */
  opened: string
  /** «YYYY-MM» — the first month of its wear, `firstWear` of its first terms (rule B-644). */
  starts: string
  /** The month it left: the last one its wear is counted for (rule B-648). */
  left?: string | null
  terms: readonly WearTerm[]
}
export interface WornMonth { month: string; amount: string }

const rounded = (part: bigint, whole: bigint) => (2n * part + whole) / (2n * whole)
const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const least = (one: bigint, two: bigint) => (one < two ? one : two)

/**
 * The wear of every month up to `till`, the ones of nothing left out. Brought into the books in the middle of a year with wear behind it, a thing of a declining
 * balance had worn since January as well: what was left on the first of January is found from what is left now — never more than it cost.
 */
export function wearByMonths(asset: WearOf, till: string): WornMonth[] {
  const cost = units(asset.cost)
  const terms = [...asset.terms].sort((a, b) => (a.from < b.from ? -1 : 1))
  const termOf = (month: string) => terms.reduce((found, one) => (one.from <= month ? one : found), terms[0])
  const last = asset.left && asset.left < till ? asset.left : till
  const months: WornMonth[] = []
  let rest = cost - units(asset.opened)
  let year = "", base = 0n, parts = 0n, worn = 0n
  for (let month = asset.starts; month <= last && rest > 0n && terms.length; month = monthBy(month, 1)) {
    const term = termOf(month), percent = percentUnits(term.percent)
    if (month.slice(0, 4) !== year) {
      const passed = BigInt(Number(month.slice(5)) - 1), before = YEAR - percent * passed
      base = year || units(asset.opened) === 0n || passed === 0n || before <= 0n ? rest : least(cost, rounded(rest * YEAR, before))
      ;[year, parts, worn] = [month.slice(0, 4), 0n, 0n]
    }
    const from = term.method === "linear" ? cost : base
    parts += from * percent
    const usual = rounded(from * percent, YEAR)
    let amount = month.endsWith("-12") ? rounded(parts, YEAR) - worn : usual
    // The last kopecks of a thing worn in equal parts go with its last month, not with one of their own.
    if (amount > rest || term.method === "linear" && (rest - amount) * 2n < usual) amount = rest
    if (amount > 0n) months.push({ month, amount: money(amount) })
    worn += amount
    rest -= amount
  }
  return months
}
export const sumOfMonths = (months: readonly WornMonth[]) => money(months.reduce((sum, one) => sum + units(one.amount), 0n))
export const wearOfMonth = (asset: WearOf, month: string) => wearByMonths(asset, month).find((one) => one.month === month)?.amount ?? "0.00"

/** How it stands at the end of a month: worn altogether, with what it came with, and what is left. */
export function standing(asset: WearOf, month: string): { worn: string; left: string } {
  const worn = units(asset.opened) + units(sumOfMonths(wearByMonths(asset, month)))
  return { worn: money(worn), left: money(units(asset.cost) - worn) }
}

/** The years ahead, one bar each: what is left at the end of it and what of it went into the costs (the drawing). A thing that has left the books has no years after that one. */
export interface WearYear { year: string; left: string; worn: string }
export function yearsAhead(asset: WearOf, from: string, count = 6): WearYear[] {
  const last = asset.left ? Number(asset.left.slice(0, 4)) : Number(from) + count - 1
  const months = wearByMonths(asset, `${last}-12`)
  const years: WearYear[] = []
  let left = units(asset.cost) - units(asset.opened) - months.filter((one) => one.month < `${from}-01`).reduce((sum, one) => sum + units(one.amount), 0n)
  for (let year = Number(from); year <= last; year += 1) {
    const worn = months.filter((one) => one.month.startsWith(`${year}-`)).reduce((sum, one) => sum + units(one.amount), 0n)
    left -= worn
    years.push({ year: String(year), left: money(left), worn: money(worn) })
  }
  return years
}

// What a person writes

const amount = z.union([z.string().max(40), z.number()])
const month = z.string().regex(MONTH)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
/** «1 200,50» → "1200.50"; null — not a sum. */
export function sumOf(value: string | number | undefined | null): string | null {
  const text = String(value ?? "").replace(/[\s\u00a0\u202f']/g, "").replace(",", ".")
  if (!text) return "0.00"
  if (!/^\d{1,15}(\.\d+)?$/.test(text)) return null
  const [whole, part = ""] = text.split(".")
  return part.replace(/0+$/, "").length > 2 ? null : money(units(`${whole}.${part.slice(0, 2).padEnd(2, "0")}`))
}
/** A percent a year from 0,01 to 100, two places. */
export function percentOf(value: string | number): string | null {
  const text = String(value).replace(/[\s%]/g, "").replace(",", ".")
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null
  const hundredths = percentUnits(text)
  return hundredths > 0n && hundredths <= 10_000n ? fromUnits(hundredths, PERCENT) : null
}

const terms = {
  method: z.enum(WEAR_METHODS), percent: amount, place: z.enum(ASSET_PLACES),
  /** «Счёт затрат» said by the accountant; none — the one of the place. */
  costAccount: z.string().trim().max(40).optional(),
  /** The group of products the thing works for; "" — for everything the workshop makes. */
  itemGroupId: z.string().max(64).default(""),
}
const about = { name: z.string().trim().min(1).max(200), kind: z.enum(ASSET_KINDS), responsible: z.string().trim().max(120).default("") }
export const assetInputSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("warehouse"), key: z.string().max(100).optional(), legalEntityId: z.string().min(1).max(64), date: day, ...about, ...terms,
    itemId: z.string().min(1).max(64), warehouseId: z.string().min(1).max(64), quantity: z.number().int().min(1).max(500), /** Each one with a card of its own. */ apart: z.boolean().default(false),
  }).strict(),
  z.object({
    source: z.literal("owned"), key: z.string().max(100).optional(), legalEntityId: z.string().min(1).max(64), date: day.optional(), ...about, ...terms,
    quantity: z.number().int().min(1).max(500).default(1), cost: amount, worn: amount.default("0"),
  }).strict(),
])
export type AssetInput = z.infer<typeof assetInputSchema>
export const assetChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("about"), ...about }).strict(),
  z.object({ action: z.literal("terms"), from: month, ...terms }).strict(),
  z.object({ action: z.literal("sums"), cost: amount, worn: amount }).strict(),
  z.object({ action: z.literal("take_back") }).strict(),
])
export type AssetChange = z.infer<typeof assetChangeSchema>
export const assetLeaveSchema = z.object({ reason: z.enum(LEAVE_REASONS), date: day, key: z.string().max(100).optional(), warehouseId: z.string().max(64).optional(), comment: z.string().trim().max(500).default("") }).strict()
export type AssetLeave = z.infer<typeof assetLeaveSchema>
export type TermsInput = Pick<Extract<AssetInput, { source: "owned" }>, "method" | "percent" | "place" | "costAccount" | "itemGroupId">

/** What the thing came with: worn no more than it cost, and it cost something. */
export function sumsProblem(cost: string | null, worn: string | null): { field: "cost" | "worn"; problem: "number" | "zero" | "more" } | null {
  if (cost === null) return { field: "cost", problem: "number" }
  if (units(cost) <= 0n) return { field: "cost", problem: "zero" }
  if (worn === null) return { field: "worn", problem: "number" }
  return units(worn) > units(cost) ? { field: "worn", problem: "more" } : null
}
/**
 * The first month of wear (rule B-644, looked at anew on 30.12.2026): a thing taken from the warehouse wears from the very month it was taken in, as the program does with
 * every purchase of its sample firm. One that was there before the books has its wear up to the day of the balances written beside it, so its next month is the first.
 */
export const firstWear = (date: string, source: AssetInput["source"]) => monthBy(date.slice(0, 7), source === "owned" ? 1 : 0)
