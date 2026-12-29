/**
 * «Отложить для клиента» (ERP card 047f; rules B-621–B-628; the owner's drawing docs/mockups/erp-reserve): goods promised to a customer lie on the warehouse
 * and are not free, as «Доступно» = «В наличии» − «В резерве» of the trade program.
 *
 * One rule shares a shelf: whoever was promised first gets first. A promise may be bigger than the shelf — the rest waits, and what comes stands behind the
 * customer by itself. Pure, in whole thousandths: the screens, the posting and the tests count with this.
 */
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"

/** «Сколько дней держать»: the most a seller may ask for, until the company says otherwise. */
export const RESERVE_DAYS = 14
export const RESERVE_DAYS_MOST = 365
/** What is offered by one press; a choice longer than the company allows is not drawn. */
export const RESERVE_CHOICES = [3, 7, 14, 30] as const
export const RESERVE_LINES = 200

export const RESERVE_SOURCES = ["deal", "quote", "invoice"] as const
export type ReserveSource = (typeof RESERVE_SOURCES)[number]
export const isReserveSource = (text: unknown): text is ReserveSource => (RESERVE_SOURCES as readonly unknown[]).includes(text)

/** The documents that take goods away by somebody's will. A write-off says what is gone already, a correction of the books — what was: they are not asked. */
export const ASKED_KINDS: readonly string[] = ["sale", "transfer", "requisition", "production", "supplier_return", "asset_in"]

export interface Want { id: string; units: bigint }
/** How much of the stock stands behind each promise; the promises come in the order they were given. */
export function share(stock: bigint, wants: readonly Want[]): Map<string, bigint> {
  let left = stock > 0n ? stock : 0n
  return new Map(wants.map(({ id, units }) => {
    const kept = units <= 0n ? 0n : units < left ? units : left
    left -= kept
    return [id, kept]
  }))
}
/** What anybody may take: the stock less every promise; never below zero. */
export function freeOf(stock: string, wants: readonly string[]): string {
  const left = wants.reduce((sum, want) => sum - toUnits(want, SCALE.quantity), toUnits(stock, SCALE.quantity))
  return fromUnits(left > 0n ? left : 0n, SCALE.quantity)
}

const DAY = 86_400_000
const at = (day: string) => Date.parse(`${day}T00:00:00.000Z`)
export const isDay = (text: unknown): text is string => typeof text === "string" && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(at(text)) && new Date(at(text)).toISOString().slice(0, 10) === text
export const dayAfter = (day: string, days: number): string => new Date(at(day) + days * DAY).toISOString().slice(0, 10)
/** The days left, the last one counted: 0 — today is the last, below zero — over. */
export const daysLeft = (today: string, until: string): number => Math.round((at(until) - at(today)) / DAY)

export type UntilProblem = "UNTIL_WRONG" | "UNTIL_PAST" | "UNTIL_FAR"
export function untilProblem(today: string, until: unknown, most: number): UntilProblem | null {
  if (!isDay(until)) return "UNTIL_WRONG"
  const left = daysLeft(today, until)
  return left < 0 ? "UNTIL_PAST" : left > most ? "UNTIL_FAR" : null
}

export const RESERVE_GROUPS = ["all", "soon", "paid", "waits"] as const
export type ReserveGroup = (typeof RESERVE_GROUPS)[number]
export const isReserveGroup = (text: string): text is ReserveGroup => (RESERVE_GROUPS as readonly string[]).includes(text)
export interface ReserveGlance { until: string; paid: boolean; lines: readonly { quantity: string; kept: string }[] }
/** «Кончается завтра» — tomorrow or today; «ждёт товар» — a part of the promise is not on the shelf yet. */
export function inGroup(one: ReserveGlance, group: ReserveGroup, today: string): boolean {
  if (group === "soon") return daysLeft(today, one.until) <= 1
  if (group === "paid") return one.paid
  if (group === "waits") return one.lines.some((line) => toUnits(line.kept, SCALE.quantity) < toUnits(line.quantity, SCALE.quantity))
  return true
}
