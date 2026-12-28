/**
 * «Merçendayzinq» (docs/module-plans/merchandising.md): what an agent looks at
 * in a pharmacy besides talking — the stock of the company's own products, the
 * stands it gave, the vinyls on the window. Pure: the server, the office screen
 * and the Excel file read the same rules.
 */

export const MERCH_PARTS = ["stock", "stands", "vinyl"] as const
export type MerchPart = (typeof MERCH_PARTS)[number]

/** «Yoxdur / Var / Məcburi». */
export const MERCH_LEVELS = ["off", "ask", "required"] as const
export type MerchLevel = (typeof MERCH_LEVELS)[number]
export const MERCH_SETTING = { stock: "merchStock", stands: "merchStands", vinyl: "merchVinyl" } as const satisfies Record<MerchPart, string>
export const coerceMerchLevel = (value: unknown): MerchLevel => MERCH_LEVELS.find((level) => level === value) ?? "ask"

export const STAND_STATES = ["OK", "BROKEN", "MISSING"] as const
export type StandState = (typeof STAND_STATES)[number]
export const VINYL_CONDITIONS = ["GOOD", "WORN", "REPLACE"] as const
export type VinylCondition = (typeof VINYL_CONDITIONS)[number]

/** How the phone names the photos it takes here; they have a cap of their own (POST /mtm/photos). */
export const MERCH_PHOTO_CATEGORIES = ["merch_stand", "merch_vinyl"] as const
export const isMerchPhoto = (category: string | null) => MERCH_PHOTO_CATEGORIES.some((own) => own === category)
export const MERCH_PHOTOS_PER_VISIT = 30

export const MERCH_LIMITS = { products: 500, comment: 500, quantity: 100_000, vinyls: 1000, standsAtOnce: 300 } as const

export type StockCell = { quantity: number; previous: number | null; at: string }
export type StockRow = { customerId: string; customerName: string; address: string | null; agentName: string; at: string; cells: Record<string, StockCell> }
export type MerchProduct = { id: string; name: string; brand: string; category: string | null; itemCode: string | null; fromCatalog: boolean }
export type StandRow = {
  id: string; name: string; customerId: string; customerName: string; address: string | null; givenOn: string
  check: { state: StandState; at: string; agentName: string; photoUrl: string | null; photoOnWay: boolean } | null
}
export type VinylRow = {
  customerId: string; customerName: string; address: string | null; quantity: number; condition: VinylCondition | null; comment: string | null
  at: string; agentName: string; photoUrl: string | null; photoOnWay: boolean
}

/** Brands in the order a person reads them. */
export const brandsOf = (products: readonly Pick<MerchProduct, "brand">[]) =>
  [...new Set(products.map((product) => product.brand))].sort((a, b) => a.localeCompare(b, "az"))

/** Products some pharmacy has run out of, the most missing first. */
export function runOut(products: readonly MerchProduct[], rows: readonly StockRow[]) {
  return products
    .map((product) => ({ id: product.id, name: product.name, brand: product.brand, stores: rows.filter((row) => row.cells[product.id]?.quantity === 0).length }))
    .filter((product) => product.stores > 0)
    .sort((a, b) => b.stores - a.stores || a.name.localeCompare(b.name, "az"))
}

export function vinylTotals(rows: readonly Pick<VinylRow, "quantity" | "condition">[]) {
  const by = (condition: VinylCondition) => rows.reduce((sum, row) => sum + (row.condition === condition ? row.quantity : 0), 0)
  return { total: rows.reduce((sum, row) => sum + row.quantity, 0), GOOD: by("GOOD"), WORN: by("WORN"), REPLACE: by("REPLACE") }
}

export const isStandProblem = (stand: Pick<StandRow, "check">) => stand.check?.state === "BROKEN" || stand.check?.state === "MISSING"
