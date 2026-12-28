/**
 * The one door from the CRM and «Finance» into the books («Бухгалтерия»): what is already kept there, so that the same
 * money and the same debt are not written — or counted — a second time (owner 2026-12-27: «разведи „Финансы“ с
 * „Бухгалтерией“»). Everything here only reads; nothing of the books is written from this side.
 *
 * An organization without «Accounting» has no books: every answer is then empty, and «Finance» leads as it always did.
 * With it, the books lead what they keep:
 *  - the statement of a bank account that belongs to an organization of the books is answered there and nowhere else;
 *  - a supplier's bill a posted «Поступление» was made from (or from its e-qaimə) is paid there, and owes what the books say;
 *  - the money their payments moved is money of «Finance» too, once each.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { openOn } from "@/lib/erp/bank-accounts"
import { BOOK_PAGES, paymentsOf } from "@/lib/erp/documents"
import { goodsLines, linesOfInvoice } from "@/lib/erp/eqaime-receipt"
import type { MoneyKind, MoneyOperation } from "@/lib/erp/money-documents"
import { cashItemOf, MONEY_KINDS } from "@/lib/erp/money-documents"
import { samePayments } from "@/lib/erp/statement"
import { organizationHasModule } from "@/lib/org-module-check"

export { heldByBooks, invoiceInBooks } from "@/lib/erp/crm-invoice-store"

type Db = Pick<typeof prisma, "$queryRaw" | "organization">
const day = (date: Date) => date.toISOString().slice(0, 10)
/** Asked on the caller's own connection: payments written at the same moment would each wait for a second one until they fail. */
const kept = (orgId: string, db: Db = prisma) => organizationHasModule(orgId, "accounting", db)
const DAY_MS = 86_400_000
/** A payment typed by hand and the bank's line of it stand at most three days apart (SAME_DAYS of the books); a day more is enough to look. */
const AROUND_MS = 4 * DAY_MS

/** The document is a payment that was taken back by a storno: its money never moved. */
const REVERSED = Prisma.sql`EXISTS (SELECT 1 FROM "erp_documents" r WHERE r."organizationId" = d."organizationId" AND r."basedOnId" = d."id" AND r."kind" = 'operation' AND r."operation" = 'reversal' AND r."state" = 'posted')`
/** A payment of the books stands on this line of a statement: posted or still a draft, it is taken (ERP cards 034a, 040a). */
const TAKEN = Prisma.sql`EXISTS (SELECT 1 FROM "erp_documents" d WHERE d."organizationId" = l."organizationId" AND d."state" <> 'marked' AND (d."statementLineId" = l."id" OR d."depositLineId" = l."id"))`

/** Those of the invoices a posted sale keeps in the books: their money is taken there (`invoiceInBooks`, for a list). */
export async function invoicesInBooks(orgId: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0 || !(await kept(orgId))) return new Set()
  const rows = (await prisma.$queryRaw`SELECT DISTINCT d."invoiceId" AS "id" FROM "erp_documents" d WHERE d."organizationId" = ${orgId} AND d."kind" = 'sale' AND d."state" = 'posted' AND d."invoiceId" IN (${Prisma.join([...ids])})`) as { id: string }[]
  return new Set(rows.map((row) => row.id))
}

// ─── The bank's statement ────────────────────────────────────────────────────

/**
 * The bank accounts whose statement is worked out in the books: in manats, open, and belonging to an organization there —
 * the only one there is, when nobody named it. The same accounts «Bank statement» of the books offers.
 */
export async function accountsInBooks(orgId: string, today = day(new Date())): Promise<ReadonlySet<string>> {
  if (!(await kept(orgId))) return new Set()
  const [accounts, entities] = await Promise.all([
    prisma.bankAccount.findMany({ where: { organizationId: orgId, isActive: true }, select: { id: true, currency: true, legalEntityId: true, openedOn: true, closedOn: true } }) as Promise<{ id: string; currency: string; legalEntityId: string | null; openedOn: Date | null; closedOn: Date | null }[]>,
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true }, take: 2 }) as Promise<{ id: string }[]>,
  ])
  return new Set(accounts.filter((one) => (one.legalEntityId || entities.length === 1)
    && openOn({ currency: one.currency, openedOn: one.openedOn && day(one.openedOn), closedOn: one.closedOn && day(one.closedOn) }, today)).map((one) => one.id))
}

