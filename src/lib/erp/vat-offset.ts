/**
 * «Взаимозачет НДС» — «ƏDV əvəzləşdirilməsi» — and the VAT of a month (ERP card 039; rules P-03–P-12, I-01, I-06, I-07, I-07a). Pure: which
 * day the document stands on, how its sum is divided between the accounts of an invoice, what leaves the register, and the
 * sum of the month the screen shows. Read by the screen and the server alike.
 */
import { z } from "zod"
import { MAX_AMOUNT, SCALE, fromUnits, readNumber, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_LIMITS, type DocumentState } from "@/lib/erp/documents"

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)
const least = (a: bigint, b: bigint) => (a < b ? a : b)
const above = (sum: bigint) => (sum > 0n ? sum : 0n)

// The month

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
export const lastDayOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)
export const monthBy = (month: string, by: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7)
/** The document of a month stands on its last day at noon, as in the program (rule P-03). */
export const offsetMoment = (month: string) => `${lastDayOf(month)}T12:00:00`

/** «проведён», «ждёт вас», «месяц идёт», or nothing to take. A month that is over waits when it has paid VAT that no document took. */
export type MonthState = "posted" | "waits" | "goes" | "empty"
export function monthState(month: string, now: string, of: { posted: boolean; written: boolean; left: boolean }): MonthState {
  if (of.posted) return "posted"
  if (month >= now.slice(0, 7)) return "goes"
  return of.left || of.written ? "waits" : "empty"
}
export const MONTHS_SHOWN = 5
/** The months of the strip, the latest last: they end with the one that goes now, or go back with the one asked for. */
export function monthsAround(month: string, now: string): string[] {
  const last = month > now.slice(0, 7) ? month : monthBy(month, MONTHS_SHOWN - 2) < now.slice(0, 7) ? monthBy(month, 1) : now.slice(0, 7)
  return Array.from({ length: MONTHS_SHOWN }, (_, index) => monthBy(last, index - MONTHS_SHOWN + 1))
}

// The table

/** What the register has of an invoice on «Дата остатков», and «Сумма к зачету». Without VAT and the VAT of it. */
export interface OffsetFigures { charged: string; chargedVat: string; paid: string; paidVat: string; amount: string }
export interface OffsetLine extends OffsetFigures { settlementDocumentId: string }

/** Everything the register knows of an invoice: up to the day asked, and at any time. */
export interface RegisterSums { charged: string; chargedVat: string; paid: string; paidVat: string; taken: string; takenVat: string; paidVatEver: string; takenVatEver: string; /** Goods of it went back, or its price was changed (card 040). */ changed?: boolean; /** «Списание НДС» of it, whenever it was: no month takes that any more (card 040a, rule P-14a). */ written?: string; writtenVat?: string; /** An invoice of the days before the books: no more is taken than its opening balance of the VAT says (card 042, rule A-83). */ opened?: boolean }
/**
 * The line «Заполнить» makes of an invoice, or none (rules P-04, P-07): what was charged and paid less what was taken — by this document
 * too. An invoice more was taken of than was paid has no line, and no minus (rule I-07a). A payment a later month has already taken is
 * not offered to an earlier one: the VAT is not taken twice (rule I-06). Of an invoice whose goods went back since, no more is taken than it is
 * charged with now, and what was taken over that comes back with a minus, in a line of its own (rule V-04).
 */
export function lineLeft(of: RegisterSums): OffsetFigures | null {
  const off = units(of.writtenVat ?? "0")
  const mayTake = (paid: string) => (of.changed || of.opened || off > 0n ? least(units(paid), units(of.chargedVat) - off) : units(paid))
  const amount = least(mayTake(of.paidVat) - units(of.takenVat), mayTake(of.paidVatEver) - units(of.takenVatEver))
  if (amount === 0n || (amount < 0n && !of.changed)) return null
  const left = (from: string, taken: string) => text(units(from) - units(taken))
  return { charged: left(left(of.charged, of.taken), of.written ?? "0"), chargedVat: left(left(of.chargedVat, of.takenVat), of.writtenVat ?? "0"), paid: left(of.paid, of.taken), paidVat: left(of.paidVat, of.takenVat), amount: text(amount) }
}

/** The sum without VAT that leaves the register with a VAT: VAT × 100 / 18 — 5 762,72 where 5 762,71 was paid; the kopeck stays there (rules P-07, K-02). */
export const netOfTaken = (vat: string): string => { const sum = units(vat); return text(((sum < 0n ? -sum : sum) * 100n * 2n + 18n) / 36n * (sum < 0n ? -1n : 1n)) }

