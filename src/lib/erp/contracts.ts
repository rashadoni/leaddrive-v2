/**
 * «Договоры» (ERP card 024, rules A-58, A-59): the second analytics of the settlement accounts — a debt stands on a
 * counterparty, its contract and the invoice. Read by the screen and the server alike.
 */
import { z } from "zod"
import type { DocumentKind } from "@/lib/erp/documents"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { TERM_DAYS_MAX } from "@/lib/erp/payment-terms"

/** «Вид договора»: «С поставщиком», «С покупателем», and «Прочее» — of «Прочие расчеты с контрагентами» alone (rule D-25). */
export const CONTRACT_KINDS = ["supplier", "customer", "other"] as const
export type ContractKind = (typeof CONTRACT_KINDS)[number]
/** Which contracts a document takes; null — a document without a counterparty has none. */
export const contractKindOf = (kind: DocumentKind): ContractKind | null => (kind === "receipt" ? "supplier" : kind === "sale" ? "customer" : null)

/** The name the choice «Без договора» gives, as the program keeps it; a screen says it in the person's language. */
export const WITHOUT_CONTRACT = "Müqaviləsiz"

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((text) => { const at = new Date(`${text}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text })
const id = z.string().trim().min(1).max(64)
export const CONTRACT_LIMITS = { number: 60, name: 150 } as const

const fields = {
  number: z.string().trim().max(CONTRACT_LIMITS.number).default(""),
  date: day.nullable().default(null),
  /** Left empty, it is «номер от дата». */
  name: z.string().trim().max(CONTRACT_LIMITS.name).default(""),
  validTo: day.nullable().default(null),
  closed: z.boolean().default(false),
  signed: z.boolean().default(false),
  /** «Ödəniş müddəti təyin edilib» and its days (rule A-28a); not ticked — the general days. */
  dueSet: z.boolean().optional(),
  dueDays: z.number().int().min(0).max(TERM_DAYS_MAX).optional(),
  /** «Müqavilənin valyutası» (card 047j, rule D-13.3): of a supplier; left out — as it stands, a new one is in manats. */
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
}
export const contractSchema = z.object({
  kind: z.enum(CONTRACT_KINDS), legalEntityId: id, counterpartyId: id,
  /** «Без договора»: nothing else is asked. */
  without: z.boolean().default(false),
  ...fields,
}).strict()
export type ContractInput = z.infer<typeof contractSchema>
export const contractPatchSchema = z.object({ ...fields, updatedAt: z.string().min(1) }).strict()

export interface Contract {
  id: string
  kind: ContractKind
  legalEntityId: string
  legalEntityName: string
  counterpartyId: string
  counterpartyName: string
  number: string
  date: string | null
  name: string
  validTo: string | null
  closed: boolean
  signed: boolean
  without: boolean
  dueSet: boolean
  dueDays: number
  /** Its documents, debts and payments are in it. */
  currency: string
  updatedAt: string
}
/** Without the tick there are no days. */
export const contractTerm = (input: { dueSet?: boolean; dueDays?: number }): { dueSet: boolean; dueDays: number } => ({ dueSet: input.dueSet === true, dueDays: input.dueSet === true ? input.dueDays ?? 0 : 0 })

const dayText = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
/** «Наименование» when the person gave none: the number and the date, in no language — «12, 10.01.2026». */
export const contractName = (number: string, date: string | null) => (date ? `${number}, ${dayText(date)}` : number).trim()

/** What is wrong with a contract as it is written, by its field; null — nothing. */
export function contractProblem(input: { without?: boolean; kind?: ContractKind; currency?: string; number: string; date: string | null; name: string; validTo: string | null }): { field: "number" | "validTo" | "currency"; problem: "required" | "beforeStart" | "supplierOnly" } | null {
  // What is bought abroad is owed in its currency; a sale and «Без договора» are in manats alone.
  if (input.currency && input.currency !== BOOKS_CURRENCY && (input.without || input.kind && input.kind !== "supplier")) return { field: "currency", problem: "supplierOnly" }
  if (input.without) return null
  if (!input.number.trim() && !input.name.trim()) return { field: "number", problem: "required" }
  if (input.validTo && input.date && input.validTo < input.date) return { field: "validTo", problem: "beforeStart" }
  return null
}

/**
 * The contract a new document takes by itself (rule A-59): the only one that is open. With two or more the field stays
 * empty and is asked — how the program chooses then has not been seen; with none a person says «есть» or «без договора».
 */
export function usualContract<C extends Pick<Contract, "id" | "closed">>(contracts: readonly C[]): C | null {
  const open = contracts.filter((one) => !one.closed)
  return open.length === 1 ? open[0] : null
}
/** Days left until the term ends, counted from `today`; null — it has no end. */
export const daysLeft = (validTo: string | null, today: string) => (validTo ? Math.round((Date.parse(`${validTo}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null)
