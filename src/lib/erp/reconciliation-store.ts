/**
 * «Акт сверки расчетов» kept and filled (ERP card 036; rules R-07, R-08). It is filled from the book of settlements — by a contract, by the
 * settlements of a buyer or of a supplier, or by everything there is with the counterparty — and moves nothing: it is written, not posted.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { RECONCILIATION_KIND, type BookKind, type DocumentState } from "@/lib/erp/documents"
import { asWallClock, inTransaction, nextNumber, wallClock } from "@/lib/erp/document-writes"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { actLines, actTotals, type ActLine, type ActMove, type ActSide, type ActTotals, type ReconciliationInput } from "@/lib/erp/reconciliation"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const isoDay = (date: Date) => date.toISOString().slice(0, 10)
const dbDay = (day: string) => new Date(`${day}T00:00:00.000Z`)

export interface ActQuery { legalEntityId: string; counterpartyId: string; contractId: string | null; side: ActSide | null; dateFrom: string; dateTo: string }
/** The act is in manats: what is owed in another currency is not in it (card 047j). «Заполнить»: what stood before the period, and the documents that moved it, in the order of their days. */
export async function fillAct(orgId: string, asked: ActQuery): Promise<{ opening: string; lines: ActLine[] }> {
  const rows = (await prisma.$queryRaw`
    SELECT s."documentId", d."kind", to_char(s."date", 'YYYY-MM-DD') AS "day", s."date"::date < ${asked.dateFrom}::date AS "before", r."kind" AS "reversedKind", to_char(r."date", 'YYYY-MM-DD') AS "reversedDay",
           SUM(CASE WHEN (s."side" = 'customer') = (s."debtKind" = 'debt') THEN s."amount" ELSE -s."amount" END)::text AS "amount"
      FROM "erp_settlements" s JOIN "erp_documents" d ON d."organizationId" = s."organizationId" AND d."id" = s."documentId"
      LEFT JOIN "erp_documents" r ON d."kind" = 'operation' AND r."organizationId" = d."organizationId" AND r."id" = d."basedOnId"
     WHERE s."organizationId" = ${orgId} AND s."legalEntityId" = ${asked.legalEntityId} AND s."counterpartyId" = ${asked.counterpartyId} AND s."date"::date <= ${asked.dateTo}::date AND s."currency" = ''
       AND (${asked.contractId}::text IS NULL OR s."contractId" = ${asked.contractId}) AND (${asked.side}::text IS NULL OR s."side" = ${asked.side})
     GROUP BY 1, 2, 3, 4, 5, 6 ORDER BY 3, MIN(s."date"), 1`) as { documentId: string; kind: BookKind; day: string; before: boolean; reversedKind: BookKind | null; reversedDay: string | null; amount: string }[]
  const opening = rows.filter((row) => row.before).reduce((sum, row) => sum + toUnits(row.amount, SCALE.money), 0n)
  const moves: ActMove[] = rows.filter((row) => !row.before).map((row) => ({ documentId: row.documentId, kind: row.kind, day: row.day, amount: money(row.amount), reversed: row.reversedKind ? { kind: row.reversedKind, day: row.reversedDay ?? row.day } : null }))
  return { opening: fromUnits(opening, SCALE.money), lines: actLines(moves) }
}

export interface ReconciliationHead {
  id: string; number: string; date: string; state: DocumentState; legalEntityId: string; legalEntityName: string; counterpartyId: string; counterpartyName: string; dateFrom: string; dateTo: string; agreed: boolean; totals: ActTotals
}
export interface ReconciliationCard extends ReconciliationHead { contractId: string | null; contractName: string; side: ActSide | null; opening: string; theirs: string | null; comment: string; authorName: string; lines: ActLine[]; updatedAt: string }
interface Head { id: string; number: string; date: Date; state: DocumentState; legalEntityId: string; counterpartyId: string; contractId: string | null; comment: string; authorId: string; updatedAt: Date }
interface ActRow { documentId: string; dateFrom: Date; dateTo: Date; side: ActSide | null; agreed: boolean; opening: unknown; theirs: unknown; lines: unknown }

async function namesOf(orgId: string, rows: readonly Head[]) {
  const [entities, parties] = (await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId, id: { in: rows.map((row) => row.legalEntityId) } }, select: { id: true, name: true } }),
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: rows.map((row) => row.counterpartyId) } }, select: { id: true, name: true } }),
  ])) as { id: string; name: string }[][]
  return new Map([...entities, ...parties].map((row) => [row.id, row.name]))
}
const linesOf = (act: ActRow) => (Array.isArray(act.lines) ? (act.lines as ActLine[]) : [])
const theirsOf = (act: ActRow) => (act.theirs === null || act.theirs === undefined ? null : money(act.theirs))
const headOf = (row: Head, act: ActRow, names: Map<string, string>): ReconciliationHead => ({
  id: row.id, number: row.number, date: wallClock(row.date), state: row.state, legalEntityId: row.legalEntityId, legalEntityName: names.get(row.legalEntityId) ?? "", counterpartyId: row.counterpartyId, counterpartyName: names.get(row.counterpartyId) ?? "",
  dateFrom: isoDay(act.dateFrom), dateTo: isoDay(act.dateTo), agreed: act.agreed, totals: actTotals({ opening: money(act.opening), theirs: theirsOf(act), lines: linesOf(act) }),
})

