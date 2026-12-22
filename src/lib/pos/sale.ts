/**
 * «Kassa» — the money of a cash desk receipt (docs/module-plans/trial-and-pos.md, stage 1; owner
 * 2026-12-22, mock `docs/mockups/trial-and-pos` — «Давай»).
 *
 * Pure and shared: the till's screen and the server count a receipt with these same functions, so
 * what the cashier sees is what is written. Money is counted in whole qəpik; a price is the price of
 * the catalog at the moment of the sale and already includes ƏDV (retail), so the tax is shown as
 * «of which», never added on top.
 *
 * The receipt is NOT a fiscal document: an e-kassa device is stage 2, and the screen says so.
 */

export const POS_MAX_LINES = 100
export const POS_MAX_QUANTITY = 9999
/** A drawer never starts with, and a customer never hands over, more than this. */
export const POS_MAX_MONEY = 1_000_000

export const POS_METHODS = ["cash", "card", "split"] as const
export type PosMethod = (typeof POS_METHODS)[number]

/** What the catalog gives the till about one product. */
export interface PosItem {
  id: string
  name: string
  price: number
  unit: string | null
  sku: string | null
  barcodes: string[]
}

/** A line of the cart: which product, how many. The price is the catalog's, never the screen's. */
export interface PosCartLine {
  productId: string
  quantity: number
}

/** A line as it is written on the receipt. */
export interface PosReceiptLine {
  productId: string
  name: string
  unit: string | null
  price: number
  quantity: number
  total: number
}

export const toCents = (amount: number): number => Math.round(amount * 100)
export const fromCents = (cents: number): number => Math.round(cents) / 100

/** A quantity a line may carry: above zero, at most three decimals (0,250 kq), not absurd. */
export function readQuantity(value: unknown): number | null {
  const number = typeof value === "string" ? Number(value.replace(",", ".").trim()) : value
  if (typeof number !== "number" || !Number.isFinite(number)) return null
  const thousandths = Math.round(number * 1000)
  if (Math.abs(number * 1000 - thousandths) > 1e-6) return null
  if (thousandths <= 0 || thousandths > POS_MAX_QUANTITY * 1000) return null
  return thousandths / 1000
}

/** Money typed by a person: «100», «100,50», «1 200.5». Null when it is not an amount. */
export function readMoney(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 && value <= POS_MAX_MONEY ? fromCents(toCents(value)) : null
  if (typeof value !== "string") return null
  const text = value.replace(/[\s\u00a0]/g, "").replace(",", ".")
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) return null
  const amount = Number(text)
  return amount <= POS_MAX_MONEY ? amount : null
}

export function lineCents(priceCents: number, quantity: number): number {
  return Math.round((priceCents * Math.round(quantity * 1000)) / 1000)
}

/** ƏDV inside a price that already includes it. */
export function vatInsideCents(totalCents: number, vatPct: number): number {
  if (!(vatPct > 0)) return 0
  return Math.round((totalCents * vatPct) / (100 + vatPct))
}

export type CartProblem = "empty" | "too_many" | "unknown_product" | "bad_quantity" | "no_price"

export interface CountedCart {
  lines: PosReceiptLine[]
  totalCents: number
  vatCents: number
  /** How many things, as the cashier reads it: the sum of whole quantities, a weighed line as one. */
  pieces: number
}

/**
 * The cart as a receipt: each line by the catalog's price. The same product named twice is one line.
 * A product the catalog does not have, or one without a price, stops the whole receipt.
 */
export function countCart(
  cart: readonly PosCartLine[],
  catalog: ReadonlyMap<string, Pick<PosItem, "id" | "name" | "price" | "unit">>,
  vatPct: number,
): { ok: true; cart: CountedCart } | { ok: false; problem: CartProblem; productId?: string } {
  if (!cart.length) return { ok: false, problem: "empty" }
  const quantities = new Map<string, number>()
  for (const line of cart) {
    const quantity = readQuantity(line.quantity)
    if (quantity === null) return { ok: false, problem: "bad_quantity", productId: line.productId }
    quantities.set(line.productId, Math.round(((quantities.get(line.productId) ?? 0) + quantity) * 1000) / 1000)
  }
  if (quantities.size > POS_MAX_LINES) return { ok: false, problem: "too_many" }
  const lines: PosReceiptLine[] = []
  let totalCents = 0
  let pieces = 0
  for (const [productId, quantity] of quantities) {
    if (quantity > POS_MAX_QUANTITY) return { ok: false, problem: "bad_quantity", productId }
    const item = catalog.get(productId)
    if (!item) return { ok: false, problem: "unknown_product", productId }
    const priceCents = toCents(item.price)
    if (!(priceCents > 0)) return { ok: false, problem: "no_price", productId }
    const cents = lineCents(priceCents, quantity)
    if (!(cents > 0)) return { ok: false, problem: "bad_quantity", productId }
    totalCents += cents
    pieces += Number.isInteger(quantity) ? quantity : 1
    lines.push({ productId, name: item.name, unit: item.unit, price: fromCents(priceCents), quantity, total: fromCents(cents) })
  }
  return { ok: true, cart: { lines, totalCents, vatCents: vatInsideCents(totalCents, vatPct), pieces } }
}

export interface PaymentInput {
  method: PosMethod
  /** Cash the customer handed over, as a number or as typed; nothing typed means «exactly». */
  cashGiven?: number | string | null
  /** The card's part of a split payment. */
  cardPart?: number | string | null
}

export type PaymentProblem = "bad_method" | "cash_short" | "bad_amount" | "split_whole"

export interface SettledPayment {
  cashCents: number
  cardCents: number
  /** What the customer handed over in cash, when cash was taken. */
  givenCents: number | null
  changeCents: number
}

