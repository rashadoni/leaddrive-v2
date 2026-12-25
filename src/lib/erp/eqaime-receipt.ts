/**
 * «Поступление» from an incoming e-qaimə (ERP card 024a, rules E-12, E-12a, E-12b): the invoice's lines as the books
 * take them, what each of them is in «Номенклатура», and what of the invoice does not go on a shelf. Read by the screen
 * and the server alike; nothing here asks the database.
 *
 * The portal writes amounts with up to six places; a line is taken to the kopeck here, and what the roundings leave is
 * named by itself, so the goods and what is named beside them are the invoice's total to the kopeck.
 */
import { billRefusalOf } from "@/lib/finance/e-qaime-analysis"
import { fromUnits, lineFigures, readNumber, rescale, SCALE, toUnits, type VatRate } from "@/lib/erp/document-math"
import { fold } from "@/lib/erp/nomenclature"

/** A line of the invoice in the supplier's words. */
export interface SupplierLine {
  /** Its place in the invoice, from one. */
  line: number
  name: string
  unit: string
  quantity: string
  /** Of one unit of the supplier's, without VAT. */
  price: string
  amount: string
  vatRate: VatRate
  /** With VAT. */
  total: string
  /** The portal says it is a service: it is not asked about. */
  service: boolean
}
/** Which item a line is; `itemId` null — not goods; `factor` — how many units of storage one of the supplier's holds. */
export interface LineAnswer { line: number; itemId: string | null; factor: string }
/** What the invoice asks for besides its lines: they are named, not put on a shelf. */
export const EXTRA_KINDS = ["excise", "roadTax", "rest"] as const
export type ExtraKind = (typeof EXTRA_KINDS)[number]
export interface OutsideLine { name: string; /** "line" — the supplier's own words. */ kind: "line" | ExtraKind; total: string }

/** A number of the invoice as a plain decimal: JSON holds numbers and texts, and a tiny one would come as 1e-7. */
const plain = (value: unknown): string => {
  if (typeof value === "number") return Number.isFinite(value) ? value.toFixed(8) : "0"
  return readNumber(String(value ?? "")) ?? "0"
}
const KEPT = 8
const units = (value: unknown) => toUnits(plain(value), KEPT)
const money = (kept: bigint) => fromUnits(rescale(kept, KEPT, SCALE.money), SCALE.money)
const text = (value: unknown) => (typeof value === "string" ? value.normalize("NFC").trim().replace(/\s+/g, " ") : "")

type RawLine = Record<string, unknown>
const rawLines = (items: unknown): RawLine[] => (Array.isArray(items) ? items.filter((one): one is RawLine => Boolean(one) && typeof one === "object") : [])
/** The rate of most of the line's base: the portal keeps a base for each rate. */
function rateOf(line: RawLine): VatRate {
  const bases: [VatRate, bigint][] = [["18", units(line.vat18)], ["0", units(line.vat0)], ["none", units(line.vatFree) + units(line.exempt)]]
  const [rate, base] = bases.reduce((best, one) => (one[1] > best[1] ? one : best))
  return base > 0n ? rate : "none"
}

export function linesOfInvoice(items: unknown): SupplierLine[] {
  return rawLines(items).map((raw, index) => {
    const typed = fromUnits(rescale(units(raw.quantity), KEPT, SCALE.quantity), SCALE.quantity)
    // A service is often written without a quantity: it is one.
    const quantity = /[1-9]/.test(typed) ? typed : fromUnits(1000n, SCALE.quantity)
    const amount = money(units(raw.cost)), vatRate = rateOf(raw)
    const figures = lineFigures({ quantity, price: "0", amount, vatRate }, "on_top")
    return {
      line: index + 1, name: text(raw.name), unit: text(raw.unit), quantity, amount, vatRate,
      price: "problem" in figures ? "0.00" : figures.price, total: "problem" in figures ? amount : figures.total,
      service: text(raw.productType).toLowerCase() === "service",
    }
  })
}