const LIST_LIMIT = 500
export async function listReconciliations(orgId: string, asked: { legalEntityId?: string } = {}): Promise<{ documents: ReconciliationHead[]; more: boolean }> {
  const rows: Head[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: RECONCILIATION_KIND, ...(asked.legalEntityId ? { legalEntityId: asked.legalEntityId } : {}) }, orderBy: [{ date: "desc" }, { number: "desc" }], take: LIST_LIMIT + 1 })
  const shown = rows.slice(0, LIST_LIMIT)
  const [acts, names]: [ActRow[], Map<string, string>] = await Promise.all([prisma.erpReconciliation.findMany({ where: { organizationId: orgId, documentId: { in: shown.map((row) => row.id) } } }), namesOf(orgId, shown)])
  const of = new Map(acts.map((act) => [act.documentId, act]))
  return { documents: shown.flatMap((row) => (of.has(row.id) ? [headOf(row, of.get(row.id)!, names)] : [])), more: rows.length > LIST_LIMIT }
}

export async function readReconciliation(orgId: string, id: string): Promise<ReconciliationCard> {
  const [row, act]: [Head | null, ActRow | null] = await Promise.all([
    prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: RECONCILIATION_KIND, id } }), prisma.erpReconciliation.findFirst({ where: { organizationId: orgId, documentId: id } }),
  ])
  if (!row || !act) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const [names, contract, author] = await Promise.all([
    namesOf(orgId, [row]), (row.contractId ? prisma.erpContract.findFirst({ where: { organizationId: orgId, id: row.contractId }, select: { name: true } }) : null) as Promise<{ name: string } | null> | null,
    (row.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: row.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
  ])
  return {
    ...headOf(row, act, names), contractId: row.contractId, contractName: contract?.name ?? "", side: act.side, opening: money(act.opening), theirs: theirsOf(act), comment: row.comment, authorName: author?.name ?? "", lines: linesOf(act), updatedAt: row.updatedAt.toISOString(),
  }
}

async function checked(orgId: string, input: ReconciliationInput) {
  const [entity, party, contract] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: input.legalEntityId }, select: { id: true } }), prisma.company.findFirst({ where: { organizationId: orgId, id: input.counterpartyId }, select: { id: true } }),
    input.contractId ? prisma.erpContract.findFirst({ where: { organizationId: orgId, id: input.contractId, legalEntityId: input.legalEntityId, counterpartyId: input.counterpartyId }, select: { id: true } }) : true,
  ])
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  if (!party) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
  if (!contract) throw new ErpRefusal("CONTRACT_NOT_FOUND", 404, { field: "contractId" })
}
export async function writeReconciliation(orgId: string, userId: string, input: ReconciliationInput & { updatedAt?: string }, id?: string): Promise<ReconciliationCard> {
  await checked(orgId, input)
  const date = input.date ?? (await organizationNow(orgId))
  const year = Number(date.slice(0, 4))
  const head = { date: asWallClock(date), counterpartyId: input.counterpartyId, contractId: input.contractId, comment: input.comment }
  const act = { dateFrom: dbDay(input.dateFrom), dateTo: dbDay(input.dateTo), side: input.side, agreed: input.agreed, opening: input.opening, theirs: input.theirs, lines: input.lines }
  const written: string = await inTransaction(async (tx: Tx) => {
    const number = () => nextNumber(tx, orgId, input.legalEntityId, RECONCILIATION_KIND, year)
    if (!id) {
      const row: { id: string } = await tx.erpDocument.create({ data: { organizationId: orgId, kind: RECONCILIATION_KIND, legalEntityId: input.legalEntityId, number: await number(), numberYear: year, priceMode: "in_sum", authorId: userId, ...head }, select: { id: true } })
      await tx.erpReconciliation.create({ data: { organizationId: orgId, documentId: row.id, ...act } })
      return row.id
    }
    await tx.$executeRaw`SELECT 1 FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "id" = ${id} FOR UPDATE`
    const stood: Head | null = await tx.erpDocument.findFirst({ where: { organizationId: orgId, kind: RECONCILIATION_KIND, id } })
    if (!stood) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
    if (input.updatedAt && stood.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
    if (stood.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
    const renumber = stood.legalEntityId === input.legalEntityId ? {} : { legalEntityId: input.legalEntityId, number: await number(), numberYear: year }
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, ...head, updatedAt: new Date() } })
    await tx.erpReconciliation.updateMany({ where: { organizationId: orgId, documentId: id }, data: act })
    return id
  })
  const card = await readReconciliation(orgId, written)
  await logAudit(orgId, id ? "update" : "create", "erp_document_reconciliation", written, card.number, { newValue: { counterpartyId: card.counterpartyId, dateFrom: card.dateFrom, dateTo: card.dateTo, closing: card.totals.closing, agreed: card.agreed }, userId })
  return card
}

/** «Пометить на удаление», «Снять пометку». */
export async function markReconciliation(orgId: string, userId: string, id: string, marked: boolean): Promise<ReconciliationCard> {
  const from = marked ? "draft" : "marked", to = marked ? "marked" : "draft"
  const { count } = await prisma.erpDocument.updateMany({ where: { organizationId: orgId, kind: RECONCILIATION_KIND, id, state: from }, data: { state: to, updatedAt: new Date() } })
  const card = await readReconciliation(orgId, id)
  if (count) await logAudit(orgId, "update", "erp_document_reconciliation", id, card.number, { oldValue: { state: from }, newValue: { state: to }, userId })
  return card
}
