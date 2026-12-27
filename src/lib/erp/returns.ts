/**
 * What follows an invoice (ERP card 040; rules V-01, V-01a, V-01b, V-04, V-04a, B-474, B-475, E-09): «Возврат товаров от покупателя», «Возврат товаров
 * поставщику», «Корректировка поступления». A document of the three is made from one invoice: whose it is, the contract, the
 * prices and the rates are the invoice's own; a person says how much came back, or what the new price is. Pure: read by the
 * screen and the server alike, so the sums and what will change are the same on both.
 */
import { z } from "zod"
import { fromUnits, lineFigures, partOf, readNumber, SCALE, toUnits, type LineFigures, type PriceMode, type VatRate } from "@/lib/erp/document-math"
import { DOCUMENT_DATE, DOCUMENT_LIMITS, type DocumentState, type ReturnKind } from "@/lib/erp/documents"

const money = (text: string) => toUnits(text, SCALE.money)
const pieces = (text: string) => toUnits(text, SCALE.quantity)
const asMoney = (sum: bigint) => fromUnits(sum, SCALE.money)
const least = (a: bigint, b: bigint) => (a < b ? a : b)
const above = (sum: bigint) => (sum > 0n ? sum : 0n)

/** Which invoice each of them is made from, and whose debt it moves. */
export const RETURN_FORMS: Record<ReturnKind, { source: "sale" | "receipt"; side: "customer" | "supplier"; /** The goods come to the warehouse, leave it, or stay. */ goods: "in" | "out" | null }> = {
  customer_return: { source: "sale", side: "customer", goods: "in" },
  supplier_return: { source: "receipt", side: "supplier", goods: "out" },
  receipt_correction: { source: "receipt", side: "supplier", goods: null },
}
/** «Счёт НДС» of a buyer's return stands there by itself; of a return to a supplier the accountant names it (rule V-04a). */
export const RETURN_VAT_ACCOUNT = "241.03"
/** «Претензии поставщикам»: what a supplier owes us for the goods he took back (rule V-04). */
export const CLAIM_ACCOUNT = "177.02.1"
/** Where the difference between the price of a return and what the goods cost goes (rule V-04). */
export const RETURN_DIFFERENCE_ACCOUNT = "611.10"

// The lines

/** The sums of a line: `vat` has four places, as the line of an invoice keeps it. */
export interface LineSums { amount: string; vat: string; total: string }
/**
 * A line of the invoice as it stands today: less what was returned of it, at the price the last correction gave it. `sold` — how much the
 * invoice itself had.
 */
export interface SourceLine extends LineSums { lineNo: number; itemId: string; quantity: string; price: string; vatRate: VatRate; sold: string }
/** What an earlier return or correction did to a line. */
export interface LineChange { lineNo: number; quantity: string; price: string; after: LineSums; /** Of a correction: what it found. */ before: LineSums | null }

/** The line of an invoice after everything that followed it, in the order of their days. */
export function standingLine(line: Omit<SourceLine, "sold">, changes: readonly LineChange[]): SourceLine {
  let quantity = pieces(line.quantity), price = line.price
  let amount = money(line.amount), total = money(line.total), vat = toUnits(line.vat, SCALE.lineVat)
  for (const one of changes) {
    if (one.lineNo !== line.lineNo) continue
    const sign = one.before ? 1n : -1n
    if (one.before) price = one.price
    else quantity -= pieces(one.quantity)
    amount += sign * (money(one.after.amount) - money(one.before?.amount ?? "0"))
    total += sign * (money(one.after.total) - money(one.before?.total ?? "0"))
    vat += sign * (toUnits(one.after.vat, SCALE.lineVat) - toUnits(one.before?.vat ?? "0", SCALE.lineVat))
  }
  return { ...line, sold: line.quantity, quantity: fromUnits(quantity, SCALE.quantity), price, amount: asMoney(amount), total: asMoney(total), vat: fromUnits(vat, SCALE.lineVat) }
}

export type ReturnLineProblem = "quantity" | "price" | "tooMuch"
export interface ReturnFigures extends LineSums { quantity: string; price: string; /** The VAT to the kopeck, as an entry takes it. */ vatEntry: string }
const figures = (made: LineFigures, price: string): ReturnFigures => ({ quantity: made.quantity, price, amount: made.amount, vat: made.vat, total: made.total, vatEntry: made.vatEntry })
const kopecks = (vat: string) => asMoney(toUnits(vat, SCALE.money))

