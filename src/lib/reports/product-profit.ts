/**
 * «Məhsul üzrə qazanc» (owner 2026-12-27, docs/mockups/owner-money — «Давай, строй»): what each product left — its sales
 * without VAT less what the goods cost, both from the posted documents. Pure rules.
 *
 * Rent and salaries are not in it. A product whose cost the books do not know stands apart: its profit is not made up.
 */
export const PROFIT_PERIODS = ["month", "last", "quarter", "year"] as const
export type ProfitPeriod = (typeof PROFIT_PERIODS)[number]
export const isProfitPeriod = (value: unknown): value is ProfitPeriod => PROFIT_PERIODS.includes(value as ProfitPeriod)

const text = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10)
/** Whole days, both ends included; `today` is «YYYY-MM-DD» of the company. */
export function profitDays(period: ProfitPeriod, today: string): { from: string; to: string } {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1]
  if (period === "last") return { from: text(year, month - 1, 1), to: text(year, month, 0) }
  return { from: text(year, period === "month" ? month : period === "quarter" ? Math.floor(month / 3) * 3 : 0, 1), to: today }
}

/** What one document says of one product, returns below zero; `costed` — how much of the quantity has a cost. */
export interface SoldRow { itemId: string; name: string; unit: string; quantity: number; revenue: number; costed: number; cost: number }
export interface ProductProfit { itemId: string; name: string; unit: string; quantity: number; revenue: number; cost: number; profit: number }
export interface UnknownCost { itemId: string; name: string; unit: string; quantity: number; revenue: number }
export interface ProfitReport { from: string; to: string; currency: string; items: ProductProfit[]; unknown: UnknownCost[]; revenue: number; profit: number; loss: number; losing: number }

const cents = (value: number) => Math.round(value * 100) / 100
const thousandths = (value: number) => Math.round(value * 1000) / 1000

export function profitReport(rows: readonly SoldRow[], days: { from: string; to: string }, currency: string): ProfitReport {
  const items = new Map<string, ProductProfit>()
  const unknown = new Map<string, UnknownCost>()
  for (const row of rows) {
    // All of what the document sold has a cost, or none of it is counted: half a cost would look like a profit.
    const known = Math.abs(row.costed - row.quantity) < 0.0005 && row.costed !== 0
    const into = known ? items : unknown
    const one = into.get(row.itemId) ?? { itemId: row.itemId, name: row.name, unit: row.unit, quantity: 0, revenue: 0, cost: 0, profit: 0 }
    one.quantity = thousandths(one.quantity + row.quantity)
    one.revenue = cents(one.revenue + row.revenue)
    if (known) { (one as ProductProfit).cost = cents((one as ProductProfit).cost + row.cost); (one as ProductProfit).profit = cents(one.revenue - (one as ProductProfit).cost) }
    into.set(row.itemId, one as ProductProfit)
  }
  const list = [...items.values()].filter((one) => one.quantity !== 0 || one.revenue !== 0 || one.cost !== 0).sort((a, b) => b.profit - a.profit || a.name.localeCompare(b.name, "az"))
  const losing = list.filter((one) => one.profit < 0)
  return {
    ...days, currency, items: list,
    unknown: [...unknown.values()].filter((one) => one.quantity !== 0 || one.revenue !== 0).map(({ itemId, name, unit, quantity, revenue }) => ({ itemId, name, unit, quantity, revenue })).sort((a, b) => b.revenue - a.revenue),
    revenue: cents(list.reduce((sum, one) => sum + one.revenue, 0)), profit: cents(list.reduce((sum, one) => sum + one.profit, 0)),
    loss: cents(losing.reduce((sum, one) => sum + one.profit, 0)), losing: losing.length,
  }
}

/** Of a hundred of sales — how much is left; null — nothing was sold on balance. */
export const marginOf = (one: { revenue: number; profit: number }): number | null => (one.revenue > 0 ? Math.round((one.profit / one.revenue) * 100) : null)
export const perPiece = (one: { quantity: number }, amount: number): number | null => (one.quantity > 0 ? cents(amount / one.quantity) : null)
/** The least price (without VAT) at which one piece loses nothing: rounded up, a rounded-down one would still lose. */
export const priceToKeep = (one: ProductProfit): number | null => (one.quantity > 0 ? Math.ceil(Math.round((one.cost / one.quantity) * 1e6) / 1e4) / 100 : null)

/** The product the headline is about: of those that lose, the one sold most for; null — none loses. */
export const worstSeller = (report: ProfitReport): ProductProfit | null => report.items.filter((one) => one.profit < 0).sort((a, b) => a.profit - b.profit)[0] ?? null
