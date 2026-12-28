import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { writeMtmAudit } from "@/lib/mtm-audit"
import { customersInReach, type MerchContext } from "@/lib/mtm/merch/access"
import { merchCatalog } from "@/lib/mtm/merch/catalog"
import { MERCH_LIMITS } from "@/lib/mtm/merch/model"

/** What the office changes: which products are counted, and which stands were given. */

type Refusal = { ok: false; status: number; code: string }
const no = (status: number, code: string): Refusal => ({ ok: false, status, code })

const audit = (ctx: MerchContext, action: string, entity: string, entityId: string, newData: unknown, oldData?: unknown) =>
  writeMtmAudit({ organizationId: ctx.orgId, agentId: null, actorUserId: ctx.auth.userId || null, action, entity, entityId, oldData, newData })

export async function searchMerchCatalog(orgId: string, text: string) {
  const catalog = await merchCatalog(orgId)
  if (!catalog) return { from1c: true, available: false, items: [] }
  const rows = text.trim().length < 2 ? [] : await catalog.search(text, { typed: true, limit: 30 })
  const have: { externalId: string | null }[] = rows.length ? await prisma.mtmMerchProduct.findMany({
    where: { organizationId: orgId, archivedAt: null, source: catalog.key, externalId: { in: rows.map((row) => row.externalId) } }, select: { externalId: true },
  }) : []
  const added = new Set(have.map((row) => row.externalId))
  return { from1c: catalog.from1c, available: true, items: rows.map((row) => ({ externalId: row.externalId, name: row.name, itemCode: row.itemCode, added: added.has(row.externalId) })) }
}

export async function addMerchProducts(ctx: MerchContext, input: { brand: string; category?: string | null; externalIds: string[]; name?: string }) {
  const base = { organizationId: ctx.orgId, brand: input.brand, category: input.category || null, createdByUserId: ctx.auth.userId || null }
  let rows: Prisma.MtmMerchProductCreateManyInput[]
  if (input.name !== undefined) rows = [{ ...base, name: input.name }]
  else {
    const catalog = await merchCatalog(ctx.orgId)
    if (!catalog) return no(503, "MTM_MERCH_CATALOG_UNAVAILABLE")
    const found = await catalog.find(input.externalIds)
    rows = [...new Set(input.externalIds)].flatMap((externalId) => {
      const item = found.get(externalId)
      return item ? [{ ...base, source: catalog.key, externalId, itemCode: item.itemCode || null, name: item.name.slice(0, 200) }] : []
    })
    if (!rows.length) return no(404, "MTM_MERCH_PRODUCT_GONE")
  }
  const added: number | null = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`merch-products:${ctx.orgId}`}, 0))`
    if ((await tx.mtmMerchProduct.count({ where: { organizationId: ctx.orgId, archivedAt: null } })) + rows.length > MERCH_LIMITS.products) return null
    let count = 0
    for (const row of rows) {
      // Taken off the list once and added again: the same product, with its history.
      const back = row.externalId ? await tx.mtmMerchProduct.updateMany({
        where: { organizationId: ctx.orgId, source: row.source, externalId: row.externalId }, data: { name: row.name, itemCode: row.itemCode, brand: row.brand, category: row.category, archivedAt: null },
      }) : { count: 0 }
      if (!back.count) await tx.mtmMerchProduct.create({ data: row })
      count += 1
    }
    return count
  })
  if (added === null) return no(409, "MTM_MERCH_TOO_MANY_PRODUCTS")
  await audit(ctx, "MERCH_PRODUCTS_ADDED", "merch_product", ctx.orgId, { brand: input.brand, names: rows.map((row) => row.name) })
  return { ok: true as const, added }
}

export async function changeMerchProduct(ctx: MerchContext, id: string, input: { name?: string; brand?: string; category?: string | null } | null) {
  const before = await prisma.mtmMerchProduct.findFirst({ where: { id, organizationId: ctx.orgId, archivedAt: null }, select: { name: true, brand: true, category: true } })
  if (!before) return no(404, "MTM_MERCH_PRODUCT_GONE")
  const data = input
    ? { ...(input.name === undefined ? {} : { name: input.name }), ...(input.brand === undefined ? {} : { brand: input.brand }), ...(input.category === undefined ? {} : { category: input.category || null }) }
    : { archivedAt: new Date() }
  await prisma.mtmMerchProduct.updateMany({ where: { id, organizationId: ctx.orgId }, data })
  await audit(ctx, input ? "MERCH_PRODUCT_CHANGED" : "MERCH_PRODUCT_REMOVED", "merch_product", id, input ?? { removed: true }, before)
  return { ok: true as const }
}

export async function searchMerchStores(ctx: MerchContext, text: string) {
  const words = text.trim().split(/\s+/u).filter(Boolean).slice(0, 5).map((word) => word.replace(/[\\%_]/gu, (sign) => `\\${sign}`))
  return prisma.mtmCustomer.findMany({
    where: {
      organizationId: ctx.orgId, deletedAt: null, status: "ACTIVE", objectType: { in: ["PHARMACY", "STORE"] }, ...customersInReach(ctx),
      AND: words.map((word) => ({ OR: [{ name: { contains: word, mode: "insensitive" as const } }, { address: { contains: word, mode: "insensitive" as const } }, { code: { contains: word, mode: "insensitive" as const } }] })),
    },
    orderBy: [{ name: "asc" }, { id: "asc" }], take: 50, select: { id: true, name: true, address: true },
  }) as Promise<{ id: string; name: string; address: string | null }[]>
}

export async function giveMerchStands(ctx: MerchContext, input: { customerIds: string[]; name: string; givenOn: string }) {
  const ids = [...new Set(input.customerIds)]
  const stores: { id: string }[] = await prisma.mtmCustomer.findMany({ where: { organizationId: ctx.orgId, deletedAt: null, id: { in: ids }, objectType: { in: ["PHARMACY", "STORE"] }, ...customersInReach(ctx) }, select: { id: true } })
  if (stores.length !== ids.length) return no(404, "MTM_MERCH_STORE_GONE")
  await prisma.mtmMerchStand.createMany({ data: ids.map((customerId) => ({ organizationId: ctx.orgId, customerId, name: input.name, givenOn: new Date(`${input.givenOn}T00:00:00Z`), createdByUserId: ctx.auth.userId || null })) })
  await audit(ctx, "MERCH_STANDS_GIVEN", "merch_stand", ctx.orgId, { name: input.name, givenOn: input.givenOn, customerIds: ids })
  return { ok: true as const, given: ids.length }
}

/** `null` — taken back from the pharmacy: agents are not asked about it any more. */
export async function changeMerchStand(ctx: MerchContext, id: string, input: { name?: string; givenOn?: string } | null) {
  const where = { id, organizationId: ctx.orgId, takenBackAt: null, customer: customersInReach(ctx) }
  const before = await prisma.mtmMerchStand.findFirst({ where, select: { name: true, givenOn: true, customerId: true } })
  if (!before) return no(404, "MTM_MERCH_STAND_GONE")
  await prisma.mtmMerchStand.updateMany({
    where: { id, organizationId: ctx.orgId },
    data: input ? { ...(input.name === undefined ? {} : { name: input.name }), ...(input.givenOn === undefined ? {} : { givenOn: new Date(`${input.givenOn}T00:00:00Z`) }) } : { takenBackAt: new Date() },
  })
  await audit(ctx, input ? "MERCH_STAND_CHANGED" : "MERCH_STAND_TAKEN_BACK", "merch_stand", id, input ?? { takenBack: true }, before)
  return { ok: true as const }
}
