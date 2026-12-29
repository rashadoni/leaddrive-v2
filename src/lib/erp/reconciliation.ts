/**
 * «Акт сверки расчетов» — «Qarşılıqlı üzləşmə aktı» (ERP card 036; rules R-07, R-08): what stood between us and a counterparty when the period
 * began, what each document of the period moved, and what stands at its end — our half and the mirror of it. The words of the
 * operations stand in Russian on the sheet, as in the program. Pure: the screen, the store and the sheet read it alike.
 */
import { z } from "zod"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_DATE, DOCUMENT_LIMITS, type BookKind } from "@/lib/erp/documents"

/** `debit` — the other side owes us more by it, `credit` — less. */
export interface ActLine { documentId: string; date: string; ours: string; theirs: string; debit: string; credit: string }
export type ActSide = "customer" | "supplier"

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)
const abs = (sum: bigint) => (sum < 0n ? -sum : sum)

const WORDS: Partial<Record<BookKind, readonly [ours: string, theirs: string]>> = {
  sale: ["Продажа", "Приход"], receipt: ["Приход", "Продажа"], landed_cost: ["Приход услуг", "Продажа услуг"], bank_in: ["Оплата", "Оплата"], bank_out: ["Оплата", "Оплата"], cash_in: ["Оплата", "Оплата"], cash_out: ["Оплата", "Оплата"],
  opening_balance: ["Ввод остатков", "Ввод остатков"], debt_adjustment: ["Корректировка долга", "Корректировка долга"], customer_return: ["Возврат от покупателя", "Возврат поставщику"], supplier_return: ["Возврат поставщику", "Возврат от покупателя"], receipt_correction: ["Корректировка прихода", "Корректировка продажи"],
}
export const actDay = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
/** «Продажа (30.01.2024)», and at the other side «Приход (30.01.2024)»; a storno names what it takes back. */
export function actWords(kind: BookKind, day: string, reversed?: { kind: BookKind; day: string } | null): { ours: string; theirs: string } {
  const [ours, theirs] = WORDS[reversed?.kind ?? kind] ?? ["Операция", "Операция"]
  const said = (word: string) => (reversed ? `Сторно: ${word} (${actDay(reversed.day)})` : `${word} (${actDay(day)})`)
  return { ours: said(ours), theirs: said(theirs) }
}

export interface ActMove { documentId: string; kind: BookKind; day: string; amount: string; reversed?: { kind: BookKind; day: string } | null }
/** The table of the act: a document that left everything between the two as it was has no line. */
export const actLines = (moves: readonly ActMove[]): ActLine[] => moves.flatMap((move) => {
  const sum = units(move.amount)
  if (sum === 0n) return []
  return [{ documentId: move.documentId, date: move.day, ...actWords(move.kind, move.day, move.reversed), debit: sum > 0n ? text(sum) : "0.00", credit: sum < 0n ? text(-sum) : "0.00" }]
})

export interface ActTotals { opening: string; debit: string; credit: string; closing: string; /** «Kontragent ilə ziddiyyət»: ours less theirs; null — they have not said yet. */ difference: string | null }
export function actTotals(act: { opening: string; theirs: string | null; lines: readonly Pick<ActLine, "debit" | "credit">[] }): ActTotals {
  const debit = act.lines.reduce((sum, one) => sum + units(one.debit), 0n), credit = act.lines.reduce((sum, one) => sum + units(one.credit), 0n)
  const closing = units(act.opening) + debit - credit
  return { opening: act.opening, debit: text(debit), credit: text(credit), closing: text(closing), difference: act.theirs === null ? null : text(closing - units(act.theirs)) }
}
/** A balance in its column: owed to us — «Debet», owed by us — «Kredit». */
export const inColumns = (sum: string): { debit: string; credit: string } => (units(sum) >= 0n ? { debit: text(units(sum)), credit: "0.00" } : { debit: "0.00", credit: text(-units(sum)) })
/** The half of the other side: every debit of ours is its credit. */
export const mirrored = <T extends { debit: string; credit: string }>(one: T): T => ({ ...one, debit: one.credit, credit: one.debit })
export const sumWithout = (sum: string): string => text(abs(units(sum)))

const id = z.string().trim().min(1).max(64)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const sum = z.string().regex(/^\d{1,15}(\.\d{1,2})?$/)
const signed = z.string().regex(/^-?\d{1,15}(\.\d{1,2})?$/)
const fields = z.object({
  legalEntityId: id, date: z.string().regex(DOCUMENT_DATE).optional(), counterpartyId: id, contractId: id.nullable().default(null), side: z.enum(["customer", "supplier"]).nullable().default(null),
  dateFrom: day, dateTo: day, agreed: z.boolean().default(false), opening: signed.default("0.00"), theirs: signed.nullable().default(null), comment: z.string().max(DOCUMENT_LIMITS.comment).default(""),
  lines: z.array(z.object({ documentId: z.string().max(64), date: day, ours: z.string().trim().min(1).max(200), theirs: z.string().trim().min(1).max(200), debit: sum, credit: sum }).strict()).max(5000).default([]),
}).strict()
export const reconciliationSchema = fields.refine((act) => act.dateFrom <= act.dateTo, { path: ["dateTo"] })
export const reconciliationPatchSchema = fields.extend({ updatedAt: z.string().min(1) }).strict().refine((act) => act.dateFrom <= act.dateTo, { path: ["dateTo"] })
export type ReconciliationInput = z.infer<typeof reconciliationSchema>

/** «Yoxlama aktı», «Yoxlanış aktı (möhürlü və imzalı)», «Zərf». */
export const ACT_SHEETS = ["plain", "stamped", "envelope"] as const
export type ActSheet = (typeof ACT_SHEETS)[number]
