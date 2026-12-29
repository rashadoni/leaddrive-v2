/**
 * «Договоры и долги» (ERP cards 024, 026; rules R-01, P-02, C-03): the debt read from the book of settlements — by counterparty, by
 * contract, by invoice. Payments come with their documents (slice 3); until then a debt only grows.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { daysLeft, type Contract, type ContractKind } from "@/lib/erp/contracts"
import { readContracts } from "@/lib/erp/contracts-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { SETTLEMENT_KIND, type DocumentKind } from "@/lib/erp/documents"
import { postDocument } from "@/lib/erp/documents-store"
import { vatOfInvoices, type InvoiceVat } from "@/lib/erp/money-books"
import { repeatReversalsOf } from "@/lib/erp/operations-store"
import { isMoneyKind, MONEY_KINDS, type MoneyKind } from "@/lib/erp/money-documents"
import { organizationNow } from "@/lib/erp/organization-clock"
import { pressPayment } from "@/lib/erp/payments-store"

interface DebtRow { counterpartyId: string; contractId: string; documentId: string; amount: string; /** "" — manats; else how much of it is owed (card 047j). */ currency: string; currencyAmount: string }
/** What is not nothing: a counterparty, its contract, the invoice the debt stands on. */
async function debtRows(orgId: string, side: ContractKind, legalEntityId?: string, counterpartyId?: string): Promise<DebtRow[]> {
  return (await prisma.$queryRaw`
    SELECT "counterpartyId", "contractId", "settlementDocumentId" AS "documentId", SUM("amount")::text AS "amount", MAX("currency") AS "currency", SUM("currencyAmount")::text AS "currencyAmount"
      FROM "erp_settlements"
     WHERE "organizationId" = ${orgId} AND "side" = ${side} AND "debtKind" = 'debt'
       AND (${legalEntityId ?? ""} = '' OR "legalEntityId" = ${legalEntityId ?? ""}) AND (${counterpartyId ?? ""} = '' OR "counterpartyId" = ${counterpartyId ?? ""})
     GROUP BY 1, 2, 3 HAVING SUM("amount") <> 0`) as DebtRow[]
}
const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)

/** The figure of the panel: what we owe and by how many invoices. */
export async function owedToSuppliers(orgId: string, legalEntityId?: string): Promise<{ total: string; invoices: number }> {
  const rows = await debtRows(orgId, "supplier", legalEntityId)
  return { total: money(rows.reduce((sum, row) => sum + units(row.amount), 0n)), invoices: rows.length }
}

export interface DebtParty { id: string; name: string; debt: string; invoices: number; contracts: number; /** Every contract of it is «Без договора». */ without: boolean }
export interface Debts {
  side: ContractKind
  total: string
  invoices: number
  parties: DebtParty[]
  /** Open contracts whose term ends within a month. */
  ending: number
  /** Documents posted before the program wrote their entries: their books are brought up by `recountOld`. */
  uncounted: number
  legalEntities: { id: string; name: string }[]
  today: string
}
const SOON_DAYS = 31
export const endsSoon = (contract: Pick<Contract, "validTo" | "closed">, today: string) => {
  const left = contract.closed ? null : daysLeft(contract.validTo, today)
  return left !== null && left >= 0 && left <= SOON_DAYS
}

export async function readDebts(orgId: string, side: ContractKind, legalEntityId?: string): Promise<Debts> {
  const [rows, contracts, uncounted, legalEntities, now] = await Promise.all([
    debtRows(orgId, side, legalEntityId), readContracts(orgId, { kind: side, legalEntityId }), uncountedOf(orgId),
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } }) as Promise<{ id: string; name: string }[]>,
    organizationNow(orgId),
  ])
  const today = now.slice(0, 10)
  const parties = new Map<string, { debt: bigint; invoices: number; contracts: Contract[]; name: string }>()
  for (const contract of contracts) {
    const one = parties.get(contract.counterpartyId) ?? { debt: 0n, invoices: 0, contracts: [], name: contract.counterpartyName }
    one.contracts.push(contract)
    parties.set(contract.counterpartyId, one)
  }
  let total = 0n
  for (const row of rows) {
    const one = parties.get(row.counterpartyId)
    // A debt stands on a contract, so its counterparty is among them.
    if (!one) continue
    one.debt += units(row.amount)
    one.invoices += 1
    total += units(row.amount)
  }
  return {
    side, total: money(total), invoices: rows.length, ending: contracts.filter((one) => endsSoon(one, today)).length, uncounted: uncounted.length, legalEntities, today,
    parties: [...parties.entries()]
      .sort(([, a], [, b]) => (a.debt === b.debt ? a.name.localeCompare(b.name, "az") : a.debt > b.debt ? -1 : 1))
      .map(([id, one]) => ({ id, name: one.name, debt: money(one.debt), invoices: one.invoices, contracts: one.contracts.length, without: one.contracts.every((contract) => contract.without) })),
  }
}

export interface DebtInvoice extends InvoiceVat { id: string; number: string; date: string; incomingNumber: string; amount: string; /** Of a debt in another currency: how much of it; null — manats. */ currencyAmount: string | null }
export interface DebtContract extends Contract { debt: string; endsSoon: boolean; invoices: DebtInvoice[] }
/** «Договоры» as the program lists them: every contract of a side with what is owed by it. */
export async function readContractList(orgId: string, side: ContractKind, legalEntityId?: string): Promise<(Contract & { debt: string })[]> {
  const [rows, contracts] = await Promise.all([debtRows(orgId, side, legalEntityId), readContracts(orgId, { kind: side, legalEntityId })])
  const owed = new Map<string, bigint>()
  for (const row of rows) owed.set(row.contractId, (owed.get(row.contractId) ?? 0n) + units(row.amount))
  return contracts.map((one) => ({ ...one, debt: money(owed.get(one.id) ?? 0n) }))
}

