/**
 * The four documents of money in the database (ERP card 032; rules D-04–D-12, D-25, D-27, D-28, D-34a, D-35, D-1.3–D-1.5): written, posted,
 * taken back and marked as every document of the books. Posted, a payment moves the book of money and divides itself
 * between the invoices of its contract — under a lock of the counterparty's debts, so two payments do not take one invoice.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { ensureAccountRules, readRulesInForce } from "@/lib/erp/account-rules-store"
import { accountFor, CASH_DESK, groupCodes, type AccountRule } from "@/lib/erp/account-rules"
import { saleVatMode } from "@/lib/erp/accounting-settings-store"
import { BOOKS_CURRENCY, type BankAccountRow } from "@/lib/erp/bank-accounts"
import { readBankAccounts } from "@/lib/erp/bank-accounts-store"
import { afterInvoiceEffects, checkInvoiceOfPayment, syncInvoicePayment, type InvoiceEffect } from "@/lib/erp/crm-invoice-store"
import type { InvoiceGlance } from "@/lib/erp/sale-invoice"
import { readInvoiceGlance } from "@/lib/erp/sale-invoice-store"
import type { CashFlowItem } from "@/lib/erp/cash-flow-items"
import { readCashFlowItems, suppliedItemId } from "@/lib/erp/cash-flow-items-store"
import { readChart } from "@/lib/erp/chart-store"
import type { Contract, ContractKind } from "@/lib/erp/contracts"
import { contractFor, readContracts } from "@/lib/erp/contracts-store"
import { fromUnits, SCALE, toUnits, type VatRate } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { LANDED_KIND, type BookKind, type DocumentState } from "@/lib/erp/documents"
import { CUSTOMS_ACCOUNT } from "@/lib/erp/landed"
import { customsContracts } from "@/lib/erp/landed-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { NO_MONEY, openVatOf, vatOfInvoices, type CashLine, type MoneyLines, type SettlementLine } from "@/lib/erp/money-books"
import { cashItemOf, type MoneyKind, type MoneyOperation } from "@/lib/erp/money-documents"
import { organizationNow } from "@/lib/erp/organization-clock"
import {
  asksParty, cashMoves, hasOperation, isBank, OPERATION_FORMS, paymentCommands, paymentProblems, paymentTotal, repayByLine, settlementSide, partOn, throughDeposit, vatInside,
  type OpenSum, type PaidSum, type PaymentCommand, type PaymentInput, type Repaid, type RepaidByLine, type RepayWay, type Standing, type VatKind,
} from "@/lib/erp/payments"
import { paymentFacts, paymentVat } from "@/lib/erp/payment-facts"
import { isForeign } from "@/lib/erp/currency"
import { postCurrencyLocked } from "@/lib/erp/currency-store"
import { bringBookTo, lockDebts } from "@/lib/erp/posting-store"
import { CLAIM_ACCOUNT } from "@/lib/erp/returns"
import { foldForSearch } from "@/lib/products/picker-groups"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const isoDay = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)

// What stands between us and a counterparty

/** An invoice or an earlier payment, as a person knows it. */
export interface SettlementGlance { id: string; kind: BookKind | MoneyKind; number: string; date: string; incomingNumber: string; dueDate: string | null }
export interface OpenRow extends OpenSum { document: SettlementGlance; contractName: string; /** The VAT that is still to be paid with it. */ vat: string }
export interface OpenSums { debts: OpenRow[]; advances: OpenRow[]; paid: (PaidSum & { document: SettlementGlance; contractName: string })[] }

export interface Place { side: "supplier" | "customer"; legalEntityId: string; counterpartyId: string }
export interface StandingRow { contractId: string; documentId: string; debtKind: "debt" | "advance"; left: string; opened: string; date: string }
/**
 * What is on each invoice and each earlier payment now, without the document that asks. An invoice of a later day than the
 * payment is not taken by itself: that day there was no such debt.
 */
/** Debts in currency are not among them: manats do not pay dollars (card 047j, rule D-13.5). */
export async function standingRows(db: Tx, orgId: string, place: Place, without: string | null): Promise<StandingRow[]> {
  return (await db.$queryRaw`
    SELECT s."contractId", s."settlementDocumentId" AS "documentId", s."debtKind", SUM(s."amount")::text AS "left",
           COALESCE(SUM(s."amount") FILTER (WHERE s."documentId" = s."settlementDocumentId"), 0)::text AS "opened", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') || '|' || d."number" AS "date"
      FROM "erp_settlements" s JOIN "erp_documents" d ON d."organizationId" = s."organizationId" AND d."id" = s."settlementDocumentId"
     WHERE s."organizationId" = ${orgId} AND s."side" = ${place.side} AND s."legalEntityId" = ${place.legalEntityId} AND s."counterpartyId" = ${place.counterpartyId}
       AND s."documentId" <> ${without ?? ""} AND s."settlementDocumentId" <> ${without ?? ""} AND s."currency" = ''
     GROUP BY s."contractId", s."settlementDocumentId", s."debtKind", d."date", d."number"`) as StandingRow[]
}
/** `date` carries the number behind the time: of two invoices of one second the smaller number is the first. */
export function standingOf(rows: readonly StandingRow[], at: string, named: ReadonlySet<string> = new Set()): Standing {
  const seen = rows.filter((row) => row.date.slice(0, 19) <= at || named.has(row.documentId))
  const above = (text: string) => toUnits(text, SCALE.money) > 0n
  const open = (kind: StandingRow["debtKind"]) => seen.filter((row) => row.debtKind === kind && above(row.left)).map(({ documentId, contractId, date, left }) => ({ documentId, contractId, date, left: money(left) }))
  return {
    debts: open("debt"), advances: open("advance"),
    paid: seen.filter((row) => row.debtKind === "debt").map((row) => ({ documentId: row.documentId, contractId: row.contractId, date: row.date, paid: fromUnits(toUnits(row.opened, SCALE.money) - toUnits(row.left, SCALE.money), SCALE.money) })).filter((row) => above(row.paid)),
  }
}

