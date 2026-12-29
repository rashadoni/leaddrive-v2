/**
 * Barcodes on the warehouse (ERP card 047e, rules B-611–B-618): the item a scanned code stands for, what to offer for
 * a code nobody has yet, a code of the company's own, the labels of a document or of an item. The list of codes is the
 * one of the cash desk (`lib/pos/barcodes-store.ts`).
 */
import { prisma } from "@/lib/prisma"
import type { DocumentKind } from "@/lib/erp/documents"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { labelsFor, type LabelRow } from "@/lib/erp/labels"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { StepItem } from "@/lib/erp/warehouse-work"
import { stepItems } from "@/lib/erp/warehouse-work-store"
import { isOwnCode, OWN_CODE_LAST, ownCode, readBarcode, sameCodes } from "@/lib/products/barcode"
import { barcodesOf, giveBarcode, productOfBarcode } from "@/lib/pos/barcodes-store"

export interface Scanned {
  item: StepItem | null
  /** A code nobody has: what this supplier brings and has no code yet, the most usual first. */
  offered: StepItem[]
}
const OFFERED = 5

/** The item of a code, as the goods of a document's second step are read: with its price and what the warehouse holds. */
export async function scanItem(orgId: string, kind: DocumentKind, place: { legalEntityId: string; warehouseId: string; at: string }, said: string, counterpartyId: string | undefined, seesPrice: boolean): Promise<Scanned> {
  if (!readBarcode(said)) throw new ErpRefusal("CODE_INVALID", 400)
  const product = await productOfBarcode(orgId, said)
  if (product) {
    const [item] = (await stepItems(orgId, kind, place, { only: product.id }, seesPrice)).items
    // A service, or an item taken out of use: it is not kept on the warehouse.
    if (!item) throw new ErpRefusal("CODE_NOT_GOODS", 409, { name: product.name })
    return { item, offered: [] }
  }
  const usual = (await stepItems(orgId, kind, place, { counterpartyId }, seesPrice)).items.filter((one) => one.usual)
  const coded = await barcodesOf(orgId, usual.map((one) => one.id))
  return { item: null, offered: usual.filter((one) => !coded.has(one.id)).slice(0, OFFERED) }
}

export interface ItemCode { code: string; since: string; own: boolean }
export async function readItemCodes(orgId: string, itemId: string): Promise<ItemCode[]> {
  return ((await barcodesOf(orgId, [itemId])).get(itemId) ?? []).map((one) => ({ ...one, own: isOwnCode(one.code) }))
}

export async function giveCode(orgId: string, itemId: string, said: string): Promise<ItemCode[]> {
  const given = await giveBarcode(orgId, itemId, said)
  if (given.kind === "bad_code") throw new ErpRefusal("CODE_INVALID", 400)
  if (given.kind === "unknown_product") throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  if (given.kind === "taken") throw new ErpRefusal("CODE_TAKEN", 409, { name: given.productName })
  return readItemCodes(orgId, itemId)
}
export async function takeCodeOff(orgId: string, itemId: string, said: string): Promise<ItemCode[]> {
  await prisma.posBarcode.deleteMany({ where: { organizationId: orgId, productId: itemId, code: { in: sameCodes(said) } } })
  return readItemCodes(orgId, itemId)
}

/**
 * A code of the company's own for each item that has none of its own yet. The numbers are taken from the counter in one
 * go, so two people never get the same; a number somebody has already typed by hand is passed over.
 */
export async function giveOwnCodes(orgId: string, itemIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(itemIds)]
  const products: { id: string }[] = await prisma.product.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true } })
  if (products.length !== ids.length) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  return prisma.$transaction(async (tx: typeof prisma) => {
    // The counter's row is held to the end: whoever asks for the same item at the same moment reads the code just made.
    await tx.$executeRaw`INSERT INTO "erp_posting_settings" ("organizationId", "updatedAt") VALUES (${orgId}, now()) ON CONFLICT ("organizationId") DO NOTHING`
    const [counter] = (await tx.$queryRaw`SELECT "lastItemCode" AS "last" FROM "erp_posting_settings" WHERE "organizationId" = ${orgId} FOR UPDATE`) as { last: number }[]
    const codes: { productId: string; code: string }[] = await tx.posBarcode.findMany({ where: { organizationId: orgId, productId: { in: ids } }, orderBy: { createdAt: "asc" }, select: { productId: true, code: true } })
    const given = new Map<string, string>()
    for (const { productId, code } of codes) if (isOwnCode(code) && !given.has(productId)) given.set(productId, code)
    let last = counter.last
    for (let waiting = ids.filter((id) => !given.has(id)); waiting.length; waiting = waiting.filter((id) => !given.has(id))) {
      const rows = waiting.map((productId, index) => ({ organizationId: orgId, productId, code: ownCode(last + 1 + index) }))
      last += rows.length
      if (last > OWN_CODE_LAST) throw new ErpRefusal("CODES_ENDED", 409)
      await tx.posBarcode.createMany({ data: rows, skipDuplicates: true })
      const written: { productId: string; code: string }[] = await tx.posBarcode.findMany({ where: { organizationId: orgId, code: { in: rows.map((row) => row.code) } }, select: { productId: true, code: true } })
      for (const row of rows) if (written.some((one) => one.code === row.code && one.productId === row.productId)) given.set(row.productId, row.code)
    }
    if (last > counter.last) await tx.$executeRaw`UPDATE "erp_posting_settings" SET "lastItemCode" = ${last}, "updatedAt" = now() WHERE "organizationId" = ${orgId}`
    return given
  })
}

/** The goods to print labels for: of a document — as many as it brought, of an item — one. */
export async function readLabels(orgId: string, asked: { documentId?: string; itemIds?: readonly string[] }, seesPrice: boolean): Promise<LabelRow[]> {
  const lines = asked.documentId
    ? (await prisma.$queryRaw`
        SELECT l."itemId", SUM(l."quantity")::text AS "quantity", MIN(l."lineNo")::int AS "no" FROM "erp_document_lines" l
          JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId"
         WHERE l."organizationId" = ${orgId} AND l."documentId" = ${asked.documentId} AND d."state" <> 'marked' AND (l."part" IS NULL OR l."part" = 'product')
         GROUP BY l."itemId" ORDER BY 3`) as { itemId: string; quantity: string }[]
    : (asked.itemIds ?? []).map((itemId) => ({ itemId, quantity: "1" }))
  const ids = lines.map((line) => line.itemId)
  const [products, codes]: [{ id: string; name: string; unit: string | null; price: unknown; priceMode: string; erpKind: string | null }[], Awaited<ReturnType<typeof barcodesOf>>] = await Promise.all([
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true, unit: true, price: true, priceMode: true, erpKind: true } }), barcodesOf(orgId, ids),
  ])
  return lines.flatMap((line) => {
    const product = products.find((one) => one.id === line.itemId)
    if (!product || product.erpKind === "services") return []
    // The code of the trade is the one on the box; the company's own stands where there is no other.
    const known = codes.get(product.id) ?? []
    const code = (known.find((one) => !isOwnCode(one.code)) ?? known[0])?.code ?? null
    const price = seesPrice && product.priceMode === "fixed" && Number(product.price) > 0 ? fromUnits(toUnits(Number(product.price).toFixed(2), SCALE.money), SCALE.money) : null
    return [{ itemId: product.id, name: product.name, unit: product.unit ?? "", code, price, count: labelsFor(line.quantity) }]
  })
}
