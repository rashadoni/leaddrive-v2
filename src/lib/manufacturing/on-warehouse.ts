/**
 * What the warehouse knows of the materials of orders (ERP card 047a): a company that keeps «Склад» does not mark by hand what lies there. Goods the
 * warehouse never saw stay with the foreman's own mark, and so does «have» — a material may be in the workshop already.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { handedOver } from "@/lib/erp/production-source"
import type { OrderRow } from "@/lib/manufacturing/orders"
import { round4, withWaste } from "@/lib/manufacturing/recipe"
import { organizationHasModule } from "@/lib/org-module-check"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's client and its transaction client, as the ERP stores take it
type Db = any

/** By the material of an order: how much of it the rest of the order still lacks on all the warehouses together; 0 — it is there. */
export async function lackOnWarehouse(db: Db, orgId: string, orders: readonly OrderRow[]): Promise<Map<string, number>> {
  const lack = new Map<string, number>()
  const itemIds = [...new Set(orders.flatMap((order) => order.materials.flatMap((one) => (one.productId ? [one.productId] : []))))]
  if (!itemIds.length || !(await organizationHasModule(orgId, "warehouse", db))) return lack
  const rows = (await db.$queryRaw`SELECT "itemId", SUM("quantity")::text AS "quantity" FROM "wh_balances" WHERE "organizationId" = ${orgId} AND "itemId" IN (${Prisma.join(itemIds)}) GROUP BY 1`) as { itemId: string; quantity: string }[]
  if (!rows.length) return lack
  const stock = new Map(rows.map((row) => [row.itemId, Number(row.quantity)]))
  const handed = await handedOver(db, orgId, orders.map((order) => order.id))
  for (const order of orders) {
    const ordered = Number(order.quantity), left = Math.max(0, ordered - Number(handed.get(order.id)?.quantity ?? 0))
    for (const one of order.materials) {
      const there = one.productId ? stock.get(one.productId) : undefined
      if (there === undefined || !(ordered > 0)) continue
      lack.set(one.id, Math.max(0, round4((withWaste(Number(one.quantity), Number(one.wastePct)) * left) / ordered - there)))
    }
  }
  return lack
}

/** The same orders, with what lies on the warehouse marked as there. */
export async function markedByWarehouse(orgId: string, orders: OrderRow[]): Promise<OrderRow[]> {
  const lack = await lackOnWarehouse(prisma, orgId, orders)
  if (!lack.size) return orders
  return orders.map((order) => ({ ...order, materials: order.materials.map((one) => (lack.get(one.id) === 0 ? { ...one, state: "have" } : one)) }))
}
