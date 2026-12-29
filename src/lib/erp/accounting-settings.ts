/**
 * «Налоги и отчёты» and «Учётная политика» of an organization of the books (ERP card 010): settings that
 * keep a history by month. Read by the screen and the server alike.
 */
import { z } from "zod"

/** YYYY-MM: a record applies from the first day of its month. */
export type Month = string
export interface SettingsRecord { id: string; validFrom: Month }

export type StockValuation = "average" | "fifo"
export const STOCK_VALUATIONS: readonly StockValuation[] = ["average", "fifo"]
/** The one the first version works with (gate 021, 2026-12-24); the other is shown and cannot be chosen. */
export const WORKING_VALUATION: StockValuation = "fifo"

export interface PolicyFields {
  stockValuation: StockValuation
  /** Codes of the chart of accounts. */
  costAccount: string
  /** Two switches of «выделение НДС из дохода», each by itself. */
  vatWholesale: boolean
  vatRetail: boolean
  /** Empty — nobody has entered it: the program never fills it in. */
  vatAccount: string
}
export interface PolicyRecord extends SettingsRecord, PolicyFields {}

export const TAX_SYSTEMS = ["general", "simplified"] as const
export interface TaxSystemRecord extends SettingsRecord { taxSystem: (typeof TAX_SYSTEMS)[number] }
export interface VatRecord extends SettingsRecord { vatExempt: boolean; advanceInvoices: "always" }

/** What an organization starts with, before anybody opened the forms. */
export const NEW_POLICY: PolicyFields = { stockValuation: "fifo", costAccount: "721", vatWholesale: false, vatRetail: false, vatAccount: "" }
export const NEW_TAX_SYSTEM = { taxSystem: "general" } as const
export const NEW_VAT = { vatExempt: false, advanceInvoices: "always" } as const
/** Its first records apply from January of the year before the one it was entered in. */
export const firstMonth = (createdAt: Date): Month => `${createdAt.getUTCFullYear() - 1}-01`

export const monthOf = (day: string): Month => day.slice(0, 7)
export const firstDayOf = (month: Month) => `${month}-01`
export function nextMonth(month: Month): Month {
  const [year, number] = month.split("-").map(Number)
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`
}

/** The record a document of this day takes: the latest month not later than the day; nothing before the first one. */
export function recordOn<T extends SettingsRecord>(history: readonly T[], day: string): T | null {
  const month = monthOf(day)
  return history.reduce<T | null>((found, record) => (record.validFrom <= month && (!found || record.validFrom > found.validFrom) ? record : found), null)
}

/** When an organization paid no VAT, by month: said only of those that ever paid none (rule A-13). */
export type VatHistory = { validFrom: Month; exempt: boolean }[]
export const exemptOn = (history: VatHistory | undefined, day: string): boolean => recordOn((history ?? []).map((one) => ({ ...one, id: "" })), day)?.exempt === true

/** The form shows the latest record, whatever month it starts in. */
export const latest = <T extends SettingsRecord>(history: readonly T[]): T => history.reduce((found, record) => (record.validFrom > found.validFrom ? record : found))

/**
 * The bar «Применять с» stands up on any change but one: «Розничная продажа» alone leaves the form
 * changed with nothing to write it with, as in 1C.
 */
export function needsMonth(before: PolicyFields, now: PolicyFields): boolean {
  return (Object.keys(NEW_POLICY) as (keyof PolicyFields)[]).some((field) => field !== "vatRetail" && before[field] !== now[field])
}

/**
 * The months whose documents a policy written over posted ones asks to post again: from the month after
 * the record's own to the end of the year — of the year of the last posted document when that is later.
 */
export function repostPeriod(validFrom: Month, lastPosted: string): { from: Month; to: Month } {
  const from = nextMonth(validFrom)
  const year = [from.slice(0, 4), lastPosted.slice(0, 4)].sort()[1]
  return { from, to: `${year}-12` }
}

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).refine((value) => value >= "1990-01" && value < "2100-01")
/** An account a posting may name: never a section of the chart. */
const account = z.string().regex(/^\d{3}(\.[\p{L}\d]+)*$/u).max(64)
/** `seen` — the last change the person had before their eyes; `isNew` — «Создать» of the history: the month must be free. */
const written = { validFrom: month, seen: z.string().datetime(), isNew: z.boolean() }

export const policyWriteSchema = z.object({
  ...written,
  stockValuation: z.enum(["average", "fifo"]),
  costAccount: account,
  vatWholesale: z.boolean(),
  vatRetail: z.boolean(),
  vatAccount: account.or(z.literal("")),
}).strict()
export type PolicyWrite = z.infer<typeof policyWriteSchema>

export const taxWriteSchema = z.discriminatedUnion("page", [
  z.object({ ...written, page: z.literal("tax_system"), taxSystem: z.enum(TAX_SYSTEMS) }).strict(),
  z.object({ ...written, page: z.literal("vat"), vatExempt: z.boolean(), advanceInvoices: z.literal("always") }).strict(),
])
export type TaxWrite = z.infer<typeof taxWriteSchema>
