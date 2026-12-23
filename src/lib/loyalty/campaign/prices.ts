/**
 * Receipt campaigns — who sells at what price. The company's goods stand on
 * other people's shelves; a receipt names the store, the company's product with
 * its price, and what lies beside it in the same basket. Pure: the lines come
 * from prices-store.ts, every figure of the «Qiymətlər» tab is made here.
 */
import { productOfLine, receiptWords, type CampaignProduct } from "./rules"

/** A competitor's product: how it is printed on receipts, and which of the campaign's products it is compared with. */
export interface CampaignRival {
  id: string
  name: string
  printed: string[]
  /** The campaign product's id. */
  against: string
}

/** One line of one receipt. */
export interface PriceLine {
  entry: string
  store: string | null
  address: string | null
  day: string | null
  text: string
  quantity: number
  /** The price of one piece, «4.90»; null when the receipt does not give it. */
  price: string | null
}

/** What a product costs in one store: the price last seen there, and between what it has moved. */
export interface PriceCell {
  price: number
  low: number
  high: number
  day: string | null
  receipts: number
}

export interface PriceStore {
  key: string
  name: string
  address: string | null
  own: PriceCell | null
  rivals: Record<string, PriceCell>
  /** The company's price less the cheapest rival's here: above zero — the rival is cheaper. Null without both. */
  gap: number | null
  /** That cheapest rival. */
  rival: string | null
}

export interface ProductPrices {
  id: string
  name: string
  rivals: Array<{ id: string; name: string }>
  /** The stores where the rival undercuts the most stand first; then those with a price of the company's own, the dearest first. */
  stores: PriceStore[]
  low: number | null
  high: number | null
  /** Stores where both prices are known, and in how many of them the rival is cheaper. */
  compared: number
  cheaper: number
}

/** Something else from the same receipts. */
export interface OtherGoods {
  key: string
  text: string
  receipts: number
  /** Of every hundred receipts. */
  share: number
  low: number | null
  high: number | null
}

export interface PriceReport {
  receipts: number
  /** Receipts with at least one price read. */
  priced: number
  products: ProductPrices[]
  others: OtherGoods[]
}

export const MAX_RIVALS = 60
export const MAX_PRINTED = 20
const OTHERS_SHOWN = 60

const LEGAL = new Set(["mmc", "ooo", "llc", "ltd", "qsc", "asc", "mehdud", "mesuliyyetli", "cemiyyeti", "cemiyyet"])
const nameWords = (value: string | null): string[] => receiptWords(value ?? "").filter((word) => !LEGAL.has(word))
const isNumber = (word: string) => /^\d+$/.test(word)

/** Two readings of one address: the same numbers, and most of the same words. */
function sameAddress(left: string[], right: string[]): boolean {
  if (left.length === 0 || right.length === 0) return left.length === right.length
  const numbers = (words: string[]) => [...new Set(words.filter(isNumber))].sort().join(" ")
  if (numbers(left) !== numbers(right)) return false
  const a = new Set(left)
  const b = new Set(right)
  const both = [...a].filter((word) => b.has(word)).length
  return both / (a.size + b.size - both) >= 0.5
}

interface StorePlace {
  key: string
  name: string
  address: string | null
  words: string[]
}

/** The store of each line: one name at two addresses is two stores, one address photographed twice is one. */
function storePlaces(): (line: PriceLine) => StorePlace | null {
  const byName = new Map<string, StorePlace[]>()
  return (line) => {
    const name = nameWords(line.store).join(" ")
    if (!name) return null
    const words = nameWords(line.address)
    const places = byName.get(name) ?? []
    byName.set(name, places)
    const known = places.find((place) => sameAddress(place.words, words))
    if (known) return known
    const place = { key: `${name}#${places.length}`, name: line.store!.trim(), address: line.address?.trim() || null, words }
    places.push(place)
    return place
  }
}

interface Seen {
  price: number
  day: string | null
  entry: string
}

function cellOf(seen: Seen[]): PriceCell | null {
  if (seen.length === 0) return null
  const last = seen.reduce((day, row) => ((row.day ?? "") > day ? (row.day ?? "") : day), "")
  // Several prices on the last day — a discount for one buyer: the middle one is what the shelf says.
  const latest = seen.filter((row) => (row.day ?? "") === last).map((row) => row.price).sort((a, b) => a - b)
  const all = seen.map((row) => row.price)
  return { price: latest[Math.floor((latest.length - 1) / 2)], low: Math.min(...all), high: Math.max(...all), day: last || null, receipts: new Set(seen.map((row) => row.entry)).size }
}

/** Whose product a printed line is. What the campaign counts as its own is its own here too; only the rest is looked for among the rivals. */
export function whoseLine(text: string, products: readonly CampaignProduct[], rivals: readonly CampaignRival[]): { of: "own" | "rival"; id: string } | null {
  const own = productOfLine(text, products)
  if (own) return { of: "own", id: own }
  const rival = productOfLine(text, rivals.map(({ id, name, printed }) => ({ id, name, printed })))
  return rival ? { of: "rival", id: rival } : null
}

const cents = (value: number) => Math.round(value * 100) / 100

