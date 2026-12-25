/**
 * «Корректировка долга» — «Borcun düzəlişi» (ERP card 036; rules R-05, R-06, R-06a): debts and advances of one counterparty close one
 * another, and no money moves. In the first version: «Зачет авансов» — an advance against a debt, be it of another contract —,
 * «Зачет задолженности» — what he owes us against what we owe him —, «Списание задолженности» — a buyer's debt that will not
 * come. Read by the screen and the server alike.
 */
import { z } from "zod"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_DATE, DOCUMENT_LIMITS, type DocumentState } from "@/lib/erp/documents"

/** «Avansların hesabı» of a buyer and of a supplier, «Borcun hesablanması», «Borcun silinməsi», in the program's order. */
export const ADJUSTMENTS = ["customer_advances", "supplier_advances", "debts", "writeoff"] as const
export type Adjustment = (typeof ADJUSTMENTS)[number]
export const isAdjustment = (text: string): text is Adjustment => (ADJUSTMENTS as readonly string[]).includes(text)

export type Side = "customer" | "supplier"
export type DebtKind = "debt" | "advance"
/** The two tabs of the document: what is taken, and what it closes. A debt written off has only the second. */
export const ADJUSTMENT_PARTS = ["taken", "closed"] as const
export type AdjustmentPart = (typeof ADJUSTMENT_PARTS)[number]
interface Stands { side: Side; debtKind: DebtKind }
export const ADJUSTMENT_FORMS: Record<Adjustment, { taken: Stands | null; closed: Stands }> = {
  customer_advances: { taken: { side: "customer", debtKind: "advance" }, closed: { side: "customer", debtKind: "debt" } },
  supplier_advances: { taken: { side: "supplier", debtKind: "advance" }, closed: { side: "supplier", debtKind: "debt" } },
  debts: { taken: { side: "supplier", debtKind: "debt" }, closed: { side: "customer", debtKind: "debt" } },
  writeoff: { taken: null, closed: { side: "customer", debtKind: "debt" } },
}
/** The sides of the settlements a kind asks about. */
export const sidesOf = (operation: Adjustment): Side[] => [...new Set([ADJUSTMENT_FORMS[operation].taken?.side, ADJUSTMENT_FORMS[operation].closed.side].filter((one): one is Side => Boolean(one)))]

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)
export const sumOf = (rows: readonly { amount: string }[]): string => text(rows.reduce((all, one) => all + units(one.amount), 0n))

export interface AdjustmentLine { part: AdjustmentPart; contractId: string; settlementDocumentId: string; amount: string }
export const partOf = <L extends { part: AdjustmentPart }>(lines: readonly L[], part: AdjustmentPart): L[] => lines.filter((line) => line.part === part)

/** One entry of the document: so much of one settlement against so much of another; of a debt written off there is no first. */
export interface AdjustmentPair { taken: Omit<AdjustmentLine, "part"> | null; closed: Omit<AdjustmentLine, "part">; amount: string }
/** The lines of the two tabs, met in their order: «Дт 543.01 Кт 211.01 на каждую пару» (rule R-06a). */
export function pairsOf(lines: readonly AdjustmentLine[], operation: Adjustment): AdjustmentPair[] {
  const closed = partOf(lines, "closed")
  if (!ADJUSTMENT_FORMS[operation].taken) return closed.map((line) => ({ taken: null, closed: line, amount: line.amount }))
  const taken = partOf(lines, "taken").map((line) => ({ line, left: units(line.amount) }))
  const pairs: AdjustmentPair[] = []
  for (const line of closed) {
    let left = units(line.amount)
    for (const one of taken) {
      if (left <= 0n) break
      const sum = one.left < left ? one.left : left
      if (sum <= 0n) continue
      one.left -= sum
      left -= sum
      pairs.push({ taken: one.line, closed: line, amount: text(sum) })
    }
  }
  return pairs
}

/** What stands on a document of settlement now, the oldest first. */
export interface Standing { contractId: string; settlementDocumentId: string; left: string }
/**
 * «Заполнить»: every debt with what is left of it. The advances are divided over them from the oldest, and neither side takes more than
 * the other has: the program puts no advance by itself, and the document it leaves is refused — here both tabs come out equal.
 */
