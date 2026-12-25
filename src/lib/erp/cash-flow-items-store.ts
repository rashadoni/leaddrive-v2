import type { ErpCashFlowItem } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { SUPPLIED_CASH_ITEMS, type CashFlowItem, type CashItemInput, type CashItemKey, type CashMovement } from "@/lib/erp/cash-flow-items"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { fold } from "@/lib/erp/nomenclature"

/** Reads and writes of «Статьи движения денежных средств» (ERP card 031). Runs under the tenant's RLS scope of the route. */

/** The list stands there before anybody opened it; two readers at once lay it once. */
export async function ensureCashFlowItems(orgId: string): Promise<void> {
  const there: number = await prisma.erpCashFlowItem.count({ where: { organizationId: orgId, key: { not: "" } } })
  if (there >= SUPPLIED_CASH_ITEMS.length) return
  await prisma.erpCashFlowItem.createMany({ data: SUPPLIED_CASH_ITEMS.map(([key, name, movement]) => ({ organizationId: orgId, id: `supplied:${key}`, key, name, movement })), skipDuplicates: true })
}

export async function readCashFlowItems(orgId: string): Promise<CashFlowItem[]> {
  await ensureCashFlowItems(orgId)
  const [rows, used]: [ErpCashFlowItem[], { cashFlowItemId: string | null }[]] = await Promise.all([
    prisma.erpCashFlowItem.findMany({ where: { organizationId: orgId } }),
    prisma.erpDocument.findMany({ where: { organizationId: orgId, cashFlowItemId: { not: null } }, distinct: ["cashFlowItemId"], select: { cashFlowItemId: true } }),
  ])
  const inUse = new Set(used.map((one) => one.cashFlowItemId))
  return rows.map((row) => ({ id: row.id, key: row.key as CashItemKey | "", name: row.name, movement: row.movement as CashMovement | "", used: inUse.has(row.id), updatedAt: row.updatedAt.toISOString() }))
    .sort((a, b) => a.name.localeCompare(b.name, "az"))
}
/** The article a payment takes by itself (rule A-63); null — its kind has none. */
export const suppliedItemId = (key: CashItemKey | null): string | null => (key ? `supplied:${key}` : null)

async function refuseTwin(orgId: string, name: string, but?: string) {
  const rows: { id: string; name: string }[] = await prisma.erpCashFlowItem.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } })
  if (rows.some((one) => one.id !== but && fold(one.name) === fold(name))) throw new ErpRefusal("CASH_ITEM_EXISTS", 409, { field: "name" })
}
async function readOne(orgId: string, id: string): Promise<CashFlowItem> {
  const one = (await readCashFlowItems(orgId)).find((item) => item.id === id)
  if (!one) throw new ErpRefusal("CASH_ITEM_NOT_FOUND", 404)
  return one
}

export async function createCashFlowItem(orgId: string, userId: string, input: CashItemInput): Promise<CashFlowItem> {
  await ensureCashFlowItems(orgId)
  await refuseTwin(orgId, input.name)
  const row: { id: string } = await prisma.erpCashFlowItem.create({ data: { organizationId: orgId, name: input.name, movement: input.movement, createdById: userId }, select: { id: true } })
  await logAudit(orgId, "create", "erp_cash_flow_item", row.id, input.name, { newValue: input, userId })
  return readOne(orgId, row.id)
}

export async function updateCashFlowItem(orgId: string, userId: string, id: string, input: CashItemInput & { updatedAt: string }): Promise<CashFlowItem> {
  const before = await readOne(orgId, id)
  await refuseTwin(orgId, input.name, id)
  const { count }: { count: number } = await prisma.erpCashFlowItem.updateMany({
    where: { organizationId: orgId, id, updatedAt: new Date(input.updatedAt) }, data: { name: input.name, movement: input.movement, updatedAt: new Date() },
  })
  if (!count) throw new ErpRefusal("CASH_ITEM_STALE", 409)
  await logAudit(orgId, "update", "erp_cash_flow_item", id, input.name, { oldValue: { name: before.name, movement: before.movement }, newValue: { name: input.name, movement: input.movement }, userId })
  return readOne(orgId, id)
}

/** A person's own article that no payment names; the program's stay (the database holds it too). */
export async function deleteCashFlowItem(orgId: string, userId: string, id: string): Promise<void> {
  const before = await readOne(orgId, id)
  if (before.key) throw new ErpRefusal("CASH_ITEM_SUPPLIED", 409)
  if (before.used) throw new ErpRefusal("CASH_ITEM_USED", 409)
  await prisma.erpCashFlowItem.deleteMany({ where: { organizationId: orgId, id } })
  await logAudit(orgId, "delete", "erp_cash_flow_item", id, before.name, { oldValue: { name: before.name, movement: before.movement }, userId })
}