/**
 * How the total is paid. Cash: what was handed over covers it, the rest is change. Card: the whole
 * total. Split: the card takes a part that is neither nothing nor everything, cash takes the rest.
 */
export function settlePayment(totalCents: number, input: PaymentInput): { ok: true; payment: SettledPayment } | { ok: false; problem: PaymentProblem } {
  if (input.method === "card") return { ok: true, payment: { cashCents: 0, cardCents: totalCents, givenCents: null, changeCents: 0 } }
  if (input.method !== "cash" && input.method !== "split") return { ok: false, problem: "bad_method" }
  let cardCents = 0
  if (input.method === "split") {
    const card = readMoney(input.cardPart ?? null)
    if (card === null) return { ok: false, problem: "bad_amount" }
    cardCents = toCents(card)
    if (cardCents <= 0 || cardCents >= totalCents) return { ok: false, problem: "split_whole" }
  }
  const cashCents = totalCents - cardCents
  const typed = input.cashGiven
  if (typed === null || typed === undefined) return { ok: true, payment: { cashCents, cardCents, givenCents: cashCents, changeCents: 0 } }
  const given = readMoney(typed)
  if (given === null) return { ok: false, problem: "bad_amount" }
  const givenCents = toCents(given)
  if (givenCents < cashCents) return { ok: false, problem: "cash_short" }
  return { ok: true, payment: { cashCents, cardCents, givenCents, changeCents: givenCents - cashCents } }
}

/** Banknotes the cashier is most likely handed for this much cash: the amount itself, then round ones above it. */
export function cashSuggestions(cashCents: number): number[] {
  const steps = [100, 500, 1000, 2000, 5000, 10000, 20000]
  const out = new Set<number>()
  for (const step of steps) {
    const up = Math.ceil(cashCents / step) * step
    if (up > cashCents) out.add(up)
    if (out.size >= 3) break
  }
  return [...out].sort((a, b) => a - b)
}

// ── A return by a receipt ───────────────────────────────────────────────────

export interface ReturnedLine {
  productId: string
  quantity: number
}

export type ReturnProblem = "empty" | "not_on_receipt" | "bad_quantity" | "more_than_sold"

/**
 * What a return of these lines comes to, by the receipt's own prices. `returned` — what earlier
 * returns of the same receipt already took, per product. Returning everything that is left returns
 * exactly what is left of the money, to the qəpik, whatever the lines' rounding did.
 */
export function countReturn(
  sold: readonly PosReceiptLine[],
  returned: ReadonlyMap<string, number>,
  asked: readonly ReturnedLine[],
  money: { totalCents: number; returnedCents: number; vatPct: number },
): { ok: true; lines: PosReceiptLine[]; totalCents: number; vatCents: number; whole: boolean } | { ok: false; problem: ReturnProblem; productId?: string } {
  if (!asked.length) return { ok: false, problem: "empty" }
  const wanted = new Map<string, number>()
  for (const line of asked) {
    const quantity = readQuantity(line.quantity)
    if (quantity === null) return { ok: false, problem: "bad_quantity", productId: line.productId }
    wanted.set(line.productId, Math.round(((wanted.get(line.productId) ?? 0) + quantity) * 1000) / 1000)
  }
  const lines: PosReceiptLine[] = []
  let totalCents = 0
  let whole = true
  for (const line of sold) {
    const left = Math.round((line.quantity - (returned.get(line.productId) ?? 0)) * 1000) / 1000
    const quantity = wanted.get(line.productId) ?? 0
    if (quantity > left) return { ok: false, problem: "more_than_sold", productId: line.productId }
    if (quantity < left) whole = false
    if (!(quantity > 0)) continue
    const cents = lineCents(toCents(line.price), quantity)
    totalCents += cents
    lines.push({ ...line, quantity, total: fromCents(cents) })
  }
  for (const productId of wanted.keys()) {
    if (!sold.some((line) => line.productId === productId)) return { ok: false, problem: "not_on_receipt", productId }
  }
  if (!lines.length) return { ok: false, problem: "empty" }
  const leftCents = money.totalCents - money.returnedCents
  if (whole || totalCents > leftCents) totalCents = leftCents
  if (!(totalCents > 0)) return { ok: false, problem: "more_than_sold" }
  return { ok: true, lines, totalCents, vatCents: vatInsideCents(totalCents, money.vatPct), whole }
}

/**
 * The way the money of a return goes back: the way it came. Cash first, up to the cash of the
 * receipt that earlier returns have not already given back; the rest to the card.
 */
export function returnSplit(sale: { cashCents: number; cardCents: number }, earlier: { cashCents: number; cardCents: number }, totalCents: number): { cashCents: number; cardCents: number } {
  const cashLeft = Math.max(0, sale.cashCents - earlier.cashCents)
  const cashCents = Math.min(cashLeft, totalCents)
  return { cashCents, cardCents: totalCents - cashCents }
}

// ── The shift ───────────────────────────────────────────────────────────────

export interface ShiftMoney {
  openingCents: number
  cashSalesCents: number
  cardSalesCents: number
  cashReturnsCents: number
  cardReturnsCents: number
}

/** What the drawer should hold: what it started with, plus cash taken, minus cash given back. */
export function expectedCashCents(money: ShiftMoney): number {
  return money.openingCents + money.cashSalesCents - money.cashReturnsCents
}

/** A barcode as it is stored: the scanner's characters, nothing else. Null when it is not one. */
export function readBarcode(value: unknown): string | null {
  if (typeof value !== "string") return null
  const code = value.trim()
  return /^[0-9A-Za-z._-]{4,64}$/.test(code) ? code : null
}

/** Who may take a return of ANY receipt (and see every cashier's shift): the one who may delete at the till. */
export const POS_ANY_RECEIPT_ACTION = "delete" as const