export function fillLines(operation: Adjustment, standing: { taken: readonly Standing[]; closed: readonly Standing[] }): AdjustmentLine[] {
  const sum = (rows: readonly Standing[]) => rows.reduce((all, one) => all + units(one.left), 0n)
  const limit = ADJUSTMENT_FORMS[operation].taken ? (sum(standing.taken) < sum(standing.closed) ? sum(standing.taken) : sum(standing.closed)) : sum(standing.closed)
  return ADJUSTMENT_PARTS.flatMap((part) => upTo(standing[part], text(limit)).map((line) => ({ ...line, part })))
}
/** The settlements from the oldest, as much of each as fits into the sum. */
export function upTo(standing: readonly Standing[], limit: string): Omit<AdjustmentLine, "part">[] {
  let left = units(limit)
  return standing.flatMap((one) => {
    const sum = units(one.left) < left ? units(one.left) : left
    if (sum <= 0n) return []
    left -= sum
    return [{ contractId: one.contractId, settlementDocumentId: one.settlementDocumentId, amount: text(sum) }]
  })
}

export type AdjustmentProblem =
  | { field: "counterpartyId" | "costAccount"; problem: "required" }
  | { field: "lines"; problem: "required" }
  /** «Məbləğləri bir-birinə uyğun gəlmir»: the two tabs are not equal, and the document is not written (rule R-06a). */
  | { field: "lines"; problem: "different"; taken: string; closed: string; difference: string }
/** What keeps the document from being posted; the program refuses the unequal tabs before it writes anything. */
export function adjustmentProblems(operation: Adjustment, asked: { counterpartyId: string | null; costAccount: string | null; lines: readonly AdjustmentLine[] }): AdjustmentProblem[] {
  const problems: AdjustmentProblem[] = []
  if (!asked.counterpartyId) problems.push({ field: "counterpartyId", problem: "required" })
  const taken = sumOf(partOf(asked.lines, "taken")), closed = sumOf(partOf(asked.lines, "closed"))
  if (!asked.lines.length) problems.push({ field: "lines", problem: "required" })
  else if (ADJUSTMENT_FORMS[operation].taken && taken !== closed) {
    const gap = units(taken) - units(closed)
    problems.push({ field: "lines", problem: "different", taken, closed, difference: text(gap < 0n ? -gap : gap) })
  }
  if (operation === "writeoff" && !asked.costAccount) problems.push({ field: "costAccount", problem: "required" })
  return problems
}

export type AdjustmentCommand = "write" | "post" | "unpost" | "mark" | "unmark"
export function adjustmentCommands(state: DocumentState | null): AdjustmentCommand[] {
  if (state === null) return ["write", "post"]
  if (state === "marked") return ["unmark"]
  return state === "posted" ? ["write", "post", "unpost", "mark"] : ["write", "post", "mark"]
}

const id = z.string().trim().min(1).max(64)
export const adjustmentSchema = z.object({
  legalEntityId: id,
  date: z.string().regex(DOCUMENT_DATE).optional(),
  operation: z.enum(ADJUSTMENTS),
  counterpartyId: id.nullable(),
  costAccount: z.string().trim().max(40).nullable().default(null),
  costItemId: id.nullable().default(null),
  comment: z.string().max(DOCUMENT_LIMITS.comment).default(""),
  lines: z.array(z.object({ part: z.enum(ADJUSTMENT_PARTS), contractId: id, settlementDocumentId: id, amount: z.string().regex(/^(?!0+(\.0+)?$)\d{1,15}(\.\d{1,2})?$/) }).strict()).max(DOCUMENT_LIMITS.lines).default([]),
  post: z.boolean().optional(),
  key: z.string().min(8).max(100).optional(),
}).strict()
export type AdjustmentInput = z.infer<typeof adjustmentSchema>
export const adjustmentPatchSchema = adjustmentSchema.extend({ updatedAt: z.string().min(1) }).strict()
export const adjustmentPressSchema = z.object({ action: z.enum(["post", "unpost", "mark", "unmark"]), key: z.string().min(8).max(100).optional() }).strict()
