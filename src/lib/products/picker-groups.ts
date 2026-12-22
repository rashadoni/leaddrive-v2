/**
 * How the product list of a quote and a deal is laid out (owner 2026-12-22, on Fanumsec's catalog of
 * nineteen: «список продуктов тебе не кажется хаотичным?» — the list showed the first eight by the
 * alphabet, cut long names where three AI packages differ, and mixed monthly, one-time and optional
 * lines; mock-up docs/mockups/product-picker — «Давай»).
 *
 * The list stands in the same blocks the quote itself has, so where a line will land is clear before
 * it is picked: every month, every year, once, and — in a quote — «by the customer's wish» (a deal has
 * no such block: there an option is a line like any other and goes by how it is paid).
 *
 * Packages of one product stand in one row. The catalog has no «variant» field; people write them as
 * «Name — 1 000 messages», «Name — 3 000 messages». Products of one block whose names share the text
 * before the long dash, priced the same way (one fixed price, the same unit, period and currency), are
 * one row with a button per package, cheapest first. Anything else stays a row of its own.
 *
 * Pure: the component is src/components/cpq/product-combobox.tsx.
 */
import { catalogOfferOf, type BillingPeriod } from "@/lib/products/offer"

export type PickerGroupId = "month" | "year" | "once" | "optional"

/** The order of the blocks — the quote's own. */
export const PICKER_GROUP_ORDER: readonly PickerGroupId[] = ["month", "year", "once", "optional"]

/** What divides a product's name from its package: « — ». */
export const PACKAGE_DASH = " — "

/** How many products the list draws at most; the rest is found by typing. */
export const PICKER_SHOWN_MAX = 60

export interface PickerProduct {
  id: string
  name: string
  sku?: string | null
  price: number | string
  currency: string
  billingPeriod?: unknown
  priceMode?: unknown
  priceTiers?: unknown
  optionalInQuote?: unknown
  unit?: unknown
}

export interface PickerFamily<P> {
  kind: "family"
  /** The name the packages share. */
  name: string
  /** Cheapest first. */
  products: P[]
}

export interface PickerSingle<P> {
  kind: "product"
  product: P
}

export type PickerRow<P> = PickerFamily<P> | PickerSingle<P>

export interface PickerGroup<P> {
  id: PickerGroupId
  /** Every product of the block that was found, drawn or not. */
  count: number
  rows: PickerRow<P>[]
}

export interface PickerLayout<P> {
  groups: PickerGroup<P>[]
  /** Products found in all blocks. */
  total: number
  /** How many of them the rows hold. */
  shown: number
}

const periodOf = (product: PickerProduct): BillingPeriod => catalogOfferOf(product).billingPeriod ?? "once"

/** The block a product's line lands in. `optionalApart` — a quote; a deal has no block of options. */
export function pickerGroupOf(product: PickerProduct, optionalApart: boolean): PickerGroupId {
  const offer = catalogOfferOf(product)
  if (optionalApart && (offer.optionalInQuote || offer.priceMode === "on_request")) return "optional"
  return offer.billingPeriod ?? "once"
}

/** One character as the search compares it: lower case, Azerbaijani letters as their Latin neighbours. */
function foldChar(char: string): string {
  const lower = char === "İ" || char === "I" ? "i" : char.toLowerCase()
  switch (lower) {
    case "ə": return "e"
    case "ı": return "i"
    case "ö": return "o"
    case "ü": return "u"
    case "ş": return "s"
    case "ç": return "c"
    case "ğ": return "g"
    case "ё": return "е"
    // «i̇» — what a lower-cased «İ» leaves behind; the dot is not a letter of its own.
    case "\u0307": return ""
    default: return lower
  }
}

/** The text as the search compares it: «suni» finds «Süni». */
export function foldForSearch(text: string): string {
  let folded = ""
  for (const char of text) folded += foldChar(char)
  return folded
}

/** A product is found by its name or its article. */
export function matchesPickerQuery(product: Pick<PickerProduct, "name" | "sku">, query: string): boolean {
  const wanted = foldForSearch(query.trim())
  if (!wanted) return true
  return foldForSearch(product.name).includes(wanted) || (!!product.sku && foldForSearch(product.sku).includes(wanted))
}