/** Which of these lines a payment of the books stands on. Of one line it is asked under its lock, which the books take too. */
export async function linesTaken(orgId: string, lineIds: readonly string[], db: Db = prisma): Promise<ReadonlySet<string>> {
  if (lineIds.length === 0 || !(await kept(orgId, db))) return new Set()
  const rows = (await db.$queryRaw`SELECT l."id" FROM "bank_statement_lines" l WHERE l."organizationId" = ${orgId} AND l."id" IN (${Prisma.join([...lineIds])}) AND ${TAKEN}`) as { id: string }[]
  return new Set(rows.map((row) => row.id))
}

/** Lines nobody has answered, neither here nor in the books, by their account; null — there are no books. */
export async function unansweredLines(orgId: string): Promise<Map<string, number> | null> {
  if (!(await kept(orgId))) return null
  const rows = (await prisma.$queryRaw`
    SELECT l."bankAccountId", COUNT(*)::int AS "count" FROM "bank_statement_lines" l
     WHERE l."organizationId" = ${orgId} AND l."status" = 'new' AND NOT ${TAKEN} GROUP BY 1`) as { bankAccountId: string; count: number }[]
  return new Map(rows.map((row) => [row.bankAccountId, row.count]))
}

// ─── The money of the books ──────────────────────────────────────────────────

/** Money a payment of the books moved, or the payment behind a line of a statement. */
export interface BooksMove {
  documentId: string
  number: string
  href: string
  on: Date
  direction: "in" | "out"
  amount: number
  /** Our account; null — the cash desk. */
  accountId: string | null
  who: string | null
  taxId: string | null
  about: string | null
  /** In the words of «Finance»: `bank:<what>`, the supplier's name, an article the accountant named; null — a customer's money. */
  category: string | null
  /** Between our own places: in no figure of what came and went. */
  transfer: boolean
  /** The payment of the CRM that is this very money (ERP card 036): one of the two is counted. */
  crmPaymentId: string | null
}

interface MoneyDocument {
  id: string; kind: MoneyKind; number: string; operation: MoneyOperation; on: string; state: string; bankAccountId: string | null; otherBankAccountId: string | null; statementLineId: string | null; depositLineId: string | null
  purpose: string; party: string | null; taxId: string | null; itemKey: string | null; itemName: string | null; crmPaymentId: string | null; reversed: boolean
}
const ARTICLES: Record<string, string> = { wages: "bank:salary", other_taxes: "bank:tax", profit_tax: "bank:tax", bank_fees: "bank:fee" }
function categoryOf(one: MoneyDocument): string | null {
  switch (one.operation) {
    case "customer_payment": return null
    case "supplier_payment": return one.party ?? "bank:expense"
    case "customer_refund": case "supplier_refund": return "bank:refund"
    case "tax": return "bank:tax"
    case "bank_fee": return "bank:fee"
    // What the accountant said it was: an article of their own is called as they called it.
    default: return (one.itemKey && ARTICLES[one.itemKey]) || (one.itemKey === "" && one.itemName) || (one.kind.endsWith("_in") ? "bank:income" : "bank:expense")
  }
}
const moveOf = (one: MoneyDocument, money: Pick<BooksMove, "on" | "direction" | "amount" | "accountId">): BooksMove => ({
  ...money, documentId: one.id, number: one.number, href: `${BOOK_PAGES[one.kind]}/${one.id}`, who: one.party, taxId: one.taxId, about: one.purpose || null, category: categoryOf(one), transfer: cashItemOf(one.operation) === "own_transfer", crmPaymentId: one.crmPaymentId,
})

export interface BooksMoney {
  /** By the statement's line: the payment that stands on it, or — typed by hand and not tied yet — the one it most likely is. */
  lines: ReadonlyMap<string, BooksMove>
  /** What the books moved and no statement of ours has. */
  alone: BooksMove[]
}
const NOTHING: BooksMoney = { lines: new Map(), alone: [] }

