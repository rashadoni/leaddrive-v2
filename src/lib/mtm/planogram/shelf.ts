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
  minShelfHeightMm: 50,
  maxShelfHeightMm: 2000,
  heightStepMm: 10,
  minDepthMm: 100,
  maxDepthMm: 1500,
  depthStepMm: 50,
} as const

export type ShelfPlace = { productId: string; facings: number }
/** `heightMm` — the clear height over the board; without it the shelf is as high as its packs ask. */
export type Shelf = { items: ShelfPlace[]; heightMm?: number | null }
export type PackSize = { widthMm: number; heightMm: number; depthMm?: number | null }
export type Sizes = Readonly<Record<string, PackSize>>

/** A place of a published version: the product as it was on that day. */
export type VersionPlace = ShelfPlace & PackSize & { name: string; barcode: string | null; imageId: string | null }
export type VersionShelf = { items: VersionPlace[]; heightMm?: number | null }

/** Sizes of the products that can still be put on a shelf. */
export const sizesFrom = (products: readonly (PackSize & { id: string; archivedAt: Date | string | null })[]): Sizes =>
  Object.fromEntries(products.filter((product) => !product.archivedAt).map((product) => [product.id, product]))

/** Shelves as stored; anything that is not one becomes an empty shelf list. */
export function readShelves(value: unknown): Shelf[] {
  if (!Array.isArray(value)) return []
  return value.map((shelf) => ({
    ...(Number.isInteger((shelf as Shelf | null)?.heightMm) ? { heightMm: (shelf as Shelf).heightMm } : {}),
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
export function layoutKey(widthMm: number, shelves: readonly Shelf[], depthMm: number | null = null): string {
  const shelf = (row: Shelf) => `${row.heightMm ? `${row.heightMm}^` : ""}${row.items.map((item) => `${item.productId}*${item.facings}`).join(",")}`
  return `${widthMm}${depthMm ? `x${depthMm}` : ""}|${shelves.map(shelf).join("/")}`
}

/** Why a pack cannot stand on this shelf at all, however much room is left beside it. */
export type PackMisfit = { code: "TOO_TALL" | "TOO_DEEP"; missingMm: number }

export function packMisfit(size: PackSize | undefined, shelf: Pick<Shelf, "heightMm">, depthMm: number | null): PackMisfit | null {
  if (!size) return null
  if (shelf.heightMm && size.heightMm > shelf.heightMm) return { code: "TOO_TALL", missingMm: size.heightMm - shelf.heightMm }
  if (depthMm && size.depthMm && size.depthMm > depthMm) return { code: "TOO_DEEP", missingMm: size.depthMm - depthMm }
  return null
}

/** Packs one behind another at one facing; null while a depth is not known. */
export function packsDeep(size: PackSize | undefined, depthMm: number | null): number | null {
  return size?.depthMm && depthMm ? Math.floor(depthMm / size.depthMm) : null
}

/** How many packs fill a full shelf, and how many products have no depth to count by. */
export function fullShelf(shelves: readonly Shelf[], sizes: Sizes, depthMm: number | null): { packs: number; unknown: number } {
  let packs = 0
  const unknown = new Set<string>()
  for (const item of shelves.flatMap((shelf) => shelf.items)) {
    const deep = packsDeep(sizes[item.productId], depthMm)
    if (deep === null) unknown.add(item.productId)
    else packs += deep * item.facings
  }
  return { packs, unknown: unknown.size }
}

export type LayoutProblem =
  | { code: "EMPTY" }
  | { code: "SIZE" }
  | { code: "UNKNOWN_PRODUCT"; productId: string }
  | { code: "NO_ROOM"; shelf: number; missingMm: number }
  | (PackMisfit & { shelf: number; productId: string })

/** Reasons a draft may be kept with and only publishing refuses: a product's size changed since it was put. */
export const DRAFT_MAY_HAVE: readonly LayoutProblem["code"][] = ["NO_ROOM", "TOO_TALL", "TOO_DEEP"]

/**
 * Why a layout cannot be stored, or null. An empty shelf is fine in a draft;
 * `publish` also asks for at least one pack.
 */
export function layoutProblem(widthMm: number, shelves: readonly Shelf[], sizes: Sizes, publish = false, depthMm: number | null = null): LayoutProblem | null {
  const L = PLANOGRAM_LIMITS
  let full: LayoutProblem | null = null
  if (!Number.isInteger(widthMm) || widthMm < L.minWidthMm || widthMm > L.maxWidthMm) return { code: "SIZE" }
  if (shelves.length < 1 || shelves.length > L.maxShelves) return { code: "SIZE" }
  for (const [index, shelf] of shelves.entries()) {
    if (shelf.items.length > L.maxPlacesPerShelf) return { code: "SIZE" }
    for (const item of shelf.items) {
      if (!sizes[item.productId]) return { code: "UNKNOWN_PRODUCT", productId: item.productId }
      if (!Number.isInteger(item.facings) || item.facings < 1 || item.facings > L.maxFacings) return { code: "SIZE" }
    }
    const free = freeWidthMm(shelf, widthMm, sizes)
    const misfit = shelf.items.map((item) => ({ productId: item.productId, why: packMisfit(sizes[item.productId], shelf, depthMm) })).find((row) => row.why)
    if (misfit?.why) full ??= { ...misfit.why, shelf: index, productId: misfit.productId }
    if (free < 0) full ??= { code: "NO_ROOM", shelf: index, missingMm: -free }
  }
  // A shelf that is merely too full must not hide one that cannot be stored at all.
  if (full) return full
  if (publish && totalFacings(shelves) === 0) return { code: "EMPTY" }
  return null
}

/** A shelf is drawn at its own height; one without a height — as high as its tallest pack asks. */
export const RACK = { boardMm: 18, uprightMm: 12, topMm: 14, headroomMm: 24, minShelfMm: 112 } as const

export function shelfHeightsMm(shelves: readonly Shelf[], sizes: Sizes): number[] {
  return shelves.map((shelf) =>
    // A pack that outgrew its shelf is still drawn whole: the warning beside the rack says what is wrong.
    Math.max(shelf.heightMm || RACK.minShelfMm, ...shelf.items.map((item) => (sizes[item.productId]?.heightMm ?? 0) + (shelf.heightMm ? 0 : RACK.headroomMm))) + RACK.boardMm)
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

/* ---- whose packs stand there ---- */

/** Competitors' packs on the photo, and own packs that stand there outside the plan. */
export type ShelfCount = { rival: number; extraOwn: number }

/**
 * The share of the shelf own packs hold. An own pack outside the plan is own:
 * a count that calls whatever is not planned a competitor's is wrong exactly
 * where the shelf was filled with more of ours. Null — nothing to divide.
 */
export function ownShare(present: number, count: ShelfCount | null): number | null {
  if (!count) return null
  const own = present + count.extraOwn
  return own + count.rival > 0 ? percentOf(own, own + count.rival) : null
}
