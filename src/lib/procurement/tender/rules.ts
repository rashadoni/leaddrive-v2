/**
 * A sealed tender (docs/module-plans/procurement-merge.md, stage 4). Pure: the card, the supplier's page, the protocol and the
 * routes count and decide by these functions. Price and time are counted by the program, the rest is judged by people in stars.
 */
import type { Offer } from "@/lib/procurement/inquiry/rules"
import type { AskedQuestion } from "@/lib/procurement/questions"

export const TENDER_STAGES = ["collecting", "waiting", "empty", "opened", "decided", "done", "cancelled"] as const
export type TenderStage = (typeof TENDER_STAGES)[number]
export interface TenderLot { id: string; name: string; itemIds: string[] }
export type CriterionKind = "price" | "lead" | "people"
export interface TenderCriterion { id: string; kind: CriterionKind; name: string; weight: number }
export const tenderNumber = (seq: number) => `TN-${String(seq).padStart(4, "0")}`

/** The stage as it is this minute: the job may be a minute behind the clock. */
export const stageNow = (tender: { stage: string }, dueAt: Date | string, now: Date): TenderStage =>
  tender.stage === "collecting" && new Date(dueAt).getTime() <= now.getTime() ? "waiting" : (tender.stage as TenderStage)
/** What the company may see of an answer: before the opening — only that there is one. */
export const isUnsealed = (stage: string) => ["opened", "decided", "done"].includes(stage)

export type TenderProblem = "NO_LOT" | "LOT_ITEMS" | "CRITERIA" | "WEIGHTS"
/** Every line of the request stands in one lot; there is a price among the criteria and their weights make a hundred. */
export function tenderProblem(lots: readonly TenderLot[], criteria: readonly TenderCriterion[], itemIds: readonly string[]): TenderProblem | null {
  if (!lots.length || lots.some((lot) => !lot.name.trim() || !lot.itemIds.length)) return "NO_LOT"
  const placed = lots.flatMap((lot) => lot.itemIds)
  if (placed.length !== itemIds.length || new Set(placed).size !== placed.length || placed.some((id) => !itemIds.includes(id))) return "LOT_ITEMS"
  if (!criteria.length || criteria.filter((one) => one.kind === "price").length !== 1 || criteria.filter((one) => one.kind === "lead").length > 1 || criteria.some((one) => !one.name.trim() || !Number.isInteger(one.weight) || one.weight < 1) || new Set(criteria.map((one) => one.id)).size !== criteria.length) return "CRITERIA"
  return criteria.reduce((sum, one) => sum + one.weight, 0) === 100 ? null : "WEIGHTS"
}

export interface TenderBid { id: string; supplier: string; offer: Offer; /** One unit of its currency in the tender's; null — not known. */ rate: number | null; out: boolean }
export interface StarsGiven { bidId: string; criterionId: string; stars: number }
export type WhyNot = "out" | "part" | "rate"
export interface LotRow {
  bidId: string; supplier: string
  /** The sum of the lot in the tender's currency and in its own. */
  sum: number | null; ownSum: number; currency: string; leadTimeDays: number | null
  /** Points of each criterion, null — nobody has judged it yet; the whole — null until every criterion has points. */
  points: Record<string, number | null>; total: number | null
  /** Why it is not compared: disqualified, not every line of the lot, no rate. */
  whyNot: WhyNot | null; best: boolean
}
const round = (value: number) => Math.round(value * 100) / 100

