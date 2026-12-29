/**
 * «Таможня и доставка в цене товара» (ERP card 047k, rules D-14.1–D-14.8): what was paid at the border and what was paid to a
 * carrier make the goods of an invoice dearer. Pure: the form counts with the same functions the books are written by.
 *
 * As in the program (note 40): two documents made from an invoice — «Yük gömrük bəyannaməsi (idxal)» and «Əlavə xərclərin mədaxili». Each sum is divided between the goods by
 * their sums or by their quantity and lies on the same batch without a quantity. The VAT of the border is no cost: it comes off the VAT of the month at once.
 */
import { z } from "zod"
import type { VatHistory } from "@/lib/erp/accounting-settings"
import { MAX_AMOUNT, readNumber, SCALE, fromUnits, toUnits, VAT_RATES, type VatRate } from "@/lib/erp/document-math"
import { DOCUMENT_DATE, type DocumentState } from "@/lib/erp/documents"
import { vatInside } from "@/lib/erp/payments"

/** «Sair qısamüddətli kreditor borcları»: what is owed to the customs, and what lies there ahead (rule D-14.2). */
export const CUSTOMS_ACCOUNT = "538.01"
/** «Gömrük orqanlarına idxal malları üzrə ödənilən ƏDV» (rule D-14.3). */
export const IMPORT_VAT_ACCOUNT = "241.05"
/** Who takes the payments at the border, and the contract with it, as the program puts them until a person names his own. */
export const CUSTOMS_NAME = "Dövlət Gömrük Komitəsi"
export const CUSTOMS_CONTRACT = "Depozit"

export const LANDED_WAYS = ["customs", "carriage"] as const
export type LandedWay = (typeof LANDED_WAYS)[number]
export const isLandedWay = (word: unknown): word is LandedWay => typeof word === "string" && (LANDED_WAYS as readonly string[]).includes(word)
/** The payments of a declaration that make the goods dearer, in the order of its own sections. */
export const CUSTOMS_PARTS = ["duty", "fee", "transport", "excise", "other"] as const
export type CustomsPart = (typeof CUSTOMS_PARTS)[number]
export const LANDED_PARTS = [...CUSTOMS_PARTS, "vat", "service"] as const
export type LandedPart = (typeof LANDED_PARTS)[number]
/** «Məbləğ üzrə» or «Miqdar üzrə» (rule D-14.4). */
export const SPREADS = ["sum", "quantity"] as const
export type Spread = (typeof SPREADS)[number]
export const partFits = (way: LandedWay, part: LandedPart): boolean => (way === "carriage") === (part === "service")

// What a person writes

const id = z.string().trim().min(1).max(64)
const sum = z.string().trim().max(40)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
export const landedLineSchema = z.object({
  part: z.enum(LANDED_PARTS), name: z.string().trim().max(200).default(""), percent: sum.nullable().default(null), amount: sum, vatRate: z.enum(VAT_RATES).default("none"), spread: z.enum(SPREADS).default("sum"),
}).strict()
export const landedSchema = z.object({
  way: z.enum(LANDED_WAYS), /** The invoice whose goods become dearer. */ sourceId: id, date: z.string().regex(DOCUMENT_DATE).optional(),
  /** The number of the declaration, or of the carrier's paper, and its day. */
  paperNumber: z.string().trim().max(40).default(""), paperDate: day.nullable().default(null), comment: z.string().trim().max(1000).default(""),
  /** The carrier; of a declaration left out — the customs the books know. */
  counterpartyId: id.nullable().default(null), contractId: id.nullable().default(null),
  lines: z.array(landedLineSchema).max(40).default([]),
  updatedAt: z.string().datetime().optional(), post: z.boolean().optional(), key: z.string().trim().min(8).max(80).optional(),
}).strict()
export type LandedInput = z.output<typeof landedSchema>
export type LandedDraft = z.input<typeof landedSchema>

// The sums

const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: bigint) => fromUnits(value, SCALE.money)
const pieces = (text: string) => toUnits(text, SCALE.quantity)
/** Rounded to the nearest, below zero as above it. */
const half = (value: bigint, by: bigint): bigint => (value < 0n ? -half(-value, by) : (2n * value + by) / (2n * by))
/** A sum as a person types it, above zero; null — there is none yet, or it is no sum. */
export function typedSum(text: string): string | null {
  const read = text.trim() ? readNumber(text) : null
  return read === null || read.startsWith("-") || units(read) <= 0n || units(read) > units(MAX_AMOUNT) ? null : money(units(read))
}
const PERCENT = 4
/** «15» or «7,5»: null — no percent. */
export function typedPercent(text: string | null | undefined): string | null {
  const read = text?.trim() ? readNumber(text) : null
  return read === null || read.startsWith("-") || toUnits(read, PERCENT) > 1000n * 10n ** BigInt(PERCENT) ? null : fromUnits(toUnits(read, PERCENT), PERCENT)
}

