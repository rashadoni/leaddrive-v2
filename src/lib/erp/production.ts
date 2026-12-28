/**
 * «Отчёт производства за смену» (ERP card 047a; rules B-491–B-499b): one document takes the materials off the warehouse and brings what the workshop
 * made of them. What was made comes at its planned sum; what it really cost is known when the month is closed. Pure: read by the screen and the server
 * alike — the figures of a line, the composition times the quantity, what does not let the report be posted, and what to do when a material is short.
 */
import { z } from "zod"
import { DOCUMENT_DATE, DOCUMENT_LIMITS, type DocumentState } from "@/lib/erp/documents"
import { fromUnits, lineFigures, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"

/** «Xərclər hesabı» of a new report (rule B-491). */
export const PRODUCTION_COST_ACCOUNT = "202.03.1"
/** The three tables of the document that work so far; «Xidmətlər» is not in the first version. */
export const PRODUCTION_PARTS = ["product", "waste", "material"] as const
export type ProductionPart = (typeof PRODUCTION_PARTS)[number]

const quantityUnits = (text: string) => toUnits(text, SCALE.quantity)
const moneyUnits = (text: string) => toUnits(text, SCALE.money)
export const isSome = (text: string | null | undefined) => Boolean(text && /[1-9]/.test(text))

// The figures of a line

export interface PlannedEntry { quantity: string | number; price?: string | number; amount?: string | number }
export interface PlannedFigures { quantity: string; /** With six places when the sum came first. */ price: string; amount: string }
const bare = (value: string | number | undefined) => value === undefined || String(value).trim() === ""
/**
 * «Planlaşdırılmış qiymət» and «Planlaşdırılmış məbləğ» (rule B-492): the sum a person wrote stands and gives the price, a price alone gives the sum;
 * neither — the line waits, and the report is not posted until the sum is there (rule B-495).
 */
export function plannedFigures(entry: PlannedEntry): PlannedFigures | { problem: "quantity" | "price" | "tooBig" } {
  const figures = lineFigures({ quantity: entry.quantity, price: bare(entry.price) ? "0" : entry.price!, vatRate: "none", ...(bare(entry.amount) ? {} : { amount: entry.amount }) }, "on_top")
  return "problem" in figures ? figures : { quantity: figures.quantity, price: figures.priceKept ?? figures.price, amount: figures.amount }
}

// The composition

/**
 * A material of what is made: `total` — how much of it goes into `of` pieces, waste included. The composition says it for one piece, an order — for all
 * of its own, so thirds of a sheet do not gather a mistake.
 */
export interface CompositionLine {
  /** The material of the order; null — of the composition itself. */
  materialId: string | null; name: string; unit: string
  /** What it is on the warehouse; null — nobody said yet (rule B-499), `offeredId` — the goods of the same name. */
  itemId: string | null; offeredId: string | null
  /** Four places, as the composition keeps it. */
  total: string; of: string
}
/** What the composition asks for so many pieces (rules B-493, B-499): three places, as the warehouse counts. */
export function normOf(line: Pick<CompositionLine, "total" | "of">, pieces: string): string {
  const of = quantityUnits(line.of)
  // Four places times three over three are four: taken to three.
  return of <= 0n ? fromUnits(0n, SCALE.quantity) : fromUnits(divideUp(toUnits(line.total, 4) * quantityUnits(pieces), of * 10n), SCALE.quantity)
}
const divideUp = (units: bigint, by: bigint) => (2n * units + by) / (2n * by)

/** How much more than the composition was used; below zero — less. Null — the composition does not name it. */
export const overNorm = (quantity: string, norm: string | null): string | null => (norm === null ? null : fromUnits(quantityUnits(quantity) - quantityUnits(norm), SCALE.quantity))

// What is short, and what can be done (rule B-499b)

export interface Needed { itemId: string; quantity: string }
/** Every material the report asks more of than there is, summed over its lines. */
export function shortOf(materials: readonly Needed[], stock: ReadonlyMap<string, string>): { itemId: string; needed: string; stock: string; missing: string }[] {
  const asked = new Map<string, bigint>()
  for (const one of materials) if (one.itemId) asked.set(one.itemId, (asked.get(one.itemId) ?? 0n) + quantityUnits(one.quantity))
  return [...asked].flatMap(([itemId, needed]) => {
    const there = quantityUnits(stock.get(itemId) ?? "0")
    return needed > there ? [{ itemId, needed: fromUnits(needed, SCALE.quantity), stock: fromUnits(there, SCALE.quantity), missing: fromUnits(needed - there, SCALE.quantity) }] : []
  })
}
/**
 * For how many pieces the materials on the warehouse suffice, when they go as these lines go for `pieces`: whole pieces, unless the order itself is not
 * of whole ones. Zero — not even one.
 */
export function piecesEnough(pieces: string, materials: readonly Needed[], stock: ReadonlyMap<string, string>): string {
  const all = quantityUnits(pieces)
  if (all <= 0n) return fromUnits(0n, SCALE.quantity)
  const asked = new Map<string, bigint>()
  for (const one of materials) if (one.itemId) asked.set(one.itemId, (asked.get(one.itemId) ?? 0n) + quantityUnits(one.quantity))
  let enough = all
  for (const [itemId, needed] of asked) {
    if (needed <= 0n) continue
    const there = quantityUnits(stock.get(itemId) ?? "0")
    const by = there <= 0n ? 0n : (there * all) / needed
    if (by < enough) enough = by
  }
  const whole = 10n ** BigInt(SCALE.quantity)
  return fromUnits(all % whole === 0n ? (enough / whole) * whole : enough, SCALE.quantity)
}

// What does not let it be posted (rule B-495)

export type PostingStop = { code: "PRODUCTION_EMPTY" } | { code: "PLAN_SUM_REQUIRED"; line: number }
export function postingStop(products: readonly { amount: string }[]): PostingStop | null {
  if (!products.length) return { code: "PRODUCTION_EMPTY" }
  const line = products.findIndex((one) => moneyUnits(one.amount) <= 0n)
  return line < 0 ? null : { code: "PLAN_SUM_REQUIRED", line: line + 1 }
}

// The planned price (rule B-498)

/** What a piece is planned at: the materials at what they cost on the warehouse and the work at the hourly rate; null — a part of it nobody knows. */
export function plannedByComposition(materials: readonly { norm: string; unitCost: string | null }[], work: { minutes: number; hourlyRate: number | null }): string | null {
  let sum = 0n
  for (const { norm, unitCost } of materials) {
    if (unitCost === null) return null
    sum += divideUp(quantityUnits(norm) * toUnits(unitCost, SCALE.price), 1000n)
  }
  if (work.minutes > 0 && work.hourlyRate !== null) sum += BigInt(Math.round((work.minutes / 60) * work.hourlyRate * 100))
  return sum > 0n ? fromUnits(sum, SCALE.price) : null
}

// The order of the workshop (rule B-499a)

/** What is still to be handed over; never below zero. */
export function leftOfOrder(ordered: string, handed: string): string {
  const left = quantityUnits(ordered) - quantityUnits(handed)
  return fromUnits(left > 0n ? left : 0n, SCALE.quantity)
}
export const isWhole = (text: string) => quantityUnits(text) % 10n ** BigInt(SCALE.quantity) === 0n

// The commands

export const PRODUCTION_COMMANDS = ["write", "post", "unpost", "mark", "unmark"] as const
export type ProductionCommand = (typeof PRODUCTION_COMMANDS)[number]
export const productionCommands = (state: DocumentState | null): ProductionCommand[] =>
  state === null ? ["write", "post"] : state === "marked" ? ["unmark"] : state === "posted" ? ["write", "post", "unpost", "mark"] : ["write", "post", "mark"]

// What the screen sends

const id = z.string().trim().min(1).max(64)
const figure = z.union([z.string().trim().min(1).max(40), z.number()])
const product = z.object({
  itemId: id, quantity: figure, price: figure.optional(), amount: figure.optional(), itemGroupId: id.nullable().optional(), specId: id.nullable().optional(), specVersion: z.number().int().positive().nullable().optional(),
}).strict()
const material = z.object({ itemId: id, quantity: figure, itemGroupId: id.nullable().optional(), madeItemId: id.nullable().optional(), costItemId: id.nullable().optional(), norm: figure.nullable().optional() }).strict()
const waste = z.object({ itemId: id, quantity: figure, price: figure.optional(), amount: figure.optional(), itemGroupId: id.nullable().optional(), madeItemId: id.nullable().optional(), costItemId: id.nullable().optional() }).strict()
export const productionSchema = z.object({
  legalEntityId: id, date: z.string().regex(DOCUMENT_DATE).optional(), warehouseId: id.nullable(), costAccount: z.string().trim().min(1).max(40).optional(), comment: z.string().max(DOCUMENT_LIMITS.comment).default(""),
  /** The order it hands over; a written report keeps its own. */
  orderId: id.nullable().optional(),
  products: z.array(product).max(DOCUMENT_LIMITS.lines), materials: z.array(material).max(DOCUMENT_LIMITS.lines), waste: z.array(waste).max(DOCUMENT_LIMITS.lines).default([]),
  /** What a material of the order is on the warehouse, said once: the next report of the order knows it (rule B-499). */
  named: z.array(z.object({ materialId: id, itemId: id }).strict()).max(200).optional(),
  /** More than was ordered, and the person knows it. */
  over: z.boolean().optional(),
  post: z.boolean().optional(), key: z.string().min(8).max(100).optional(),
}).strict()
export const productionPatchSchema = productionSchema.extend({ updatedAt: z.string().min(1) }).strict()
export const productionPressSchema = z.object({ action: z.enum(["post", "unpost", "mark", "unmark"]), key: z.string().min(8).max(100).optional() }).strict()
export type ProductionInput = z.infer<typeof productionSchema>

/** A quantity as a person writes it; null — not a number, or below nothing. */
export function quantityOf(text: string | number): string | null {
  const read = readNumber(text)
  return read === null || read.startsWith("-") ? null : fromUnits(toUnits(read, SCALE.quantity), SCALE.quantity)
}
