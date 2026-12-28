/**
 * What the reports on debts are formed from (ERP card 037; rules T-01–T-04, T-07): the book of settlements read for a period or for the
 * evening of a day, and the invoices of the CRM that wait to be paid. No balance is kept for them: a corrected document changes the
 * report at once. Only reading.
 */
import { prisma } from "@/lib/prisma"
import { waitingInvoices } from "@/lib/erp/crm-invoice-store"
import { debtAges, debtTurnover, unpaidInvoices, type DebtAges, type DebtMove, type DebtPaper, type DebtSide, type DebtTurnover, type OpenDebt, type UnpaidInvoices } from "@/lib/erp/debt-reports"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { wallClock } from "@/lib/erp/document-writes"
import { SETTLEMENT_KIND, type BookKind } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationClock, organizationNow } from "@/lib/erp/organization-clock"

export interface DebtPartyName { name: string; phone: string }
/** The names of everything a report speaks of, by id. */
export interface DebtNames { companies: Record<string, DebtPartyName>; contracts: Record<string, string>; papers: Record<string, DebtPaper> }
interface Narrow { legalEntityId?: string; /** Rule T-07: the same report told of one counterparty. */ counterpartyId?: string }
export interface DebtReportHead { side: DebtSide; /** "" — all of them. */ organization: string; legalEntityId: string; counterpartyId: string; today: string }
export interface DebtTurnoverReport extends DebtReportHead, DebtTurnover, DebtNames { period: { from: string; to: string } }
export interface DebtAgesReport extends DebtReportHead, DebtNames { on: string; ages: DebtAges; /** What was paid ahead stands apart and lowers no debt. */ advances: string }

const once = (list: readonly string[]) => [...new Set(list.filter(Boolean))]

export async function organizationName(orgId: string, legalEntityId?: string): Promise<string> {
  if (!legalEntityId) return ""
  const entity: { name: string } | null = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { name: true } })
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  return entity.name
}
/** Documents by what the reports call them. */
export async function readPapers(orgId: string, ids: readonly string[]): Promise<Record<string, DebtPaper>> {
  const rows: { id: string; kind: string; number: string; date: Date; paperNumber: string }[] = ids.length ? await prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: once(ids) } }, select: { id: true, kind: true, number: true, date: true, paperNumber: true } }) : []
  return Object.fromEntries(rows.map((row) => [row.id, { id: row.id, kind: row.kind as BookKind, /** An invoice of before the books is known by its own number (card 042). */ number: row.kind === SETTLEMENT_KIND && row.paperNumber ? row.paperNumber : row.number, date: wallClock(row.date) }]))
}
async function readNames(orgId: string, parties: readonly string[], contracts: readonly string[], papers: readonly string[]): Promise<DebtNames> {
  const [companies, agreements, documents] = [
    (parties.length ? await prisma.company.findMany({ where: { organizationId: orgId, id: { in: once(parties) } }, select: { id: true, name: true, phone: true } }) : []) as { id: string; name: string; phone: string | null }[],
    (contracts.length ? await prisma.erpContract.findMany({ where: { organizationId: orgId, id: { in: once(contracts) } }, select: { id: true, name: true } }) : []) as { id: string; name: string }[],
    await readPapers(orgId, papers),
  ]
  return { companies: Object.fromEntries(companies.map((one) => [one.id, { name: one.name, phone: one.phone ?? "" }])), contracts: Object.fromEntries(agreements.map((one) => [one.id, one.name])), papers: documents }
}

