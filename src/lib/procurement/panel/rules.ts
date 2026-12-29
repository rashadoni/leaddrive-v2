/**
 * «Panel» of «Təchizat» (docs/module-plans/procurement-merge.md, stage 7): what waits for this person, what is on its way, and what
 * the buying costs. Pure: how a saving is counted and how months are laid out.
 */
export type WaitKind = "approve" | "late" | "answer" | "sale" | "changed" | "take" | "choose" | "rejected" | "send" | "papers" | "draft"
export interface Waiting { kind: WaitKind; count: number; href: string; names: string[] }
export const PANEL_DAYS = [30, 90, 365] as const
export type PanelDays = (typeof PANEL_DAYS)[number]

export interface PanelMoney {
  days: PanelDays; currency: string
  spent: number; before: number; orders: number
  /** Bought in other currencies: they are named, never added. */
  other: { currency: string; total: number }[]
  months: { month: string; total: number }[]
  suppliers: { id: string; name: string; total: number }[]
  /** `name` empty — the orders without a kind. */
  categories: { name: string; total: number }[]
  /** Against the average offer for the same goods. `orders` had something to be compared with, out of all. */
  saved: { sum: number; orders: number } | null
  budgets: { id: string; name: string; category: string; usedPct: number; free: number; state: string }[]
}
export interface PanelView {
  name: string | null; today: string; mayWrite: boolean; mayAsk: boolean
  waits: Waiting[]
  coming: { id: string; number: string; supplier: string; day: string; late: boolean }[]
  doing: { requests: number; asked: number; sales: number; onWay: number }
  /** What the company has begun with; everything true — the first steps are not shown. */
  begun: { supplier: boolean; request: boolean; order: boolean }
  money: PanelMoney | null
}

export interface BoughtLine { requestItemId: string | null; quantity: number; unitPrice: number }
export interface OfferLines { currency: string; items: { requestItemId: string; quantity: number; unitPrice: number }[] }
/**
 * How much cheaper an order is than the average offer for exactly its goods; `null` — fewer than two offers can be compared. An
 * offer counts only when it covers every line in the full quantity and in the currency of the order. Dearer than the average is a
 * saving below zero: it is said as it is.
 */
export function savingOf(order: { currency: string; lines: readonly BoughtLine[] }, offers: readonly OfferLines[]): number | null {
  if (!order.lines.length || order.lines.some((line) => !line.requestItemId)) return null
  const sums = offers.filter((offer) => offer.currency === order.currency).flatMap((offer) => {
    let sum = 0
    for (const line of order.lines) { const own = offer.items.find((item) => item.requestItemId === line.requestItemId && item.quantity >= line.quantity); if (!own) return []; sum += own.unitPrice * line.quantity }
    return [sum]
  })
  if (sums.length < 2) return null
  return sums.reduce((all, one) => all + one, 0) / sums.length - order.lines.reduce((all, line) => all + line.unitPrice * line.quantity, 0)
}
/** The last `count` months up to the one of `today`, the oldest first. */
export function lastMonths(today: string, count: number): string[] {
  const [year, month] = today.split("-").map(Number)
  return Array.from({ length: count }, (_, index) => { const at = new Date(Date.UTC(year, month - 1 - (count - 1 - index), 1)); return at.toISOString().slice(0, 7) })
}
/** The biggest `count` of a sum by key. */
export function biggest<T extends { total: number }>(rows: Iterable<T>, count: number): T[] { return [...rows].filter((one) => one.total > 0).sort((a, b) => b.total - a.total).slice(0, count) }