export async function settlementGlances(orgId: string, ids: readonly string[]): Promise<Map<string, SettlementGlance>> {
  const rows: { id: string; kind: string; number: string; date: Date; incomingNumber: string; paperNumber: string; dueDate: Date | null }[] = ids.length ? await prisma.erpDocument.findMany({
    where: { organizationId: orgId, id: { in: [...new Set(ids)] } }, select: { id: true, kind: true, number: true, date: true, incomingNumber: true, paperNumber: true, dueDate: true },
  }) : []
  return new Map(rows.map((row) => [row.id, {
    id: row.id, kind: row.kind as SettlementGlance["kind"], number: row.number, date: wallClock(row.date), incomingNumber: row.kind === "settlement" ? row.paperNumber : row.incomingNumber,
    // An invoice written before there was a term is to be paid on its own day.
    dueDate: row.kind === "receipt" || row.kind === "sale" || row.kind === LANDED_KIND ? isoDay(row.dueDate) ?? wallClock(row.date).slice(0, 10) : null,
  }]))
}

/** Everything open with a counterparty, for the screen to divide the payment as the books will. */
export async function readOpenSums(orgId: string, place: Place, asked: { at?: string; without?: string } = {}): Promise<OpenSums> {
  const standing = standingOf(await standingRows(prisma, orgId, place, asked.without ?? null), asked.at ?? "9999-12-31T23:59:59")
  const ids = [...standing.debts, ...standing.advances, ...standing.paid].map((one) => one.documentId)
  const [documents, contracts, vat] = await Promise.all([
    settlementGlances(orgId, ids), readContracts(orgId, { legalEntityId: place.legalEntityId, counterpartyId: place.counterpartyId }),
    vatOfInvoices(prisma, orgId, standing.debts.map((one) => one.documentId), place.side === "supplier" ? "purchase" : "sale"),
  ])
  const nameOf = new Map(contracts.map((one) => [one.id, one.name]))
  const shown = <T extends { documentId: string; contractId: string }>(rows: readonly T[]) => rows.flatMap((row) => {
    const document = documents.get(row.documentId)
    return document ? [{ ...row, document, contractName: nameOf.get(row.contractId) ?? "" }] : []
  })
  const row = (one: ReturnType<typeof shown<OpenSum>>[number]): OpenRow => {
    const known = vat.get(one.documentId)
    return { ...one, vat: known ? fromUnits(toUnits(known.chargedVat, SCALE.money) - toUnits(known.paidVat, SCALE.money), SCALE.money) : "0.00" }
  }
  const byDay = <T extends { date: string }>(rows: T[]) => rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return { debts: byDay(shown(standing.debts).map(row)), advances: byDay(shown(standing.advances).map(row)), paid: byDay(shown(standing.paid)).reverse() }
}

export interface OwedParty { id: string; name: string; /** What is owed on this side now; "0.00" — nothing. */ debt: string; /** The first day something of it is to be paid by. */ due: string | null; advance: string }
const PARTIES = 12
/** Whom to pay, or who pays us: the ones with a debt first, the nearest day before the others; asked by a word — anyone of the CRM. */
export async function readOwedParties(orgId: string, side: "supplier" | "customer", asked: { legalEntityId?: string; search?: string } = {}): Promise<{ parties: OwedParty[]; total: string; owed: number }> {
  const words = foldForSearch((asked.search ?? "").trim())
  const rows = (await prisma.$queryRaw`
    SELECT o."counterpartyId" AS "id", COALESCE(c."name", '') AS "name", SUM(o."debt")::text AS "debt", SUM(o."advance")::text AS "advance",
           to_char(MIN(CASE WHEN o."debt" > 0 THEN COALESCE(d."dueDate", d."date"::date) END), 'YYYY-MM-DD') AS "due"
      FROM (SELECT "counterpartyId", "settlementDocumentId", SUM("amount") FILTER (WHERE "debtKind" = 'debt') AS "debt", SUM("amount") FILTER (WHERE "debtKind" = 'advance') AS "advance"
              FROM "erp_settlements" WHERE "organizationId" = ${orgId} AND "side" = ${side} AND "currency" = '' AND (${asked.legalEntityId ?? ""} = '' OR "legalEntityId" = ${asked.legalEntityId ?? ""})
             GROUP BY 1, 2) o
      JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = o."settlementDocumentId"
      LEFT JOIN "companies" c ON c."organizationId" = ${orgId} AND c."id" = o."counterpartyId"
     GROUP BY o."counterpartyId", c."name"`) as { id: string; name: string; debt: string | null; advance: string | null; due: string | null }[]
  const known = rows.map((row) => ({ ...row, debt: money(row.debt), advance: money(row.advance) }))
  const owed = known.filter((row) => toUnits(row.debt, SCALE.money) > 0n).sort((a, b) => ((a.due ?? "") < (b.due ?? "") ? -1 : (a.due ?? "") > (b.due ?? "") ? 1 : a.name.localeCompare(b.name, "az")))
  const total = fromUnits(owed.reduce((sum, row) => sum + toUnits(row.debt, SCALE.money), 0n), SCALE.money)
  if (!words) return { parties: owed.slice(0, PARTIES), total, owed: owed.length }
  const companies: { id: string; name: string }[] = await prisma.company.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } })
  const debtOf = new Map(known.map((row) => [row.id, row]))
  return { total, owed: owed.length, parties: companies.filter((one) => foldForSearch(one.name).includes(words)).slice(0, PARTIES).map((one) => debtOf.get(one.id) ?? { ...one, debt: "0.00", advance: "0.00", due: null }) }
}

// Reading a payment

