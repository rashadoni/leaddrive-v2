/**
 * What the page of «Təchizat hesabatları» says about the orders of a period (the owner's mock-up docs/mockups/procurement-reports).
 * Pure: which shelf an order stands on, how a supplier delivers, what a month cost, what deserves a look. The sums and the delays
 * themselves are counted by reports.ts — the files take them from there too.
 */
import type { ProcurementReport } from "@/lib/procurement/reports"

export type ReportOrder = ProcurementReport["orders"][number]
export type ReportDeal = ProcurementReport["deals"][number]
export type Shelf = "late" | "way" | "wait" | "got" | "gone"
export const SHELVES: readonly Shelf[] = ["late", "way", "wait", "got", "gone"]

/** Every order stands on exactly one shelf. */
export function shelfOf(order: Pick<ReportOrder, "status" | "late">): Shelf {
  if (order.late) return "late"
  if (order.status === "received") return "got"
  if (order.status === "cancelled" || order.status === "rejected") return "gone"
  return order.status === "draft" || order.status === "pending_approval" ? "wait" : "way"
}

/** Days an order came late, or is late by now; 0 — in time or nothing to judge it by. */
export const lateBy = (order: Pick<ReportOrder, "delayDays" | "lateDays">): number => order.lateDays || order.delayDays || 0
/** Money is promised: a draft, an order nobody approved yet and a dropped one cost nothing. */
export const costs = (order: Pick<ReportOrder, "status" | "late">): boolean => !["wait", "gone"].includes(shelfOf(order))

export type Money = { currency: string; total: number }[]
/** By currency, the largest first: they are never added together. */
export function moneyOf(orders: readonly ReportOrder[]): Money {
  const sums = new Map<string, number>()
  for (const order of orders) if (costs(order)) sums.set(order.currency, (sums.get(order.currency) ?? 0) + order.total)
  return [...sums].map(([currency, total]) => ({ currency, total })).sort((a, b) => b.total - a.total)
}

export interface SupplierLine { id: string; name: string; /** Oldest first, without the dropped ones. */ orders: ReportOrder[]; money: Money; late: number }
/** `sum` — by the money of the main currency, then of the others; `late` — by the share of late orders. */
export function suppliersOf(orders: readonly ReportOrder[], sort: "sum" | "late", currency: string): SupplierLine[] {
  const lines = new Map<string, SupplierLine>()
  for (const order of orders) {
    if (shelfOf(order) === "gone") continue
    const line = lines.get(order.supplierId) ?? { id: order.supplierId, name: order.supplier, orders: [], money: [], late: 0 }
    line.orders.push(order); if (lateBy(order)) line.late++
    lines.set(order.supplierId, line)
  }
  const all = [...lines.values()].map((line) => ({ ...line, orders: line.orders.sort((a, b) => a.createdAt.localeCompare(b.createdAt)), money: moneyOf(line.orders) }))
  const main = (line: SupplierLine) => line.money.find((one) => one.currency === currency)?.total ?? 0, other = (line: SupplierLine) => line.money.reduce((sum, one) => sum + one.total, 0)
  const bySum = (a: SupplierLine, b: SupplierLine) => main(b) - main(a) || other(b) - other(a) || a.name.localeCompare(b.name)
  return all.sort((a, b) => (sort === "late" ? b.late / b.orders.length - a.late / a.orders.length || b.late - a.late : 0) || bySum(a, b))
}

/** The month an order was made in, by the same clock the server cuts the period with (UTC): the months add up to the whole. */
export const monthOf = (moment: string): string => moment.slice(0, 7)
/** The months of a period, both ends included, given as days «2026-07-04». */
export function monthsOf(from: string, to: string): string[] {
  const months: string[] = []
  for (let [year, month] = from.split("-").map(Number); `${year}-${String(month).padStart(2, "0")}` <= to.slice(0, 7); month === 12 ? (year++, month = 1) : month++) months.push(`${year}-${String(month).padStart(2, "0")}`)
  return months
}

export interface Look { late: ReportOrder | null; supplier: SupplierLine | null; deal: ReportDeal | null }
/** What to look at: the order late the longest, who is late often — twice or more and every third order at least — and the deal that left the least. */
export function lookAt(report: Pick<ProcurementReport, "orders" | "deals">, currency: string): Look {
  const late = report.orders.filter((order) => order.late).sort((a, b) => b.lateDays - a.lateDays)[0] ?? null
  const supplier = suppliersOf(report.orders, "late", currency).find((line) => line.late > 1 && line.late * 3 >= line.orders.length) ?? null
  return { late, supplier, deal: thinnest(report.deals) }
}
/** With one deal there is nothing to compare it with, unless it lost money. */
export function thinnest(deals: readonly ReportDeal[]): ReportDeal | null {
  const known = deals.filter((deal) => deal.marginPct !== null).sort((a, b) => a.marginPct! - b.marginPct!)
  return known.length > 1 || (known[0]?.margin ?? 0) < 0 ? known[0] : null
}
