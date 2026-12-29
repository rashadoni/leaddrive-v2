/**
 * What the company knows of a supplier (docs/module-plans/procurement-merge.md, stage 5): how each paper stands, whether anything
 * speaks against working with them, how they did so far, and whether their agreed prices cover a purchase. Pure: the card, the
 * list, the supplier's page and the routes read it here.
 */
export const PAPER_KINDS = ["registration", "tax", "licence", "certificate", "bank", "contract", "other"] as const
export type PaperKind = (typeof PAPER_KINDS)[number]
/** What is asked of everybody, unless the person changes it. */
export const USUAL_PAPERS: readonly PaperKind[] = ["registration", "tax", "bank"]
export const EXPIRING_DAYS = 30
export const MAX_PAPER_FILES = 20

export type Decision = "approved" | "closed"
/** `wanted` — asked for and not sent; `fresh` — sent and not looked at. */
export type PaperState = "wanted" | "fresh" | "refused" | "ok" | "expiring" | "expired"
export interface PaperFacts { sentAt: string | null; acceptedAt: string | null; refusedReason: string | null; validUntil: string | null }
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
export function paperState(paper: PaperFacts, today: string): PaperState {
  if (!paper.sentAt) return "wanted"
  if (paper.refusedReason) return "refused"
  if (paper.validUntil && paper.validUntil < today) return "expired"
  if (!paper.acceptedAt) return "fresh"
  return paper.validUntil && paper.validUntil <= shift(today, EXPIRING_DAYS) ? "expiring" : "ok"
}
/** The supplier has something to send: never sent, sent back, run out, or asked for once more. */
export const isAsked = (paper: PaperFacts & { wantedAt: string | null }, today: string): boolean =>
  !paper.sentAt || Boolean(paper.refusedReason) || paperState(paper, today) === "expired" || Boolean(paper.wantedAt && paper.wantedAt > paper.sentAt)

/** What speaks against a «yes»: with any of it the person says why they agree all the same. */
export type Doubt = "tax" | "noCheck" | "papers"
export function doubtsOf(of: { taxBad: boolean; checked: boolean; papers: readonly PaperState[] }): Doubt[] {
  return [...(of.taxBad ? ["tax" as const] : []), ...(of.checked ? [] : ["noCheck" as const]), ...(of.papers.some((one) => one !== "ok" && one !== "expiring") ? ["papers" as const] : [])]
}

/** A closed supplier gets no order from anybody; one nobody has approved — only where the company asks for it. */
export type SupplierBlock = "SUPPLIER_CLOSED" | "SUPPLIER_NOT_APPROVED"
export const blockOf = (decision: string | null | undefined, onlyApproved: boolean): SupplierBlock | null =>
  decision === "closed" ? "SUPPLIER_CLOSED" : onlyApproved && decision !== "approved" ? "SUPPLIER_NOT_APPROVED" : null
export const onlyApprovedOf = (settings: unknown): boolean => (settings as { procurement?: { onlyApprovedSuppliers?: unknown } } | null)?.procurement?.onlyApprovedSuppliers === true

