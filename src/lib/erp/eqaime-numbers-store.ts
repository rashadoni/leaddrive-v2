/**
 * «Накладная №» of the documents that have no lines of their own to be written again for it (ERP card 040; rules E-01, E-04, E-06, E-09): what followed an
 * invoice, with the day the other side confirmed it, and the invoice of an advance; of a receipt and a sale — when their month is closed (card 047, rule E-07).
 * The books are not touched.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { inTransaction } from "@/lib/erp/document-writes"
import { ADVANCE_INVOICE_KIND, incomingNumberOf, isReturnKind, RETURN_KINDS } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { ReturnEqaime } from "@/lib/erp/returns"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
const asDay = (day: string | null) => (day ? new Date(`${day}T00:00:00.000Z`) : null)
const isoDay = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)

export interface EqaimeFields { incomingNumber?: string; incomingDate?: Date | null; confirmedOn?: Date | null }
/** The number, the day and the confirmation; "" and null — taken off; left out — as they stand. */
export function eqaimeFields(asked: Omit<ReturnEqaime, "updatedAt">): EqaimeFields {
  const incomingNumber = asked.incomingNumber === undefined ? undefined : incomingNumberOf(asked.incomingNumber)
  if (incomingNumber === null) throw new ErpRefusal("INCOMING_NUMBER", 400, { field: "incomingNumber" })
  return { ...(incomingNumber === undefined ? {} : { incomingNumber }), ...(asked.incomingDate === undefined ? {} : { incomingDate: asDay(asked.incomingDate) }), ...(asked.confirmedOn === undefined ? {} : { confirmedOn: asDay(asked.confirmedOn) }) }
}
/** Who gave the document its number and when is kept by itself (rule E-06). */
export async function keepEqaimeEntry(tx: Tx, orgId: string, userId: string, documentId: string, before: { incomingNumber: string; incomingDate: Date | null }) {
  const now = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id: documentId }, select: { incomingNumber: true, incomingDate: true } })) as { incomingNumber: string; incomingDate: Date | null }
  if (now.incomingNumber === before.incomingNumber && isoDay(now.incomingDate) === isoDay(before.incomingDate)) return
  await tx.erpEqaimeEntry.create({ data: { organizationId: orgId, documentId, number: now.incomingNumber, date: now.incomingDate, authorId: userId } })
}

export interface EqaimeOfDocument { id: string; kind: string; incomingNumber: string; incomingDate: string | null; confirmedOn: string | null; updatedAt: string }
export async function writeEqaimeNumber(orgId: string, userId: string, id: string, asked: ReturnEqaime): Promise<EqaimeOfDocument> {
  const { confirmedOn, ...number } = eqaimeFields(asked)
  const written = await inTransaction(async (tx: Tx) => {
    const [row] = (await tx.$queryRaw`
      SELECT "kind", "number", "incomingNumber", "incomingDate", "updatedAt" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "id" = ${id} FOR UPDATE`) as { kind: string; number: string; incomingNumber: string; incomingDate: Date | null; updatedAt: Date }[]
    if (!row || ![...RETURN_KINDS, ADVANCE_INVOICE_KIND, "receipt", "sale"].includes(row.kind)) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
    if (asked.updatedAt && row.updatedAt.toISOString() !== asked.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
    if (confirmedOn && !isReturnKind(row.kind)) throw new ErpRefusal("INVALID", 400, { field: "confirmedOn" })
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...number, ...(confirmedOn === undefined ? {} : { confirmedOn }), updatedAt: new Date() } })
    await keepEqaimeEntry(tx, orgId, userId, id, row)
    return row
  })
  const row = (await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { incomingNumber: true, incomingDate: true, confirmedOn: true, updatedAt: true } })) as { incomingNumber: string; incomingDate: Date | null; confirmedOn: Date | null; updatedAt: Date }
  const card = { incomingNumber: row.incomingNumber, incomingDate: isoDay(row.incomingDate), confirmedOn: isoDay(row.confirmedOn) }
  await logAudit(orgId, "update", `erp_document_${written.kind}`, id, written.number, { newValue: card, userId })
  return { id, kind: written.kind, ...card, updatedAt: row.updatedAt.toISOString() }
}