/** «Сумма к зачету» between the accounts the invoice's VAT stands on, by their VAT; the last takes the rest (rule P-08). */
export function divideOffset(amount: string, parts: readonly { vat: string }[]): string[] {
  const whole = parts.reduce((sum, one) => sum + units(one.vat), 0n)
  if (whole <= 0n) return parts.map(() => "0.00")
  if (units(amount) < 0n) return divideOffset(text(-units(amount)), parts).map((share) => text(-units(share)))
  let left = units(amount)
  return parts.map((one, index) => {
    const share = index === parts.length - 1 ? left : least(left, (units(amount) * units(one.vat) * 2n + whole) / (whole * 2n))
    left -= share
    return text(share)
  })
}

export const offsetTotal = (lines: readonly { amount: string }[]): string => text(lines.reduce((sum, one) => sum + units(one.amount), 0n))

/** «Добавить в ноябрь» (rule I-06): the lines as they stand with what was paid since; an invoice that is there already takes the new payment onto itself. */
export function withLate(lines: readonly OffsetLine[], late: readonly OffsetLine[]): OffsetLine[] {
  const byInvoice = new Map(late.map((one) => [one.settlementDocumentId, one]))
  const grown = lines.map((line) => {
    const more = byInvoice.get(line.settlementDocumentId)
    byInvoice.delete(line.settlementDocumentId)
    if (!more) return line
    // «Начислено» was already there whole; what the line took of it is back in the figures.
    return { ...line, paid: text(units(line.paid) + units(more.paid)), paidVat: text(units(line.paidVat) + units(more.paidVat)), amount: text(units(line.amount) + units(more.amount)) }
  })
  return [...grown, ...byInvoice.values()]
}

// The month in one line

/** What the entries of 521.02 say of a month (rule I-01). `opening` and `closing` — what is owed to the budget; below zero the budget owes. */
export interface MonthFigures { opening: string; /** Дт 217 / 211 — Кт 521.02. */ charged: string; /** Дт 521.02 — Кт 217 / 211: money given back to buyers. */ returned: string; /** Кт 241. */ taken: string; /** Кт 241.05: paid at the border, off the month at once (card 047k); left out — there was none. */ border?: string; /** Out of the bank or the cash desk. */ paid: string; closing: string }
/** The terms of «Осталось + Начислено − Зачитываем − Вы заплатили = К уплате». `pending` — of a document that is not posted; `other` — what was written by hand. */
export function monthEquation(of: MonthFigures, pending = "0.00") {
  const other = units(of.closing) - (units(of.opening) + units(of.charged) - units(of.returned) - units(of.taken) - units(of.border ?? "0.00") - units(of.paid))
  return { opening: of.opening, charged: of.charged, returned: of.returned, taken: text(units(of.taken) + units(pending)), border: of.border ?? "0.00", paid: of.paid, other: text(other), due: text(units(of.closing) - units(pending)) }
}

/**
 * The VAT of a supplier's invoice that this month will not take (rules P-04, P-06a): `waits` — the invoice is still to be paid; `lost` — it
 * was paid from the cash desk or «Без НДС», and the program takes no such VAT.
 */
export function vatWaiting(of: { chargedVat: string; paidVat: string; debt: string; cash: string }): { waits: string; lost: string } {
  const open = above(units(of.chargedVat) - units(of.paidVat))
  if (units(of.debt) <= 0n) return { waits: "0.00", lost: text(open) }
  const cash = above(units(of.cash))
  const lost = least(open, (cash * 18n * 2n + 118n) / 236n)
  return { waits: text(open - lost), lost: text(lost) }
}

// The document

export type OffsetCommand = "write" | "post" | "unpost" | "mark" | "unmark"
export function offsetCommands(state: DocumentState | null): OffsetCommand[] {
  if (state === null) return ["write", "post"]
  if (state === "marked") return ["unmark"]
  return state === "posted" ? ["write", "post", "unpost", "mark"] : ["write", "post", "mark"]
}

const id = z.string().trim().min(1).max(64)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => { const at = new Date(`${value}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value })
const sum = z.string().max(40).transform((value, ctx) => {
  const read = value.trim() ? readNumber(value) : "0"
  if (read === null || units(read) > units(MAX_AMOUNT)) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "sum" }); return z.NEVER }
  return text(units(read))
})
export const offsetSchema = z.object({
  legalEntityId: id,
  month: z.string().regex(MONTH),
  /** «Дата остатков»; not named — the last day of the month. */
  balancesOn: day.optional(),
  comment: z.string().max(DOCUMENT_LIMITS.comment).default(""),
  lines: z.array(z.object({ settlementDocumentId: id, charged: sum, chargedVat: sum, paid: sum, paidVat: sum, amount: sum }).strict()).max(DOCUMENT_LIMITS.openingLines).default([]),
  post: z.boolean().optional(),
  key: z.string().min(8).max(100).optional(),
}).strict()
export type OffsetInput = z.infer<typeof offsetSchema>
export const offsetPatchSchema = offsetSchema.extend({ updatedAt: z.string().min(1) }).strict()
export const offsetPressSchema = z.object({ action: z.enum(["post", "unpost", "mark", "unmark"]), key: z.string().min(8).max(100).optional() }).strict()
