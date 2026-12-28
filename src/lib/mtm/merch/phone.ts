import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { getMtmSettings } from "@/lib/mtm-settings"
import { customerScopeForActor } from "@/lib/mtm/field-scope"
import { tooLate } from "@/lib/mtm/planogram/visit-photo"
import { merchLevels } from "@/lib/mtm/merch/access"
import type { MerchLevel, MerchPart, StandState, VinylCondition } from "@/lib/mtm/merch/model"

/**
 * «Merçendayzinq» in the field app. Everything the agent needs for all of his
 * pharmacies comes at once and stays on the phone: in a pharmacy there may be
 * no coverage. His answers come back one part at a time, each with the moment
 * he gave it; the later one wins, whichever arrives last.
 */

const WHERE_CHECKED = ["PHARMACY", "STORE"] as const
const LAST_DAYS = 180

export type PhoneMerch = {
  enabled: boolean
  levels: Record<MerchPart, MerchLevel>
  products: { id: string; name: string; brand: string; category: string | null }[]
  stores: { id: string; stands: { id: string; name: string; givenOn: string }[]; last: Record<string, number> }[]
}
const OFF: PhoneMerch = { enabled: false, levels: { stock: "off", stands: "off", vinyl: "off" }, products: [], stores: [] }

export async function phoneMerch(orgId: string, agentId: string, now = new Date()): Promise<PhoneMerch> {
  const settings = await getMtmSettings(orgId)
  if (settings.merchandisingEnabled !== true) return OFF
  const levels = merchLevels(settings)
  const stores: { id: string }[] = await prisma.mtmCustomer.findMany({
    where: { AND: [{ organizationId: orgId, deletedAt: null, status: "ACTIVE", objectType: { in: [...WHERE_CHECKED] } }, customerScopeForActor({ agentId, role: "AGENT", scopedAgentIds: [agentId] }, now)] },
    select: { id: true },
  })
  const ids = stores.map((store) => store.id)
  const [products, stands, counts] = await Promise.all([
    levels.stock === "off" ? [] : prisma.mtmMerchProduct.findMany({
      where: { organizationId: orgId, archivedAt: null },
      orderBy: [{ brand: "asc" }, { name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, brand: true, category: true },
    }) as Promise<PhoneMerch["products"]>,
    levels.stands === "off" || !ids.length ? [] : prisma.mtmMerchStand.findMany({
      where: { organizationId: orgId, takenBackAt: null, customerId: { in: ids } },
      orderBy: [{ givenOn: "asc" }, { id: "asc" }],
      select: { id: true, name: true, givenOn: true, customerId: true },
    }) as Promise<{ id: string; name: string; givenOn: Date; customerId: string }[]>,
    // The last word about each product before the visit he is on: its own numbers are on the phone already.
    levels.stock === "off" || !ids.length ? [] : prisma.$queryRaw<{ customerId: string; productId: string; quantity: number }[]>`
      SELECT DISTINCT ON (c."customerId", c."productId") c."customerId", c."productId", c."quantity"
      FROM "mtm_merch_stock_counts" c JOIN "mtm_visits" v ON v."id" = c."visitId"
      WHERE c."organizationId" = ${orgId} AND c."customerId" IN (${Prisma.join(ids)}) AND c."madeAt" > ${new Date(now.getTime() - LAST_DAYS * 86_400_000)}
        AND v."deletedAt" IS NULL AND v."status"::text = 'CHECKED_OUT'
      ORDER BY c."customerId", c."productId", c."madeAt" DESC`,
  ])
  const last = new Map<string, Record<string, number>>()
  for (const row of counts) last.set(row.customerId, { ...last.get(row.customerId), [row.productId]: row.quantity })
  return {
    enabled: true,
    levels,
    products,
    stores: ids.map((id) => ({
      id,
      stands: stands.filter((stand) => stand.customerId === id).map((stand) => ({ id: stand.id, name: stand.name, givenOn: stand.givenOn.toISOString().slice(0, 10) })),
      last: last.get(id) ?? {},
    })),
  }
}

export type MerchReport = { visitId: string; madeAt: Date } & (
  | { part: "stock"; items: { productId: string; quantity: number }[] }
  | { part: "stands"; items: { standId: string; state: StandState; clientPhotoId: string | null }[] }
  | { part: "vinyl"; quantity: number; condition: VinylCondition | null; comment: string | null; clientPhotoId: string | null }
)
export type MerchReportResult = { ok: true; saved: number } | { ok: false; code: "DISABLED" | "VISIT_NOT_FOUND" | "VISIT_OVER" }

/** One part of one visit, whole: a number he took away is taken away here too. */
export async function saveMerchReport(orgId: string, agentId: string, input: MerchReport, now = new Date()): Promise<MerchReportResult> {
  const settings = await getMtmSettings(orgId)
  if (settings.merchandisingEnabled !== true) return { ok: false, code: "DISABLED" }
  const visit: { checkOutAt: Date | null; customerId: string } | null = await prisma.mtmVisit.findFirst({
    where: { id: input.visitId, organizationId: orgId, agentId, deletedAt: null, status: { not: "CANCELLED" } },
    select: { checkOutAt: true, customerId: true },
  })
  if (!visit) return { ok: false, code: "VISIT_NOT_FOUND" }
  if (tooLate(visit, now)) return { ok: false, code: "VISIT_OVER" }
  // A phone whose clock runs ahead must not make its first answer the last word.
  const madeAt = input.madeAt > now ? now : input.madeAt
  const own = { organizationId: orgId, visitId: input.visitId }
  const saved = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`merch:${input.part}:${input.visitId}`}, 0))`
    if (input.part === "stock") {
      if (await tx.mtmMerchStockCount.count({ where: { ...own, madeAt: { gt: madeAt } } })) return 0
      const known = new Set((await tx.mtmMerchProduct.findMany({ where: { organizationId: orgId, id: { in: input.items.map((item) => item.productId) } }, select: { id: true } })).map((row) => row.id))
      const rows = [...new Map(input.items.filter((item) => known.has(item.productId)).map((item) => [item.productId, item])).values()]
      await tx.mtmMerchStockCount.deleteMany({ where: own })
      if (rows.length) await tx.mtmMerchStockCount.createMany({ data: rows.map((row) => ({ ...own, productId: row.productId, quantity: row.quantity, customerId: visit.customerId, agentId, madeAt })) })
      return rows.length
    }
    if (input.part === "stands") {
      if (await tx.mtmMerchStandCheck.count({ where: { ...own, madeAt: { gt: madeAt } } })) return 0
      // Only a stand of this very pharmacy: an answer about another one would be a lie in the report.
      const known = new Set((await tx.mtmMerchStand.findMany({ where: { organizationId: orgId, customerId: visit.customerId, id: { in: input.items.map((item) => item.standId) } }, select: { id: true } })).map((row) => row.id))
      const rows = [...new Map(input.items.filter((item) => known.has(item.standId)).map((item) => [item.standId, item])).values()]
      await tx.mtmMerchStandCheck.deleteMany({ where: own })
      if (rows.length) await tx.mtmMerchStandCheck.createMany({ data: rows.map((row) => ({ ...own, standId: row.standId, state: row.state, clientPhotoId: row.clientPhotoId, agentId, madeAt })) })
      return rows.length
    }
    if (await tx.mtmMerchVinylCheck.count({ where: { ...own, madeAt: { gt: madeAt } } })) return 0
    await tx.mtmMerchVinylCheck.deleteMany({ where: own })
    await tx.mtmMerchVinylCheck.create({
      data: { ...own, customerId: visit.customerId, agentId, quantity: input.quantity, condition: input.quantity > 0 ? input.condition : null, comment: input.comment, clientPhotoId: input.clientPhotoId, madeAt },
    })
    return 1
  })
  return { ok: true, saved }
}