export interface PaymentLineCard {
  lineNo: number; contractId: string | null; contractName: string; amount: string; vatRate: VatRate; vatKind: VatKind | null; vatAmount: string
  repay: RepayWay; settlementDocumentId: string | null; settlementDocument: SettlementGlance | null; debtAccount: string | null; advanceAccount: string | null; cashFlowItemId: string | null
}
export interface PaymentCard {
  /** Of a payment in another currency (card 047j): it is opened on its own page; none — manats. */
  currency?: string
  id: string; kind: MoneyKind; legalEntityId: string; legalEntityName: string; number: string; date: string; state: DocumentState; operation: MoneyOperation; amount: string
  counterpartyId: string | null; counterpartyName: string; /** The employee it is given to or comes back from (card 047i). */ personId: string | null; personName: string; bankAccountId: string | null; otherBankAccountId: string | null
  paperNumber: string; paperDate: string | null; purpose: string; comment: string; cashFlowItemId: string | null
  moneyAccount: string | null; costAccount: string | null; costItemId: string | null
  vatDue: boolean; vatPayment: boolean; vatFromDeposit: boolean; bankConfirmed: boolean
  /** The line of the bank's statement it was made from, or tied to. */
  statementLineId: string | null
  /** The line of the deposit account's own statement: the VAT of this payment (card 040a). */
  depositLineId: string | null
  /** «Счет на оплату»: the CRM invoice the money came for (rule CH-04); `takes` — it is a payment the CRM had already. */
  invoice: (InvoiceGlance & { takes: boolean }) | null
  orderWords: { person: string; basis: string; attached: string }
  lines: PaymentLineCard[]
  /** What the books hold of it: which invoice took how much, and what became an advance. Empty until it is posted. */
  repaid: (Omit<Repaid, "documentId"> & { documentId: string; own: boolean; document: SettlementGlance | null })[]
  /** Money of a buyer: how much VAT it sent to the budget, and how much of the same invoices still waits to be paid; null — nothing of either. */
  vat: { due: string; left: string } | null
  authorName: string; commands: PaymentCommand[]; updatedAt: string
}
interface Head {
  currency: string; id: string; kind: MoneyKind; legalEntityId: string; number: string; date: Date; state: DocumentState; operation: MoneyOperation; amount: unknown; counterpartyId: string | null; personId: string | null; bankAccountId: string | null
  otherBankAccountId: string | null; paperNumber: string; paperDate: Date | null; purpose: string; comment: string; cashFlowItemId: string | null; moneyAccount: string | null; costAccount: string | null
  costItemId: string | null; vatDue: boolean; vatPayment: boolean; vatFromDeposit: boolean; bankConfirmed: boolean; orderWords: { person?: string; basis?: string; attached?: string }; statementLineId: string | null; depositLineId: string | null; invoiceId: string | null; takesPaymentId: string | null; authorId: string; updatedAt: Date; postingNo: number
}
interface LineRow {
  lineNo: number; contractId: string | null; amount: unknown; vatRate: string; vatKind: string; vatAmount: unknown; repay: string; settlementDocumentId: string | null; debtAccount: string | null; advanceAccount: string | null; cashFlowItemId: string | null
}
const lineRows = (db: Tx, orgId: string, id: string): Promise<LineRow[]> => db.erpPaymentLine.findMany({ where: { organizationId: orgId, documentId: id }, orderBy: { lineNo: "asc" } })

export async function readPayment(orgId: string, kind: MoneyKind, id: string): Promise<PaymentCard> {
  const head: Head | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind, id } })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const [lines, entity, party, author, repaid, [vat], invoice, person] = await Promise.all([
    lineRows(prisma, orgId, id),
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: head.legalEntityId }, select: { name: true } }) as Promise<{ name: string } | null>,
    (head.counterpartyId ? prisma.company.findFirst({ where: { organizationId: orgId, id: head.counterpartyId }, select: { name: true } }) : null) as Promise<{ name: string } | null> | null,
    (head.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: head.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
    prisma.$queryRaw`
      SELECT "contractId", "settlementDocumentId" AS "documentId", "debtKind", SUM("amount")::text AS "amount" FROM "erp_settlements"
       WHERE "organizationId" = ${orgId} AND "documentId" = ${id} GROUP BY 1, 2, 3 HAVING SUM("amount") <> 0` as Promise<{ contractId: string; documentId: string; debtKind: Repaid["debtKind"]; amount: string }[]>,
    prisma.$queryRaw`
      SELECT COALESCE(SUM(v."vat") FILTER (WHERE v."event" = 'recognized' AND v."documentId" = ${id}), 0)::text AS "due", COALESCE(SUM(CASE v."event" WHEN 'charged' THEN v."vat" WHEN 'recognized' THEN -v."vat" ELSE 0 END) FILTER (WHERE v."settlementDocumentId" <> ${id}), 0)::text AS "left"
        FROM "erp_vat_events" v WHERE v."organizationId" = ${orgId} AND v."side" = 'sale'
         AND v."settlementDocumentId" IN (SELECT "settlementDocumentId" FROM "erp_settlements" WHERE "organizationId" = ${orgId} AND "documentId" = ${id})` as Promise<{ due: string; left: string }[]>,
    head.invoiceId ? readInvoiceGlance(orgId, head.invoiceId) : null,
    (head.personId ? prisma.erpPerson.findFirst({ where: { organizationId: orgId, id: head.personId }, select: { name: true } }) : null) as Promise<{ name: string } | null> | null,
  ])
  const [glances, contracts] = await Promise.all([
    settlementGlances(orgId, [...repaid.map((one) => one.documentId), ...lines.flatMap((one) => one.settlementDocumentId ?? [])]),
    readContracts(orgId, { ids: lines.flatMap((one) => one.contractId ?? []) }),
  ])
  const nameOf = new Map(contracts.map((one) => [one.id, one.name]))
  const words = head.orderWords ?? {}
  return {
    ...(head.currency === BOOKS_CURRENCY ? {} : { currency: head.currency }), id: head.id, kind, legalEntityId: head.legalEntityId, legalEntityName: entity?.name ?? "", number: head.number, date: wallClock(head.date), state: head.state, operation: head.operation, amount: money(head.amount),
    counterpartyId: head.counterpartyId, counterpartyName: party?.name ?? "", personId: head.personId, personName: person?.name ?? "", bankAccountId: head.bankAccountId, otherBankAccountId: head.otherBankAccountId, paperNumber: head.paperNumber, paperDate: isoDay(head.paperDate),
    purpose: head.purpose, comment: head.comment, cashFlowItemId: head.cashFlowItemId, moneyAccount: head.moneyAccount, costAccount: head.costAccount, costItemId: head.costItemId,
    vatDue: head.vatDue, vatPayment: head.vatPayment, vatFromDeposit: head.vatFromDeposit, bankConfirmed: head.bankConfirmed, statementLineId: head.statementLineId, depositLineId: head.depositLineId, invoice: invoice && { ...invoice, takes: head.takesPaymentId !== null }, orderWords: { person: words.person ?? "", basis: words.basis ?? "", attached: words.attached ?? "" },
    lines: lines.map((line) => ({
      lineNo: line.lineNo, contractId: line.contractId, contractName: line.contractId ? nameOf.get(line.contractId) ?? "" : "", amount: money(line.amount), vatRate: line.vatRate as VatRate, vatKind: (line.vatKind || null) as VatKind | null,
      vatAmount: money(line.vatAmount), repay: line.repay as RepayWay, settlementDocumentId: line.settlementDocumentId, settlementDocument: line.settlementDocumentId ? glances.get(line.settlementDocumentId) ?? null : null,
      debtAccount: line.debtAccount, advanceAccount: line.advanceAccount, cashFlowItemId: line.cashFlowItemId,
    })),
    repaid: repaid.map((one) => ({ ...one, amount: money(one.amount), own: one.documentId === id, document: glances.get(one.documentId) ?? null })).sort((a, b) => ((a.document?.date ?? "") < (b.document?.date ?? "") ? -1 : 1)),
    vat: head.operation === "customer_payment" && head.state === "posted" && [vat.due, vat.left].some((one) => toUnits(one, SCALE.money) > 0n) ? { due: money(vat.due), left: money(vat.left) } : null,
    authorName: author?.name ?? "", commands: paymentCommands(head.state), updatedAt: head.updatedAt.toISOString(),
  }
}