/** Where the typed text stands in `text` — `[from, to)` in `text`'s own characters; null when it does not. */
export function highlightRange(text: string, query: string): [number, number] | null {
  const wanted = foldForSearch(query.trim())
  if (!wanted) return null
  // Folding may drop or join characters, so every folded character remembers where it came from.
  let folded = ""
  const from: number[] = []
  const to: number[] = []
  let at = 0
  for (const char of text) {
    const piece = foldChar(char)
    for (let i = 0; i < piece.length; i++) { from.push(at); to.push(at + char.length) }
    folded += piece
    at += char.length
  }
  const start = folded.indexOf(wanted)
  if (start < 0) return null
  return [from[start], to[start + wanted.length - 1]]
}

/** «Name — package» → its two parts; null for a name without the dash. */
export function packageOf(name: string): { family: string; label: string } | null {
  const at = name.indexOf(PACKAGE_DASH)
  if (at <= 0) return null
  const family = name.slice(0, at).trim()
  const label = name.slice(at + PACKAGE_DASH.length).trim()
  return family && label ? { family, label } : null
}

const priceOf = (product: PickerProduct): number => {
  const price = Number(product.price)
  return Number.isFinite(price) ? price : 0
}

/** Products that may stand in one row: one fixed price each, said in the same unit, period and currency. */
function sameOffer(products: readonly PickerProduct[]): boolean {
  const key = (product: PickerProduct) => {
    const offer = catalogOfferOf(product)
    return offer.priceMode === "fixed" ? [offer.billingPeriod ?? "once", offer.unit ?? "", product.currency].join("\u0000") : null
  }
  const first = key(products[0])
  return first !== null && products.every((product) => key(product) === first)
}

const PERIOD_RANK: Record<BillingPeriod, number> = { month: 0, year: 1, once: 2 }

/**
 * The found products in their blocks. `products` — the ones on sale that match what was typed; a block
 * without products is left out. Past `limit` products nothing more is drawn, and `total − shown` says
 * how many are left to find by typing.
 */
export function pickerLayout<P extends PickerProduct>(
  products: readonly P[],
  options: { optionalApart: boolean; locale: string; limit?: number },
): PickerLayout<P> {
  const limit = options.limit ?? PICKER_SHOWN_MAX
  const byName = (a: string, b: string) => a.localeCompare(b, options.locale, { numeric: true, sensitivity: "base" })
  let left = limit
  const groups: PickerGroup<P>[] = []

  for (const id of PICKER_GROUP_ORDER) {
    const members = products.filter((product) => pickerGroupOf(product, options.optionalApart) === id)
    if (members.length === 0) continue

    const families = new Map<string, P[]>()
    for (const product of members) {
      const family = packageOf(product.name)?.family
      if (family) families.set(family, [...(families.get(family) ?? []), product])
    }
    const rows: (PickerRow<P> & { title: string; period: BillingPeriod })[] = []
    const inFamily = new Set<string>()
    for (const [name, packages] of families) {
      if (packages.length < 2 || !sameOffer(packages)) continue
      packages.forEach((product) => inFamily.add(product.id))
      rows.push({ kind: "family", name, products: [...packages].sort((a, b) => priceOf(a) - priceOf(b) || byName(a.name, b.name)), title: name, period: periodOf(packages[0]) })
    }
    for (const product of members) {
      if (!inFamily.has(product.id)) rows.push({ kind: "product", product, title: product.name, period: periodOf(product) })
    }
    // Within «by the customer's wish» what is paid every month stands before what is paid once.
    rows.sort((a, b) => PERIOD_RANK[a.period] - PERIOD_RANK[b.period] || byName(a.title, b.title))

    const drawn: PickerRow<P>[] = []
    for (const row of rows) {
      if (left <= 0) break
      if (row.kind === "product") { drawn.push({ kind: "product", product: row.product }); left -= 1; continue }
      const packages = row.products.slice(0, left)
      left -= packages.length
      // A family cut down to one package by the limit is still said as a family: its name is the row's.
      drawn.push({ kind: "family", name: row.name, products: packages })
    }
    groups.push({ id, count: members.length, rows: drawn })
  }

  return { groups, total: products.length, shown: limit - left }
}