/** So many pieces of a line go back: their part of its sums; everything that is left of the line takes everything that is left of its sums. */
export function returnedLine(line: SourceLine, typed: string, mode: PriceMode): ReturnFigures | { problem: ReturnLineProblem } {
  const quantity = readNumber(typed)
  if (quantity === null || quantity.startsWith("-")) return { problem: "quantity" }
  const asked = pieces(quantity)
  if (asked > pieces(line.quantity)) return { problem: "tooMuch" }
  if (asked === pieces(line.quantity)) return { quantity: line.quantity, price: line.price, amount: line.amount, vat: line.vat, total: line.total, vatEntry: kopecks(line.vat) }
  const made = lineFigures({ quantity, price: line.price, vatRate: line.vatRate, amount: asked === 0n ? undefined : partOf(line.amount, line.quantity, quantity) }, mode)
  return "problem" in made ? { problem: "quantity" } : figures(made, line.price)
}
/** The same goods at another price; the price left as it was keeps the sums as they were. */
export function repricedLine(line: SourceLine, typed: string, mode: PriceMode): ReturnFigures | { problem: ReturnLineProblem } {
  const price = readNumber(typed)
  if (price === null || price.startsWith("-")) return { problem: "price" }
  if (toUnits(price, SCALE.priceKept) === toUnits(line.price, SCALE.priceKept) || fromUnits(toUnits(price, SCALE.price), SCALE.price) === fromUnits(toUnits(line.price, SCALE.price), SCALE.price)) {
    return { quantity: line.quantity, price: line.price, amount: line.amount, vat: line.vat, total: line.total, vatEntry: kopecks(line.vat) }
  }
  const made = lineFigures({ quantity: line.quantity, price, vatRate: line.vatRate }, mode)
  return "problem" in made ? { problem: "price" } : figures(made, made.price)
}

export interface ReturnTotals { /** Without VAT. */ net: string; vat: string; total: string }
/** What the document is worth: of a return — what goes back, of a correction — by how much the invoice changed, below zero when it is cheaper. */
export function returnTotals(lines: readonly { after: LineSums; before: LineSums | null }[]): ReturnTotals {
  let vat = 0n, total = 0n
  for (const { after, before } of lines) {
    vat += money(kopecks(after.vat)) - (before ? money(kopecks(before.vat)) : 0n)
    total += money(after.total) - (before ? money(before.total) : 0n)
  }
  return { net: asMoney(total - vat), vat: asMoney(vat), total: asMoney(total) }
}

// The debt

/** A sum taken off an invoice: what of it was still to be paid, and what was paid already (rules V-01a, V-04, B-475). */
export interface Divided { open: string; paid: string; /** The VAT that is in the paid part. */ paidVat: string }
export function divideByDebt(totals: { vat: string; total: string }, debt: string): Divided {
  const total = above(money(totals.total)), vat = above(money(totals.vat))
  const open = least(above(money(debt)), total), paid = total - open
  return { open: asMoney(open), paid: asMoney(paid), paidVat: asMoney(paid === total ? vat : total === 0n ? 0n : (vat * paid * 2n + total) / (total * 2n)) }
}

// What a person writes

const id = z.string().trim().min(1).max(64)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((text) => { const at = new Date(`${text}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text })
const eqaime = {
  /** «Накладная №» and «от» of the e-qaimə of the return, and the day the other side confirmed it (rule E-09); left out — as they stand. */
  incomingNumber: z.string().max(40).optional(), incomingDate: day.nullable().optional(), confirmedOn: day.nullable().optional(),
}
export const returnSchema = z.object({
  /** The invoice; a written document keeps its own. */
  sourceId: id,
  date: z.string().regex(DOCUMENT_DATE).optional(),
  /** Where the goods come to or leave from; left out — the invoice's own warehouse. */
  warehouseId: id.nullable().optional(),
  comment: z.string().max(DOCUMENT_LIMITS.comment).default(""),
  /** By the lines of the invoice: how much goes back, or the new price. */
  lines: z.array(z.object({ lineNo: z.number().int().min(1), quantity: z.string().trim().max(40).optional(), price: z.string().trim().max(40).optional() }).strict()).max(DOCUMENT_LIMITS.lines).default([]),
  vatAccount: z.string().trim().max(40).nullable().optional(),
  /** «Восстановить НДС в книге продаж» of a correction: on by itself (rule B-475). */
  restoreVat: z.boolean().optional(),
  ...eqaime,
  post: z.boolean().optional(), key: z.string().min(8).max(100).optional(),
}).strict()
export type ReturnInput = z.output<typeof returnSchema>
export const returnPatchSchema = returnSchema.extend({ updatedAt: z.string().min(1).optional() }).strict()
export const returnPressSchema = z.object({ action: z.enum(["post", "unpost", "mark", "unmark"]), key: z.string().min(8).max(100).optional() }).strict()
export const returnEqaimeSchema = z.object({ ...eqaime, updatedAt: z.string().min(1).optional() }).strict()
export type ReturnEqaime = z.output<typeof returnEqaimeSchema>

export type ReturnCommand = "write" | "post" | "unpost" | "mark" | "unmark"
export function returnCommands(state: DocumentState | null): ReturnCommand[] {
  if (state === null) return ["write", "post"]
  if (state === "marked") return ["unmark"]
  return state === "posted" ? ["write", "post", "unpost", "mark"] : ["write", "post", "mark"]
}

// The e-qaimə

/** The last day the other side has to confirm it: the tax authority cancels one that is not confirmed by the end of its month (rule E-09). */
export function confirmBy(kind: { incomingDate: string | null; date: string }): string {
  const of = (kind.incomingDate ?? kind.date).slice(0, 10)
  return new Date(Date.UTC(Number(of.slice(0, 4)), Number(of.slice(5, 7)), 0)).toISOString().slice(0, 10)
}
export const daysLeft = (due: string, today: string): number => Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today.slice(0, 10)}T00:00:00Z`)) / 86_400_000)
