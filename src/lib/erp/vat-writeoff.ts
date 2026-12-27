/**
 * «Списание НДС» — «ƏDV silinməsi» (ERP card 040a; rules P-13, P-14, P-14a): the VAT of a supplier's invoice the chief accountant decided
 * not to take. It is made from the receipt and from nothing else, the program never writes one by itself; the VAT goes to the costs, the
 * debt stays what it was. Read by the screen and the server alike.
 */
import { z } from "zod"
import type { ChartAccount } from "@/lib/erp/chart"
import { groupCodes } from "@/lib/erp/account-rules"
import { MAX_AMOUNT, SCALE, fromUnits, readNumber, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_DATE, DOCUMENT_LIMITS, type DocumentState } from "@/lib/erp/documents"
import { ITEM_KINDS, type ItemKind } from "@/lib/erp/nomenclature"
import { divideOffset, netOfTaken } from "@/lib/erp/vat-offset"

/** «Silinmə hesabı» of a new document and its article: they stand there by themselves, the accountant changes them (rule P-14a). */
export const WRITEOFF_PLACE = { account: "731.10", article: "Təyin edilmiş ƏDV-nin digər xərclərə yazılması" } as const

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)

/** A row of the table (rule P-14): «Qiymətlinin növü», «ƏDV uçotu hesabı», «Məbləğ», «ƏDV-nin %», «ƏDV», «Ödənişin tarixi». */
export interface WriteoffLine { itemKind: ItemKind; vatAccount: string; /** Without VAT. */ amount: string; vatRate: string; vat: string; /** YYYY-MM-DD; "" — the invoice is not paid. */ paidOn: string }
export const writeoffTotal = (lines: readonly { vat: string }[]): string => text(lines.reduce((sum, one) => sum + units(one.vat), 0n))

/**
 * The rows the document puts by itself (rule P-14a): the VAT of the receipt by the kind of value and its account. Of an invoice part of whose
 * VAT is taken already, or written off — what is left of it, by the same shares. None — there is nothing to write off.
 */
export function writeoffLines(invoice: readonly Omit<WriteoffLine, "paidOn">[], left: string, paidOn: string): WriteoffLine[] {
  const rows = invoice.filter((one) => units(one.vat) > 0n)
  const whole = units(writeoffTotal(rows))
  if (units(left) <= 0n || !rows.length) return []
  if (units(left) >= whole) return rows.map((one) => ({ ...one, paidOn }))
  const shares = divideOffset(left, rows)
  return rows.flatMap((one, index) => (units(shares[index]) > 0n ? [{ ...one, vat: shares[index], amount: netOfTaken(shares[index]), paidOn }] : []))
}

/** Where the VAT may be written off (rule P-14a): an account of the sections 1, 2 and 7 that takes entries; not the VAT of purchases itself. */
export function takesWriteoff(account: Pick<ChartAccount, "code" | "kind" | "offBalance" | "parentCode">, groups: ReadonlySet<string>): boolean {
  return !groups.has(account.code) && !account.offBalance && account.kind !== "P" && /^[127]\d\d(\.|$)/.test(account.code) && !/^241(\.|$)/.test(account.code)
}
/** «ƏDV uçotu hesabı» of a row: the accounts the VAT of purchases waits on; the class itself is not chosen, only what stands under it (rule P-14). */
export const holdsInputVat = (account: Pick<ChartAccount, "code">, groups: ReadonlySet<string>): boolean => /^241\./.test(account.code) && !groups.has(account.code)
export const writeoffPlaces = (chart: readonly ChartAccount[]) => {
  const groups = groupCodes(chart)
  return { costs: chart.filter((one) => takesWriteoff(one, groups)), vat: chart.filter((one) => holdsInputVat(one, groups)) }
}

export type WriteoffProblem = { field: "costAccount" | "lines"; problem: "required" } | { field: "vat"; problem: "required"; line: number }
/** What keeps the document from being posted. */
export function writeoffProblems(asked: { costAccount: string | null; lines: readonly { vat: string }[] }): WriteoffProblem[] {
  return [
    ...(asked.lines.length ? [] : [{ field: "lines", problem: "required" } as const]),
    ...asked.lines.flatMap((line, index) => (units(line.vat) > 0n ? [] : [{ field: "vat", problem: "required", line: index + 1 } as const])),
    ...(asked.costAccount ? [] : [{ field: "costAccount", problem: "required" } as const]),
  ]
}

const id = z.string().trim().min(1).max(64)
const sum = z.string().max(40).transform((value, ctx) => {
  const read = value.trim() ? readNumber(value) : "0"
  if (read === null || units(read) < 0n || units(read) > units(MAX_AMOUNT)) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "sum" }); return z.NEVER }
  return text(units(read))
})
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => { const at = new Date(`${value}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value })
export const writeoffSchema = z.object({
  /** «Sənəd-əsas»: the receipt. The supplier, the contract and the organization are its own. */
  sourceId: id,
  date: z.string().regex(DOCUMENT_DATE).optional(),
  costAccount: z.string().trim().min(1).max(40).nullable().default(null),
  /** The article of the account: of «Прочие доходы и расходы» or of «Статьи затрат», as the account keeps. */
  articleId: id.nullable().default(null),
  comment: z.string().max(DOCUMENT_LIMITS.comment).default(""),
  lines: z.array(z.object({ itemKind: z.enum(ITEM_KINDS), vatAccount: z.string().trim().min(1).max(40), amount: sum, vatRate: z.string().max(10).default("18"), vat: sum, paidOn: z.union([day, z.literal("")]).default("") }).strict()).max(50).default([]),
  post: z.boolean().optional(),
  key: z.string().min(8).max(100).optional(),
}).strict()
export type WriteoffInput = z.infer<typeof writeoffSchema>
export const writeoffPatchSchema = writeoffSchema.extend({ updatedAt: z.string().min(1) }).strict()
export type WriteoffCommand = "write" | "post" | "unpost" | "mark" | "unmark"
export type { DocumentState as WriteoffState }