/** «Задолженность покупателей», «Задолженность поставщикам» for a period (rules T-01, T-02). */
export async function readDebtTurnover(orgId: string, side: DebtSide, period: { from: string; to: string }, { legalEntityId, counterpartyId }: Narrow = {}): Promise<DebtTurnoverReport> {
  const organization = await organizationName(orgId, legalEntityId)
  const moves = (await prisma.$queryRaw`
    SELECT x."counterpartyId", x."contractId", x."settlementDocumentId", x."debtKind", x."before", x."documentId", COALESCE(o."id", d."id", '') AS "baseId", COALESCE(o."kind", d."kind", '') AS "baseKind", o."id" IS NOT NULL AS "reversal", x."amount"::text AS "amount"
      FROM (SELECT s."counterpartyId", s."contractId", s."settlementDocumentId", s."debtKind", s."date" < ${period.from}::date AS "before", CASE WHEN s."date" < ${period.from}::date THEN '' ELSE s."documentId" END AS "documentId", SUM(s."amount") AS "amount"
              FROM "erp_settlements" s
             WHERE s."organizationId" = ${orgId} AND s."side" = ${side} AND s."date" < ${period.to}::date + 1
               AND (${legalEntityId ?? ""} = '' OR s."legalEntityId" = ${legalEntityId ?? ""}) AND (${counterpartyId ?? ""} = '' OR s."counterpartyId" = ${counterpartyId ?? ""})
             GROUP BY 1, 2, 3, 4, 5, 6 HAVING SUM(s."amount") <> 0) x
      LEFT JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = x."documentId"
      LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = ${orgId} AND o."id" = d."basedOnId"`) as DebtMove[]
  const turnover = debtTurnover(moves)
  const names = await readNames(orgId, turnover.parties.map((one) => one.id), turnover.parties.flatMap((one) => one.contracts.map((contract) => contract.id)), turnover.parties.flatMap((one) => one.contracts.flatMap((contract) => contract.documents.map((document) => document.id))))
  const nameOf = (id: string) => names.companies[id]?.name ?? ""
  const units = (sum: string) => toUnits(sum, SCALE.money)
  // What is owed most stands first; the names settle the rest.
  const parties = [...turnover.parties].sort((a, b) => { const [one, two] = [units(a.closingDebt), units(b.closingDebt)]; return one === two ? nameOf(a.id).localeCompare(nameOf(b.id), "az") : one > two ? -1 : 1 })
    .map((party) => ({ ...party, contracts: [...party.contracts].sort((a, b) => (names.contracts[a.id] ?? "").localeCompare(names.contracts[b.id] ?? "", "az", { numeric: true })).map((contract) => ({ ...contract, documents: [...contract.documents].sort((a, b) => ((names.papers[a.id]?.date ?? "") < (names.papers[b.id]?.date ?? "") ? -1 : 1)) })) }))
  return { side, organization, legalEntityId: legalEntityId ?? "", counterpartyId: counterpartyId ?? "", today: (await organizationNow(orgId)).slice(0, 10), period, ...turnover, parties, ...names }
}

/** «Задолженность покупателей / поставщикам по срокам долга» on the evening of a day (rule T-03). */
export async function readDebtAges(orgId: string, side: DebtSide, asked: { on?: string; days: readonly number[] }, { legalEntityId, counterpartyId }: Narrow = {}): Promise<DebtAgesReport> {
  const [organization, now] = [await organizationName(orgId, legalEntityId), await organizationNow(orgId)]
  const on = asked.on ?? now.slice(0, 10)
  const rows = (await prisma.$queryRaw`
    SELECT s."counterpartyId", s."contractId", s."settlementDocumentId" AS "documentId", s."debtKind", SUM(s."amount")::text AS "amount", to_char(d."date", 'YYYY-MM-DD') AS "day", to_char(COALESCE(d."dueDate", d."date"), 'YYYY-MM-DD') AS "due"
      FROM "erp_settlements" s JOIN "erp_documents" d ON d."organizationId" = s."organizationId" AND d."id" = s."settlementDocumentId"
     WHERE s."organizationId" = ${orgId} AND s."side" = ${side} AND s."date" < ${on}::date + 1
       AND (${legalEntityId ?? ""} = '' OR s."legalEntityId" = ${legalEntityId ?? ""}) AND (${counterpartyId ?? ""} = '' OR s."counterpartyId" = ${counterpartyId ?? ""})
     GROUP BY 1, 2, 3, 4, d."date", d."dueDate" HAVING SUM(s."amount") <> 0`) as (OpenDebt & { debtKind: string })[]
  const debts = rows.filter((one) => one.debtKind === "debt")
  const ages = debtAges(debts, on, asked.days)
  const names = await readNames(orgId, debts.map((one) => one.counterpartyId), debts.map((one) => one.contractId), debts.map((one) => one.documentId))
  const advances = rows.filter((one) => one.debtKind === "advance").reduce((sum, one) => sum + toUnits(one.amount, SCALE.money), 0n)
  return { side, organization, legalEntityId: legalEntityId ?? "", counterpartyId: counterpartyId ?? "", today: now.slice(0, 10), on, ages, advances: fromUnits(advances, SCALE.money), ...names }
}

export interface UnpaidReport extends UnpaidInvoices { today: string; counterpartyId: string; counterpartyName: string }
/** «Счета, не оплаченные покупателями» (rule T-04): an invoice belongs to the company, not to one of its organizations, so none is asked for. */
export async function readUnpaidInvoices(orgId: string, counterpartyId = ""): Promise<UnpaidReport> {
  const clock = await organizationClock(orgId)
  const rows = await waitingInvoices(orgId, counterpartyId)
  const today = clock(new Date()).slice(0, 10)
  const report = unpaidInvoices(rows.map((row) => ({
    id: row.id, date: clock(row.issueDate).slice(0, 10), number: row.invoiceNumber, counterpartyId: row.companyId, counterpartyName: row.company?.name ?? row.contact?.fullName ?? row.recipientName ?? "",
    due: row.dueDate ? clock(row.dueDate).slice(0, 10) : null, phone: row.company?.phone || row.contact?.phone || "", email: row.recipientEmail || row.company?.email || row.contact?.email || "", currency: row.currency,
    total: row.total, paid: row.paid,
  })), today)
  return { ...report, today, counterpartyId, counterpartyName: counterpartyId ? report.invoices[0]?.counterpartyName ?? "" : "" }
}
