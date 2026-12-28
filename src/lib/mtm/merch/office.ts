import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { customersInReach, runsWholeField, type MerchContext } from "@/lib/mtm/merch/access"
import type { MerchProduct, StandRow, StandState, StockRow, VinylCondition, VinylRow } from "@/lib/mtm/merch/model"

/** What the office sees: the last word about every pharmacy, and what it was before. */

const LIVE = { deletedAt: null } as const
/** Whose checks this person reads: a team's manager reads his own agents'. */
const ofAgents = (ctx: Pick<MerchContext, "scope">, column: Prisma.Sql) =>
  ctx.scope.kind === "agents" ? (ctx.scope.agentIds.length ? Prisma.sql`AND ${column} IN (${Prisma.join(ctx.scope.agentIds)})` : Prisma.sql`AND FALSE`) : Prisma.empty

export async function merchProducts(orgId: string): Promise<MerchProduct[]> {
  const rows: { id: string; name: string; brand: string; category: string | null; itemCode: string | null; externalId: string | null }[] = await prisma.mtmMerchProduct.findMany({
    where: { organizationId: orgId, archivedAt: null },
    orderBy: [{ brand: "asc" }, { name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, brand: true, category: true, itemCode: true, externalId: true },
  })
  return rows.map(({ externalId, ...row }) => ({ ...row, fromCatalog: externalId !== null }))
}

type Count = { customerId: string; productId: string; quantity: number; madeAt: Date; agentId: string; place: bigint | number }

async function stockRows(ctx: MerchContext): Promise<StockRow[]> {
  const counts: Count[] = await prisma.$queryRaw`
    SELECT * FROM (
      SELECT c."customerId", c."productId", c."quantity", c."madeAt", c."agentId",
        row_number() OVER (PARTITION BY c."customerId", c."productId" ORDER BY c."madeAt" DESC, c."id" DESC) AS place
      FROM "mtm_merch_stock_counts" c
      JOIN "mtm_merch_products" p ON p."id" = c."productId" AND p."archivedAt" IS NULL
      JOIN "mtm_customers" s ON s."id" = c."customerId" AND s."deletedAt" IS NULL
      JOIN "mtm_visits" v ON v."id" = c."visitId" AND v."deletedAt" IS NULL AND v."status"::text <> 'CANCELLED'
      WHERE c."organizationId" = ${ctx.orgId} ${ofAgents(ctx, Prisma.sql`c."agentId"`)}
    ) last WHERE place <= 2 ORDER BY place`
  const [customers, agents] = await names(ctx.orgId, counts)
  const rows = new Map<string, StockRow>()
  for (const count of counts) {
    const row = rows.get(count.customerId) ?? { customerId: count.customerId, customerName: customers.get(count.customerId)?.name ?? "", address: customers.get(count.customerId)?.address ?? null, agentName: "", at: "", cells: {} }
    const at = count.madeAt.toISOString()
    if (Number(count.place) === 1) {
      row.cells[count.productId] = { quantity: count.quantity, previous: null, at }
      if (at > row.at) Object.assign(row, { at, agentName: agents.get(count.agentId) ?? "" })
    } else if (row.cells[count.productId]) row.cells[count.productId].previous = count.quantity
    rows.set(count.customerId, row)
  }
  return [...rows.values()].sort((a, b) => b.at.localeCompare(a.at) || a.customerName.localeCompare(b.customerName))
}

async function names(orgId: string, rows: readonly { customerId: string; agentId: string }[]) {
  const ids = (key: "customerId" | "agentId") => [...new Set(rows.map((row) => row[key]))]
  const [customers, agents] = await Promise.all([
    prisma.mtmCustomer.findMany({ where: { organizationId: orgId, id: { in: ids("customerId") } }, select: { id: true, name: true, address: true } }) as Promise<{ id: string; name: string; address: string | null }[]>,
    prisma.mtmAgent.findMany({ where: { organizationId: orgId, id: { in: ids("agentId") } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
  ])
  return [new Map(customers.map((row) => [row.id, row])), new Map(agents.map((row) => [row.id, row.name]))] as const
}

/** The pictures of these answers; one the phone has not sent yet is «on its way», not absent. */
async function photosOf(orgId: string, rows: readonly { agentId: string; clientPhotoId: string | null }[]) {
  const wanted = rows.flatMap((row) => (row.clientPhotoId ? [row.clientPhotoId] : []))
  const photos: { agentId: string; clientPhotoId: string | null; url: string }[] = wanted.length
    ? await prisma.mtmPhoto.findMany({ where: { organizationId: orgId, clientPhotoId: { in: wanted } }, select: { agentId: true, clientPhotoId: true, url: true } })
    : []
  const byId = new Map(photos.map((photo) => [`${photo.agentId}:${photo.clientPhotoId}`, photo.url]))
  return (row: { agentId: string; clientPhotoId: string | null }) => {
    const photoUrl = row.clientPhotoId ? byId.get(`${row.agentId}:${row.clientPhotoId}`) ?? null : null
    return { photoUrl, photoOnWay: row.clientPhotoId !== null && photoUrl === null }
  }
}

type StandCheck = { standId: string; state: StandState; madeAt: Date; clientPhotoId: string | null; agentId: string; agentName: string }

async function standRows(ctx: MerchContext, now: Date): Promise<StandRow[]> {
  const stands: { id: string; name: string; givenOn: Date; customerId: string; customer: { name: string; address: string | null } }[] = await prisma.mtmMerchStand.findMany({
    where: { organizationId: ctx.orgId, takenBackAt: null, customer: { ...LIVE, ...customersInReach(ctx, now) } },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: { id: true, name: true, givenOn: true, customerId: true, customer: { select: { name: true, address: true } } },
  })
  const checks: StandCheck[] = stands.length ? await prisma.$queryRaw`
    SELECT DISTINCT ON (c."standId") c."standId", c."state", c."madeAt", c."clientPhotoId", c."agentId", a."name" AS "agentName"
    FROM "mtm_merch_stand_checks" c JOIN "mtm_agents" a ON a."id" = c."agentId"
    JOIN "mtm_visits" v ON v."id" = c."visitId" AND v."deletedAt" IS NULL AND v."status"::text <> 'CANCELLED'
    WHERE c."organizationId" = ${ctx.orgId} AND c."standId" IN (${Prisma.join(stands.map((stand) => stand.id))})
    ORDER BY c."standId", c."madeAt" DESC` : []
  const photo = await photosOf(ctx.orgId, checks)
  const byStand = new Map(checks.map((check) => [check.standId, check]))
  return stands.map((stand) => {
    const check = byStand.get(stand.id)
    return {
      id: stand.id, name: stand.name, customerId: stand.customerId, customerName: stand.customer.name, address: stand.customer.address, givenOn: stand.givenOn.toISOString().slice(0, 10),
      check: check ? { state: check.state, at: check.madeAt.toISOString(), agentName: check.agentName, ...photo(check) } : null,
    }
  })
}

type VinylCheck = { customerId: string; customerName: string; address: string | null; quantity: number; condition: VinylCondition | null; comment: string | null; madeAt: Date; clientPhotoId: string | null; agentId: string; agentName: string }

async function vinylRows(ctx: MerchContext): Promise<VinylRow[]> {
  const checks: VinylCheck[] = await prisma.$queryRaw`
    SELECT DISTINCT ON (c."customerId") c."customerId", s."name" AS "customerName", s."address", c."quantity", c."condition", c."comment", c."madeAt", c."clientPhotoId", c."agentId", a."name" AS "agentName"
    FROM "mtm_merch_vinyl_checks" c JOIN "mtm_agents" a ON a."id" = c."agentId"
    JOIN "mtm_customers" s ON s."id" = c."customerId" AND s."deletedAt" IS NULL
    JOIN "mtm_visits" v ON v."id" = c."visitId" AND v."deletedAt" IS NULL AND v."status"::text <> 'CANCELLED'
    WHERE c."organizationId" = ${ctx.orgId} ${ofAgents(ctx, Prisma.sql`c."agentId"`)}
    ORDER BY c."customerId", c."madeAt" DESC`
  const photo = await photosOf(ctx.orgId, checks)
  return checks
    .map(({ madeAt, clientPhotoId, agentId, ...row }) => ({ ...row, at: madeAt.toISOString(), ...photo({ agentId, clientPhotoId }) }))
    .sort((a, b) => b.at.localeCompare(a.at))
}

export type MerchBoard = {
  levels: MerchContext["levels"]
  mayManage: boolean
  products: MerchProduct[]
  stock: StockRow[]
  stands: StandRow[]
  vinyls: VinylRow[]
}

export async function merchBoard(ctx: MerchContext, now = new Date()): Promise<MerchBoard> {
  const [products, stock, stands, vinyls] = await Promise.all([merchProducts(ctx.orgId), stockRows(ctx), standRows(ctx, now), vinylRows(ctx)])
  return { levels: ctx.levels, mayManage: runsWholeField(ctx), products, stock, stands, vinyls }
}
