/**
 * A reverse auction (docs/module-plans/procurement-merge.md, stage 6): suppliers first write a price for every line, then go below
 * the lowest total by at least a step until the time is over; a new leader in the last minutes prolongs it. Pure: the card, the
 * supplier's page and the server count here.
 */
import type { ContractStanding } from "@/lib/clm/contract-requests"
import type { SupplierBlock } from "@/lib/procurement/supplier-card/rules"

export type AuctionStage = "before" | "running" | "ended" | "empty" | "decided" | "cancelled"
export const auctionNumber = (seq: number) => `AU-${String(seq).padStart(4, "0")}`
export const STEPS_PCT = [1, 2, 5] as const
export const MAX_LENGTH_MINUTES = 7 * 24 * 60

const cents = (value: number) => Math.round(value * 100) / 100
export function auctionStage(of: { status: string; startAt: Date | string; endsAt: Date | string; bids: number }, now: number): AuctionStage {
  if (of.status !== "set") return of.status as "decided" | "cancelled"
  if (now < new Date(of.startAt).getTime()) return "before"
  if (now < new Date(of.endsAt).getTime()) return "running"
  return of.bids ? "ended" : "empty"
}
/** The highest total a next bid may name: below the lowest one by the step, never by less than a qəpik. */
export const nextBid = (best: number, stepPct: number): number => cents(best - Math.max(0.01, cents((best * stepPct) / 100)))

export interface BidItem { requestItemId: string; quantity: number; unitPrice: number }
export const totalOf = (items: readonly BidItem[]) => cents(items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0))
/** A lower total is spread over the lines as the supplier's own first prices stood to each other; rounded down, so the order never costs more than was bid. */
export function scaleTo(items: readonly BidItem[], total: number): BidItem[] {
  const whole = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
  return items.map((item) => ({ ...item, unitPrice: Math.floor((item.unitPrice * total * 10_000) / whole + 1e-6) / 10_000 }))
}
export interface Bid { inviteId: string; total: number; at: string }
/** Everybody's last word, the lowest first; the same total belongs to whoever named it earlier. */
export function standings(bids: readonly Bid[]): (Bid & { first: number; count: number })[] {
  const own = new Map<string, Bid & { first: number; count: number }>()
  for (const one of [...bids].sort((a, b) => a.at.localeCompare(b.at))) { const before = own.get(one.inviteId); own.set(one.inviteId, { ...one, first: before?.first ?? one.total, count: (before?.count ?? 0) + 1 }) }
  return [...own.values()].sort((a, b) => a.total - b.total || a.at.localeCompare(b.at))
}
export type BidProblem = "PRICE" | "ALL_LINES" | "TOO_HIGH"
/** The first word of a supplier: a price for every line, whatever it comes to. */
export function readLines(body: unknown, items: readonly { id: string; quantity: number }[]): BidItem[] | BidProblem {
  const list = Array.isArray(body) ? body as { requestItemId?: unknown; unitPrice?: unknown }[] : []
  const out: BidItem[] = []
  for (const item of items) {
    const price = typedMoney(list.find((one) => one?.requestItemId === item.id)?.unitPrice)
    if (price === undefined) return "ALL_LINES"
    if (price === null) return "PRICE"
    out.push({ requestItemId: item.id, quantity: item.quantity, unitPrice: price })
  }
  return totalOf(out) > 0 ? out : "PRICE"
}
/** «1 250,50» as a person types it; `null` — not a price, `undefined` — nothing. */
export function typedMoney(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === "") return undefined
  const text = String(value).replace(/[\s\u00a0₼]/g, "").replace(",", ".")
  if (!/^\d{1,10}(\.\d{1,4})?$/.test(text)) return null
  return Number(text) > 0 ? Number(text) : null
}

export interface AuctionForSupplier {
  number: string; title: string; stage: AuctionStage; startAt: string; endsAt: string; now: string; currency: string; extendMinutes: number
  /** The lowest total of all; whose it is, nobody is told. */
  best: number | null; next: number | null
  own: { total: number; leads: boolean; bids: number } | null
  result: "won" | "lost" | null
}
export interface AuctionRow { id: string; number: string; title: string; stage: AuctionStage; startAt: string; endsAt: string; asked: number; bidders: number; best: number | null; currency: string; request: { id: string; number: string } }
export interface AuctionCard extends AuctionRow {
  now: string; inquiryId: string; stepPct: number; extendMinutes: number; extended: number; saved: number | null; createdBy: string | null; closedBy: string | null; closedAt: string | null; reason: string | null; order: { id: string; number: string } | null; contract: ContractStanding | null
  items: { name: string; quantity: number; unit: string | null }[]
  suppliers: { inviteId: string; supplierId: string; name: string; email: string | null; phone: string | null; opened: boolean; declined: boolean; link: string | null; total: number | null; first: number | null; bids: number; place: number | null; won: boolean; block: SupplierBlock | null }[]
  history: { at: string; total: number; name: string }[]
}
/** What waits for a person, what runs by itself, what is over. */
export const auctionShelf = (row: Pick<AuctionRow, "stage">): "me" | "runs" | "over" => (row.stage === "ended" || row.stage === "empty" ? "me" : row.stage === "before" || row.stage === "running" ? "runs" : "over")