/** One counterparty: its contracts, and under each the invoices that are owed. */
export async function readPartyDebts(orgId: string, side: ContractKind, counterpartyId: string, legalEntityId?: string): Promise<{ contracts: DebtContract[]; debt: string }> {
  const [rows, contracts, now] = await Promise.all([debtRows(orgId, side, legalEntityId, counterpartyId), readContracts(orgId, { kind: side, counterpartyId, legalEntityId }), organizationNow(orgId)])
  const ids = rows.map((row) => row.documentId)
  const [documents, vat] = await Promise.all([
    (ids.length ? prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, number: true, date: true, kind: true, incomingNumber: true, paperNumber: true }, orderBy: [{ date: "desc" }, { number: "desc" }] }) : []) as Promise<{ id: string; number: string; date: Date; kind: string; incomingNumber: string; paperNumber: string }[]>,
    vatOfInvoices(prisma, orgId, ids, side === "supplier" ? "purchase" : "sale"),
  ])
  const rowOf = new Map(rows.map((row) => [row.documentId, row]))
  const sum = (list: readonly DebtRow[]) => money(list.reduce((total, row) => total + units(row.amount), 0n))
  return {
    debt: sum(rows),
    contracts: contracts.map((contract) => ({
      ...contract, endsSoon: endsSoon(contract, now.slice(0, 10)), debt: sum(rows.filter((row) => row.contractId === contract.id)),
      invoices: documents.filter((document) => rowOf.get(document.id)?.contractId === contract.id).map((document) => ({
        id: document.id, number: document.number, date: document.date.toISOString().slice(0, 19), incomingNumber: document.kind === SETTLEMENT_KIND ? document.paperNumber : document.incomingNumber, amount: money(units(rowOf.get(document.id)!.amount)), currencyAmount: contract.currency === BOOKS_CURRENCY ? null : money(units(rowOf.get(document.id)!.currencyAmount)),
        ...(vat.get(document.id) ?? { charged: "0.00", chargedVat: "0.00", paid: "0.00", paidVat: "0.00" }),
      })),
    })),
  }
}

/**
 * The posted documents that have something to say to the books of money and say nothing: they were posted before the cards 024 and
 * 026 — the payments that said nothing of the VAT of their invoices, posted before card 034, and the invoices closed by an advance of the
 * bank that did not say so for «Взаимозачет НДС» (card 039).
 */
async function uncountedOf(orgId: string): Promise<{ id: string; kind: DocumentKind | MoneyKind }[]> {
  return (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."date", d."number" FROM "erp_documents" d
     WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND (d."kind" IN ('surplus', 'opening', 'writeoff', 'requisition') OR d."kind" IN ('receipt', 'sale') AND d."contractId" IS NOT NULL)
       AND CASE WHEN d."kind" IN ('writeoff', 'requisition')
             THEN EXISTS (SELECT 1 FROM "wh_value_entries" e WHERE e."organizationId" = d."organizationId" AND e."documentId" = d."id" HAVING SUM(e."quantity") <> 0)
             ELSE EXISTS (SELECT 1 FROM "erp_document_lines" l WHERE l."organizationId" = d."organizationId" AND l."documentId" = d."id" AND l."total" > 0) END
       AND NOT EXISTS (SELECT 1 FROM "erp_facts" f WHERE f."organizationId" = d."organizationId" AND f."documentId" = d."id" AND f."kind" <> 'sale.cost')
    UNION ALL
    SELECT d."id", d."kind", d."date", d."number" FROM "erp_documents" d
     WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND d."operation" IN ('customer_payment', 'supplier_payment') AND d."currency" = 'AZN' AND d."kind" IN (${Prisma.join([...MONEY_KINDS])}) AND d."amount" > 0
       AND NOT EXISTS (SELECT 1 FROM "erp_vat_events" v WHERE v."organizationId" = d."organizationId" AND v."documentId" = d."id")
    UNION ALL
    SELECT d."id", d."kind", d."date", d."number" FROM "erp_documents" d
     WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND d."kind" = 'receipt' AND d."currency" = 'AZN'
       AND EXISTS (SELECT 1 FROM "erp_facts" f JOIN "erp_documents" p ON p."organizationId" = f."organizationId" AND p."id" = f."settlementDocumentId" AND p."kind" = 'bank_out'
                    WHERE f."organizationId" = d."organizationId" AND f."documentId" = d."id" AND f."kind" = 'advance.supplier' HAVING SUM(f."amount") <> 0)
       AND NOT EXISTS (SELECT 1 FROM "erp_vat_events" v WHERE v."organizationId" = d."organizationId" AND v."documentId" = d."id" AND v."event" = 'paid')
     ORDER BY "date", "number"`) as { id: string; kind: DocumentKind | MoneyKind }[]
}
const AT_ONCE = 100
/** Brings the books of those documents up to what is written in them, as pressing «Провести» on each would; gives how many are left. */
export async function recountOld(orgId: string, userId: string): Promise<{ done: number; left: number }> {
  const waiting = await uncountedOf(orgId)
  const now = waiting.slice(0, AT_ONCE)
  for (const { id, kind } of now) {
    if (isMoneyKind(kind)) await pressPayment(orgId, userId, kind, id, "post")
    else await postDocument(orgId, userId, kind, id)
    await repeatReversalsOf(orgId, userId, id)
  }
  return { done: now.length, left: waiting.length - now.length }
}
