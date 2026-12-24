/**
 * Receipt campaigns — is this receipt accepted? Pure: the reader (read.ts) only
 * transcribes the photo, every decision is made here, and a person decides
 * whatever this cannot (`review`).
 */
import { productOfLine, type CampaignProduct } from "./rules"

export interface ReceiptItem {
  text: string
  quantity: number
  /** The campaign product the reader thinks the line is, 1-based; 0 — none. A hint, never proof. */
  guess: number
  /** The price of one piece, «4.90». Missing on receipts read before 2026-12-23, null when the paper does not give it. */
  price?: string | null
}

export interface ReceiptRead {
  readable: boolean
  handwritten: boolean
  store: string | null
  /** Where the till stands: a chain prints one name in every branch. Missing on receipts read before 2026-12-23. */
  address?: string | null
  /** YYYY-MM-DD */
  day: string | null
  time: string | null
  number: string | null
  fiscalId: string | null
  total: string | null
  items: ReceiptItem[]
  /** The figures slipped to a neighbouring product: how many of which were bought is not known. Only when so. */
  slipped?: true
}

export type CheckValue = "ok" | "fail" | "unsure" | "skipped"

export interface ReceiptChecks {
  readable: CheckValue
  day: CheckValue
  items: CheckValue
  unused: CheckValue
  /** Campaign products surely on the receipt, and lines a person should look at. */
  found: number
  doubtful: number
}

export const REVIEW_REASONS = ["not_read", "unreadable", "handwritten", "no_day", "no_number", "product_unsure", "lines_slipped", "many_numbers"] as const
export const REJECT_REASONS = ["duplicate", "day_out", "too_few", "unreadable", "fake"] as const
export type ReviewReason = (typeof REVIEW_REASONS)[number]
export type RejectReason = (typeof REJECT_REASONS)[number]
/** What a person may answer when rejecting; «duplicate» too — they see what the system could not. */
export const isRejectReason = (value: unknown): value is RejectReason => (REJECT_REASONS as readonly unknown[]).includes(value)

/** Numbers confirmed from one browser after which its receipts are looked at by a person. */
export const NUMBERS_PER_DEVICE = 3

export type Verdict =
  | { status: "approved"; reason: null; checks: ReceiptChecks }
  | { status: "review"; reason: ReviewReason; checks: ReceiptChecks }
  | { status: "rejected"; reason: RejectReason; checks: ReceiptChecks }

export function countItems(read: ReceiptRead, products: readonly CampaignProduct[]): { found: number; doubtful: number } {
  let found = 0
  let doubtful = 0
  for (const item of read.items) {
    if (productOfLine(item.text, products)) found += item.quantity
    else if (item.guess >= 1 && item.guess <= products.length) doubtful += item.quantity
  }
  return { found, doubtful }
}

/** Letters a printer and a camera confuse are one letter: the same receipt photographed twice keeps its fiscal number. */
export function fiscalKey(value: string | null): string | null {
  if (!value) return null
  const key = value
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/[oq]/g, "0")
    .replace(/[il]/g, "1")
    .replace(/s/g, "5")
    .replace(/b/g, "8")
    .replace(/z/g, "2")
  return key.length >= 8 ? key : null
}

/** What one receipt is known by, or null when nothing on it tells it from another. */
export function receiptFingerprint(read: ReceiptRead): string | null {
  const fiscal = fiscalKey(read.fiscalId)
  if (fiscal) return `f:${fiscal}`
  const number = read.number?.replace(/\W/g, "").replace(/^0+/, "")
  if (number && read.day && read.total) return `n:${read.day}:${read.time ?? ""}:${number}:${read.total}`
  return null
}

/** Two readings of one piece of paper — also when a few characters were read differently. */
export function sameReceipt(a: ReceiptRead, b: ReceiptRead): boolean {
  const first = receiptFingerprint(a)
  if (first && first === receiptFingerprint(b)) return true
  if (!a.day || a.day !== b.day || !a.total || a.total !== b.total) return false
  // Two receipts printed in one minute for one sum are two purchases when their own numbers differ.
  if (a.number && b.number && a.number !== b.number) return false
  const left = fiscalKey(a.fiscalId)
  const right = fiscalKey(b.fiscalId)
  if (left && right) {
    if (left.length !== right.length || !a.time || a.time !== b.time) return false
    return [...left].filter((letter, index) => letter !== right[index]).length <= 3
  }
  return Boolean(a.time && a.time === b.time && a.number && a.number === b.number)
}