export interface PaymentPlace {
  now: string
  legalEntities: { id: string; name: string }[]
  accounts: BankAccountRow[]
  items: CashFlowItem[]
  /** «Счёт учёта» of each of our places of money and the four accounts of the settlements, as the rules put them on this day. */
  rules: { money: Record<string, string>; settlements: Record<"supplier" | "advanceOut" | "customer" | "advanceIn", string> }
  /** Accounts a payment may stand on, for the accountant's sheet. */
  chart: { code: string; name: string }[]
  /** «Статьи затрат», for the counter account that keeps them. */
  costItems: { id: string; name: string }[]
  /** Whom money may be given to (card 047i): the people who are here, and who else works in the program. */
  people: { id: string; name: string; userId: string | null }[]
  users: { id: string; name: string }[]
  /** «Выделение НДС из дохода» of this day: the VAT of a sale waits for the money, and the money sends it to the budget. */
  split: boolean
  /** «Создать на основании»: the invoice the payment is made from. */
  based: PaymentBasis | null
}
/**
 * An invoice whole, whatever was paid of it before (rule D-28b), a line for each of its rates (rules D-26b, D-26g). Of a return — its whole sum, which the
 * program compares with nothing, and the account a claim stands on (rules D-19, D-19a).
 */
export interface PaymentBasis {
  documentId: string; kind: "receipt" | "sale" | "customer_return" | "supplier_return" | typeof LANDED_KIND; legalEntityId: string; counterpartyId: string; counterpartyName: string; total: string
  lines: { contractId: string | null; amount: string; vatRate: VatRate; vatAmount: string; advanceAccount?: string }[]
}
export async function readPaymentBasis(orgId: string, documentId: string): Promise<PaymentBasis> {
  const head: { id: string; kind: string; state: string; legalEntityId: string; counterpartyId: string | null; contractId: string | null; currency: string } | null = await prisma.erpDocument.findFirst({
    where: { organizationId: orgId, id: documentId, kind: { in: ["receipt", "sale", "customer_return", "supplier_return", LANDED_KIND] } }, select: { id: true, kind: true, state: true, legalEntityId: true, counterpartyId: true, contractId: true, currency: true },
  })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  if (head.state !== "posted" || !head.counterpartyId) throw new ErpRefusal("DOCUMENT_NOT_POSTED", 409)
  // What is owed in euros is paid in euros, on the page of currency (card 047j).
  if (isForeign(head.currency)) throw new ErpRefusal("CONTRACT_CURRENCY", 409, { currency: head.currency })
  const [party, rows] = await Promise.all([
    prisma.company.findFirst({ where: { organizationId: orgId, id: head.counterpartyId }, select: { name: true } }) as Promise<{ name: string } | null>,
    // Customs and a carrier's bill (card 047k) keep what is paid for them in lines of their own.
    head.kind === LANDED_KIND ? prisma.$queryRaw`
      SELECT "vatRate", SUM("amount")::text AS "amount", SUM("vat")::text AS "vat" FROM "erp_landed_lines" WHERE "organizationId" = ${orgId} AND "documentId" = ${documentId} GROUP BY 1 ORDER BY 3 DESC, 2 DESC` as Promise<{ vatRate: string; amount: string; vat: string }[]> : prisma.$queryRaw`
      SELECT "vatRate", SUM("total")::text AS "amount", SUM(ROUND("vat", 2))::text AS "vat" FROM "erp_document_lines"
       WHERE "organizationId" = ${orgId} AND "documentId" = ${documentId} GROUP BY 1 HAVING SUM("total") <> 0 ORDER BY SUM(ROUND("vat", 2)) DESC, SUM("total") DESC` as Promise<{ vatRate: string; amount: string; vat: string }[]>,
  ])
  const lines = rows.map((row) => ({ contractId: head.contractId, amount: money(row.amount), vatRate: row.vatRate as VatRate, vatAmount: money(row.vat), ...(head.kind === "supplier_return" ? { advanceAccount: CLAIM_ACCOUNT } : {}) }))
  return {
    documentId, kind: head.kind as PaymentBasis["kind"], legalEntityId: head.legalEntityId, counterpartyId: head.counterpartyId, counterpartyName: party?.name ?? "", lines,
    total: fromUnits(lines.reduce((sum, line) => sum + toUnits(line.amount, SCALE.money), 0n), SCALE.money),
  }
}
/** What the form of a payment needs beside the payment itself. */
export async function readPaymentPlace(orgId: string, legalEntityId = "", on?: string): Promise<PaymentPlace> {
  await ensureAccountRules(orgId)
  const now = await organizationNow(orgId)
  const day = on ?? now.slice(0, 10)
  const [legalEntities, accounts, items, rules, chart, costItems, mode, people, users] = await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } }) as Promise<{ id: string; name: string }[]>,
    readBankAccounts(orgId), readCashFlowItems(orgId), readRulesInForce(orgId), readChart(orgId),
    prisma.erpCostItem.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<{ id: string; name: string }[]>,
    legalEntityId ? saleVatMode(prisma, orgId, legalEntityId, day) : null,
    prisma.erpPerson.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, userId: true }, orderBy: { name: "asc" } }) as Promise<PaymentPlace["people"]>,
    prisma.user.findMany({ where: { organizationId: orgId, isActive: true, platformSupport: false }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" }, take: 500 }) as Promise<{ id: string; name: string | null; email: string }[]>,
  ])
  const code = (role: AccountRule["role"], groupKey: string) => accountFor(rules, { role, legalEntityId, groupKey, day }).code ?? ""
  const groups = groupCodes(chart)
  return {
    now, legalEntities, accounts, items, costItems, people, users: users.filter((one) => !people.some((own) => own.userId === one.id)).map((one) => ({ id: one.id, name: one.name?.trim() || one.email })), split: mode?.split === true, based: null,
    rules: {
      money: Object.fromEntries([CASH_DESK, ...accounts.map((one) => one.id)].map((place) => [place, code("money", place)])),
      settlements: { supplier: code("supplier", ""), advanceOut: code("advanceOut", ""), customer: code("customer", ""), advanceIn: code("advanceIn", "") },
    },
    chart: chart.filter((one) => !groups.has(one.code) && !one.offBalance).map(({ code: number, name }) => ({ code: number, name })),
  }
}

