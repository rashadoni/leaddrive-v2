import { PLANOGRAM_LIMITS as L, packMisfit, type PackMisfit, type PackSize, type Shelf } from "@/lib/mtm/planogram/shelf"

/**
 * «Lay it out for me»: which product stands where, and how wide. The idea is
 * the owner's own (LeadShelf, planAutoPlacementInZone); what that one got wrong
 * is done the other way here:
 *  - the main products went to the top shelf — they go to the eye level;
 *  - every product stood once, three packs wide at most, and the shelf was left
 *    half empty — here a shelf is widened until nothing more fits on it;
 *  - a product kept its neighbours by chance — a category stays together.
 *
 * Pure, and the same answer for the same input: nothing random, no clock.
 */
export type AutoProduct = PackSize & { id: string; category: string | null; brand: string | null; isKey: boolean }
export type Rejected = { productId: string; code: PackMisfit["code"] | "NO_ROOM" }
export type AutoLayout = { shelves: Shelf[]; rejected: Rejected[] }

/** Shelves by how well they are seen: the eye level, then its neighbours, the upper of two first. */
export function shelvesByEye(count: number): number[] {
  const eye = Math.floor(count / 3)
  return Array.from({ length: count }, (_, index) => index).sort((a, b) => Math.abs(a - eye) - Math.abs(b - eye) || a - b)
}

const words = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1)
/** How products stand beside each other: a category together, a brand within it, the main ones first, then the taller. */
const beside = (a: AutoProduct, b: AutoProduct) =>
  words(a.category, b.category) || words(a.brand, b.brand) || Number(b.isKey) - Number(a.isKey) || b.heightMm - a.heightMm || words(a.id, b.id)

export function autoLayout(
  rack: { widthMm: number; depthMm: number | null; shelves: readonly Pick<Shelf, "heightMm">[] },
  products: readonly AutoProduct[],
): AutoLayout {
  const rows = rack.shelves.map((shelf) => ({ shelf, used: 0, items: new Map<string, { product: AutoProduct; facings: number }>() }))
  const eyes = shelvesByEye(rows.length)
  const sorted = [...products].sort(beside)
  const fits = (product: AutoProduct, row: (typeof rows)[number]) =>
    !packMisfit(product, row.shelf, rack.depthMm) && row.used + product.widthMm <= rack.widthMm && row.items.size < L.maxPlacesPerShelf
  const put = (product: AutoProduct, row: (typeof rows)[number]) => {
    const item = row.items.get(product.id) ?? { product, facings: 0 }
    item.facings += 1
    row.used += product.widthMm
    row.items.set(product.id, item)
  }

  // Once each. A shelf takes its share and the next one begins, so that the last shelf is not left bare.
  const share = sorted.reduce((sum, product) => sum + product.widthMm, 0) / Math.max(1, rows.length)
  const rejected: Rejected[] = []
  for (const main of [true, false]) {
    let at = 0
    for (const product of sorted.filter((row) => row.isKey === main)) {
      const standing = eyes.map((index) => rows[index]).filter((row) => fits(product, row))
      if (!standing.length) {
        const misfits = rack.shelves.map((shelf) => packMisfit(product, shelf, rack.depthMm))
        rejected.push({ productId: product.id, code: misfits.every(Boolean) ? misfits[0]!.code : "NO_ROOM" })
        continue
      }
      // The main ones crowd towards the eye level; the others go on where their category began.
      const open = (row: (typeof rows)[number]) => row.used < share || row.used === 0
      const order = main ? standing : [...standing].sort((a, b) => Number(eyes.indexOf(rows.indexOf(a)) < at) - Number(eyes.indexOf(rows.indexOf(b)) < at))
      const row = order.find(open) ?? [...standing].sort((a, b) => a.used - b.used)[0]
      if (!main) at = eyes.indexOf(rows.indexOf(row))
      put(product, row)
    }
  }

  // A shelf with nothing on it (few products, many shelves) repeats what stands elsewhere.
  for (const index of eyes) {
    if (rows[index].items.size) continue
    for (const product of [...sorted].sort((a, b) => Number(b.isKey) - Number(a.isKey))) if (fits(product, rows[index])) put(product, rows[index])
  }

  // Then wider, one pack at a time, to whoever has least for its weight — until the shelf is full.
  for (const row of rows) {
    const weight = (item: { product: AutoProduct; facings: number }) => item.facings / (item.product.isKey ? 2 : 1)
    for (;;) {
      const next = [...row.items.values()]
        .filter((item) => row.used + item.product.widthMm <= rack.widthMm && item.facings < L.maxFacings)
        .sort((a, b) => weight(a) - weight(b) || beside(a.product, b.product))[0]
      if (!next) break
      put(next.product, row)
    }
  }

  return {
    shelves: rows.map((row) => ({
      ...(row.shelf.heightMm ? { heightMm: row.shelf.heightMm } : {}),
      items: [...row.items.values()].sort((a, b) => beside(a.product, b.product)).map(({ product, facings }) => ({ productId: product.id, facings })),
    })),
    rejected,
  }
}