export function priceReport(lines: readonly PriceLine[], products: readonly CampaignProduct[], allRivals: readonly CampaignRival[], receipts: number): PriceReport {
  const rivals = allRivals.filter((rival) => products.some((product) => product.id === rival.against))
  const placeOf = storePlaces()
  const stores = new Map<string, StorePlace>()
  const seen = new Map<string, Seen[]>()
  const others = new Map<string, { texts: Map<string, number>; entries: Set<string>; low: number | null; high: number | null }>()
  const priced = new Set<string>()

  for (const line of lines) {
    const price = line.price === null ? null : Number(line.price)
    if (price !== null) priced.add(line.entry)
    const whose = whoseLine(line.text, products, rivals)
    const id = whose && `${whose.of}:${whose.id}`
    if (!id) {
      const key = receiptWords(line.text).join(" ")
      if (!key) continue
      const row = others.get(key) ?? { texts: new Map<string, number>(), entries: new Set<string>(), low: null, high: null }
      others.set(key, row)
      row.texts.set(line.text, (row.texts.get(line.text) ?? 0) + 1)
      row.entries.add(line.entry)
      if (price !== null) {
        row.low = row.low === null ? price : Math.min(row.low, price)
        row.high = row.high === null ? price : Math.max(row.high, price)
      }
      continue
    }
    const place = price === null ? null : placeOf(line)
    if (price === null || !place) continue
    stores.set(place.key, place)
    const at = `${place.key}|${id}`
    seen.set(at, [...(seen.get(at) ?? []), { price, day: line.day, entry: line.entry }])
  }

  return {
    receipts,
    priced: priced.size,
    products: products.map((product): ProductPrices => {
      const against = rivals.filter((rival) => rival.against === product.id)
      const rows = [...stores.values()].flatMap((place): PriceStore[] => {
        const own = cellOf(seen.get(`${place.key}|own:${product.id}`) ?? [])
        const cells: Record<string, PriceCell> = {}
        for (const rival of against) {
          const cell = cellOf(seen.get(`${place.key}|rival:${rival.id}`) ?? [])
          if (cell) cells[rival.id] = cell
        }
        if (!own && Object.keys(cells).length === 0) return []
        const cheapest = Object.entries(cells).sort((a, b) => a[1].price - b[1].price)[0] ?? null
        return [{ key: place.key, name: place.name, address: place.address, own, rivals: cells, gap: own && cheapest ? cents(own.price - cheapest[1].price) : null, rival: cheapest?.[0] ?? null }]
      })
      const rank = (row: PriceStore) => (row.gap !== null ? 0 : row.own ? 1 : 2)
      rows.sort((a, b) => rank(a) - rank(b) || (b.gap ?? 0) - (a.gap ?? 0) || (b.own?.price ?? 0) - (a.own?.price ?? 0) || a.name.localeCompare(b.name))
      const own = rows.flatMap((row) => (row.own ? [row.own.price] : []))
      return {
        id: product.id,
        name: product.name,
        rivals: against.map((rival) => ({ id: rival.id, name: rival.name })),
        stores: rows,
        low: own.length ? Math.min(...own) : null,
        high: own.length ? Math.max(...own) : null,
        compared: rows.filter((row) => row.gap !== null).length,
        cheaper: rows.filter((row) => (row.gap ?? 0) > 0).length,
      }
    }),
    others: [...others.entries()]
      .map(([key, row]) => ({
        key,
        text: [...row.texts.entries()].sort((a, b) => b[1] - a[1])[0][0],
        receipts: row.entries.size,
        share: receipts > 0 ? Math.round((row.entries.size / receipts) * 100) : 0,
        low: row.low,
        high: row.high,
      }))
      .sort((a, b) => b.receipts - a.receipts || a.text.localeCompare(b.text))
      .slice(0, OTHERS_SHOWN),
  }
}

export type RivalProblem = "text" | "against" | "same" | "ours" | "full"

/**
 * «Rəqibdir» on a line of the list: a new competitor of `against`, or — with `same` — one more way an already
 * known one is printed. A line that is the company's own product is never a competitor.
 */
export function withRival(
  rivals: readonly CampaignRival[],
  products: readonly CampaignProduct[],
  asked: { text: unknown; against: unknown; same: unknown; id: string },
): { ok: true; rivals: CampaignRival[]; rival: CampaignRival } | { ok: false; problem: RivalProblem } {
  const text = typeof asked.text === "string" ? asked.text.replace(/\s+/g, " ").trim().slice(0, 80) : ""
  if (receiptWords(text).length === 0) return { ok: false, problem: "text" }
  if (productOfLine(text, products)) return { ok: false, problem: "ours" }
  if (typeof asked.same === "string") {
    const old = rivals.find((rival) => rival.id === asked.same)
    if (!old) return { ok: false, problem: "same" }
    if (old.printed.includes(text)) return { ok: true, rivals: [...rivals], rival: old }
    if (old.printed.length >= MAX_PRINTED) return { ok: false, problem: "full" }
    const rival = { ...old, printed: [...old.printed, text] }
    return { ok: true, rivals: rivals.map((row) => (row.id === old.id ? rival : row)), rival }
  }
  if (!products.some((product) => product.id === asked.against)) return { ok: false, problem: "against" }
  const already = rivals.find((rival) => rival.against === asked.against && rival.printed.includes(text))
  if (already) return { ok: true, rivals: [...rivals], rival: already }
  if (rivals.length >= MAX_RIVALS) return { ok: false, problem: "full" }
  const rival: CampaignRival = { id: asked.id, name: text, printed: [text], against: asked.against as string }
  return { ok: true, rivals: [...rivals, rival], rival }
}