/** The goods of an invoice, one row for each: how many came, what they cost without VAT, what earlier papers have put on them, how many of the batch have left. */
export interface SourceGoods { itemId: string; name: string; unit: string; quantity: string; amount: string; added: string; gone: string }
export interface LandedLine { part: LandedPart; name: string; percent: string | null; amount: string; vatRate: VatRate; spread: Spread }

/**
 * A sum divided between the goods to the kopeck: by what they cost, or by how many there are; what rounding leaves goes to the largest of them (rule D-14.4). Nothing to divide by —
 * nothing is divided.
 */
export function divided(total: string, goods: readonly { quantity: string; amount: string }[], by: Spread): string[] | null {
  const weights = goods.map((one) => (by === "sum" ? units(one.amount) : pieces(one.quantity)))
  const all = weights.reduce((sum, one) => sum + one, 0n), whole = units(total)
  if (all <= 0n) return null
  const parts = weights.map((one) => half(whole * one, all))
  const largest = weights.reduce((best, one, index) => (one > weights[best] ? index : best), 0)
  parts[largest] += whole - parts.reduce((sum, one) => sum + one, 0n)
  return parts.map(money)
}

/** What a line puts on the goods: a service is taken without its VAT, the VAT of the border puts nothing. `whole` — of a company that pays no VAT: everything it paid is the cost (rule A-13). */
export const netOf = (line: Pick<LandedLine, "part" | "amount" | "vatRate">, whole = false): string => (whole ? line.amount : line.part === "vat" ? "0.00" : line.part === "service" ? money(units(line.amount) - units(vatInside(line.amount, line.vatRate))) : line.amount)

export interface LandedSums { /** What the goods become dearer by. */ cost: string; /** Of a carrier: inside his sum, waits to be paid; of the border: off the month at once. */ vat: string; /** What is owed for it. */ total: string }
export function landedSums(lines: readonly Pick<LandedLine, "part" | "amount" | "vatRate">[], whole = false): LandedSums {
  let cost = 0n, total = 0n
  for (const line of lines) { cost += units(netOf(line, whole)); total += units(line.amount) }
  return { cost: money(cost), vat: money(total - cost), total: money(total) }
}

/** One of the goods with everything on it: for a unit — before this paper, and after it. */
export interface DearerGoods extends SourceGoods { extra: string; before: string; after: string; unitBefore: string; unitAfter: string }
const PRICE = 2
const perUnit = (sum: bigint, quantity: bigint) => (quantity <= 0n ? "0.00" : fromUnits(half(sum * 10n ** BigInt(SCALE.quantity), quantity), PRICE))
/** The goods after the lines; null — a line cannot be divided: the invoice has no prices yet. */
export function dearer(goods: readonly SourceGoods[], lines: readonly Pick<LandedLine, "part" | "amount" | "vatRate" | "spread">[], whole = false): DearerGoods[] | null {
  const extra = goods.map(() => 0n)
  for (const line of lines) {
    const net = netOf(line, whole)
    if (units(net) === 0n) continue
    const parts = divided(net, goods, line.spread)
    if (!parts) return null
    parts.forEach((part, index) => { extra[index] += units(part) })
  }
  return goods.map((one, index) => {
    const before = units(one.amount) + units(one.added), after = before + extra[index], quantity = pieces(one.quantity)
    return { ...one, extra: money(extra[index]), before: money(before), after: money(after), unitBefore: perUnit(before, quantity), unitAfter: perUnit(after, quantity) }
  })
}

/**
 * What the customs would ask, said beside the field until the paper is at hand (rule D-14.5): the duty is a percent of the goods in manats with the other payments of the border, the VAT —
 * 18 % of all that with the duty. The paper is what is written: the sums stay a person's.
 */
export function customsHint(goodsTotal: string, lines: readonly Pick<LandedLine, "part" | "amount" | "percent">[]): { duty: string | null; vat: string } {
  const sumOf = (parts: readonly LandedPart[]) => lines.filter((line) => parts.includes(line.part)).reduce((sum, line) => sum + units(line.amount), 0n)
  const base = units(goodsTotal) + sumOf(["fee", "transport", "excise", "other"])
  const percent = typedPercent(lines.find((line) => line.part === "duty")?.percent)
  const duty = percent === null ? null : half(base * toUnits(percent, PERCENT), 100n * 10n ** BigInt(PERCENT))
  const paid = sumOf(["duty"])
  return { duty: duty === null ? null : money(duty), vat: money(half((base + (paid > 0n ? paid : duty ?? 0n)) * 18n, 100n)) }
}

