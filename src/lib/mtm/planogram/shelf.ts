/**
 * A planogram's shelf in millimetres: what stands where, what still fits, and
 * how far a photo is from it. Pure: the editor, the routes, the PDF and the
 * check screen all count with these functions, so a figure on a screen is the
 * figure the server stores.
 *
 * Not `lib/consumer-goods/planogram-scorer.ts`: that one scores an audit of a
 * trade promotion by product codes and knows nothing of places on a shelf.
 */

export const PLANOGRAM_LIMITS = {
  minWidthMm: 200,
  maxWidthMm: 4000,
  widthStepMm: 50,
  maxShelves: 10,
  maxPlacesPerShelf: 60,
  maxFacings: 60,
  minPackMm: 10,
  maxPackMm: 1000,
} as const

export type ShelfPlace = { productId: string; facings: number }
export type Shelf = { items: ShelfPlace[] }
export type PackSize = { widthMm: number; heightMm: number }
export type Sizes = Readonly<Record<string, PackSize>>

/** A place of a published version: the product as it was on that day. */
export type VersionPlace = ShelfPlace & PackSize & { name: string; barcode: string | null; imageId: string | null }
export type VersionShelf = { items: VersionPlace[] }

/** Sizes of the products that can still be put on a shelf. */
export const sizesFrom = (products: readonly (PackSize & { id: string; archivedAt: Date | string | null })[]): Sizes =>
  Object.fromEntries(products.filter((product) => !product.archivedAt).map((product) => [product.id, product]))

/** Shelves as stored; anything that is not one becomes an empty shelf list. */
export function readShelves(value: unknown): Shelf[] {
  if (!Array.isArray(value)) return []
  return value.map((shelf) => ({
    items: (Array.isArray((shelf as Shelf | null)?.items) ? (shelf as Shelf).items : [])
      .filter((item) => typeof item?.productId === "string" && Number.isInteger(item.facings) && item.facings > 0)
      .map((item) => ({ productId: item.productId, facings: item.facings })),
  }))
}

export function readVersionShelves(value: unknown): VersionShelf[] {
  return Array.isArray(value) ? (value as VersionShelf[]) : []
}

export function versionSizes(shelves: readonly VersionShelf[]): Sizes {
  return Object.fromEntries(shelves.flatMap((shelf) => shelf.items.map((item) => [item.productId, item])))
}

export function usedWidthMm(shelf: Shelf, sizes: Sizes): number {
  return shelf.items.reduce((sum, item) => sum + (sizes[item.productId]?.widthMm ?? 0) * item.facings, 0)
}

export function freeWidthMm(shelf: Shelf, widthMm: number, sizes: Sizes): number {
  return widthMm - usedWidthMm(shelf, sizes)
}

export function totalFacings(shelves: readonly Shelf[]): number {
  return shelves.reduce((sum, shelf) => sum + shelf.items.reduce((inner, item) => inner + item.facings, 0), 0)
}

export function productIds(shelves: readonly Shelf[]): string[] {
  return [...new Set(shelves.flatMap((shelf) => shelf.items.map((item) => item.productId)))]
}

/** Two drafts with the same key put the same packs in the same places. */
export function layoutKey(widthMm: number, shelves: readonly Shelf[]): string {
  return `${widthMm}|${shelves.map((shelf) => shelf.items.map((item) => `${item.productId}*${item.facings}`).join(",")).join("/")}`
}

export type LayoutProblem =
  | { code: "EMPTY" }
  | { code: "SIZE" }
  | { code: "UNKNOWN_PRODUCT"; productId: string }
  | { code: "NO_ROOM"; shelf: number; missingMm: number }

/**
 * Why a layout cannot be stored, or null. An empty shelf is fine in a draft;
 * `publish` also asks for at least one pack.
 */
