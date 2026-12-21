/**
 * A price protocol made with its contract runs until the contract's last day: `validTo` is the contract's
 * `endDate` (documents route). The prices that «hold today» are read by that window (`activeProtocol`), so when
 * the contract's last day moves and the protocol's does not, the day after the old end nothing holds: the
 * monthly invoice is not drafted, «Выставить счёт» falls back to the contract's amount and a new amendment of
 * lines finds nothing to change — on a contract that is in force.
 *
 * So whoever moves `Contract.endDate` — the auto-renewal pass, a signed amendment of the term, the form — calls
 * this in the same transaction. Only a protocol that ended on the contract's OLD last day follows; one whose
 * last day a person set to another date keeps it, and so does a cancelled one.
 */
import type { Prisma } from "@prisma/client"

const DAY_MS = 86_400_000

const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())

/** How many protocols now end with the contract's new last day (`newEnd` null — the contract has no end). */
export async function moveProtocolsWithContractEnd(
  tx: Prisma.TransactionClient,
  input: { orgId: string; contractId: string; oldEnd: Date | null; newEnd: Date | null },
): Promise<number> {
  const { orgId, contractId, oldEnd, newEnd } = input
  // A contract that had no end had protocols with no end: they hold whatever the new last day is.
  if (!oldEnd) return 0
  const from = utcDay(oldEnd)
  if (newEnd && utcDay(newEnd) === from) return 0
  const moved = await tx.contractDocument.updateMany({
    where: {
      organizationId: orgId,
      contractId,
      kind: "price_protocol",
      status: { not: "cancelled" },
      validTo: { gte: new Date(from), lt: new Date(from + DAY_MS) },
    },
    data: { validTo: newEnd },
  })
  return moved.count
}