export type LandedField = "sourceId" | "counterpartyId" | "contractId" | "lines" | "amount" | "name"
export interface LandedProblem { field: LandedField; problem: "required" | "sum" | "prices"; line?: number }
/** What the books do not take a paper without; a draft may be kept with any of it but the invoice. */
export function landedProblems(input: { way: LandedWay; counterpartyId?: string | null; contractId?: string | null; lines: readonly { part: LandedPart; amount: string; vatRate: VatRate; spread: Spread }[] }, goods: readonly SourceGoods[]): LandedProblem[] {
  const found: LandedProblem[] = []
  if (input.way === "carriage" && !input.counterpartyId) found.push({ field: "counterpartyId", problem: "required" })
  if (!input.lines.length) found.push({ field: "lines", problem: "required" })
  input.lines.forEach((line, index) => { if (!typedSum(line.amount)) found.push({ field: "amount", problem: "sum", line: index + 1 }) })
  if (!found.length && !dearer(goods, input.lines.map((line) => ({ ...line, amount: typedSum(line.amount) ?? "0" })))) found.push({ field: "sourceId", problem: "prices" })
  return found
}

/**
 * The share of what has left (rule D-14.6): a paper came after a part of the goods was sold, so what is left of the batch carries more than its own. At the end of the month every part that left
 * takes the sum of the papers by its quantity — less what it has carried away already —, and a batch that is gone leaves nothing behind.
 * `parts` — each with whether it left before the paper; `left` — how much of the batch there was at the moment of the paper; `rest` — what lies on the batch now.
 */
export interface GoneShare { quantity: string; /** By paper: it left before that one was written. */ before: readonly boolean[] }
export function lateShares(batch: { quantity: string; papers: readonly { amount: string; left: string }[]; left: string; rest: string }, parts: readonly GoneShare[]): string[] {
  const whole = pieces(batch.quantity)
  if (whole <= 0n) return parts.map(() => "0.00")
  const late = parts.map((part) => {
    const quantity = pieces(part.quantity)
    return batch.papers.reduce((sum, paper, index) => {
      const amount = units(paper.amount), left = pieces(paper.left)
      const own = half(amount * quantity, whole), carried = part.before[index] || left <= 0n ? 0n : half(amount * quantity, left)
      return sum + own - carried
    }, 0n)
  })
  // Nothing is left of the batch: neither is a sum without goods.
  if (pieces(batch.left) === 0n && parts.length) {
    const largest = parts.reduce((best, part, index) => (pieces(part.quantity) > pieces(parts[best].quantity) ? index : best), 0)
    late[largest] += units(batch.rest) - late.reduce((sum, one) => sum + one, 0n)
  }
  return late.map(money)
}

// What the screens show

export interface LandedGlance { id: string; way: LandedWay; number: string; date: string; state: DocumentState; counterpartyName: string; paperNumber: string; sourceId: string; sourceNumber: string; sourceName: string; cost: string; total: string }
/** An invoice whose goods may become dearer: from abroad, it waits for its declaration. */
export interface LandedSource {
  id: string; number: string; date: string; incomingNumber: string; legalEntityId: string; legalEntityName: string; counterpartyId: string; counterpartyName: string
  currency: string; currencyAmount: string; rate: string; /** In manats, without VAT. */ amount: string; goods: SourceGoods[]
  /** The papers on it already. */
  papers: LandedGlance[]
  /** When its organization paid no VAT, by month (rule A-13). */
  vat?: VatHistory
}
export interface LandedParty { id: string; name: string }
export interface LandedBorder { legalEntityId: string; legalEntityName: string; contractId: string; counterpartyId: string; counterpartyName: string; owed: string }
export interface LandedHome {
  legalEntityId: string; legalEntities: { id: string; name: string }[]; today: string; mayWrite: boolean
  /** Came from abroad and has no declaration yet. */
  waiting: LandedSource[]
  papers: LandedGlance[]
  /** With the customs, of each organization by itself: above zero — we owe it, below — so much lies there ahead. */
  customs: LandedBorder[]
  /** The goods that became dearer lately: what a unit was bought for, and what it costs with everything. */
  goods: (DearerGoods & { sourceId: string; duties: string; carriage: string })[]
}
export interface LandedCard extends Omit<LandedGlance, "cost" | "total"> {
  legalEntityId: string; legalEntityName: string; counterpartyId: string; contractId: string | null; contractName: string; paperDate: string | null; comment: string
  lines: LandedLine[]; sums: LandedSums; goods: DearerGoods[]; source: Omit<LandedSource, "goods" | "papers"> & { goods?: undefined; papers?: undefined }; authorName: string; updatedAt: string
  /** Of what is owed for it — how much is not paid. */
  open: string
  /** The VAT it names lies in the cost of the goods. */
  vatInCost: boolean
}
/** The form: the invoice it is made from, and whom it is paid to. */
export interface LandedPlace { today: string; mayWrite: boolean; source: LandedSource | null; /** To pick from, when it is not named. */ sources: LandedSource[]; parties: LandedParty[]; customs: LandedParty | null }
