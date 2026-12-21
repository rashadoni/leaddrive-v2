/**
 * An invoice of a contract that has not taken effect stays with us (owner 2026-12-04, «Создать документы»: the pack
 * makes the invoice as a draft next to a draft contract, «nothing goes to the client»). Sending it — by e-mail, by the
 * reminder chain, as a link to pay — waits until the contract takes effect, the same moment «Выставить счёт» allows an
 * invoice at all (src/lib/clm/document-pack.ts `contractTookEffect`).
 *
 * An invoice without a contract, or of a contract in force or ended, is not held. Runs inside the route's tenant scope.
 */
import { prisma } from "@/lib/prisma"
import { contractTookEffect } from "@/lib/clm/document-pack"

export interface ContractHold {
  code: "CONTRACT_NOT_SIGNED"
  contractNumber: string
  status: string
}

export async function invoiceHeldByContract(orgId: string, contractId: string | null | undefined): Promise<ContractHold | null> {
  if (!contractId) return null
  const contract = await prisma.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { contractNumber: true, status: true } })
  if (!contract || contractTookEffect(contract.status)) return null
  return { code: "CONTRACT_NOT_SIGNED", contractNumber: contract.contractNumber, status: contract.status }
}

export function heldText(hold: ContractHold): string {
  return `Contract ${hold.contractNumber} has not taken effect yet: the invoice is sent once it is signed`
}
