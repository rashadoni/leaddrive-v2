/**
 * The handover list of a leaving and the things on it (employment-exits.ts, employee-property.ts): a line that is an issued
 * thing carries its id, and whichever side is pressed — «returned» on «Əmlak» or the line of the list — the other follows
 * in the same transaction. A leaf of its own: both stores call it.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { readExitItems } from "@/lib/mtm/employment-exits"

type Tx = Prisma.TransactionClient
type Mark = { propertyId: string } & ({ add: true; text: string } | { done: { on: string; by: string } | null } | { remove: true })
/** Follow a thing into the lists of the person's leavings that are not cancelled; no leaving — nothing to do. */
export async function markHandover(tx: Tx, organizationId: string, agentId: string, mark: Mark): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string; handover: unknown; appliedAt: Date | null }>>`SELECT id, handover, "appliedAt" FROM mtm_employment_exits WHERE "organizationId" = ${organizationId} AND "agentId" = ${agentId} AND "cancelledAt" IS NULL ORDER BY "createdAt" DESC FOR UPDATE`
  for (const [index, row] of rows.entries()) {
    const items = readExitItems(row.handover)
    // A new thing belongs to the leaving ahead, never to one that is over.
    const next = "add" in mark ? (index === 0 && !row.appliedAt ? [...items, { id: randomUUID().slice(0, 8), text: mark.text, doneOn: null, doneBy: null, propertyId: mark.propertyId }] : items)
      : "remove" in mark ? items.filter((one) => one.propertyId !== mark.propertyId)
      : items.map((one) => (one.propertyId === mark.propertyId ? { ...one, doneOn: mark.done?.on ?? null, doneBy: mark.done?.by ?? null } : one))
    if (JSON.stringify(next) !== JSON.stringify(items)) await tx.mtmEmploymentExit.update({ where: { id: row.id }, data: { handover: next as unknown as Prisma.InputJsonValue } })
  }
}
