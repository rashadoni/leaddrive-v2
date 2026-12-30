/**
 * «Операция, введенная вручную» and «Сторно документа» (ERP card 027; rules D-4.1–D-4.7): what a person writes and how it
 * is checked, the same on the screen and on the server. An «Операция» says only entries: any account of the chart, under
 * it a line for each of its analytics. The storno names a document and a day; its entries are the document's own.
 */
import { z } from "zod"
import type { AccountKind, ChartAccount } from "@/lib/erp/chart"
import { fromUnits, MAX_AMOUNT, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_DATE } from "@/lib/erp/documents"

export const OPERATION_TYPES = ["manual", "reversal"] as const
export type OperationType = (typeof OPERATION_TYPES)[number]
export const isOperationType = (value: string | null | undefined): value is OperationType => (OPERATION_TYPES as readonly string[]).includes(value ?? "")

export const OPERATION_LIMITS = { content: 500, comment: 1000, line: 200, word: 200, lines: 500 } as const

/** The analytics the program keeps a list of; the rest of the chart's — workers, loans, assets — are written by words until their lists come. */
export const LISTED_ABOUT = [
  "items", "batches", "itemGroups", "counterparties", "contracts", "settlementDocuments", "issuedInvoices", "receivedInvoices", "salesDocuments", "costItems", "otherIncomeExpenses", "warehouses", "vatRates",
] as const
export type ListedAbout = (typeof LISTED_ABOUT)[number]
export const isListed = (kind: string): kind is ListedAbout => (LISTED_ABOUT as readonly string[]).includes(kind)
/** One analytics value under an account: of a list — its id with the name it had, else the words themselves. */
export interface AboutValue { kind: string; id?: string; text: string }
/** Said the same way whoever says it: the books compare lines by it, and json of the database orders its keys so. */
export const aboutKey = (values: readonly AboutValue[]): string => JSON.stringify(values.map(({ id, kind, text }) => (id ? { id, kind, text } : { kind, text })))

const id = z.string().trim().min(1).max(64)
const number = z.union([z.string().trim().max(40), z.number()])
const code = z.string().trim().min(1).max(40).nullable()
const about = z.array(z.object({ kind: z.string().trim().min(1).max(40), id: id.optional(), text: z.string().trim().max(OPERATION_LIMITS.word).default("") }).strict()).max(3).default([])
export const operationLineSchema = z.object({
  debit: code, credit: code, debitAbout: about, creditAbout: about, debitQuantity: number.optional(), creditQuantity: number.optional(), amount: number,
  /** «Содержание» of the entry (rule D-4.7). */
  content: z.string().trim().max(OPERATION_LIMITS.line).default(""),
}).strict()
export type OperationLineInput = z.infer<typeof operationLineSchema>
export const operationSchema = z.object({
  legalEntityId: id,
  date: z.string().regex(DOCUMENT_DATE).optional(),
  content: z.string().trim().max(OPERATION_LIMITS.content).default(""),
  comment: z.string().max(OPERATION_LIMITS.comment).default(""),
  /** «Сторнируемый документ»: given — the storno of a document, and its lines are not written by a person. */
  reversedId: id.nullable().optional(),
  lines: z.array(operationLineSchema).max(OPERATION_LIMITS.lines).default([]),
  /** The press's own key: the same key gets the same answer. */
  key: z.string().min(8).max(100).optional(),
}).strict()
export const operationPatchSchema = operationSchema.extend({ updatedAt: z.string().min(1) }).strict()
export type OperationInput = z.infer<typeof operationSchema>

/** An account as the form of an «Операция» needs it. */
export interface OperationAccount { code: string; name: string; kind: AccountKind; quantity: boolean; offBalance: boolean; about: string[]; /** Other accounts stand under it: nothing is written to it itself. */ group: boolean }
/** Has an account under it and is written to all the same: the VAT of sales stands on it, the one under it is for currency. */
const WRITTEN_GROUPS: readonly string[] = ["217.АВ"]
export const operationAccount = (account: ChartAccount, groups: ReadonlySet<string>): OperationAccount => ({
  code: account.code, name: account.name, kind: account.kind, quantity: account.quantity, offBalance: account.offBalance, about: account.subkonto.map((one) => one.kind), group: groups.has(account.code) && !WRITTEN_GROUPS.includes(account.code),
})