export function layoutProblem(widthMm: number, shelves: readonly Shelf[], sizes: Sizes, publish = false): LayoutProblem | null {
  const L = PLANOGRAM_LIMITS
  if (!Number.isInteger(widthMm) || widthMm < L.minWidthMm || widthMm > L.maxWidthMm) return { code: "SIZE" }
  if (shelves.length < 1 || shelves.length > L.maxShelves) return { code: "SIZE" }
  for (const [index, shelf] of shelves.entries()) {
    if (shelf.items.length > L.maxPlacesPerShelf) return { code: "SIZE" }
    for (const item of shelf.items) {
      if (!sizes[item.productId]) return { code: "UNKNOWN_PRODUCT", productId: item.productId }
      if (!Number.isInteger(item.facings) || item.facings < 1 || item.facings > L.maxFacings) return { code: "SIZE" }
    }
    const free = freeWidthMm(shelf, widthMm, sizes)
    if (free < 0) return { code: "NO_ROOM", shelf: index, missingMm: -free }
  }
  if (publish && totalFacings(shelves) === 0) return { code: "EMPTY" }
  return null
}

/** The rack is drawn with each shelf as high as its tallest pack asks. */
export const RACK = { boardMm: 18, uprightMm: 12, topMm: 14, headroomMm: 24, minShelfMm: 112 } as const

export function shelfHeightsMm(shelves: readonly Shelf[], sizes: Sizes): number[] {
  return shelves.map((shelf) =>
    Math.max(RACK.minShelfMm, ...shelf.items.map((item) => (sizes[item.productId]?.heightMm ?? 0) + RACK.headroomMm)) + RACK.boardMm)
}

export type RackRow = { top: number; floor: number; height: number; places: { x: number; width: number; place: ShelfPlace }[] }

/** Where everything is drawn, in millimetres of the rack's picture — one layout for the screen and the PDF. */
export function rackLayout(shelves: readonly Shelf[], widthMm: number, sizes: Sizes): { width: number; height: number; rows: RackRow[] } {
  let y = 8
  const rows = shelfHeightsMm(shelves, sizes).map((height, index) => {
    let x: number = RACK.uprightMm
    const places = shelves[index].items.map((place) => {
      const width = (sizes[place.productId]?.widthMm ?? 0) * place.facings
      x += width
      return { x: x - width, width, place }
    })
    const row = { top: y, floor: y + height - RACK.boardMm, height, places }
    y += height
    return row
  })
  return { width: widthMm + 2 * RACK.uprightMm, height: y + RACK.topMm - 8, rows }
}

/* ---- what the check of a photo says ---- */

export const MARK_TYPES = ["MISSING", "FEW", "OTHER"] as const
export type MarkType = (typeof MARK_TYPES)[number]
/** `present` — how many packs of the planned product do stand there. */
export type Mark = { type: MarkType; present: number }
export type Marks = Record<string, Mark>

export const placeKey = (shelf: number, place: number) => `${shelf}:${place}`

export function placeAt<T extends ShelfPlace>(shelves: readonly { items: T[] }[], key: string): T | null {
  const [shelf, place] = key.split(":").map(Number)
  return shelves[shelf]?.items[place] ?? null
}

/** The mark a first press makes: one pack short, or one place taken by another product. */
export function newMark(type: MarkType, facings: number): Mark {
  return { type, present: type === "MISSING" ? 0 : Math.max(type === "FEW" ? 1 : 0, facings - 1) }
}

/** Marks that fit this version, or null when any of them does not. */
export function readMarks(value: unknown, shelves: readonly Shelf[]): Marks | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const marks: Marks = {}
  for (const [key, raw] of Object.entries(value as Record<string, Partial<Mark>>)) {
    const place = /^\d{1,2}:\d{1,2}$/.test(key) ? placeAt(shelves, key) : null
    if (!place || !raw || !MARK_TYPES.includes(raw.type as MarkType) || !Number.isInteger(raw.present)) return null
    const type = raw.type as MarkType
    const present = raw.present as number
    const fits = type === "MISSING" ? present === 0 : present >= (type === "FEW" ? 1 : 0) && present < place.facings
    if (!fits) return null
    marks[key] = { type, present }
  }
  return marks
}

export type Score = { expected: number; present: number; percent: number }

export const percentOf = (present: number, expected: number) =>
  expected > 0 ? (present === expected ? 100 : Math.min(99, Math.round((100 * present) / expected))) : 0

export function scoreOf(shelves: readonly Shelf[], marks: Marks): Score {
  const expected = totalFacings(shelves)
  const lost = Object.entries(marks).reduce((sum, [key, mark]) => sum + Math.max(0, (placeAt(shelves, key)?.facings ?? 0) - mark.present), 0)
  const present = Math.max(0, expected - lost)
  return { expected, present, percent: percentOf(present, expected) }
}
