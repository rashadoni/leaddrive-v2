/** The barcodes of the products (`pos_barcodes`): one list for «Kassa» and «Anbar» (ERP card 047e, rule B-611). */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { readBarcode, sameCodes } from "@/lib/products/barcode"

export type BarcodeGiven = { kind: "kept"; code: string } | { kind: "bad_code" } | { kind: "unknown_product" } | { kind: "taken"; productName: string }

/** Whose code it is; null — nobody's. A code of a product that is gone is nobody's too. */
export async function productOfBarcode(orgId: string, said: unknown): Promise<{ id: string; name: string } | null> {
  const code = readBarcode(said)
  if (!code) return null
  const rows: { productId: string }[] = await prisma.posBarcode.findMany({ where: { organizationId: orgId, code: { in: sameCodes(code) } }, select: { productId: true } })
  return rows.length ? prisma.product.findFirst({ where: { organizationId: orgId, id: { in: rows.map((row) => row.productId) } }, select: { id: true, name: true } }) : null
}

/** One code — one product of the company: a code another product carries is refused by that product's name. */
export async function giveBarcode(orgId: string, productId: string, said: unknown): Promise<BarcodeGiven> {
  const code = readBarcode(said)
  if (!code) return { kind: "bad_code" }
  const product: { id: string } | null = await prisma.product.findFirst({ where: { id: productId, organizationId: orgId }, select: { id: true } })
  if (!product) return { kind: "unknown_product" }
  const standing = await productOfBarcode(orgId, code)
  if (standing) return standing.id === productId ? { kind: "kept", code } : { kind: "taken", productName: standing.name }
  // The product it named is gone: the code is free again. Asked in the same breath as it is taken off: somebody may have given it to a product a moment ago.
  await prisma.$executeRaw`
    DELETE FROM "pos_barcodes" b WHERE b."organizationId" = ${orgId} AND b."code" IN (${Prisma.join(sameCodes(code))})
       AND NOT EXISTS (SELECT 1 FROM "products" p WHERE p."organizationId" = b."organizationId" AND p."id" = b."productId")`
  try {
    await prisma.posBarcode.create({ data: { organizationId: orgId, code, productId } })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error
    // Two presses at once: the other one wrote it. Whose it is now is read again.
    const now = await productOfBarcode(orgId, code)
    if (now && now.id !== productId) return { kind: "taken", productName: now.name }
  }
  return { kind: "kept", code }
}

export interface ProductBarcode { code: string; since: string }
/** The codes of each product, the oldest first. */
export async function barcodesOf(orgId: string, productIds: readonly string[]): Promise<Map<string, ProductBarcode[]>> {
  const rows: { productId: string; code: string; createdAt: Date }[] = productIds.length
    ? await prisma.posBarcode.findMany({ where: { organizationId: orgId, productId: { in: [...productIds] } }, orderBy: [{ createdAt: "asc" }, { code: "asc" }], select: { productId: true, code: true, createdAt: true } })
    : []
  const by = new Map<string, ProductBarcode[]>()
  for (const row of rows) by.set(row.productId, [...(by.get(row.productId) ?? []), { code: row.code, since: row.createdAt.toISOString().slice(0, 10) }])
  return by
}