export type LineField = "debit" | "credit" | "amount" | "debitQuantity" | "creditQuantity"
export type LineTrouble = "required" | "unknown" | "group" | "offBalance" | "number" | "tooBig"
export interface CheckedLine { debit: string | null; credit: string | null; debitAbout: AboutValue[]; creditAbout: AboutValue[]; debitQuantity: string; creditQuantity: string; amount: string; content: string }

const LARGEST = toUnits(MAX_AMOUNT, SCALE.money)
const bare = (value: string | number | undefined) => value === undefined || String(value).trim() === ""

/** A line of an «Операция» as it is written, or the first thing that is wrong with it. */
export function checkLine(line: OperationLineInput, accounts: ReadonlyMap<string, OperationAccount>): CheckedLine | { field: LineField; problem: LineTrouble } {
  const sides = { debit: line.debit ? accounts.get(line.debit) : undefined, credit: line.credit ? accounts.get(line.credit) : undefined }
  for (const side of ["debit", "credit"] as const) {
    if (!line[side]) continue
    if (!sides[side]) return { field: side, problem: "unknown" }
    if (sides[side]!.group) return { field: side, problem: "group" }
  }
  // An off-balance account may stand alone; it never answers a balance one.
  if (!line.debit && !sides.credit?.offBalance) return { field: "debit", problem: "required" }
  if (!line.credit && !sides.debit?.offBalance) return { field: "credit", problem: "required" }
  if (sides.debit && sides.credit && sides.debit.offBalance !== sides.credit.offBalance) return { field: "credit", problem: "offBalance" }
  const quantities = { debitQuantity: "0.000", creditQuantity: "0.000" }
  for (const [side, field] of [["debit", "debitQuantity"], ["credit", "creditQuantity"]] as const) {
    if (!sides[side]?.quantity || bare(line[field])) continue
    const read = readNumber(line[field] as string | number)
    if (read === null || read.startsWith("-")) return { field, problem: "number" }
    const units = toUnits(read, SCALE.quantity)
    if (units > LARGEST) return { field, problem: "tooBig" }
    quantities[field] = fromUnits(units, SCALE.quantity)
  }
  if (bare(line.amount)) return { field: "amount", problem: "required" }
  const amount = readNumber(line.amount)
  if (amount === null) return { field: "amount", problem: "number" }
  const units = toUnits(amount, SCALE.money)
  if (units <= 0n) return { field: "amount", problem: units === 0n ? "required" : "number" }
  if (units > LARGEST) return { field: "amount", problem: "tooBig" }
  const said = (side: "debit" | "credit"): AboutValue[] => (sides[side]?.about ?? []).flatMap((kind) => {
    const value = line[`${side}About`].find((one) => one.kind === kind)
    return value && (value.id || value.text) ? [value] : []
  })
  return { debit: line.debit, credit: line.credit, debitAbout: said("debit"), creditAbout: said("credit"), ...quantities, amount: fromUnits(units, SCALE.money), content: line.content }
}

/** «Сумма операции»: counted by the lines (rule D-4.2). */
export const sumOf = (lines: readonly { amount: string }[]): string => fromUnits(lines.reduce((sum, line) => sum + toUnits(line.amount, SCALE.money), 0n), SCALE.money)

/** The number on the sheet «Бухгалтерская справка» has neither the prefix nor the zeros (rule D-4.7): NT00-000003 — «3». */
export const sheetNumber = (value: string): string => value.replace(/^.{2}00-0*(?=\d)/, "")

/** What stands on an account: an active one by its debit, a passive one by its credit; one of both — by the side it is on. */
export function balanceOf(kind: AccountKind, debitLessCredit: string): { amount: string; side: "debit" | "credit" } {
  const units = toUnits(debitLessCredit, SCALE.money)
  if (kind === "A") return { amount: fromUnits(units, SCALE.money), side: "debit" }
  if (kind === "P") return { amount: fromUnits(-units, SCALE.money), side: "credit" }
  return units < 0n ? { amount: fromUnits(-units, SCALE.money), side: "credit" } : { amount: fromUnits(units, SCALE.money), side: "debit" }
}