/** An order as the rating reads it, days by the company's clock. */
export interface PastOrder { expected: string | null; received: string | null; closed: boolean; mark: number | null }
export interface PastPrice { supplierId: string; currency: string; itemId: string; price: number }
export interface Rating {
  /** Orders that had a day and either came or are late by now. */
  onTime: { good: number; of: number } | null
  /** By how many per cent their prices stand above the best one offered beside them; `of` — lines compared. */
  price: { above: number; of: number } | null
  quality: { good: number; of: number } | null
  /** One to five, only from three facts on. */
  stars: number | null
}
export function ratingOf(supplierId: string, orders: readonly PastOrder[], prices: readonly PastPrice[], today: string): Rating {
  const timed = orders.filter((one) => one.expected && (one.received || (!one.closed && one.expected < today)))
  const good = timed.filter((one) => one.received && one.received <= one.expected!).length
  const lines = new Map<string, PastPrice[]>()
  for (const one of prices) if (one.price > 0) { const key = `${one.itemId}|${one.currency}`; lines.set(key, [...(lines.get(key) ?? []), one]) }
  const over: number[] = []
  for (const line of lines.values()) {
    const own = line.filter((one) => one.supplierId === supplierId), others = line.filter((one) => one.supplierId !== supplierId)
    if (own.length && others.length) over.push(Math.min(...own.map((one) => one.price)) / Math.min(...line.map((one) => one.price)) - 1)
  }
  const marks = orders.flatMap((one) => (one.mark === null ? [] : [one.mark]))
  const mean = (list: readonly number[]) => list.reduce((sum, one) => sum + one, 0) / list.length
  const parts = [...(timed.length ? [good / timed.length] : []), ...(over.length ? [Math.max(0, 1 - mean(over) * 2)] : []), ...(marks.length ? [(mean(marks) - 1) / 2] : [])]
  return {
    onTime: timed.length ? { good, of: timed.length } : null,
    price: over.length ? { above: Math.round(mean(over) * 100), of: over.length } : null,
    quality: marks.length ? { good: marks.filter((one) => one === 3).length, of: marks.length } : null,
    stars: timed.length + marks.length >= 3 ? Math.round((1 + mean(parts) * 4) * 10) / 10 : null,
  }
}

export interface StandingPrice { id: string; supplierId: string; name: string; unit: string | null; productId: string | null; price: number; currency: string; validUntil: string }
export interface WantedLine { id: string; name: string; unit: string | null; productId: string | null; quantity: number }
/** «KAĞIZ» and «kağız», «LIFT» and «lift» are one thing: the two letters i are not told apart. */
const fold = (text: string | null) => (text ?? "").trim().toLocaleLowerCase("az").replace(/ı/g, "i")
export const same = (a: string | null, b: string | null) => fold(a) === fold(b)
export const priceFor = (line: WantedLine, prices: readonly StandingPrice[]): StandingPrice | null =>
  prices.find((one) => one.productId && one.productId === line.productId && same(one.unit, line.unit)) ?? prices.find((one) => same(one.name, line.name) && (one.unit === null || line.unit === null || same(one.unit, line.unit))) ?? null
/** The suppliers whose prices of one currency cover every line; the cheapest of a currency first. */
export function coveredBy(lines: readonly WantedLine[], prices: readonly StandingPrice[], today: string): { supplierId: string; currency: string; total: number }[] {
  if (!lines.length) return []
  const bySupplier = new Map<string, StandingPrice[]>()
  for (const one of prices) if (one.validUntil >= today) bySupplier.set(one.supplierId, [...(bySupplier.get(one.supplierId) ?? []), one])
  return [...bySupplier].flatMap(([supplierId, own]) => {
    const found = lines.map((line) => priceFor(line, own))
    if (found.some((one) => one === null) || new Set(found.map((one) => one!.currency)).size > 1) return []
    return [{ supplierId, currency: found[0]!.currency, total: Math.round(lines.reduce((sum, line, index) => sum + line.quantity * found[index]!.price, 0) * 100) / 100 }]
  }).sort((a, b) => a.currency.localeCompare(b.currency) || a.total - b.total)
}

export type SupplierGroup = "closed" | "papers" | "decide" | "approved" | "new"
/** What the card is about now: papers to look at come first, then a decision nobody has made. */
export function supplierGroup(of: { decision: Decision | null; checked: boolean; papers: readonly PaperState[] }): SupplierGroup {
  if (of.decision === "closed") return "closed"
  if (of.papers.includes("fresh")) return "papers"
  if (of.decision === "approved") return "approved"
  return of.checked || of.papers.some((one) => one === "ok") ? "decide" : "new"
}

/** `/supplier/papers/<token>`: what the supplier reads. */
export interface PapersView {
  buyer: { name: string; phone: string | null; email: string | null; person: string | null }
  supplier: string; lang: "az" | "ru" | "en"; today: string
  papers: { id: string; kind: PaperKind; name: string; asked: boolean; state: PaperState; validUntil: string | null; refusedReason: string | null; file: { id: string; name: string } | null }[]
}