export function rankLot(lot: TenderLot, needed: ReadonlyMap<string, number>, criteria: readonly TenderCriterion[], bids: readonly TenderBid[], stars: readonly StarsGiven[]): LotRow[] {
  const rows = bids.flatMap((bid) => {
    const lines = lot.itemIds.map((id) => bid.offer.items.find((line) => line.requestItemId === id))
    if (lines.every((line) => !line)) return []
    const whole = lines.every((line, index) => line && line.quantity >= (needed.get(lot.itemIds[index]) ?? 0))
    // Priced for what is asked: more pieces than asked do not make a bid dearer.
    const ownSum = round(lines.reduce((sum, line, index) => sum + (line ? line.unitPrice * Math.min(line.quantity, needed.get(lot.itemIds[index]) ?? line.quantity) : 0), 0))
    const whyNot: WhyNot | null = bid.out ? "out" : !whole ? "part" : bid.rate === null ? "rate" : null
    return [{ bid, ownSum, whyNot, sum: bid.rate === null ? null : round(ownSum * bid.rate) }]
  })
  const compared = rows.filter((row) => !row.whyNot)
  const low = Math.min(...compared.map((row) => row.sum!)), quick = Math.min(...compared.flatMap((row) => row.bid.offer.leadTimeDays ?? []))
  const counted = rows.map(({ bid, ownSum, whyNot, sum }): LotRow => {
    const points = Object.fromEntries(criteria.map((one): [string, number | null] => {
      if (whyNot) return [one.id, null]
      if (one.kind === "price") return [one.id, round(one.weight * (sum! > 0 ? low / sum! : 1))]
      // Who named no days gets none of these points: they promised nothing.
      if (one.kind === "lead") { const days = bid.offer.leadTimeDays; return [one.id, days === null ? 0 : round(one.weight * ((quick + 1) / (days + 1)))] }
      const given = stars.filter((star) => star.bidId === bid.id && star.criterionId === one.id)
      return [one.id, given.length ? round(one.weight * (given.reduce((all, star) => all + star.stars, 0) / given.length / 5)) : null]
    }))
    const all = Object.values(points)
    return { bidId: bid.id, supplier: bid.supplier, sum, ownSum, currency: bid.offer.currency, leadTimeDays: bid.offer.leadTimeDays, points, total: whyNot || all.some((one) => one === null) ? null : round(all.reduce<number>((total, one) => total + one!, 0)), whyNot, best: false }
  })
  const full = counted.filter((row) => !row.whyNot), top = full.length && full.every((row) => row.total !== null) ? Math.max(...full.map((row) => row.total!)) : null
  return counted.map((row) => ({ ...row, best: top !== null && !row.whyNot && row.total === top }))
    .sort((a, b) => Number(Boolean(a.whyNot)) - Number(Boolean(b.whyNot)) || (b.total ?? -1) - (a.total ?? -1) || (a.sum ?? Infinity) - (b.sum ?? Infinity))
}

export interface AwardAsked { lotId: string; bidId: string | null; reason: string | null }
export type AwardProblem = "LOTS" | "NOT_COMPARED" | "NOT_JUDGED" | "REASON_NEEDED"
/** Every lot gets an answer. Not the best — a reason; nobody — a reason; not judged to the end — not yet. */
export function awardProblem(lots: readonly TenderLot[], rows: ReadonlyMap<string, readonly LotRow[]>, awards: readonly AwardAsked[]): { code: AwardProblem; lotId?: string } | null {
  if (awards.length !== lots.length || new Set(awards.map((one) => one.lotId)).size !== lots.length || awards.some((one) => !lots.some((lot) => lot.id === one.lotId))) return { code: "LOTS" }
  for (const award of awards) {
    const own = rows.get(award.lotId) ?? [], reason = Boolean(award.reason?.trim())
    if (award.bidId === null) { if (!reason) return { code: "REASON_NEEDED", lotId: award.lotId }; continue }
    const row = own.find((one) => one.bidId === award.bidId)
    if (!row || row.whyNot) return { code: "NOT_COMPARED", lotId: award.lotId }
    if (own.some((one) => !one.whyNot && one.total === null)) return { code: "NOT_JUDGED", lotId: award.lotId }
    if (!row.best && !reason) return { code: "REASON_NEEDED", lotId: award.lotId }
  }
  return null
}

/** What the supplier's page knows of the tender: never who else is there, nor how many. */
export interface TenderForSupplier {
  number: string; title: string; stage: TenderStage
  lots: { name: string; itemIds: string[] }[]
  criteria: { name: string; weight: number; kind: CriterionKind }[]
  /** What every supplier answers in the envelope besides the price. */
  asked: AskedQuestion[]
  questions: { id: string; question: string | null; answer: string | null; at: string; own: boolean }[]
  /** That an answer lies here, with the fingerprint of the letter; the prices are not shown to whoever holds the link. */
  sealed: { at: string; seal: string; times: number } | null
  result: "won" | "lost" | null; wonLots: string[]
}
