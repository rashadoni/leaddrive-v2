/**
 * «Закрытие месяца» (ERP card 044; rules D-5.1–D-5.8, D-7.17): the operations of a month in the order they are carried out, what each of them is now, and
 * what all of them make the month. Pure: read by the screen, the printed sheet and the server alike.
 */
import { z } from "zod"
import { MONTH, monthBy } from "@/lib/erp/vat-offset"

/**
 * «Перепроведение документов за месяц», then «Корректировка стоимости номенклатуры» — by FIFO it gives no entries: the cost of an invoice is final —, then the wear of
 * what the company works with, where it has anything (card 047h, rule B-644) — the workshop's goes into the cost of what it makes —, then, where the workshop makes something, «Закрытие счетов 202»: what was made is brought from its planned price to what it cost (card 047b, rule D-5.16), and last, where
 * the organization counts its profit here, the income and the expenses go to 801 and the tax is counted (card 047l, rule D-15.2).
 */
export const MONTH_OPERATIONS = ["repost", "cost_adjustment", "wear", "rates", "output_cost", "profit"] as const
export type MonthOperation = (typeof MONTH_OPERATIONS)[number]
/** «Выполнено», «Необходимо повторить», «Выполнено с ошибками», «Пропущено», «Не выполнено» (rule D-5.2). Nothing is passed over in the first version. */
export const OPERATION_STATES = ["done", "repeat", "failed", "skipped", "none"] as const
export type OperationState = (typeof OPERATION_STATES)[number]
/** What the database keeps of an operation; that it is to be repeated is asked, not kept. */
export type KeptState = "done" | "failed" | "cancelled"

export const stateOf = (kept: KeptState | null, changed: boolean): OperationState => (kept === null || kept === "cancelled" ? "none" : changed ? "repeat" : kept)
/** «Состояние» of the month: what is not carried out weighs more than what is to be repeated, as in the program. */
export const monthStateOf = (operations: readonly { state: OperationState }[]): OperationState =>
  (["none", "repeat", "failed"] as const).find((state) => operations.some((one) => one.state === state)) ?? "done"
export const countsOf = (operations: readonly { state: OperationState }[]): Record<OperationState, number> =>
  Object.fromEntries(OPERATION_STATES.map((state) => [state, operations.filter((one) => one.state === state).length])) as Record<OperationState, number>

/** «Выполнить закрытие месяца» carries out only what is not done, or is to be repeated (rule D-5.7); a failed one is tried again. */
export const waits = (state: OperationState) => state !== "done" && state !== "skipped"

/**
 * How far one part of a closing goes. A month where something was made changes what the batches cost, and the documents of the next month ask them after that: such
 * a month is closed whole before the next one begins (rule D-5.16). Otherwise all the months go together. `waiting` — the months to close, the earliest first.
 */
export const partOfClosing = (waiting: readonly { month: string; makes: boolean }[], asked: string, after = ""): string => waiting.find((one) => one.makes && one.month > after && one.month <= asked)?.month ?? asked

/** «Регламентная операция» stands on the last second of its month (rule D-5.4). */
export const closingMoment = (month: string) => `${new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)}T23:59:59`
/** The months from `from` to `to`, both among them; none when the first is later. */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = []
  for (let month = from; month <= to; month = monthBy(month, 1)) months.push(month)
  return months
}

/**
 * The months «Закрыть» goes through to close `month`: every one up to it that waits, the earliest first (rule D-5.6). `states` — of the months from the first
 * one the books have.
 */
export const monthsToClose = (states: readonly { month: string; state: OperationState }[], month: string): string[] =>
  states.filter((one) => one.month <= month && waits(one.state)).map((one) => one.month).sort()

// «Отчет о выполнении операций»

export const REPORT_LISTS = ["done", "failed", "none", "repeat"] as const
/** The four lists of the sheet, each numbered in its own order (rule D-7.17). */
export const reportLists = <T extends { operation: MonthOperation; state: OperationState }>(operations: readonly T[]): Record<(typeof REPORT_LISTS)[number], T[]> =>
  Object.fromEntries(REPORT_LISTS.map((list) => [list, operations.filter((one) => one.state === list)])) as Record<(typeof REPORT_LISTS)[number], T[]>

// What the screen sends

const place = { legalEntityId: z.string().min(1).max(64), month: z.string().regex(MONTH) }
/** `close` — the whole month and those before it that wait; `run` — one operation of it; `cancel` — one operation; `cancel_month` — all of them; `open` — the ban moved back and the month opened (card 047); a long closing is asked for again until it is done. */
export const monthActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("close"), ...place }).strict(),
  z.object({ action: z.literal("run"), ...place, operation: z.enum(MONTH_OPERATIONS) }).strict(),
  z.object({ action: z.literal("cancel"), ...place, operation: z.enum(MONTH_OPERATIONS) }).strict(),
  z.object({ action: z.literal("cancel_month"), ...place }).strict(),
  z.object({ action: z.literal("open"), ...place, reason: z.string().trim().min(1).max(500) }).strict(),
])
export type MonthAction = z.infer<typeof monthActionSchema>
