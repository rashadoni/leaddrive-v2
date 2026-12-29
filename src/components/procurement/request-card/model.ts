import type { AuctionRow } from "@/lib/procurement/auction/rules"
import type { AgreedOffer } from "@/lib/procurement/supplier-card/store"
import type { TenderRow } from "@/lib/procurement/tender/store"

/**
 * How a purchase request stands and what to do with it now. The words and the buttons of the card follow from here
 * (`request-hero.tsx`); a new state or a new button belongs in this file.
 */
export interface RequestItem { id: string; name: string; quantity: string; unit: string | null; note: string | null }
export interface QuoteItem { requestItemId: string; quantity: string; unitPrice: string | null; leadTimeDays: number | null; note?: string | null }
export interface RequestQuote {
  id: string; status: string; currency: string; leadTimeDays: number | null; validUntil: string | null; terms: string | null; note?: string | null
  supplier: { id: string; name: string }; items: QuoteItem[]
}
export interface RequestOrder {
  id: string; number: string; status: string; quoteId?: string | null; totalAmount: string | null; currency: string
  expectedDeliveryAt: string | null; overdueAt: string | null; supplier: { id: string; name: string }
}
export interface RequestDetail {
  id: string; number: string; title: string; status: string; neededBy: string | null; note: string | null
  createdAt: string; submittedAt: string | null; dealChangedAt: string | null
  requestedBy: string | null; assignedTo: string | null
  deal: { id: string; name: string } | null
  department?: { id: string; name: string } | null; category?: string | null
  items: RequestItem[]; quotes: RequestQuote[]; orders: RequestOrder[]
  /** The newest tender of the request; while it stands, the request is bought from only through it. */
  tender?: TenderRow | null
  /** The newest auction of the request; it holds the request the same way. */
  auction?: AuctionRow | null
  /** From which sum the company wants a tender. */
  tenderFrom?: number | null
  /** Suppliers whose agreed prices cover every line. */
  agreed?: AgreedOffer[]
  /** The company's own currency. */
  currency?: string
}
export const runningTender = (request: Pick<RequestDetail, "tender">): TenderRow | null => (request.tender && !["cancelled", "empty"].includes(request.tender.stage) ? request.tender : null)
/** The best offer is as large as the company buys only by tender. Another currency is left to the server, which knows its rate when the order is sent. */
export const wantsTender = (request: Pick<RequestDetail, "tenderFrom" | "currency" | "quotes" | "orders" | "tender">): boolean => Boolean(request.tenderFrom) && !runningTender(request) && request.orders.every((order) => order.status === "cancelled") && request.quotes.some((quote) => quote.status !== "rejected" && quote.currency === request.currency && quoteTotal(quote) >= request.tenderFrom!)

export const runningAuction = (request: Pick<RequestDetail, "auction">): AuctionRow | null => (request.auction && ["before", "running", "ended"].includes(request.auction.stage) ? request.auction : null)

export type RequestGroup = "auction" | "draft" | "changed" | "submitted" | "tender" | "quotes" | "asked" | "choose" | "ordered" | "late" | "received" | "closed" | "cancelled"
export type RequestAct = "openAuction" | "openTender" | "send" | "take" | "seen" | "ask" | "watch" | "quote" | "order" | "compare" | "openOrder" | "close"

export const isOpen = (status: string) => ["submitted", "in_progress", "ordered"].includes(status)
export const isLate = (order: RequestOrder) => Boolean(order.overdueAt) && order.status !== "received" && order.status !== "cancelled"
export const liveOrders = (request: Pick<RequestDetail, "orders">) => request.orders.filter((order) => order.status !== "cancelled")

