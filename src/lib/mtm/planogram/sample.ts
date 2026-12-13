import type { Prisma } from "@prisma/client"
import sharp from "sharp"
import { createHash } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { loadOrganizationLocale } from "@/lib/ticketing/customer-locale"
import { productIds, readShelves } from "@/lib/mtm/planogram/shelf"
import { SAMPLE_GROUPS, SAMPLE_PACKS, SAMPLE_PICTURE_B64, SAMPLE_PLANOGRAMS } from "@/lib/mtm/planogram/sample-packs"
import { planogramLocale } from "@/lib/mtm/planogram/words"

/** Two of them show what «a main product» does when the example is laid out automatically. */
const KEY_PACKS: ReadonlySet<string> = new Set(["cvit", "omeqa"])

/**
 * The example set: packs and two draft shelves, so the section can be shown
 * and tried before anybody photographed a product. Nothing is published to
 * stores, and «remove the example» takes away what no own planogram uses.
 */
export async function addSample(orgId: string, userId: string | null): Promise<{ products: number }> {
  const language = { az: 0, ru: 1, en: 2 }[planogramLocale(await loadOrganizationLocale(orgId))] as 0 | 1 | 2
  const picture = Buffer.from(SAMPLE_PICTURE_B64, "base64")
  const cuts = await Promise.all(SAMPLE_PACKS.map(async (pack) => {
    const [left, top, width, height] = pack.cut
    const data = await sharp(picture).extract({ left, top, width, height }).webp({ quality: 88, alphaQuality: 92 }).toBuffer()
    return { pack, data, sha256: createHash("sha256").update(data).digest("hex"), width, height }
  }))
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`planogram-sample:${orgId}`}, 0))`
    await tx.mtmShelfImage.createMany({
      data: cuts.map(({ data, sha256, width, height }) => ({ organizationId: orgId, sha256, widthPx: width, heightPx: height, data: new Uint8Array(data) })),
      skipDuplicates: true,
    })
    const images = new Map((await tx.mtmShelfImage.findMany({
      where: { organizationId: orgId, sha256: { in: cuts.map((cut) => cut.sha256) } },
      select: { id: true, sha256: true },
    })).map((row) => [row.sha256, row.id]))
    const live = new Map((await tx.mtmShelfProduct.findMany({ where: { organizationId: orgId, archivedAt: null }, select: { id: true, name: true } })).map((row) => [row.name, row.id]))
    const ids = new Map<string, string>()
    let added = 0
    for (const { pack, sha256 } of cuts) {
      const name = pack.names[language]
      const known = live.get(name)
      if (known) {
        ids.set(pack.key, known)
        continue
      }
      const product = await tx.mtmShelfProduct.create({
        data: {
          organizationId: orgId, name, category: SAMPLE_GROUPS[pack.group][language], widthMm: pack.widthMm, heightMm: pack.heightMm, depthMm: Math.min(pack.widthMm, 60), isKey: KEY_PACKS.has(pack.key),
          imageId: images.get(sha256), isSample: true, createdByUserId: userId,
        },
        select: { id: true },
      })
      ids.set(pack.key, product.id)
      added += 1
    }
    const names = new Set((await tx.mtmPlanogram.findMany({ where: { organizationId: orgId, archivedAt: null }, select: { name: true } })).map((row) => row.name))
    for (const planogram of SAMPLE_PLANOGRAMS) {
      const name = planogram.names[language]
      if (names.has(name)) continue
      await tx.mtmPlanogram.create({
        data: {
          organizationId: orgId, name, widthMm: planogram.widthMm, depthMm: 300, isSample: true, createdByUserId: userId,
          shelves: planogram.shelves.map((shelf) => ({ items: shelf.map(([key, facings]) => ({ productId: ids.get(key)!, facings })) })),
        },
      })
    }
    return { products: added }
  }, { timeout: 20_000 })
}

/** Example shelves nobody published go away; example packs stay only where an own planogram holds them. */
export async function removeSample(orgId: string, now = new Date()): Promise<void> {
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.mtmPlanogram.deleteMany({ where: { organizationId: orgId, isSample: true, publishedNumber: 0 } })
    const rest = await tx.mtmPlanogram.findMany({ where: { organizationId: orgId, archivedAt: null }, select: { shelves: true } })
    const used = new Set(rest.flatMap((row) => productIds(readShelves(row.shelves))))
    await tx.mtmShelfProduct.updateMany({ where: { organizationId: orgId, isSample: true, archivedAt: null, id: { notIn: [...used] } }, data: { archivedAt: now } })
    await tx.mtmShelfProduct.updateMany({ where: { organizationId: orgId, isSample: true, id: { in: [...used] } }, data: { isSample: false } })
  })
}
