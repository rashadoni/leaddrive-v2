import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { layoutKey, productIds, readShelves, type Shelf } from "@/lib/mtm/planogram/shelf"

export const SHELF_PRODUCT_SELECT = {
  id: true, name: true, category: true, brand: true, isKey: true, barcode: true, widthMm: true, heightMm: true, depthMm: true, imageId: true, isSample: true, archivedAt: true,
} satisfies Prisma.MtmShelfProductSelect

export type ShelfProduct = {
  id: string
  name: string
  category: string | null
  brand: string | null
  isKey: boolean
  barcode: string | null
  widthMm: number
  heightMm: number
  depthMm: number | null
  imageId: string | null
  isSample: boolean
  archivedAt: Date | null
}

/** Archived products come too: a draft may still hold one, and its name must be said. */
export async function loadShelfProducts(orgId: string): Promise<ShelfProduct[]> {
  return prisma.mtmShelfProduct.findMany({
    where: { organizationId: orgId },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: SHELF_PRODUCT_SELECT,
  })
}

/**
 * Fingerprint of what a draft would publish. Also the products' own size, name
 * and picture: a new photo of a pack is a change the stores have not seen yet.
 */
export function publishKey(widthMm: number, shelves: readonly Shelf[], products: ReadonlyMap<string, ShelfProduct>, depthMm: number | null = null): string {
  const packs = productIds(shelves).map((id) => {
    const product = products.get(id)
    return product ? [id, product.name, product.widthMm, product.heightMm, product.imageId ?? "", ...(product.depthMm ? [product.depthMm] : [])] : [id]
  })
  return createHash("sha256").update(JSON.stringify([layoutKey(widthMm, shelves, depthMm), packs])).digest("hex")
}

type PlanogramRow = {
  id: string
  name: string
  widthMm: number
  depthMm: number | null
  section: string | null
  shelves: unknown
  revision: number
  publishedKey: string | null
  publishedNumber: number
  publishedAt: Date | null
  isSample: boolean
}

export function planogramView(row: PlanogramRow, products: ReadonlyMap<string, ShelfProduct>) {
  const shelves = readShelves(row.shelves)
  return {
    id: row.id,
    name: row.name,
    widthMm: row.widthMm,
    depthMm: row.depthMm,
    section: row.section,
    shelves,
    revision: row.revision,
    number: row.publishedNumber,
    publishedAt: row.publishedAt,
    isSample: row.isSample,
    changed: row.publishedKey !== publishKey(row.widthMm, shelves, products, row.depthMm),
  }
}
export type PlanogramView = ReturnType<typeof planogramView>