export async function booksMoney(orgId: string, within: { gte: Date; lte: Date }): Promise<BooksMoney> {
  if (!(await kept(orgId))) return NOTHING
  const from = new Date(within.gte.getTime() - AROUND_MS), to = new Date(within.lte.getTime() + AROUND_MS)
  const ofDays = Prisma.sql`d."organizationId" = ${orgId} AND d."kind" IN (${Prisma.join([...MONEY_KINDS])}) AND d."state" <> 'marked' AND (d."date" BETWEEN ${from} AND ${to} OR EXISTS (
    SELECT 1 FROM "bank_statement_lines" l WHERE l."organizationId" = d."organizationId" AND l."id" IN (d."statementLineId", d."depositLineId") AND l."bookedAt" BETWEEN ${from}::date AND ${to}::date))`
  const [documents, entries, lines] = await Promise.all([
    prisma.$queryRaw`
      SELECT d."id", d."kind", d."number", COALESCE(d."operation", '') AS "operation", to_char(d."date", 'YYYY-MM-DD') AS "on", d."state", d."bankAccountId", d."otherBankAccountId", d."statementLineId", d."depositLineId", d."purpose",
             c."name" AS "party", c."voen" AS "taxId", i."key" AS "itemKey", i."name" AS "itemName", p."id" AS "crmPaymentId", ${REVERSED} AS "reversed"
        FROM "erp_documents" d
        LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
        LEFT JOIN "erp_cash_flow_items" i ON i."organizationId" = d."organizationId" AND i."id" = d."cashFlowItemId"
        LEFT JOIN "invoice_payments" p ON p."organizationId" = d."organizationId" AND p."erpDocumentId" = d."id"
       WHERE ${ofDays}` as Promise<MoneyDocument[]>,
    // What a document has in force: one that was corrected is written with its storno, and the two add up.
    prisma.$queryRaw`
      SELECT e."documentId", e."bankAccountId", e."direction", SUM(e."amount")::float8 AS "amount" FROM "erp_cash_entries" e
       WHERE e."organizationId" = ${orgId} AND e."documentId" IN (SELECT d."id" FROM "erp_documents" d WHERE ${ofDays} AND d."state" = 'posted')
       GROUP BY 1, 2, 3 HAVING SUM(e."amount") <> 0` as Promise<{ documentId: string; bankAccountId: string; direction: "in" | "out"; amount: number }[]>,
    prisma.bankStatementLine.findMany({ where: { organizationId: orgId, bookedAt: { gte: from, lte: to } }, select: { id: true, bankAccountId: true, bookedAt: true, direction: true, amount: true } }) as Promise<{ id: string; bankAccountId: string; bookedAt: Date; direction: "in" | "out"; amount: unknown }[]>,
  ])
  const documentOf = new Map(documents.map((one) => [one.id, one]))
  const lineOf = new Map(lines.map((one) => [one.id, one]))
  const answer = new Map<string, BooksMove>()
  const ofLine = (one: MoneyDocument, lineId: string) => {
    const line = lineOf.get(lineId)
    if (line) answer.set(lineId, moveOf(one, { on: line.bookedAt, direction: line.direction, amount: Number(String(line.amount)), accountId: line.bankAccountId }))
  }
  for (const one of documents) for (const lineId of [one.statementLineId, one.depositLineId]) if (lineId) ofLine(one, lineId)

  const loose = entries.flatMap((entry) => {
    const one = documentOf.get(entry.documentId)
    if (!one || one.reversed) return []
    // The VAT of a payment that left the deposit account is a line of that account's own statement.
    const lineId = entry.bankAccountId === one.bankAccountId ? one.statementLineId : entry.bankAccountId === one.otherBankAccountId ? one.depositLineId : null
    return lineId ? [] : [{ id: `${entry.documentId}|${entry.bankAccountId}|${entry.direction}`, one, entry }]
  })
  // Typed by hand, and the statement has it too: one movement, whoever answers its line and where.
  const text = (value: unknown) => Number(String(value)).toFixed(2)
  const same = samePayments(
    lines.filter((line) => !answer.has(line.id)).map((line) => ({ id: line.id, bankAccountId: line.bankAccountId, day: day(line.bookedAt), direction: line.direction, amount: text(line.amount), name: "", taxId: "", account: "", purpose: "", reference: "" })),
    loose.filter(({ entry }) => entry.bankAccountId !== "").map(({ id, one, entry }) => ({ id, bankAccountId: entry.bankAccountId, kind: entry.direction === "in" ? "bank_in" as const : "bank_out" as const, day: one.on, amount: text(entry.amount) })),
  )
  const tied = new Set(same.values())
  for (const [lineId, id] of same) ofLine(loose.find((row) => row.id === id)!.one, lineId)
  const first = day(within.gte), last = day(within.lte)
  return {
    lines: answer,
    alone: loose.filter(({ id, one }) => !tied.has(id) && first <= one.on && one.on <= last)
      .map(({ one, entry }) => moveOf(one, { on: new Date(`${one.on}T00:00:00.000Z`), direction: entry.direction, amount: entry.amount, accountId: entry.bankAccountId || null })),
  }
}