// Writing

interface Locked { state: DocumentState; updatedAt: Date; legalEntityId: string; postingNo: number }
async function lockPayment(tx: Tx, orgId: string, kind: MoneyKind, id: string): Promise<Locked> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [locked] = (await tx.$queryRaw`
    SELECT "state", "updatedAt", "legalEntityId", "postingNo" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${kind} AND "id" = ${id} FOR UPDATE`) as Locked[]
  if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return locked
}

export interface StatementHold { bankAccountId: string; direction: string; amount: string }
/** The line of the statement, held until the payment is written: two people pressing at once make one payment (rule D-37b). */
export async function holdStatementLine(tx: Tx, orgId: string, lineId: string, documentId: string | null): Promise<StatementHold> {
  const [line] = (await tx.$queryRaw`
    SELECT "bankAccountId", "direction", "amount"::text AS "amount" FROM "bank_statement_lines" WHERE "organizationId" = ${orgId} AND "id" = ${lineId} FOR UPDATE`) as StatementHold[]
  if (!line) throw new ErpRefusal("STATEMENT_LINE_NOT_FOUND", 404)
  const taken: { id: string } | null = await tx.erpDocument.findFirst({ where: { organizationId: orgId, OR: [{ statementLineId: lineId }, { depositLineId: lineId }], state: { not: "marked" }, ...(documentId ? { id: { not: documentId } } : {}) }, select: { id: true } })
  if (taken) throw new ErpRefusal("STATEMENT_LINE_TAKEN", 409, { payment: taken.id })
  return line
}
export const fitsLine = (line: StatementHold, one: { kind: MoneyKind; bankAccountId: string | null; amount: string }): boolean =>
  line.bankAccountId === one.bankAccountId && one.kind === (line.direction === "in" ? "bank_in" : "bank_out") && toUnits(line.amount, SCALE.money) === toUnits(one.amount, SCALE.money)
/** The line a payment stands on after it is written: the one it is made from, or the one it had while they are still the same movement. */
async function lineOf(tx: Tx, orgId: string, asked: string | undefined, stood: string | null, documentId: string | null, one: { kind: MoneyKind; bankAccountId: string | null; amount: string }): Promise<string | null> {
  if (asked) {
    if (!fitsLine(await holdStatementLine(tx, orgId, asked, documentId), one)) throw new ErpRefusal("STATEMENT_LINE_DIFFERS", 409)
    return asked
  }
  return stood && fitsLine(await holdStatementLine(tx, orgId, stood, documentId), one) ? stood : null
}

