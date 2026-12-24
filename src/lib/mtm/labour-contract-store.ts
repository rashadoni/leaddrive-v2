/**
 * A labour contract both sides have signed (src/lib/mtm/labour-contract.ts) is not typed a second time: its number, date,
 * term and trial are written to the personal file, and its salary becomes the person's first one when none was written
 * (since when — `payFromOfContract`).
 * Looked for every ten minutes by the tick, once per contract (`settledAt`), oldest first.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { ensureTenantDataKeys } from "@/lib/crypto/tenant-data-keys"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { fileSignedContract } from "@/lib/mtm/employee-dossier-store"
import { openPaperFields } from "@/lib/mtm/employee-documents-store"
import { writePayOfContract } from "@/lib/mtm/employment-changes-store"
import { templateSum, type ContractFields } from "@/lib/mtm/employee-templates"
import { payFromOfContract } from "@/lib/mtm/labour-contract"

type Tx = Prisma.TransactionClient
const SIGNED = { templateKey: "contract", settledAt: null, signDocument: { envelopes: { some: { status: "completed" } } } } satisfies Prisma.MtmEmployeeSignDocumentWhereInput

export async function runSignedContracts(now = new Date()): Promise<{ organizations: number; filed: number }> {
  const rows = await prisma.mtmEmployeeSignDocument.findMany({ where: SIGNED, distinct: ["organizationId"], select: { organizationId: true }, take: 200 }) as Array<{ organizationId: string }>
  let filed = 0
  for (const { organizationId } of rows) {
    try {
      await ensureTenantDataKeys(organizationId)
      filed += await runWithTenant(organizationId, () => fileContracts(organizationId, now))
    } catch (error) {
      console.error("[labour contracts] organization skipped:", error instanceof Error ? error.name : typeof error)
    }
  }
  return { organizations: rows.length, filed }
}

async function fileContracts(organizationId: string, now: Date): Promise<number> {
  const currency = await resolveOrgDefaultCurrency(organizationId)
  const waiting = await prisma.mtmEmployeeSignDocument.findMany({ where: { organizationId, ...SIGNED }, orderBy: [{ createdAt: "asc" }, { signDocumentId: "asc" }], take: 200, select: { signDocumentId: true } }) as Array<{ signDocumentId: string }>
  let filed = 0
  // One contract, one transaction: a file being edited at this moment holds back its own contract, not the others.
  for (const { signDocumentId } of waiting) {
    try {
      filed += await prisma.$transaction(async (tx: Tx) => {
        await tx.$queryRaw`SELECT "signDocumentId" FROM mtm_employee_sign_documents WHERE "organizationId" = ${organizationId} AND "signDocumentId" = ${signDocumentId} FOR UPDATE`
        const link = await tx.mtmEmployeeSignDocument.findFirst({ where: { organizationId, signDocumentId, ...SIGNED }, select: { agentId: true, sealedFields: true, createdBy: true, createdAt: true } })
        if (!link?.sealedFields) return 0
        const fields = openPaperFields<ContractFields>(organizationId, link.sealedFields), pay = templateSum(fields.pay, currency)
        await fileSignedContract(tx, organizationId, link.agentId, { number: fields.number, signedOn: fields.issuedOn, term: fields.term, endsOn: fields.endsOn, probationMonths: fields.probationMonths }, link.createdBy)
        if (pay) await writePayOfContract(tx, { organizationId, agentId: link.agentId, pay, from: payFromOfContract(fields.startDate, link.createdAt.toISOString().slice(0, 10)), createdBy: link.createdBy, now })
        await tx.mtmEmployeeSignDocument.update({ where: { signDocumentId }, data: { settledAt: now } })
        return 1
      }, { timeout: 15_000 })
    } catch (error) {
      console.error("[labour contracts] one is left for the next pass:", error instanceof Error ? error.name : typeof error)
    }
  }
  return filed
}