/** Whole days from the reader's day to a calendar day kept at midnight UTC; negative — it has passed. */
export const daysTo = (value: string | null, today: string): number | null =>
  value ? Math.round((Date.parse(`${value.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null

export const isExpired = (quote: RequestQuote, today: string) => (daysTo(quote.validUntil, today) ?? 0) < 0
/** Can still be ordered from: neither rejected nor past its last day. */
export const isLive = (quote: RequestQuote, today: string) => quote.status !== "rejected" && !isExpired(quote, today)

/** How many lines of the request the quote covers in full: a missing line, or fewer pieces, makes a quote look cheap. */
export const coveredLines = (quote: RequestQuote, items: readonly RequestItem[]) =>
  items.filter((item) => quote.items.some((line) => line.requestItemId === item.id && Number(line.quantity) >= Number(item.quantity))).length
export const quoteTotal = (quote: RequestQuote) => quote.items.reduce((sum, line) => sum + (line.unitPrice === null ? 0 : Number(line.unitPrice) * Number(line.quantity)), 0)

/** «quote:line» of every lowest price. Prices are compared only inside one currency, and only where there are two to compare. */
export function bestPrices(quotes: readonly RequestQuote[], today: string): Set<string> {
  const byLine = new Map<string, { key: string; price: number }[]>()
  for (const quote of quotes) {
    if (!isLive(quote, today)) continue
    for (const line of quote.items) {
      if (line.unitPrice === null) continue
      const at = `${line.requestItemId}:${quote.currency}`
      byLine.set(at, [...(byLine.get(at) ?? []), { key: `${quote.id}:${line.requestItemId}`, price: Number(line.unitPrice) }])
    }
  }
  const best = new Set<string>()
  for (const prices of byLine.values()) {
    if (prices.length < 2) continue
    const low = Math.min(...prices.map((one) => one.price))
    for (const one of prices) if (one.price === low) best.add(one.key)
  }
  return best
}

/** The quote to order from, when the numbers alone say which: covers every line, one currency among such, the lowest sum. */
export function bestQuote(request: Pick<RequestDetail, "quotes" | "items">, today: string): RequestQuote | null {
  const whole = request.quotes.filter((quote) => isLive(quote, today) && coveredLines(quote, request.items) === request.items.length && quote.items.every((line) => line.unitPrice !== null))
  if (whole.length === 0 || new Set(whole.map((quote) => quote.currency)).size > 1) return null
  const sorted = [...whole].sort((a, b) => quoteTotal(a) - quoteTotal(b))
  return sorted.length > 1 && quoteTotal(sorted[0]) === quoteTotal(sorted[1]) ? null : sorted[0]
}

/** `asking` — suppliers have been asked for prices and may still answer. */
export function requestGroup(request: RequestDetail, today: string, asking = false): RequestGroup {
  if (request.status === "draft" || request.status === "closed" || request.status === "cancelled") return request.status
  if (request.dealChangedAt) return "changed"
  const orders = liveOrders(request)
  if (orders.length > 0) return orders.some(isLate) ? "late" : orders.every((order) => order.status === "received") ? "received" : "ordered"
  if (runningTender(request)) return "tender"
  if (runningAuction(request)) return "auction"
  if (request.status === "submitted") return "submitted"
  return request.quotes.some((quote) => isLive(quote, today)) ? "choose" : asking ? "asked" : "quotes"
}

/** The order the band opens: the late one, then the one still on its way. */
export const orderToOpen = (request: Pick<RequestDetail, "orders">): RequestOrder | null => {
  const orders = liveOrders(request)
  return orders.find(isLate) ?? orders.find((order) => order.status !== "received") ?? orders[0] ?? null
}

/** The buttons of the band, the one to press now first. Only what this person may do. */
export function bandActs(group: RequestGroup, may: { request: boolean; purchase: boolean; readOrders: boolean; best: boolean }): RequestAct[] {
  const buy = (...acts: RequestAct[]) => (may.purchase ? acts : [])
  const open: RequestAct[] = may.readOrders ? ["openOrder"] : []
  switch (group) {
    case "draft": return may.request ? ["send"] : []
    case "changed": return buy("seen")
    case "tender": return open.length ? ["openTender"] : []
    case "auction": return open.length ? ["openAuction"] : []
    case "submitted": return buy("take", "ask")
    case "quotes": return buy("ask", "quote")
    case "asked": return buy("watch", "quote")
    case "choose": return buy(may.best ? "order" : "compare", "quote")
    case "ordered": case "late": return open
    case "received": return [...buy("close"), ...open]
    default: return []
  }
}

/** What to say about a refusal of the server, instead of its English: a key of `procurement.requestCard.refused`. */
export const refusalKey = (status: number, code?: string | null): "right" | "moved" | "other" =>
  status === 403 ? "right" : code && ["STALE", "BAD_TRANSITION", "REQUEST_NOT_OPEN", "NOT_DRAFT", "IN_PURCHASING"].includes(code) ? "moved" : "other"