/** Everything a payment names is ours and of its own organization; what was left out the program puts itself. */
async function checked(orgId: string, kind: MoneyKind, input: PaymentInput, id?: string) {
  if (!hasOperation(kind, input.operation)) throw new ErpRefusal("INVALID", 400, { field: "operation" })
  const operation = input.operation
  const form = OPERATION_FORMS[operation]
  const { legalEntityId } = input
  const counterpartyId = asksParty(operation) ? input.counterpartyId : null
  const personId = form.person ? input.personId : null
  const fromDeposit = throughDeposit({ ...input, kind, operation })
  // The deposit account of the VAT is one of an organization, and then the program puts it itself; of two the person says which.
  const deposits = fromDeposit ? (await readBankAccounts(orgId, legalEntityId)).filter((one) => one.kind === "vat_deposit" && one.currency === BOOKS_CURRENCY && one.id !== input.bankAccountId) : []
  const depositId = input.otherBankAccountId ?? (deposits.length === 1 ? deposits[0].id : null)
  if (fromDeposit && depositId && !deposits.some((one) => one.id === depositId)) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404, { field: "otherBankAccountId" })
  const bankIds = [isBank(kind) ? input.bankAccountId : null, form.other ? input.otherBankAccountId : null].filter((one): one is string => Boolean(one))
  const codes = [...new Set([input.moneyAccount, form.counter || form.other ? input.costAccount : null, ...input.lines.flatMap((line) => [line.debtAccount, line.advanceAccount])].filter((one): one is string => Boolean(one)))]
  const documents = [...new Set(input.lines.flatMap((line) => (line.repay === "document" && line.settlementDocumentId ? [line.settlementDocumentId] : [])))]
  const [entity, party, accounts, items, chart, settled, stood] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { id: true } }),
    counterpartyId ? prisma.company.findFirst({ where: { organizationId: orgId, id: counterpartyId }, select: { id: true } }) : null,
    bankIds.length ? readBankAccounts(orgId, legalEntityId) : [], readCashFlowItems(orgId), codes.length ? readChart(orgId) : [],
    (documents.length ? prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: documents }, legalEntityId, counterpartyId }, select: { id: true } }) : []) as Promise<{ id: string }[]> | [],
    (id ? lineRows(prisma, orgId, id) : []) as Promise<LineRow[]> | [],
  ])
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  if (personId && !(await prisma.erpPerson.findFirst({ where: { organizationId: orgId, id: personId }, select: { id: true } }))) throw new ErpRefusal("PERSON_NOT_FOUND", 404, { field: "personId" })
  if (counterpartyId && !party) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
  for (const one of bankIds) {
    const field = one === input.bankAccountId ? "bankAccountId" : "otherBankAccountId"
    const account = accounts.find((row) => row.id === one)
    if (!account) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404, { field })
    if (account.currency !== BOOKS_CURRENCY) throw new ErpRefusal("BANK_ACCOUNT_CURRENCY", 409, { field })
  }
  if (codes.length) {
    const groups = groupCodes(chart)
    const wrong = codes.find((code) => groups.has(code) || !chart.some((one) => one.code === code))
    if (wrong) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { account: wrong })
  }
  const known = new Set(items.map((one) => one.id))
  const articles = [input.cashFlowItemId, ...input.lines.map((line) => line.cashFlowItemId)].filter((one): one is string => Boolean(one))
  if (articles.some((one) => !known.has(one))) throw new ErpRefusal("CASH_ITEM_NOT_FOUND", 404, { field: "cashFlowItemId" })
  if (input.costItemId && !(await prisma.erpCostItem.findFirst({ where: { organizationId: orgId, id: input.costItemId }, select: { id: true } }))) throw new ErpRefusal("COST_ITEM_NOT_FOUND", 404, { field: "costItemId" })
  const lines = form.settles && counterpartyId ? await contractsOf(orgId, form.settles, { legalEntityId, counterpartyId }, input, stood) : form.settles ? input.lines.map((line) => ({ ...line, contractId: null })) : []
  const found = new Set(settled.map((one) => one.id))
  lines.forEach((line, index) => {
    if (line.repay === "document" && line.settlementDocumentId && !found.has(line.settlementDocumentId)) throw new ErpRefusal("SETTLEMENT_DOCUMENT_NOT_FOUND", 404, { field: "settlementDocumentId", line: index + 1 })
  })
  return { operation, form, lines, counterpartyId, personId, amount: paymentTotal(operation, { amount: input.amount, lines }), cashFlowItemId: input.cashFlowItemId === undefined ? suppliedItemId(cashItemOf(operation)) : input.cashFlowItemId, otherBankAccountId: fromDeposit ? depositId : form.other ? input.otherBankAccountId : null }
}
/** «Договор» of each line (rule A-59): the named one, or the only open one of the kind; «Прочие расчеты» take no «Без договора» (rule D-25). */
async function contractsOf(orgId: string, kind: ContractKind, place: { legalEntityId: string; counterpartyId: string }, input: PaymentInput, stood: readonly LineRow[]) {
  const contracts: Contract[] = await readContracts(orgId, { ...place, kind })
  return Promise.all(input.lines.map(async (line, index) => {
    const contractId = await contractFor(orgId, { ...place, kind }, line.contractId, stood[index]?.contractId)
    const contract = contracts.find((one) => one.id === contractId)
    if (contract && isForeign(contract.currency)) throw new ErpRefusal("CONTRACT_CURRENCY", 409, { field: "contractId", line: index + 1, currency: contract.currency })
    if (kind === "other" && contract?.without) throw new ErpRefusal("CONTRACT_NOT_FOUND", 404, { field: "contractId", line: index + 1 })
    return { ...line, contractId }
  }))
}

/** Posts the locked payment as it is written now (step order of card 015: the document, the debts, the books). */
async function postLocked(tx: Tx, orgId: string, userId: string, kind: MoneyKind, id: string, now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as Head
  if (isForeign(head.currency)) return postCurrencyLocked(tx, orgId, userId, id, now)
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const rows = await lineRows(tx, orgId, id)
  const lines = rows.map((row) => ({ contractId: row.contractId, amount: money(row.amount), vatKind: (row.vatKind || null) as VatKind | null, repay: row.repay as RepayWay, settlementDocumentId: row.settlementDocumentId }))
  const [problem] = paymentProblems(kind, head.operation, { ...head, amount: money(head.amount), lines })
  if (problem) throw new ErpRefusal("PAYMENT_FIELD", 400, { ...problem })
  const form = OPERATION_FORMS[head.operation]
  const date = wallClock(head.date)
  const place = { legalEntityId: head.legalEntityId, side: settlementSide(form.settles ?? "supplier"), counterpartyId: head.counterpartyId ?? "" }
  let settlements: SettlementLine[] = []
  let repaid: RepaidByLine[] = []
  if (form.settles) {
    await lockDebts(tx, orgId, [place])
    const standing = standingOf(await standingRows(tx, orgId, place, id), date, new Set(lines.flatMap((line) => line.settlementDocumentId ?? [])))
    repaid = repayByLine(head.operation, kind.endsWith("_in"), lines.map((line) => ({ ...line, contractId: line.contractId as string })), standing)
    settlements = repaid.map((one) => ({ ...place, contractId: one.contractId, settlementDocumentId: one.documentId ?? id, debtKind: one.debtKind, date, amount: one.amount }))
  }
  const asked = {
    ...head, kind, id, date, amount: money(head.amount),
    lines: rows.map((row) => ({ contractId: row.contractId, amount: money(row.amount), vatRate: row.vatRate as VatRate, vatAmount: money(row.vatAmount), debtAccount: row.debtAccount, advanceAccount: row.advanceAccount, cashFlowItemId: row.cashFlowItemId, settlementDocumentId: row.settlementDocumentId })),
  }
  const cash: CashLine[] = cashMoves(kind, head.operation, head, money(head.amount), asked.lines).map((move) => ({ legalEntityId: head.legalEntityId, date, ...move }))
  // What is between us and the customs stands on an account of its own, the debt and what lies ahead alike (card 047k, rule D-14.2).
  const border = form.settles === "other" ? await customsContracts(tx, orgId, rows.map((row) => row.contractId)) : new Set<string>()
  for (const line of asked.lines) if (line.contractId && border.has(line.contractId)) { line.debtAccount ??= CUSTOMS_ACCOUNT; line.advanceAccount ??= CUSTOMS_ACCOUNT }
  const mode = await saleVatMode(tx, orgId, head.legalEntityId, date.slice(0, 10))
  const invoices = [...new Set(repaid.flatMap((one) => one.documentId ?? []))]
  // Money for goods we returned stands on «Претензии», whether the payment was made from the return or found it by itself (rule D-19).
  const claims: { id: string }[] = head.operation === "supplier_refund" ? await tx.erpDocument.findMany({ where: { organizationId: orgId, kind: "supplier_return", id: { in: [...new Set([...invoices, ...lines.flatMap((line) => line.settlementDocumentId ?? [])])] } }, select: { id: true } }) : []
  const facts = paymentFacts(asked, repaid, mode, new Set(claims.map((one) => one.id)))
  const vat = paymentVat({ ...asked, counterpartyId: place.counterpartyId }, repaid, mode, await openVatOf(tx, orgId, [...new Set([...invoices, ...claims.map((one) => one.id)])], place.side === "customer" ? "sale" : "purchase", id), claims.map((one) => one.id))
  const said: MoneyLines = { ...NO_MONEY, facts, settlements, vat, cash }
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date }, [], now, said)
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  return postingNo
}
async function unpostLocked(tx: Tx, orgId: string, userId: string, id: string, locked: Locked, to: "draft" | "marked", now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { date: true } })) as { date: Date }
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: locked.postingNo, date: wallClock(head.date) }, [], now)
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, postingNo, updatedAt: new Date() } })
  return postingNo
}

