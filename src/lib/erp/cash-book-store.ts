/** «Kassa kitabı» read from the book of money and the documents of the cash desk (ERP card 037, rules D-39, D-40). Only reading. */
import { prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { cashBookDays, type CashBook, type CashBookRow } from "@/lib/erp/cash-book"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { OPENING_BALANCE_KIND, type BookKind } from "@/lib/erp/documents"
import { ErpRefusal, readPrintSigners } from "@/lib/erp/legal-entity-store"
import { sheetNumber } from "@/lib/erp/operations"

interface Row {
  documentId: string; day: string; way: "in" | "out"; amount: string; kind: string; number: string; reversal: boolean; party: string; words: { person?: string } | null; bankName: string; accountNumber: string; itemKey: string
}
interface MoneySide { own: string | null; other: string | null }
/** Of each document: the account of the money and the one on the other side. Money that came stands in the debit of its place, so the other side is the credit. */
export async function moneySides(orgId: string, from: string, to: string, ids: readonly string[]): Promise<{ documentId: string; came: MoneySide | null; went: MoneySide | null }[]> {
  if (!ids.length) return []
  await ensureAccountRules(orgId)
  const rows = (await prisma.$queryRaw`
    SELECT DISTINCT r."documentId", r."debit", r."credit", r."debitRole", r."creditRole" FROM acc_reflection(${orgId}, ${from}::date, ${to}::date, ${ids.length === 1 ? ids[0] : null}::text) r
     WHERE r."documentId" = ANY(${[...ids]}::text[]) AND 'money' IN (r."debitRole", r."creditRole") ORDER BY 1, 2, 3`) as { documentId: string; debit: string | null; credit: string | null; debitRole: string; creditRole: string }[]
  return rows.map((row) => ({ documentId: row.documentId, came: row.debitRole === "money" ? { own: row.debit, other: row.credit } : null, went: row.creditRole === "money" ? { own: row.credit, other: row.debit } : null }))
}

/** The cash desk is of one organization: its book is asked by it, and a company with one organization need not name it. */
export async function readCashBook(orgId: string, asked: { from: string; to: string; legalEntityId?: string }): Promise<CashBook> {
  const { from, to } = asked
  const entities: { id: string; name: string; fullName: string }[] = await prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, fullName: true }, orderBy: { createdAt: "asc" } })
  const entity = asked.legalEntityId ? entities.find((one) => one.id === asked.legalEntityId) : entities[0]
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  const [before, found, signers] = [
    (await prisma.$queryRaw`
      SELECT COALESCE(SUM(CASE c."direction" WHEN 'in' THEN c."amount" ELSE -c."amount" END), 0)::text AS "amount" FROM "erp_cash_entries" c JOIN "erp_documents" d ON d."organizationId" = c."organizationId" AND d."id" = c."documentId"
       WHERE c."organizationId" = ${orgId} AND c."legalEntityId" = ${entity.id} AND c."bankAccountId" = '' AND (c."date" < ${from}::date OR d."kind" = ${OPENING_BALANCE_KIND} AND c."date" < ${to}::date + 1)`) as { amount: string }[],
    (await prisma.$queryRaw`
      SELECT c."documentId", to_char(c."date", 'YYYY-MM-DD') AS "day", c."direction" AS "way", SUM(c."amount")::text AS "amount", d."kind", d."number", o."id" IS NOT NULL AS "reversal",
             COALESCE(p."name", h."name", '') AS "party", COALESCE(o."orderWords", d."orderWords") AS "words", COALESCE(b."bankName", '') AS "bankName", COALESCE(b."accountNumber", '') AS "accountNumber", COALESCE(i."key", '') AS "itemKey"
        FROM "erp_cash_entries" c
        JOIN "erp_documents" d ON d."organizationId" = c."organizationId" AND d."id" = c."documentId"
        LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = d."organizationId" AND o."id" = d."basedOnId"
        LEFT JOIN "companies" p ON p."organizationId" = d."organizationId" AND p."id" = COALESCE(d."counterpartyId", o."counterpartyId")
        LEFT JOIN "erp_people" h ON h."organizationId" = d."organizationId" AND h."id" = COALESCE(d."personId", o."personId")
        LEFT JOIN "bank_accounts" b ON b."organizationId" = d."organizationId" AND b."id" = COALESCE(o."otherBankAccountId", d."otherBankAccountId")
        LEFT JOIN "erp_cash_flow_items" i ON i."organizationId" = d."organizationId" AND i."id" = COALESCE(o."cashFlowItemId", d."cashFlowItemId")
       WHERE c."organizationId" = ${orgId} AND c."legalEntityId" = ${entity.id} AND c."bankAccountId" = '' AND d."kind" <> ${OPENING_BALANCE_KIND} AND c."date" >= ${from}::date AND c."date" < ${to}::date + 1
       GROUP BY c."documentId", c."date", c."direction", d."kind", d."number", d."date", o."id", p."name", h."name", o."orderWords", d."orderWords", b."bankName", b."accountNumber", i."key"
      HAVING SUM(c."amount") <> 0 ORDER BY c."date", d."number"`) as Row[],
    await readPrintSigners(orgId, entity.id, to),
  ]
  const ids = [...new Set(found.map((row) => row.documentId))]
  const sides = await moneySides(orgId, from, to, ids)
  const rows = found.map((row): { day: string; row: CashBookRow } => ({ day: row.day, row: {
    documentId: row.documentId, kind: row.kind as BookKind, number: sheetNumber(row.number), way: row.way, reversal: row.reversal, amount: row.amount, wages: row.itemKey === "wages",
    party: row.words?.person?.trim() || row.party || [row.accountNumber, row.bankName].filter(Boolean).join(", "),
    accounts: [...new Set(sides.filter((one) => one.documentId === row.documentId).flatMap((one) => (row.way === "in" ? one.came : one.went)?.other ?? []))].sort(),
  } }))
  const opening = before[0]?.amount ?? "0"
  const days = cashBookDays(opening, rows)
  const stood = fromUnits(toUnits(opening, SCALE.money), SCALE.money)
  return {
    legalEntityId: entity.id, organization: entity.fullName || entity.name, period: { from, to }, days, opening: days[0]?.opening ?? stood, closing: days[days.length - 1]?.closing ?? stood,
    cashier: signers.cashier?.fullName ?? "", accountant: signers.chief_accountant?.fullName ?? "",
  }
}
