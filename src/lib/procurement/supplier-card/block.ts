import type { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"
import { blockOf, onlyApprovedOf, type SupplierBlock } from "./rules"

/** May this supplier be ordered from? Asked where an order is sent for approval, a tender decided and prices asked for. */
export async function supplierBlocks(db: Prisma.TransactionClient | typeof prisma, orgId: string, supplierIds: readonly string[], settings: unknown): Promise<Map<string, SupplierBlock>> {
  const rows: { supplierId: string; decision: string | null }[] = await db.procurementSupplier.findMany({ where: { organizationId: orgId, supplierId: { in: [...new Set(supplierIds)] } }, select: { supplierId: true, decision: true } })
  const only = onlyApprovedOf(settings), out = new Map<string, SupplierBlock>()
  for (const id of supplierIds) { const block = blockOf(rows.find((row) => row.supplierId === id)?.decision, only); if (block) out.set(id, block) }
  return out
}