export function judgeReceipt(input: {
  read: ReceiptRead | null
  rules: { startsOn: string; endsOn: string; minItems: number; products: readonly CampaignProduct[] }
  today: string
  used: boolean
  manyNumbers: boolean
}): Verdict {
  const checks: ReceiptChecks = { readable: "skipped", day: "skipped", items: "skipped", unused: "skipped", found: 0, doubtful: 0 }
  // The same photo or the same receipt again: nothing else matters.
  if (input.used) return { status: "rejected", reason: "duplicate", checks: { ...checks, unused: "fail", readable: input.read?.readable ? "ok" : "skipped" } }
  const { read, rules } = input
  if (!read) return { status: "review", reason: "not_read", checks }
  if (!read.readable) return { status: "review", reason: "unreadable", checks: { ...checks, readable: "fail" } }

  const { found, doubtful } = countItems(read, rules.products)
  checks.readable = read.handwritten ? "unsure" : "ok"
  checks.found = found
  checks.doubtful = doubtful
  checks.items = found >= rules.minItems ? "ok" : found + doubtful >= rules.minItems ? "unsure" : "fail"
  checks.day = !read.day ? "unsure" : read.day >= rules.startsOn && read.day <= rules.endsOn && read.day <= input.today ? "ok" : "fail"
  checks.unused = receiptFingerprint(read) ? "ok" : "unsure"

  // A handwritten receipt is a person's from the first line: nothing on it proves itself.
  if (read.handwritten) return { status: "review", reason: "handwritten", checks }
  if (checks.day === "fail") return { status: "rejected", reason: "day_out", checks }
  // Whose the quantities are is not known: neither «too few» nor «enough» can be said.
  if (read.slipped) return { status: "review", reason: "lines_slipped", checks: { ...checks, items: "unsure" } }
  if (checks.items === "fail") return { status: "rejected", reason: "too_few", checks }
  if (checks.day === "unsure") return { status: "review", reason: "no_day", checks }
  if (checks.items === "unsure") return { status: "review", reason: "product_unsure", checks }
  if (checks.unused === "unsure") return { status: "review", reason: "no_number", checks }
  if (input.manyNumbers) return { status: "review", reason: "many_numbers", checks }
  return { status: "approved", reason: null, checks }
}

const clean = (value: unknown, max: number): string | null => {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : typeof value === "number" ? String(value) : ""
  return text && text.length <= max ? text : null
}

const money = (value: unknown): number | null => {
  const text = clean(value, 20)?.replace(/[^\d.,]/g, "").replace(",", ".")
  const sum = text && /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : 0
  return sum > 0 && sum < 100_000 ? sum : null
}

/**
 * What one piece costs in this store: the printed price, else the line's sum shared among the pieces. Goods sold by
 * weight have none — a price of a kilo beside a price of a packet would say nothing.
 */
function piecePrice(item: Record<string, unknown>, quantity: number): string | null {
  if (item.weighed === true) return null
  const price = money(item.price)
  const sum = money(item.sum)
  // Several pieces and one figure for both: the receipt printed only the sum.
  const one = price !== null && !(quantity > 1 && price === sum) ? price : sum !== null ? sum / quantity : price
  return one === null ? null : one.toFixed(2)
}

/**
 * On a tilted photo the reader sometimes gives a product the figures of its neighbour (both models tried did, 2026-12-24).
 * How many of which were bought is then not known. It shows in one of four ways:
 *  - figures left without a name;
 *  - a name left without figures, while the other sums alone make the printed total;
 *  - one line of figures told twice in a row, the sums over the total by exactly that line;
 *  - a sum that is a whole number of prices, and another number than the pieces read.
 * Sums that merely differ from the total prove nothing: a discount does that on an honest receipt.
 */
function figuresSlipped(rows: readonly Record<string, unknown>[], printedTotal: number | null): boolean {
  const cents = (value: unknown) => Math.round((money(value) ?? 0) * 100)
  const sums = rows.map((row) => cents(row.sum))
  if (rows.some((row, index) => sums[index] > 0 && !/\p{L}{2}/u.test(clean(row.text, 200) ?? ""))) return true
  const pieces = (row: Record<string, unknown>, index: number) => (cents(row.price) > 0 ? sums[index] / cents(row.price) : 1)
  if (rows.some((row, index) => row.weighed !== true && pieces(row, index) >= 2 && Number.isInteger(pieces(row, index)) && pieces(row, index) !== Number(row.quantity))) return true
  if (printedTotal === null) return false
  const over = sums.reduce((all, sum) => all + sum, 0) - Math.round(printedTotal * 100)
  if (over === 0) return rows.some((row, index) => sums[index] === 0 && money(row.price) === null && clean(row.price, 20) !== "0.00" && clean(row.sum, 20) !== "0.00")
  return over > 0 && sums.some((sum, index) => index > 0 && sum === over && sums[index - 1] === over)
}

/** The reader's answer as a reading: anything of the wrong shape is «not on the receipt», never a guess. */
export function normaliseRead(raw: Record<string, unknown>): ReceiptRead {
  const day = clean(raw.date, 10)
  const time = clean(raw.time, 8)?.match(/^([01]?\d|2[0-3]):([0-5]\d)/)
  const total = clean(raw.total, 20)?.replace(/[^\d.,]/g, "").replace(",", ".")
  const rows = (Array.isArray(raw.items) ? raw.items : [])
    .slice(0, 200)
    .map((row) => (row && typeof row === "object" ? (row as Record<string, unknown>) : {}))
  const slipped = figuresSlipped(rows, money(raw.total))
  const items = rows
    .flatMap((item): ReceiptItem[] => {
      const text = clean(item.text, 200)
      if (!text) return []
      const quantity = Math.floor(Number(item.quantity))
      const guess = Number(item.product)
      const pieces = quantity >= 1 && quantity <= 999 ? quantity : 1
      return [{ text, quantity: pieces, guess: Number.isInteger(guess) && guess > 0 ? guess : 0, price: slipped ? null : piecePrice(item, pieces) }]
    })
  return {
    readable: raw.readable === true && items.length > 0,
    handwritten: raw.handwritten === true,
    store: clean(raw.store, 160),
    address: clean(raw.address, 200),
    day: day && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? day : null,
    time: time ? `${time[1].padStart(2, "0")}:${time[2]}` : null,
    number: clean(raw.number, 40),
    fiscalId: clean(raw.fiscalId, 40),
    total: total && /^\d+(\.\d{1,2})?$/.test(total) ? Number(total).toFixed(2) : null,
    items,
    ...(slipped ? { slipped: true as const } : {}),
  }
}