/** Money that did not come from a buyer is for no invoice of the CRM. */
async function invoiceOf(orgId: string, operation: MoneyOperation, counterpartyId: string | null, amount: string, asked: { invoiceId: string | null; takesPaymentId: string | null }, id?: string): Promise<{ invoiceId: string | null; takesPaymentId: string | null }> {
  if (operation !== "customer_payment" || !asked.invoiceId) return { invoiceId: null, takesPaymentId: null }
  await checkInvoiceOfPayment(orgId, { ...asked, invoiceId: asked.invoiceId, counterpartyId, amount }, id)
  return asked
}

/** «Записать», and «Провести» when asked or when it is posted already: a posted payment is corrected in place (rule D-1.3). */
export async function writePayment(orgId: string, userId: string, kind: MoneyKind, input: PaymentInput & { updatedAt?: string }, id?: string): Promise<PaymentCard> {
  const before = await pressedBefore(orgId, input.key)
  if (before) return readPayment(orgId, kind, before.documentId)
  const { operation, form, lines, counterpartyId, personId, amount, cashFlowItemId, otherBankAccountId } = await checked(orgId, kind, input, id)
  const now = await organizationNow(orgId)
  const date = input.date ?? now
  const year = Number(date.slice(0, 4))
  const bank = isBank(kind)
  // A draft of a bank document stands on an account from the first writing: without one it has no journal to stand in.
  if (bank && !input.bankAccountId) throw new ErpRefusal("PAYMENT_FIELD", 400, { field: "bankAccountId", problem: "required" })
  const fields = {
    date: asWallClock(date), operation, amount, counterpartyId, personId, bankAccountId: bank ? input.bankAccountId : null, otherBankAccountId,
    paperNumber: input.paperNumber, paperDate: input.paperDate ? new Date(`${input.paperDate}T00:00:00.000Z`) : null, purpose: input.purpose, comment: input.comment, cashFlowItemId, moneyAccount: input.moneyAccount,
    costAccount: form.counter || form.other ? input.costAccount : null, costItemId: form.counter ? input.costItemId : null,
    vatDue: bank && input.vatDue, vatPayment: bank && input.vatPayment, vatFromDeposit: bank && input.vatFromDeposit, bankConfirmed: bank && input.bankConfirmed,
    orderWords: bank ? {} : input.orderWords,
  }
  if (fields.otherBankAccountId && fields.otherBankAccountId === fields.bankAccountId) throw new ErpRefusal("PAYMENT_FIELD", 400, { field: "otherBankAccountId", problem: "same" })
  const data = (documentId: string) => lines.map((line, index) => ({
    organizationId: orgId, documentId, lineNo: index + 1, contractId: line.contractId, amount: line.amount, vatRate: line.vatRate, vatKind: line.vatKind ?? "", vatAmount: line.vatAmount ?? vatInside(line.amount, line.vatRate),
    repay: line.repay, settlementDocumentId: line.repay === "document" ? line.settlementDocumentId : null, debtAccount: line.debtAccount, advanceAccount: line.advanceAccount, cashFlowItemId: line.cashFlowItemId ?? null,
  }))
  const tooMuch = data("").findIndex((line) => toUnits(line.vatAmount, SCALE.money) > toUnits(line.amount, SCALE.money))
  if (tooMuch >= 0) throw new ErpRefusal("PAYMENT_FIELD", 400, { field: "vatAmount", problem: "tooMuch", line: tooMuch + 1 })
  const stood = id ? await readPayment(orgId, kind, id) : null
  // What the bank's line of the payment's own account says of it: without the VAT that goes through the deposit one.
  const whole = { kind, operation, vatFromDeposit: fields.vatFromDeposit, otherBankAccountId, amount }
  const said = { kind, bankAccountId: fields.bankAccountId, amount: partOn(fields.bankAccountId, whole, data("")) }
  const ofDeposit = throughDeposit(whole) && otherBankAccountId ? { kind, bankAccountId: otherBankAccountId, amount: partOn(otherBankAccountId, whole, data("")) } : null
  const own: { invoiceId: string | null; takesPaymentId: string | null } | null = id ? await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { invoiceId: true, takesPaymentId: true } }) : null
  const invoice = await invoiceOf(orgId, operation, counterpartyId, amount, { invoiceId: input.invoiceId === undefined ? own?.invoiceId ?? null : input.invoiceId, takesPaymentId: own ? own.takesPaymentId : input.takesPaymentId ?? null }, id)

  let effects: InvoiceEffect[] = []
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId: string
      let state: DocumentState = "draft"
      if (!id) {
        const row: { id: string } = await tx.erpDocument.create({
          data: { organizationId: orgId, kind, legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, kind, year), numberYear: year, priceMode: "in_sum", authorId: userId, ...fields, ...invoice, statementLineId: await lineOf(tx, orgId, input.statementLineId, null, null, said) }, select: { id: true },
        })
        documentId = row.id
      } else {
        const locked = await lockPayment(tx, orgId, kind, id)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
        state = locked.state
        const renumber = locked.legalEntityId === input.legalEntityId ? {} : { legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, kind, year), numberYear: year }
        const depositLineId = ofDeposit ? await lineOf(tx, orgId, undefined, stood?.depositLineId ?? null, id, ofDeposit) : null
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, ...fields, ...invoice, statementLineId: await lineOf(tx, orgId, input.statementLineId, stood?.statementLineId ?? null, id, said), depositLineId, updatedAt: new Date() } })
        await tx.erpPaymentLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        documentId = id
      }
      if (lines.length) await tx.erpPaymentLine.createMany({ data: data(documentId) })
      if (input.post || state === "posted") {
        await keepReceipt(tx, orgId, input.key, documentId, "post", await postLocked(tx, orgId, userId, kind, documentId, now))
        effects = await syncInvoicePayment(tx, orgId, userId, documentId)
      }
      return documentId
    })
  } catch (error) {
    if (isPrisma(error, "P2002") && input.key) {
      const first = await pressedBefore(orgId, input.key)
      if (first) return readPayment(orgId, kind, first.documentId)
    }
    if (isPrisma(error, "P2002") && invoice.takesPaymentId) throw new ErpRefusal("CRM_PAYMENT_TAKEN", 409)
    // The index that keeps one payment of a line, should two writers ever get past its lock.
    if (isPrisma(error, "P2002") && input.statementLineId) throw new ErpRefusal("STATEMENT_LINE_TAKEN", 409)
    throw error
  }
  afterInvoiceEffects(orgId, userId, effects)
  const card = await readPayment(orgId, kind, written)
  const facts = (one: PaymentCard) => ({ date: one.date, operation: one.operation, state: one.state, amount: one.amount, counterpartyId: one.counterpartyId, ...(one.personId ? { personId: one.personId } : {}), bankAccountId: one.bankAccountId, lines: one.lines.length })
  await logAudit(orgId, id ? "update" : "create", `erp_document_${kind}`, written, card.number, { ...(stood ? { oldValue: facts(stood) } : {}), newValue: facts(card), userId })
  return card
}