/** What the cash desk of the books holds; null — no cash was ever written there, and the desk is «Finance»'s own. */
export async function deskOfBooks(orgId: string): Promise<{ amount: number; currency: string } | null> {
  if (!(await kept(orgId))) return null
  const desk = await prisma.erpCashBalance.aggregate({ where: { organizationId: orgId, bankAccountId: "" }, _sum: { amount: true }, _count: { _all: true } })
  return desk._count._all > 0 ? { amount: Number(String(desk._sum.amount ?? 0)), currency: "AZN" } : null
}

/**
 * Payments the CRM took — by card, by hand — for an invoice whose debt is kept in the books: until a document of the books
 * takes them, the debt stands there. By the payment's id, the address where it is taken (ERP card 036, rule CH-08).
 */
export async function paymentsBooksWaitFor(orgId: string): Promise<ReadonlyMap<string, string>> {
  if (!(await kept(orgId))) return new Map()
  const rows = (await prisma.$queryRaw`
    SELECT p."id", p."invoiceId", p."paymentMethod" AS "method" FROM "invoice_payments" p JOIN "invoices" i ON i."id" = p."invoiceId" AND i."organizationId" = p."organizationId"
     WHERE p."organizationId" = ${orgId} AND p."erpDocumentId" IS NULL AND p."amount" > 0 AND i."currency" = 'AZN' AND i."companyId" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "erp_documents" d WHERE d."organizationId" = p."organizationId" AND d."invoiceId" = p."invoiceId" AND d."kind" = 'sale' AND d."state" = 'posted')`) as { id: string; invoiceId: string; method: string }[]
  return new Map(rows.map((row) => [row.id, `${BOOK_PAGES[row.method === "cash" ? "cash_in" : "bank_in"]}/new?operation=customer_payment&crmInvoice=${encodeURIComponent(row.invoiceId)}&crmPayment=${encodeURIComponent(row.id)}`]))
}

// ─── The debts ───────────────────────────────────────────────────────────────

/** The receipt a supplier's bill was taken into the books by, and what is still owed on it there. */
export interface BillInBooks { documentId: string; number: string; href: string; /** A payment made from it. */ payHref: string; left: number; /** The day its debt last went down. */ settledOn: string | null }

/** A bill and the posted receipt made from it, or from its e-qaimə. One written without prices has no debt, and is not here yet. */
const RECEIVED = (orgId: string, only: readonly string[] | null) => Prisma.sql`
  SELECT b."id" AS "billId", d."id", d."number" FROM "erp_documents" d
    LEFT JOIN "e_qaime_invoices" e ON e."organizationId" = d."organizationId" AND e."id" = d."eqaimeId"
    JOIN "bills" b ON b."organizationId" = d."organizationId" AND b."id" = COALESCE(d."billId", e."billId") AND b."status" NOT IN ('draft', 'cancelled')
   WHERE d."organizationId" = ${orgId} AND d."kind" = 'receipt' AND d."state" = 'posted' AND NOT ${REVERSED} ${only ? Prisma.sql`AND b."id" IN (${Prisma.join([...only])})` : Prisma.empty}`

