/** A request for a contract as a row: read by the wizard and by whoever answers it (contract-requests.ts). Nothing here makes a contract. */
import type { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"
import type { ContractPartsInput } from "@/lib/clm/contract-parts"

export type ContractSide = "sell" | "buy"
/** What the asking module already knows: the wizard opens with it, and the draft is made of it when nothing is lacking. */
export interface ContractRequestDraft {
  starter: string | null
  typed: Record<string, string | number | boolean>
  parts: ContractPartsInput | null
  /** The term, in months from the day of the contract. */
  months: number | null
  notes: string | null
  /** The language of the text's own words. */
  lang: "az" | "ru" | "en"
}
export interface OpenContractRequest { id: string; source: string; sourceId: string; sourceNumber: string; side: ContractSide; title: string; companyId: string | null; amount: number | null; currency: string; draft: ContractRequestDraft }

type Db = Prisma.TransactionClient | typeof prisma
/** Not answered with a contract yet and not dropped; `null` otherwise. */
export async function openContractRequest(db: Db, orgId: string, id: string): Promise<OpenContractRequest | null> {
  const row = await db.contractRequest.findFirst({ where: { id, organizationId: orgId, contractId: null, droppedAt: null } })
  return row && { id: row.id, source: row.source, sourceId: row.sourceId, sourceNumber: row.sourceNumber, side: row.side as ContractSide, title: row.title, companyId: row.companyId, amount: row.amount === null ? null : Number(row.amount), currency: row.currency, draft: row.draft as unknown as ContractRequestDraft }
}
/** The same under the lock of its row. */
export async function holdContractRequest(tx: Prisma.TransactionClient, orgId: string, id: string): Promise<OpenContractRequest | null> {
  await tx.$queryRaw`SELECT "id" FROM "contract_requests" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
  return openContractRequest(tx, orgId, id)
}
/** A module that already made its contract by its own rule (an accepted quote) only says so. Inside its transaction. */
export async function recordMadeContract(tx: Prisma.TransactionClient, orgId: string, made: { source: string; sourceId: string; sourceKey: string; sourceNumber: string; side: ContractSide; title: string; companyId: string | null; partyName: string | null; amount: number | null; currency: string; contractId: string; requestedById: string | null }): Promise<void> {
  await tx.contractRequest.createMany({ data: [{ organizationId: orgId, ...made }], skipDuplicates: true })
}