/** The words a supplier's line is remembered by: another case or one more space are the same words. */
export const wordsKey = (line: Pick<SupplierLine, "name" | "unit">) => ({ nameKey: fold(line.name).slice(0, 500), unitKey: fold(line.unit).slice(0, 60) })
/** The supplier in the memory: the VÖEN, or the name where the invoice has none. */
export const supplierKeyOf = (invoice: { counterpartyVoen: string | null; counterpartyName: string }) => invoice.counterpartyVoen?.trim() || fold(invoice.counterpartyName).slice(0, 300) || "-"

/** The lines a person is asked about: goods, or what the portal did not call a service. */
export const goodsLines = (lines: readonly SupplierLine[]) => lines.filter((line) => !line.service)

/** How much of the item the invoice's line brings, in the units it is stored in. */
export function storedQuantity(line: Pick<SupplierLine, "quantity">, factor: string): string {
  const by = readNumber(factor)
  if (!by || by.startsWith("-")) return fromUnits(0n, SCALE.quantity)
  return fromUnits(rescale(toUnits(line.quantity, SCALE.quantity) * toUnits(by, 6), SCALE.quantity + 6, SCALE.quantity), SCALE.quantity)
}

export interface ExpectedLine { line: number; itemId: string; quantity: string; amount: string; vatRate: VatRate; total: string }
/** The lines of the receipt: what was said to be goods, with how much of each and the invoice's own sum. */
export function expectedLines(lines: readonly SupplierLine[], answers: readonly LineAnswer[]): ExpectedLine[] {
  const said = new Map(answers.map((one) => [one.line, one]))
  return goodsLines(lines).flatMap((line) => {
    const answer = said.get(line.line)
    if (!answer?.itemId) return []
    return [{ line: line.line, itemId: answer.itemId, quantity: storedQuantity(line, answer.factor), amount: line.amount, vatRate: line.vatRate, total: line.total }]
  })
}

/** What of the invoice is not put on a shelf (rule E-12b): its services, the lines said not to be goods, the excise and the road tax, and the kopecks the roundings left. */
export function outsideLines(invoice: { items: unknown; totalAmount: unknown }, lines: readonly SupplierLine[], answers: readonly LineAnswer[]): OutsideLine[] {
  const goods = new Set(expectedLines(lines, answers).map((one) => one.line))
  const raw = rawLines(invoice.items)
  const sum = (field: string) => raw.reduce((all, line) => all + units(line[field]), 0n)
  const named: OutsideLine[] = [
    ...lines.filter((line) => !goods.has(line.line)).map((line): OutsideLine => ({ name: line.name, kind: "line", total: line.total })),
    { name: "", kind: "excise", total: money(sum("excise")) }, { name: "", kind: "roadTax", total: money(sum("roadTax")) },
  ]
  const cents = (value: string) => toUnits(value, SCALE.money)
  const said = lines.filter((line) => goods.has(line.line)).reduce((all, line) => all + cents(line.total), 0n) + named.reduce((all, one) => all + cents(one.total), 0n)
  return [...named, { name: "", kind: "rest" as const, total: fromUnits(cents(money(units(invoice.totalAmount))) - said, SCALE.money) }].filter((one) => one.kind === "line" || /[1-9]/.test(one.total))
}
export const invoiceTotal = (totalAmount: unknown) => money(units(totalAmount))

export interface Shortage { itemId: string; expected: string; came: string }
/** Where the receipt took another quantity than the invoice has: by item, however its lines are split. */
export function differences(expected: readonly Pick<ExpectedLine, "itemId" | "quantity">[], came: readonly { itemId: string; quantity: string }[]): Shortage[] {
  const sum = (rows: readonly { itemId: string; quantity: string }[], itemId: string) => rows.filter((one) => one.itemId === itemId).reduce((all, one) => all + toUnits(one.quantity, SCALE.quantity), 0n)
  return [...new Set([...expected, ...came].map((one) => one.itemId))].flatMap((itemId) => {
    const wanted = sum(expected, itemId), took = sum(came, itemId)
    return wanted === took ? [] : [{ itemId, expected: fromUnits(wanted, SCALE.quantity), came: fromUnits(took, SCALE.quantity) }]
  })
}