export type PaymentAction = "post" | "unpost" | "mark" | "unmark"
/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку» (rules D-1.4, D-1.5): nothing is deleted. */
export async function pressPayment(orgId: string, userId: string, kind: MoneyKind, id: string, action: PaymentAction, key?: string): Promise<PaymentCard> {
  const before = await pressedBefore(orgId, key)
  if (before) return readPayment(orgId, kind, before.documentId)
  const now = await organizationNow(orgId)
  let from = ""
  let effects: InvoiceEffect[] = []
  try {
    await inTransaction(async (tx: Tx) => {
      const locked = await lockPayment(tx, orgId, kind, id)
      from = locked.state
      const state = (to: DocumentState) => tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, updatedAt: new Date() } })
      let postingNo = locked.postingNo
      if (action === "post") postingNo = await postLocked(tx, orgId, userId, kind, id, now)
      else if (action === "unpost" && locked.state === "posted") postingNo = await unpostLocked(tx, orgId, userId, id, locked, "draft", now)
      else if (action === "mark" && locked.state === "posted") postingNo = await unpostLocked(tx, orgId, userId, id, locked, "marked", now)
      else if (action === "mark" && locked.state === "draft") await state("marked")
      else if (action === "unmark" && locked.state === "marked") {
        // Its line of the statement may have become another payment meanwhile: this one comes back without it.
        await tx.$executeRaw`
          UPDATE "erp_documents" d SET "statementLineId" = NULL WHERE d."organizationId" = ${orgId} AND d."id" = ${id} AND d."statementLineId" IS NOT NULL
             AND EXISTS (SELECT 1 FROM "erp_documents" o WHERE o."organizationId" = d."organizationId" AND d."statementLineId" IN (o."statementLineId", o."depositLineId") AND o."id" <> d."id" AND o."state" <> 'marked')`
        await tx.$executeRaw`
          UPDATE "erp_documents" d SET "depositLineId" = NULL WHERE d."organizationId" = ${orgId} AND d."id" = ${id} AND d."depositLineId" IS NOT NULL
             AND EXISTS (SELECT 1 FROM "erp_documents" o WHERE o."organizationId" = d."organizationId" AND d."depositLineId" IN (o."statementLineId", o."depositLineId") AND o."id" <> d."id" AND o."state" <> 'marked')`
        // The payment of the CRM it took may be behind another document by now.
        await tx.$executeRaw`
          UPDATE "erp_documents" d SET "takesPaymentId" = NULL, "invoiceId" = NULL WHERE d."organizationId" = ${orgId} AND d."id" = ${id} AND d."takesPaymentId" IS NOT NULL
             AND EXISTS (SELECT 1 FROM "erp_documents" o WHERE o."organizationId" = d."organizationId" AND o."takesPaymentId" = d."takesPaymentId" AND o."id" <> d."id" AND o."state" <> 'marked')`
        await state("draft")
      }
      await keepReceipt(tx, orgId, key, id, action === "unmark" ? "mark" : action, postingNo)
      effects = await syncInvoicePayment(tx, orgId, userId, id)
    })
  } catch (error) {
    if (!(isPrisma(error, "P2002") && key)) throw error
    effects = []
  }
  afterInvoiceEffects(orgId, userId, effects)
  const card = await readPayment(orgId, kind, id)
  if (from && from !== card.state) await logAudit(orgId, "update", `erp_document_${kind}`, id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}

/** Where the money of each of our places stands, for «Nə dəyişəcək»; the cash desk under "". */
export async function readPlaces(orgId: string, legalEntityId: string): Promise<Record<string, string>> {
  const rows: { bankAccountId: string; amount: unknown }[] = await prisma.erpCashBalance.findMany({ where: { organizationId: orgId, legalEntityId }, select: { bankAccountId: true, amount: true } })
  return Object.fromEntries(rows.map((row) => [row.bankAccountId, money(row.amount)]))
}