export async function billsInBooks(orgId: string, only: readonly string[] | null = null, db: Db = prisma): Promise<ReadonlyMap<string, BillInBooks>> {
  if (only?.length === 0 || !(await kept(orgId, db))) return new Map()
  const rows = (await db.$queryRaw`
    SELECT r."billId", r."id", r."number", SUM(s."amount")::float8 AS "left", to_char(MAX(s."date") FILTER (WHERE s."amount" < 0), 'YYYY-MM-DD') AS "settledOn"
      FROM (${RECEIVED(orgId, only)}) r JOIN "erp_settlements" s ON s."organizationId" = ${orgId} AND s."settlementDocumentId" = r."id" AND s."side" = 'supplier' AND s."debtKind" = 'debt'
     GROUP BY 1, 2, 3`) as { billId: string; id: string; number: string; left: number; settledOn: string | null }[]
  return new Map(rows.map((row) => [row.billId, {
    documentId: row.id, number: row.number, href: `${BOOK_PAGES.receipt}/${row.id}`, payHref: paymentsOf("receipt", row.id)[0].href, left: Math.max(0, Math.round(row.left * 100) / 100), settledOn: row.settledOn,
  }]))
}

/**
 * What a bill still asks for: the smaller of the two. A payment written in «Finance» before the bill was taken into the
 * books is not a debt again because the books have not heard of it, and one made in the books is not a debt here.
 */
export const stillOwed = (balance: number, books: Pick<BillInBooks, "left"> | null | undefined): number => (books ? Math.min(balance, books.left) : balance)

/** Which of these e-qaimə are goods the books have received already: their debt is there, and nobody is asked about them here. */
export async function eQaimeReceived(orgId: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0 || !(await kept(orgId))) return new Set()
  const rows: { eqaimeId: string | null }[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: "receipt", state: { not: "marked" }, eqaimeId: { in: [...ids] } }, select: { eqaimeId: true } })
  return new Set(rows.flatMap((row) => row.eqaimeId ?? []))
}

/** The warehouse receipts made from incoming invoices, by the invoice: one invoice, one receipt that is not marked for deletion. */
export async function eQaimeReceipts(orgId: string, ids: readonly string[]): Promise<ReadonlyMap<string, { id: string; number: string }>> {
  if (ids.length === 0) return new Map()
  const rows: { id: string; number: string; eqaimeId: string | null }[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, eqaimeId: { in: [...ids] }, state: { not: "marked" } }, select: { id: true, number: true, eqaimeId: true } })
  return new Map(rows.flatMap((row) => (row.eqaimeId ? [[row.eqaimeId, { id: row.id, number: row.number }] as const] : [])))
}
/** Whether an invoice brings goods a warehouse can take: services alone do not. */
export const bringsGoods = (items: unknown): boolean => goodsLines(linesOfInvoice(items)).length > 0

export interface BooksDebt { count: number; amount: number }
/** Debts only the books know of — by a delivery note without a bill or an invoice of the CRM — in manats; null — there are no books. */
export async function debtsOnlyInBooks(orgId: string): Promise<{ owe: BooksDebt; owed: BooksDebt } | null> {
  if (!(await kept(orgId))) return null
  const rows = (await prisma.$queryRaw`
    SELECT x."side", COUNT(*)::int AS "count", SUM(x."amount")::float8 AS "amount" FROM (
      SELECT s."side", s."settlementDocumentId" AS "id", SUM(s."amount") AS "amount" FROM "erp_settlements" s
       WHERE s."organizationId" = ${orgId} AND s."debtKind" = 'debt' GROUP BY 1, 2 HAVING SUM(s."amount") > 0) x
     WHERE NOT EXISTS (SELECT 1 FROM (${RECEIVED(orgId, null)}) r WHERE r."id" = x."id")
       AND NOT EXISTS (SELECT 1 FROM "erp_documents" d JOIN "invoices" i ON i."organizationId" = d."organizationId" AND i."id" = d."invoiceId"
                        WHERE d."organizationId" = ${orgId} AND d."id" = x."id" AND d."kind" = 'sale' AND i."status" NOT IN ('draft', 'cancelled'))
     GROUP BY 1`) as { side: string; count: number; amount: number }[]
  const of = (side: string): BooksDebt => { const row = rows.find((one) => one.side === side); return { count: row?.count ?? 0, amount: Math.round((row?.amount ?? 0) * 100) / 100 } }
  return { owe: of("supplier"), owed: of("customer") }
}