/** Why an invoice is not received (rule E-12v); null — it is. */
export type EqaimeRefusal = "cancelled" | "advance" | "return" | "commission" | "outgoing" | "other"
export function receiptRefusalOf(invoice: { direction: string; kind: string | null; status: string }): EqaimeRefusal | null {
  if (invoice.direction !== "inbox") return "outgoing"
  const refusal = billRefusalOf(invoice)
  if (!refusal) return null
  if (refusal === "INVOICE_DEAD") return "cancelled"
  const kind = (invoice.kind ?? "").toLowerCase()
  return kind.includes("advance") ? "advance" : kind.includes("return") ? "return" : kind.includes("commission") || kind.includes("agent") ? "commission" : "other"
}
/** The one state that may come after the goods were received: the supplier took the invoice back. */
export const isCancelled = (invoice: { direction: string; kind: string | null; status: string }) => receiptRefusalOf(invoice) === "cancelled"

/** «1kq» is «1 kq»: letters and figures are words of their own. */
const wordsOf = (name: string) => fold(name).replace(/(\d)(\p{L})/gu, "$1 $2").replace(/(\p{L})(\d)/gu, "$1 $2").split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const alike = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, Math.max(4, b.length - 3))) || b.startsWith(a.slice(0, Math.max(4, a.length - 3)))))
/** Items whose name has the supplier's words, the nearest first. They are offered; nothing is chosen (rule E-12a). */
export function likelyItems<T extends { name: string }>(name: string, items: readonly T[], most = 4): T[] {
  const said = wordsOf(name)
  return items.map((item) => {
    const own = wordsOf(item.name)
    const met = own.reduce((sum, word) => sum + (said.some((one) => alike(one, word)) ? (/^\d+$/.test(word) || word.length < 3 ? 0.4 : 1) : 0), 0)
    const whole = own.reduce((sum, word) => sum + (/^\d+$/.test(word) || word.length < 3 ? 0.4 : 1), 0)
    return { item, score: whole ? met / whole : 0 }
  }).filter((one) => one.score >= 0.3).sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, "az")).slice(0, most).map((one) => one.item)
}

// What the screens are told

/** The receipt an invoice already has. */
export interface ReceiptGlance { id: string; number: string; date: string; state: "draft" | "posted"; authorName: string }
export const INCOMING_VIEWS = ["waiting", "accepted", "outside"] as const
export type IncomingView = (typeof INCOMING_VIEWS)[number]
export const isIncomingView = (text: string): text is IncomingView => (INCOMING_VIEWS as readonly string[]).includes(text)
export interface IncomingRow {
  id: string; serial: string; day: string; supplier: string
  /** The first goods by the supplier's words, and how many more there are. */
  goods: string[]; more: number
  /** null — this person sees no sums. */
  total: string | null
  /** How many lines are not known yet. */
  asks: number
  receipt: ReceiptGlance | null
  refusal: EqaimeRefusal | null
}
export interface IncomingList {
  rows: IncomingRow[]
  counts: Record<IncomingView, number>
  /** Not to be received, with the reason: taken back by the supplier, an advance, a return. */
  refused: IncomingRow[]
  /** Whether an incoming invoice was ever loaded in «Финансы». */
  loaded: boolean
}
export interface LikelyItem { id: string; name: string; unit: string; stock: string }
export interface IncomingLine extends SupplierLine {
  answer: { itemId: string | null; itemName: string; itemUnit: string; factor: string } | null
  likely: LikelyItem[]
}
export interface IncomingCard {
  id: string; serial: string; day: string
  supplier: { name: string; voen: string; /** null — there is no card with this VÖEN yet. */ companyId: string | null }
  refusal: EqaimeRefusal | null
  lines: IncomingLine[]
  outside: OutsideLine[]
  net: string; vat: string; total: string
  receipt: ReceiptGlance | null
  /** A receipt typed by hand with this very number: it is tied to the invoice instead of writing a second one. */
  similar: { id: string; number: string; date: string } | null
  /** The supplier's bill in «Финансы» made of the same invoice (rule E-12g). */
  billed: boolean
}
/** What a receipt says of the invoice it was made from. */
export interface EqaimeGlance {
  id: string; serial: string; day: string
  /** The supplier took the invoice back after the goods were received (rule E-12v). */
  cancelled: boolean
  total: string
  outside: OutsideLine[]
  short: (Shortage & { itemName: string; unit: string })[]
  /** The goods of the invoice less the receipt, with VAT: above zero — less came than the supplier wrote. */
  difference: string
  billed: boolean
}
