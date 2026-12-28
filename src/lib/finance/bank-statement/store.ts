/**
 * Bank statements in the database: uploading one, what the «Bank» tab shows, and what a person decides about a line.
 * Every decision is one transaction under the line's row lock — two people pressing at once decide once — and every
 * decision can be undone from the same line, which takes back exactly what it did.
 *
 * A line becomes:
 *  - the payment of an open invoice or bill (recorded by the same functions as the buttons of «Receivables» and
 *    «Payables»), or an approved payment order carried out on the bank's day;
 *  - the payment already recorded by hand — linked, nothing recorded twice;
 *  - «other»: a fee, salaries, taxes, a transfer between own accounts… — a row of the payment registry;
 *  - ignored.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { loadAccountsNow, loadCashNow } from "@/lib/finance/accounts-now"
import { BillNotFoundError, BillPaymentRefused } from "@/lib/finance/bill-payment"
import { recordBillPaymentInTx, removeBillPaymentInTx } from "@/lib/finance/bill-store"
import { OPEN_BILL_STATUSES, OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { executePaymentOrderInTx, OrderNoLongerApprovedError, unexecutePaymentOrderInTx } from "@/lib/finance/payment-order-execution"
import { organizationToday } from "@/lib/finance/today"
import { accountsInBooks, billsInBooks, booksMoney, invoiceInBooks, invoicesInBooks, linesTaken, unansweredLines, type BooksMove } from "@/lib/invoices/books-link"
import { recordInvoicePaymentInTx, removeInvoicePaymentInTx } from "@/lib/invoices/record-invoice-payment"
import { readSavedColumns, type ColumnMap } from "./columns"
import { removeStatementFiles, storeStatementFile } from "./files"
import { DAY_WINDOW, isSure, RECORDED, suggestionsFor, type Candidate, type CandidateKind, type MatchLine, type Suggestion, withoutBillsOfOrders } from "./match"
import { lineKeys } from "./line-key"
import { rememberedAnswer, type PastAnswer } from "./memory"
import { AZ_IBAN, compactAccount, StatementReadError } from "./model"
import { readStatementFile } from "./read"
import { docKey, fits, inOrder, isOwn, suggestSplit, type SplitWhy } from "./split"

import { BANK_LINE_SOURCE, OTHER_CATEGORIES, type OtherCategory } from "./sources"
export { BANK_LINE_SOURCE, OTHER_CATEGORIES, type OtherCategory }

export type BankRefusal =
  | "ACCOUNT_NOT_FOUND"
  /** The file is another account's statement. */
  | "ACCOUNT_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "LINE_NOT_FOUND"
  | "ALREADY_DECIDED"
  | "NOT_DECIDED"
  /** The invoice, bill, payment or order is no longer what the line was offered: paid, deleted, changed. */
  | "TARGET_GONE"
  /** A recorded payment or an order is exactly the sum on the account, or it is not this one. */
  | "SUM_DIFFERS"
  /** That payment stands for another line already. */
  | "ALREADY_LINKED"
  /** More came or left than is owed on the document: the rest is to be divided (split-store.ts). */
  | "SUM_TOO_BIG"
  /** Of a transfer divided between several documents one payment was taken off elsewhere: only the rest is asked about. */
  | "PARTLY_ANSWERED"
  /** What the person saw is no longer so: a document of the division was paid or changed meanwhile. */
  | "SPLIT_MOVED"
  /** Money is left after the documents, and nobody said what it is. */
  | "REST_UNSAID"
  /** The debt of the invoice lives in «Бухгалтерия»: its money comes there (ERP card 036). */
  | "INVOICE_IN_BOOKS"
  | "BILL_IN_BOOKS"
  | "PAYMENT_IN_BOOKS"
  /** The account's statement is worked out in «Бухгалтерия», or a payment there stands on this very line: it is answered there. */
  | "LINE_IN_BOOKS"
  /** A statement whose lines are decided is not deleted: undo the decisions first. */
  | "STATEMENT_DECIDED"
  | "STATEMENT_NOT_FOUND"
  /** Ten minutes have passed, or somebody else answered: an administrator takes it back. */
  | "UNDO_LATE"

export class BankError extends Error {
  constructor(readonly code: BankRefusal, readonly details: Record<string, unknown> = {}) {
    super(code)
  }
}

export const day = (date: Date) => date.toISOString().slice(0, 10)
export const cents = (value: number) => Math.round(value * 100)
export const toNumber = (value: unknown) => Number(String(value ?? 0))

/** One account, however the two sides wrote it: an IBAN contains the local account number at its end. */
export function sameAccount(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = compactAccount(a)
  const y = compactAccount(b)
  if (!x || !y) return true
  if (x === y) return true
  const [long, short] = x.length >= y.length ? [x, y] : [y, x]
  return short.length >= 10 && long.endsWith(short)
}

// ─── Uploading ───────────────────────────────────────────────────────────────

export interface ImportInput { bankAccountId: string; fileName: string; bytes: Buffer; columns?: ColumnMap | null }

export async function importStatement(orgId: string, userId: string | null, input: ImportInput) {
  const account = await prisma.bankAccount.findFirst({ where: { id: input.bankAccountId, organizationId: orgId, isActive: true } })
  if (!account) throw new BankError("ACCOUNT_NOT_FOUND")
  const read = await readStatementFile({ fileName: input.fileName, bytes: input.bytes, columns: input.columns, saved: readSavedColumns(account.statementColumns) })
  if (read.kind === "columns") return { kind: "columns" as const, shape: read.shape }
  const statement = read.statement
  if (!sameAccount(statement.account, account.accountNumber)) throw new BankError("ACCOUNT_MISMATCH", { file: statement.account, account: account.accountNumber })
  const currency = account.currency.toUpperCase()
  if (statement.currency && statement.currency.toUpperCase() !== currency) throw new BankError("CURRENCY_MISMATCH", { file: statement.currency, account: currency })

  const keys = lineKeys(account.accountNumber || account.id, statement.lines)
  const fileKey = await storeStatementFile(orgId, input.fileName, input.bytes)
  try {
    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // One upload of an account at a time: two of the same file would otherwise both count their lines as new.
      await tx.$executeRaw`SELECT 1 FROM "bank_accounts" WHERE "id" = ${account.id} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
      const created = await tx.bankStatement.create({
        data: {
          organizationId: orgId,
          bankAccountId: account.id,
          fileName: input.fileName.slice(0, 300),
          fileKey,
          format: statement.format,
          currency,
          periodFrom: statement.periodFrom ? new Date(`${statement.periodFrom}T00:00:00.000Z`) : null,
          periodTo: statement.periodTo ? new Date(`${statement.periodTo}T00:00:00.000Z`) : null,
          openingBalance: statement.openingBalance === null ? null : new Prisma.Decimal(statement.openingBalance),
          closingBalance: statement.closingBalance === null ? null : new Prisma.Decimal(statement.closingBalance),
          lineCount: statement.lines.length,
          addedCount: 0,
          uploadedBy: userId,
        },
      })
      const added = await tx.bankStatementLine.createMany({
        skipDuplicates: true,
        data: statement.lines.map((line, index) => ({
          organizationId: orgId,
          bankAccountId: account.id,
          statementId: created.id,
          lineKey: keys[index],
          bookedAt: new Date(`${line.bookedAt}T00:00:00.000Z`),
          direction: line.direction,
          amount: new Prisma.Decimal(line.amount),
          currency,
          counterpartyName: line.counterpartyName?.slice(0, 300) ?? null,
          counterpartyTaxId: line.counterpartyTaxId,
          counterpartyAccount: line.counterpartyAccount?.slice(0, 60) ?? null,
          purpose: line.purpose?.slice(0, 1000) ?? null,
          bankReference: line.bankReference?.slice(0, 120) ?? null,
        })),
      })
      await tx.bankStatement.update({ where: { id: created.id }, data: { addedCount: added.count } })
      // The columns a person named are kept for the next file of the same bank.
      if (input.columns && read.shape) {
        await tx.bankAccount.update({ where: { id: account.id }, data: { statementColumns: { signature: read.shape.signature, columns: input.columns } } })
      }
      await logAudit(orgId, "create", "bank_statement", created.id, input.fileName.slice(0, 200), {
        newValue: { account: account.accountName, lines: statement.lines.length, added: added.count }, userId: userId ?? undefined,
      }, tx)
      return {
        kind: "imported" as const,
        statementId: created.id,
        lines: statement.lines.length,
        added: added.count,
        known: statement.lines.length - added.count,
        closingBalance: statement.closingBalance,
        periodFrom: statement.periodFrom,
        periodTo: statement.periodTo,
      }
    })
  } catch (error) {
    await removeStatementFiles(orgId, [fileKey])
    throw error
  }
}

const linesOf = async (tx: Prisma.TransactionClient, orgId: string, statementId: string): Promise<string[]> =>
  (await tx.bankStatementLine.findMany({ where: { statementId, organizationId: orgId }, select: { id: true } })).map((one: { id: string }) => one.id)

/** A statement uploaded by mistake: gone with its lines, while none of them is decided. */
export async function deleteStatement(orgId: string, userId: string | null, statementId: string) {
  const fileKey = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const statement = await tx.bankStatement.findFirst({ where: { id: statementId, organizationId: orgId }, select: { id: true, fileKey: true, fileName: true, bankAccountId: true } })
    if (!statement) throw new BankError("STATEMENT_NOT_FOUND")
    await tx.$executeRaw`SELECT 1 FROM "bank_accounts" WHERE "id" = ${statement.bankAccountId} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
    const decided = await tx.bankStatementLine.count({ where: { statementId, organizationId: orgId, OR: [{ status: { not: "new" } }, { parts: { some: {} } }] } })
    // A payment of «Accounting» made from a line holds it (ERP card 034a); one marked for deletion lets it go.
    const lines = await linesOf(tx, orgId, statementId)
    const held = await tx.erpDocument.count({ where: { organizationId: orgId, state: { not: "marked" }, OR: [{ statementLineId: { in: lines } }, { depositLineId: { in: lines } }] } })
    if (decided + held > 0) throw new BankError("STATEMENT_DECIDED", { decided: decided + held })
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, state: "marked", statementLineId: { in: lines } }, data: { statementLineId: null } })
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, state: "marked", depositLineId: { in: lines } }, data: { depositLineId: null } })
    await tx.bankStatement.delete({ where: { id: statementId } })
    await logAudit(orgId, "delete", "bank_statement", statementId, statement.fileName, { userId: userId ?? undefined }, tx)
    return statement.fileKey
  })
  await removeStatementFiles(orgId, [fileKey])
}

// ─── What the tab shows ──────────────────────────────────────────────────────

/** `about` — what the document is for, in its own words. */
export interface CandidateView extends Candidate { title: string; about: string | null }

export type LineRow = Prisma.BankStatementLineGetPayload<Record<string, never>> & { parts?: { amount: unknown }[] }
const writtenOf = (line: Pick<LineRow, "parts">) => (line.parts ?? []).reduce((sum, part) => sum + cents(toNumber(part.amount)), 0) / 100
/** Of a line that lost one of its parts only the rest waits for a word: from here on that is its sum. */
export const whatWaits = <T extends LineRow>(line: T): T => (line.parts?.length ? { ...line, amount: new Prisma.Decimal(String(line.amount)).minus(writtenOf(line)) } : line)
export const matchLine = (line: LineRow): MatchLine => ({
  direction: line.direction as "in" | "out",
  amount: toNumber(line.amount),
  currency: line.currency,
  bookedAt: day(line.bookedAt),
  counterpartyName: line.counterpartyName,
  counterpartyTaxId: line.counterpartyTaxId,
  counterpartyAccount: line.counterpartyAccount,
  purpose: line.purpose,
})

/** Everything a line of these days could be, in their currencies. */
export async function candidatesFor(orgId: string, lines: readonly LineRow[]): Promise<CandidateView[]> {
  if (lines.length === 0) return []
  const days = lines.map((line) => line.bookedAt.getTime())
  const from = new Date(Math.min(...days) - DAY_WINDOW * 86_400_000)
  const to = new Date(Math.max(...days) + (DAY_WINDOW + 1) * 86_400_000)
  const currencies = [...new Set(lines.map((line) => line.currency))]
  const wantIn = lines.some((line) => line.direction === "in")
  const wantOut = lines.some((line) => line.direction === "out")
  const company = { select: { name: true, voen: true, bankAccount: true } } as const

  const [invoices, invoicePayments, openBills, billPayments, orders] = await Promise.all([
    wantIn ? prisma.invoice.findMany({
      where: { organizationId: orgId, status: { in: OPEN_INVOICE_STATUSES }, currency: { in: currencies } },
      select: { id: true, invoiceNumber: true, title: true, recipientName: true, voen: true, balanceDue: true, currency: true, dueDate: true, company },
      take: 2000,
    }) : [],
    wantIn ? prisma.invoicePayment.findMany({
      where: { organizationId: orgId, bankLine: { is: null }, bankPart: { is: null }, paymentDate: { gte: from, lt: to }, currency: { in: currencies } },
      select: { id: true, amount: true, currency: true, paymentDate: true, invoice: { select: { invoiceNumber: true, title: true, recipientName: true, voen: true, company } } },
      take: 2000,
    }) : [],
    wantOut ? prisma.bill.findMany({
      where: { organizationId: orgId, status: { in: OPEN_BILL_STATUSES }, currency: { in: currencies } },
      select: { id: true, billNumber: true, title: true, vendorName: true, balanceDue: true, currency: true, dueDate: true, vendor: company },
      take: 2000,
    }) : [],
    wantOut ? prisma.billPayment.findMany({
      where: { organizationId: orgId, bankLine: { is: null }, bankPart: { is: null }, paymentDate: { gte: from, lt: to }, currency: { in: currencies } },
      select: { id: true, amount: true, currency: true, paymentDate: true, bill: { select: { billNumber: true, title: true, vendorName: true, vendor: company } } },
      take: 2000,
    }) : [],
    wantOut ? prisma.paymentOrder.findMany({
      where: {
        organizationId: orgId, currency: { in: currencies }, bankLine: { is: null },
        OR: [{ status: "approved" }, { status: "executed", executedAt: { gte: from, lt: to } }],
      },
      select: { id: true, orderNumber: true, counterpartyName: true, counterpartyId: true, amount: true, currency: true, status: true, executedAt: true, bankDetails: true, billId: true, purpose: true },
      take: 2000,
    }) : [],
  ])

  // One whose debt is kept in the books is paid there.
  const theirs = openBills.length > 0 ? await billsInBooks(orgId) : new Map()
  const bills = openBills.filter((bill: { id: string }) => !theirs.has(bill.id))

  const orderCompanies = new Map<string, { voen: string | null; bankAccount: string | null }>()
  const ids = [...new Set(orders.flatMap((order: { counterpartyId: string | null }) => order.counterpartyId ?? []))]
  if (ids.length > 0) {
    for (const row of await prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, voen: true, bankAccount: true } })) {
      orderCompanies.set(row.id, row)
    }
  }

  type Co = { name: string; voen: string | null; bankAccount: string | null } | null
  // The bills the approved orders pay: their numbers and suppliers stand for the order (an order has no relation to read).
  const orderBills = new Map<string, { billNumber: string; vendor: Co }>()
  const billIds = [...new Set(orders.flatMap((order: { billId: string | null }) => order.billId ?? []))]
  if (billIds.length > 0) {
    for (const row of await prisma.bill.findMany({ where: { organizationId: orgId, id: { in: billIds } }, select: { id: true, billNumber: true, vendor: company } })) {
      orderBills.set(row.id, row)
    }
  }
  const out: CandidateView[] = []
  for (const row of invoices as Array<{ id: string; invoiceNumber: string; title: string | null; recipientName: string | null; voen: string | null; balanceDue: unknown; currency: string; dueDate: Date | null; company: Co }>) {
    out.push({ kind: "invoice", id: row.id, due: row.dueDate ? day(row.dueDate) : null, number: row.invoiceNumber, party: row.company?.name ?? row.recipientName, partyTaxId: row.voen ?? row.company?.voen ?? null, partyAccount: row.company?.bankAccount ?? null, amount: toNumber(row.balanceDue), currency: row.currency, day: null, title: row.invoiceNumber, about: row.title })
  }
  for (const row of invoicePayments as Array<{ id: string; amount: unknown; currency: string; paymentDate: Date; invoice: { invoiceNumber: string; title: string | null; recipientName: string | null; voen: string | null; company: Co } }>) {
    out.push({ kind: "invoicePayment", id: row.id, number: row.invoice.invoiceNumber, party: row.invoice.company?.name ?? row.invoice.recipientName, partyTaxId: row.invoice.voen ?? row.invoice.company?.voen ?? null, partyAccount: row.invoice.company?.bankAccount ?? null, amount: toNumber(row.amount), currency: row.currency, day: day(row.paymentDate), title: row.invoice.invoiceNumber, about: row.invoice.title })
  }
  for (const row of bills as Array<{ id: string; billNumber: string; title: string | null; vendorName: string; balanceDue: unknown; currency: string; dueDate: Date | null; vendor: Co }>) {
    out.push({ kind: "bill", id: row.id, due: row.dueDate ? day(row.dueDate) : null, number: row.billNumber, party: row.vendorName, partyTaxId: row.vendor?.voen ?? null, partyAccount: row.vendor?.bankAccount ?? null, amount: toNumber(row.balanceDue), currency: row.currency, day: null, title: row.billNumber, about: row.title })
  }
  for (const row of billPayments as Array<{ id: string; amount: unknown; currency: string; paymentDate: Date; bill: { billNumber: string; title: string | null; vendorName: string; vendor: Co } }>) {
    out.push({ kind: "billPayment", id: row.id, number: row.bill.billNumber, party: row.bill.vendorName, partyTaxId: row.bill.vendor?.voen ?? null, partyAccount: row.bill.vendor?.bankAccount ?? null, amount: toNumber(row.amount), currency: row.currency, day: day(row.paymentDate), title: row.bill.billNumber, about: row.bill.title })
  }
  for (const row of orders as Array<{ id: string; orderNumber: string; counterpartyName: string; counterpartyId: string | null; amount: number; currency: string; status: string; executedAt: Date | null; bankDetails: string | null; billId: string | null; purpose: string | null }>) {
    const card = row.counterpartyId ? orderCompanies.get(row.counterpartyId) : undefined
    const bill = row.billId ? orderBills.get(row.billId) : undefined
    // An order for a bill knows its supplier through the bill when it names no company of its own.
    const vendor = bill?.vendor ?? null
    out.push({
      kind: row.status === "approved" ? "order" : "executedOrder", id: row.id, number: row.orderNumber, party: row.counterpartyName,
      partyTaxId: card?.voen ?? vendor?.voen ?? null, partyAccount: card?.bankAccount ?? vendor?.bankAccount ?? AZ_IBAN.exec(compactAccount(row.bankDetails))?.[0] ?? null,
      amount: row.amount, currency: row.currency, day: row.executedAt ? day(row.executedAt) : null, title: row.orderNumber, about: row.purpose,
      billId: row.billId, billNumber: bill?.billNumber ?? null,
    })
  }
  return out
}

/** How far back an answer to the same movement is looked for. */
const MEMORY_DAYS = 400

/** What was answered before to movements with the same other parties, the newest first (./memory.ts). */
async function pastAnswers(orgId: string, lines: readonly LineRow[]): Promise<PastAnswer[]> {
  if (lines.length === 0) return []
  const of = (key: "counterpartyTaxId" | "counterpartyAccount" | "counterpartyName") => [...new Set(lines.flatMap((line) => line[key] ?? []))]
  const nameless = lines.some((line) => !line.counterpartyTaxId && !line.counterpartyAccount && !line.counterpartyName)
  const rows = await prisma.bankStatementLine.findMany({
    where: {
      organizationId: orgId, status: "done", outcome: "other", category: { not: null }, bookedAt: { gte: new Date(Date.now() - MEMORY_DAYS * 86_400_000) },
      OR: [
        { counterpartyTaxId: { in: of("counterpartyTaxId") } }, { counterpartyAccount: { in: of("counterpartyAccount") } }, { counterpartyName: { in: of("counterpartyName") } },
        ...(nameless ? [{ counterpartyTaxId: null, counterpartyAccount: null, counterpartyName: null }] : []),
      ],
    },
    orderBy: [{ bookedAt: "desc" }, { decidedAt: "desc" }], take: 1000,
    select: { direction: true, counterpartyName: true, counterpartyTaxId: true, counterpartyAccount: true, purpose: true, category: true, bookedAt: true },
  }) as (Omit<PastAnswer, "category" | "bookedAt"> & { category: string; bookedAt: Date })[]
  return rows.filter((row) => (OTHER_CATEGORIES as readonly string[]).includes(row.category)).map((row) => ({ ...row, category: row.category as OtherCategory, bookedAt: day(row.bookedAt) }))
}

/**
 * Money of a range of days nobody has answered for in «Finance»: the bank says it moved, or the books do, so it is money
 * (overview-store).
 *
 * - `recorded` — the payment already written down by hand that this movement most likely is: the money is counted by it,
 *   and one payment stands for one movement; `named` — the bank names whose payment or which document it is, and not
 *   only the same sum in the same week;
 * - `books` — the payment of the books behind it: what it was is said there;
 * - `line` — the bank's line it is; null — only the books have it. `elsewhere` — it is answered in the books, not here.
 */
export interface UncheckedMove {
  id: string
  line: { id: string; bankAccountId: string } | null
  on: Date
  direction: "in" | "out"
  amount: number
  currency: string
  who: string | null
  what: string | null
  sure: boolean
  recorded: { kind: CandidateKind; id: string } | null
  named: boolean
  books: BooksMove | null
  elsewhere: boolean
}

export async function uncheckedMoves(orgId: string, within: { gte: Date; lte: Date }): Promise<UncheckedMove[]> {
  const [found, books, theirs] = await Promise.all([
    prisma.bankStatementLine.findMany({ where: { organizationId: orgId, status: "new", bookedAt: within }, orderBy: [{ bookedAt: "asc" }, { createdAt: "asc" }], select: LINE_SELECT }) as Promise<LineRow[]>,
    booksMoney(orgId, within),
    accountsInBooks(orgId),
  ])
  const lines = found.map(whatWaits)
  const alone = books.alone.map((move, index) => ({
    move, row: { id: `books:${move.documentId}:${index}`, bookedAt: move.on, direction: move.direction, amount: move.amount, currency: "AZN", counterpartyName: move.who, counterpartyTaxId: move.taxId, counterpartyAccount: null, purpose: move.about } as unknown as LineRow,
  }))
  const pool = await candidatesFor(orgId, [...lines, ...alone.filter(({ move }) => !move.crmPaymentId && !move.transfer).map(({ row }) => row)])
  // A payment of the CRM a document of the books stands for is that document's; of two alike each movement takes its own.
  const taken = new Set([...books.lines.values(), ...books.alone].flatMap((move) => (move.crmPaymentId ? [`invoicePayment:${move.crmPaymentId}`] : [])))
  const of = (row: LineRow, move: BooksMove | null, line: UncheckedMove["line"]): UncheckedMove => {
    const found = move?.transfer ? [] : suggestionsFor(matchLine(row), pool)
    const best = found[0] && RECORDED.includes(found[0].kind) ? found.find((one) => one.score === found[0].score && RECORDED.includes(one.kind) && !taken.has(`${one.kind}:${one.id}`)) : undefined
    const recorded = move?.crmPaymentId ? { kind: "invoicePayment" as const, id: move.crmPaymentId } : best ? { kind: best.kind, id: best.id } : null
    if (recorded) taken.add(`${recorded.kind}:${recorded.id}`)
    return {
      id: row.id, line, on: row.bookedAt, direction: row.direction as "in" | "out", amount: toNumber(row.amount), currency: row.currency, who: move?.who ?? row.counterpartyName, what: move?.about ?? row.purpose,
      sure: isSure(found), recorded, named: !!move?.crmPaymentId || !!best?.reasons.some((reason) => reason !== "amount" && reason !== "day"), books: move, elsewhere: !!move || (!!line && theirs.has(line.bankAccountId)),
    }
  }
  return [
    ...lines.map((line) => of(line, books.lines.get(line.id) ?? null, { id: line.id, bankAccountId: line.bankAccountId })),
    ...alone.map(({ row, move }) => of(row, move, null)),
  ]
}

const LINE_SELECT = {
  id: true, bankAccountId: true, statementId: true, bookedAt: true, direction: true, amount: true, currency: true, counterpartyName: true,
  counterpartyTaxId: true, counterpartyAccount: true, purpose: true, bankReference: true, status: true, outcome: true, category: true,
  invoicePaymentId: true, billPaymentId: true, paymentOrderId: true, registryEntryId: true, decidedBy: true, decidedAt: true,
  parts: { select: { amount: true } },
} as const

export type BankView = "todo" | "done"

export async function loadBank(orgId: string, view: BankView, accountId: string | null) {
  const accounts = await prisma.bankAccount.findMany({
    where: { organizationId: orgId, isActive: true },
    orderBy: [{ isDefault: "desc" }, { accountName: "asc" }],
    select: { id: true, accountName: true, bankName: true, accountNumber: true, currency: true },
  })
  // Lines of an account the books keep are answered there: here they are neither asked about nor counted as waiting.
  const theirs = await accountsInBooks(orgId)
  const [now, org, balances, todo, unanswered, statements] = await Promise.all([
    loadAccountsNow(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>,
    Promise.all(accounts.map((account: { id: string }) => prisma.bankStatement.findFirst({
      where: { organizationId: orgId, bankAccountId: account.id, closingBalance: { not: null } },
      orderBy: [{ periodTo: "desc" }, { createdAt: "desc" }],
      select: { closingBalance: true, periodTo: true, createdAt: true },
    }))),
    prisma.bankStatementLine.groupBy({ by: ["bankAccountId"], where: { organizationId: orgId, status: "new" }, _count: { _all: true } }),
    unansweredLines(orgId),
    prisma.bankStatement.findMany({
      where: { organizationId: orgId, ...(accountId ? { bankAccountId: accountId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { id: true, bankAccountId: true, fileName: true, format: true, periodFrom: true, periodTo: true, lineCount: true, addedCount: true, createdAt: true, lines: { where: { OR: [{ status: { not: "new" } }, { parts: { some: {} } }] }, select: { id: true }, take: 1 } },
    }),
  ])
  const waiting = unanswered ?? new Map((todo as Array<{ bankAccountId: string; _count: { _all: number } }>).map((row) => [row.bankAccountId, row._count._all]))

  const found = await prisma.bankStatementLine.findMany({
    where: { organizationId: orgId, bankAccountId: { ...(accountId ? { equals: accountId } : {}), ...(view === "todo" && theirs.size > 0 ? { notIn: [...theirs] } : {}) }, status: view === "todo" ? "new" : { not: "new" } },
    orderBy: view === "todo" ? [{ bookedAt: "asc" }, { createdAt: "asc" }] : [{ decidedAt: "desc" }],
    take: view === "todo" ? 300 : 100,
    select: LINE_SELECT,
  }) as LineRow[]
  // An account the books kept and closed: what they took of it is still theirs.
  const held = view === "todo" && unanswered ? await linesTaken(orgId, found.map((line) => line.id)) : null
  const lines = (held ? found.filter((line) => !held.has(line.id)) : found).map((line) => (view === "todo" ? whatWaits(line) : line))
  const [pool, past] = view === "todo" ? await Promise.all([candidatesFor(orgId, lines as LineRow[]), pastAnswers(orgId, lines as LineRow[])]) : [[], []]
  const byKey = new Map(pool.map((candidate) => [`${candidate.kind}:${candidate.id}`, candidate]))
  const taken = pool.length > 0 ? await invoicesInBooks(orgId, pool.filter((one) => one.kind === "invoice").map((one) => one.id)) : new Set<string>()
  const parting = withoutBillsOfOrders(pool).filter((one) => !(one.kind === "invoice" && taken.has(one.id)))

  const desk = await loadCashNow(orgId, org?.settings, (at) => organizationToday(org?.settings, at).today)
  const decidedWith = view === "done" ? await decidedTargets(orgId, lines as LineRow[]) : new Map<string, string>()
  return {
    /** Counted by a person, with what was paid in cash since; null — nobody has counted it. */
    desk,
    accounts: accounts.map((account: { id: string; accountName: string; bankName: string; accountNumber: string | null; currency: string }, index: number) => {
      const balance = balances[index]
      return {
        ...account,
        balance: balance ? toNumber(balance.closingBalance) : null,
        /** The balance less what was written down as paid after that day: the sum every other screen names. */
        amount: now.find((one) => one.id === account.id)?.amount ?? null,
        balanceOn: balance ? day(balance.periodTo ?? balance.createdAt) : null,
        waiting: theirs.has(account.id) ? 0 : waiting.get(account.id) ?? 0,
        /** Its statement is worked out in «Бухгалтерия». */
        inBooks: theirs.has(account.id),
      }
    }),
    /** What waits for an answer in the books; null — no account of ours is kept there. */
    books: theirs.size > 0 ? { waiting: [...theirs].reduce((sum, id) => sum + (waiting.get(id) ?? 0), 0) } : null,
    statements: statements.map((statement: { id: string; bankAccountId: string; fileName: string; format: string; periodFrom: Date | null; periodTo: Date | null; lineCount: number; addedCount: number; createdAt: Date; lines: Array<{ id: string }> }) => ({
      id: statement.id, bankAccountId: statement.bankAccountId, fileName: statement.fileName, format: statement.format,
      periodFrom: statement.periodFrom ? day(statement.periodFrom) : null, periodTo: statement.periodTo ? day(statement.periodTo) : null,
      lineCount: statement.lineCount, addedCount: statement.addedCount, uploadedAt: statement.createdAt.toISOString(), deletable: statement.lines.length === 0,
    })),
    lines: (lines as LineRow[]).map((line) => {
      const found = view === "todo" ? suggestionsFor(matchLine(line), pool) : []
      const split = view === "todo" ? splitFor(line, parting, found[0]) : null
      return {
        id: line.id,
        bankAccountId: line.bankAccountId,
        bookedAt: day(line.bookedAt),
        direction: line.direction,
        amount: toNumber(line.amount),
        currency: line.currency,
        counterpartyName: line.counterpartyName,
        counterpartyTaxId: line.counterpartyTaxId,
        counterpartyAccount: line.counterpartyAccount,
        purpose: line.purpose,
        bankReference: line.bankReference,
        status: line.status,
        outcome: line.outcome,
        category: line.category,
        decidedAt: line.decidedAt?.toISOString() ?? null,
        decidedWith: decidedWith.get(line.id) ?? null,
        /** Of a transfer divided before: what its other parts say already. `amount` is then only the rest. */
        written: line.parts?.length ? writtenOf(line) : 0,
        sure: isSure(found) && !split && !line.parts?.length,
        /** One transfer for several documents, as the CRM would divide it. */
        split,
        /** The answer given to the same movement before; offered where no document is found. */
        remembered: found.length === 0 && !split && view === "todo" ? rememberedAnswer(line, past) : null,
        suggestions: found.map((one: Suggestion) => ({ ...one, candidate: byKey.get(`${one.kind}:${one.id}`)! })),
      }
    }),
  }
}

/** The other side's documents under a line, at most so many. */
const DOCS_SHOWN = 40

function splitFor(line: LineRow, pool: readonly CandidateView[], single: Suggestion | undefined): { on: string[]; why: SplitWhy; docs: CandidateView[] } | null {
  const about = matchLine(line)
  // One document of exactly this sum, or the only one the bank names, is the answer by itself.
  if (single?.reasons.includes("amount")) return null
  const guess = suggestSplit(about, pool)
  if (!guess || (single?.reasons.includes("number") && guess.why !== "numbers" && guess.why !== "exact")) return null
  const on = new Set(guess.on)
  const own = inOrder(pool.filter((one) => fits(about, one) && (on.has(docKey(one)) || isOwn(about, one))))
  return { on: guess.on, why: guess.why, docs: [...own.filter((one) => on.has(docKey(one))), ...own.filter((one) => !on.has(docKey(one)))].slice(0, Math.max(DOCS_SHOWN, on.size)) }
}

/** For a decided line: the number of the document it was found to be. */
async function decidedTargets(orgId: string, lines: readonly LineRow[]): Promise<Map<string, string>> {
  const ids = (key: keyof LineRow) => lines.flatMap((line) => (line[key] as string | null) ?? [])
  const [invoicePayments, billPayments, orders] = await Promise.all([
    prisma.invoicePayment.findMany({ where: { organizationId: orgId, id: { in: ids("invoicePaymentId") } }, select: { id: true, invoice: { select: { invoiceNumber: true } } } }),
    prisma.billPayment.findMany({ where: { organizationId: orgId, id: { in: ids("billPaymentId") } }, select: { id: true, bill: { select: { billNumber: true } } } }),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, id: { in: ids("paymentOrderId") } }, select: { id: true, orderNumber: true } }),
  ])
  const numberOf = new Map<string, string>([
    ...invoicePayments.map((row: { id: string; invoice: { invoiceNumber: string } }) => [row.id, row.invoice.invoiceNumber] as [string, string]),
    ...billPayments.map((row: { id: string; bill: { billNumber: string } }) => [row.id, row.bill.billNumber] as [string, string]),
    ...orders.map((row: { id: string; orderNumber: string }) => [row.id, row.orderNumber] as [string, string]),
  ])
  const found = new Map<string, string>()
  for (const line of lines) {
    const number = (line.paymentOrderId && numberOf.get(line.paymentOrderId)) || (line.invoicePaymentId && numberOf.get(line.invoicePaymentId)) || (line.billPaymentId && numberOf.get(line.billPaymentId))
    if (number) found.set(line.id, number)
  }
  const divided = lines.filter((line) => line.outcome === "split").map((line) => line.id)
  if (divided.length > 0) {
    const parts: { lineId: string; invoicePayment: { invoice: { invoiceNumber: string } } | null; billPayment: { bill: { billNumber: string } } | null }[] = await prisma.bankLinePart.findMany({
      where: { organizationId: orgId, lineId: { in: divided } }, orderBy: { createdAt: "asc" }, select: { lineId: true, invoicePayment: { select: { invoice: { select: { invoiceNumber: true } } } }, billPayment: { select: { bill: { select: { billNumber: true } } } } },
    })
    for (const id of divided) {
      const numbers = parts.filter((part) => part.lineId === id).flatMap((part) => part.invoicePayment?.invoice.invoiceNumber ?? part.billPayment?.bill.billNumber ?? [])
      if (numbers.length > 0) found.set(id, numbers.join(", "))
    }
  }
  return found
}

/** Every document the line could be, for choosing another than the one offered: the offered first. */
export async function choicesFor(orgId: string, lineId: string) {
  const stored: LineRow | null = await prisma.bankStatementLine.findFirst({ where: { id: lineId, organizationId: orgId }, select: LINE_SELECT })
  if (!stored) throw new BankError("LINE_NOT_FOUND")
  const line = whatWaits(stored)
  const sum = cents(toNumber(line.amount))
  // Only what the line can be: a document owing at least the sum, a payment or an order of exactly it.
  const pool = withoutBillsOfOrders((await candidatesFor(orgId, [line as LineRow])).filter((candidate) => (
    candidate.currency === line.currency && (line.direction === "in") === (candidate.kind === "invoice" || candidate.kind === "invoicePayment")
    && (candidate.kind === "invoice" || candidate.kind === "bill" ? cents(candidate.amount) >= sum : cents(candidate.amount) === sum)
  )))
  const scores = new Map(suggestionsFor(matchLine(line as LineRow), pool).map((one) => [`${one.kind}:${one.id}`, one.score]))
  return pool
    .map((candidate) => ({ ...candidate, score: scores.get(`${candidate.kind}:${candidate.id}`) ?? 0 }))
    .sort((a, b) => b.score - a.score || (a.number ?? "").localeCompare(b.number ?? ""))
    .slice(0, 300)
}

/** Everything a transfer can be divided between, the other side's own first: for ticking them by hand. */
export async function documentsFor(orgId: string, lineId: string) {
  const stored: LineRow | null = await prisma.bankStatementLine.findFirst({ where: { id: lineId, organizationId: orgId }, select: LINE_SELECT })
  if (!stored) throw new BankError("LINE_NOT_FOUND")
  const line = whatWaits(stored)
  const about = matchLine(line)
  const pool = withoutBillsOfOrders(await candidatesFor(orgId, [line])).filter((one) => fits(about, one))
  const taken = await invoicesInBooks(orgId, pool.filter((one) => one.kind === "invoice").map((one) => one.id))
  const open = inOrder(pool.filter((one) => !(one.kind === "invoice" && taken.has(one.id)))).map((one) => ({ ...one, own: isOwn(about, one) }))
  return [...open.filter((one) => one.own), ...open.filter((one) => !one.own)].slice(0, 500)
}

// ─── Deciding ────────────────────────────────────────────────────────────────

export type Decision =
  | { kind: CandidateKind; id: string }
  | { kind: "other"; category: OtherCategory }
  | { kind: "ignore" }

export type After = () => Promise<void> | void

export async function lockedLine(tx: Prisma.TransactionClient, orgId: string, lineId: string) {
  await tx.$executeRaw`SELECT 1 FROM "bank_statement_lines" WHERE "id" = ${lineId} AND "organizationId" = ${orgId} FOR UPDATE`
  const line: LineRow | null = await tx.bankStatementLine.findFirst({ where: { id: lineId, organizationId: orgId }, include: { parts: { select: { amount: true } } } })
  if (!line) throw new BankError("LINE_NOT_FOUND")
  return line
}

export const reference = (line: { bankReference: string | null }) => line.bankReference ? `Bank: ${line.bankReference}`.slice(0, 120) : "Bank"

export async function decideLine(orgId: string, userId: string | null, lineId: string, decision: Decision) {
  const after: After[] = []
  const theirs = await accountsInBooks(orgId)
  try {
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const line = await lockedLine(tx, orgId, lineId)
      if (line.status !== "new") throw new BankError("ALREADY_DECIDED")
      if (line.parts?.length) throw new BankError("PARTLY_ANSWERED")
      if (theirs.has(line.bankAccountId) || (await linesTaken(orgId, [line.id], tx)).size > 0) throw new BankError("LINE_IN_BOOKS")
      const amount = new Prisma.Decimal(String(line.amount))
      const bookedAt = line.bookedAt
      const decided = { status: "done", decidedBy: userId, decidedAt: new Date() }
      let data: Prisma.BankStatementLineUncheckedUpdateInput

      switch (decision.kind) {
        case "invoice": {
          if (line.direction !== "in") throw new BankError("TARGET_GONE")
          const open = await tx.invoice.findFirst({ where: { id: decision.id, organizationId: orgId, status: { in: OPEN_INVOICE_STATUSES } }, select: { balanceDue: true } })
          if (!open) throw new BankError("TARGET_GONE")
          if (await invoiceInBooks(orgId, decision.id, tx)) throw new BankError("INVOICE_IN_BOOKS")
          if (cents(amount.toNumber()) > cents(toNumber(open.balanceDue))) throw new BankError("SUM_TOO_BIG", { owed: toNumber(open.balanceDue) })
          const result = await recordInvoicePaymentInTx(tx, {
            orgId, invoiceId: decision.id, amount: amount.toNumber(), currency: line.currency, paymentMethod: "bank_transfer",
            paymentDate: bookedAt, reference: reference(line), notes: line.purpose?.slice(0, 500) ?? null, createdBy: userId,
          })
          if (result.kind === "not_found") throw new BankError("TARGET_GONE")
          if (result.kind === "currency_mismatch") throw new BankError("CURRENCY_MISMATCH")
          const { afterInvoicePaymentRecorded } = await import("@/lib/invoices/record-invoice-payment")
          after.push(() => afterInvoicePaymentRecorded(orgId, result.invoice, result.newBalanceDue))
          data = { ...decided, outcome: "invoice_payment", invoicePaymentId: result.payment.id }
          break
        }
        case "bill": {
          if (line.direction !== "out") throw new BankError("TARGET_GONE")
          const bill = await tx.bill.findFirst({ where: { id: decision.id, organizationId: orgId, status: { in: OPEN_BILL_STATUSES } }, select: { currency: true, balanceDue: true } })
          if (!bill) throw new BankError("TARGET_GONE")
          if (bill.currency !== line.currency) throw new BankError("CURRENCY_MISMATCH")
          if (cents(amount.toNumber()) > cents(toNumber(bill.balanceDue))) throw new BankError("SUM_TOO_BIG", { owed: toNumber(bill.balanceDue) })
          const result = await recordBillPaymentInTx(tx, orgId, {
            billId: decision.id, amount, currency: line.currency, paymentMethod: "bank_transfer", paymentDate: bookedAt,
            reference: reference(line), notes: line.purpose?.slice(0, 500) ?? null, createdBy: userId,
          })
          after.push(async () => {
            const { notifyBillPaymentRecorded } = await import("@/lib/finance/telegram-notify")
            await notifyBillPaymentRecorded({
              id: result.bill.id, billNumber: result.bill.billNumber, vendorName: result.bill.vendorName,
              paymentAmount: amount.toNumber(), remainingBalance: result.balanceDue.toNumber(), currency: result.payment.currency,
            }, orgId)
          })
          data = { ...decided, outcome: "bill_payment", billPaymentId: result.payment.id }
          break
        }
        case "order": {
          if (line.direction !== "out") throw new BankError("TARGET_GONE")
          const order = await tx.paymentOrder.findFirst({ where: { id: decision.id, organizationId: orgId, status: "approved" } })
          if (!order) throw new BankError("TARGET_GONE")
          if (order.currency !== line.currency) throw new BankError("CURRENCY_MISMATCH")
          if (cents(order.amount) !== cents(amount.toNumber())) throw new BankError("SUM_DIFFERS")
          const executed = await executePaymentOrderInTx(tx, { orgId, orderId: order.id, at: bookedAt, userId }).catch((error) => {
            if (error instanceof OrderNoLongerApprovedError) throw new BankError("TARGET_GONE")
            throw error
          })
          after.push(async () => {
            const { notifyPaymentOrderExecuted } = await import("@/lib/finance/telegram-notify")
            await notifyPaymentOrderExecuted({ id: order.id, orderNumber: order.orderNumber, counterpartyName: order.counterpartyName, amount: order.amount, currency: order.currency, purpose: order.purpose }, orgId)
          })
          data = { ...decided, outcome: "order", paymentOrderId: order.id, billPaymentId: executed.billPaymentId }
          break
        }
        case "invoicePayment": {
          const payment = await tx.invoicePayment.findFirst({ where: { id: decision.id, organizationId: orgId }, select: { amount: true, currency: true } })
          if (!payment || line.direction !== "in") throw new BankError("TARGET_GONE")
          if (payment.currency !== line.currency || cents(toNumber(payment.amount)) !== cents(amount.toNumber())) throw new BankError("SUM_DIFFERS")
          data = { ...decided, outcome: "linked_invoice_payment", invoicePaymentId: decision.id }
          break
        }
        case "billPayment": {
          const payment = await tx.billPayment.findFirst({ where: { id: decision.id, organizationId: orgId }, select: { amount: true, currency: true } })
          if (!payment || line.direction !== "out") throw new BankError("TARGET_GONE")
          if (payment.currency !== line.currency || cents(toNumber(payment.amount)) !== cents(amount.toNumber())) throw new BankError("SUM_DIFFERS")
          data = { ...decided, outcome: "linked_bill_payment", billPaymentId: decision.id }
          break
        }
        case "executedOrder": {
          const order = await tx.paymentOrder.findFirst({ where: { id: decision.id, organizationId: orgId, status: "executed" }, select: { amount: true, currency: true } })
          if (!order || line.direction !== "out") throw new BankError("TARGET_GONE")
          if (order.currency !== line.currency || cents(order.amount) !== cents(amount.toNumber())) throw new BankError("SUM_DIFFERS")
          data = { ...decided, outcome: "linked_order", paymentOrderId: decision.id }
          break
        }
        case "other": {
          const entry = await tx.paymentRegistryEntry.create({
            data: {
              organizationId: orgId,
              direction: line.direction === "in" ? "incoming" : "outgoing",
              amount: amount.toNumber(),
              currency: line.currency,
              counterpartyName: line.counterpartyName || "—",
              sourceType: BANK_LINE_SOURCE,
              sourceId: line.id,
              category: `bank:${decision.category}`,
              paymentDate: bookedAt,
              description: line.purpose?.slice(0, 500) ?? null,
              createdBy: userId,
            },
          })
          data = { ...decided, outcome: "other", category: decision.category, registryEntryId: entry.id }
          break
        }
        case "ignore":
          data = { status: "ignored", decidedBy: userId, decidedAt: new Date() }
          break
      }
      await tx.bankStatementLine.update({ where: { id: line.id }, data })
      await logAudit(orgId, "update", "bank_statement_line", line.id, `${day(bookedAt)} ${amount.toString()} ${line.currency}`, {
        newValue: { decision: decision.kind, ...("id" in decision ? { target: decision.id } : {}), ...("category" in decision ? { category: decision.category } : {}) },
        userId: userId ?? undefined,
      }, tx)
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new BankError("ALREADY_LINKED")
    // The bill moved since the line was offered it, or an order asks more than is left on its bill (bill-payment.ts).
    if (error instanceof BillPaymentRefused) {
      if (error.code === "OVER_BALANCE") throw new BankError("SUM_TOO_BIG", { owed: error.details.left })
      throw new BankError(error.code === "CURRENCY_DIFFERS" ? "CURRENCY_MISMATCH" : error.code === "BILL_IN_BOOKS" ? "BILL_IN_BOOKS" : "TARGET_GONE")
    }
    if (error instanceof BillNotFoundError) throw new BankError("TARGET_GONE")
    throw error
  }
  for (const step of after) await Promise.resolve(step()).catch((error) => console.error("[bank line] after decision", error instanceof Error ? error.message : error))
}

/** For how long the person who answered takes the answer back without the administrator. */
const OWN_UNDO_MS = 10 * 60_000

/** What the line did, taken back: the payment it recorded, the order it carried out, the registry row it wrote. */
export async function undoLine(orgId: string, userId: string | null, lineId: string, { ownOnly = false }: { ownOnly?: boolean } = {}) {
  const after: After[] = []
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const line = await lockedLine(tx, orgId, lineId)
    const parts: { id: string; kind: string; invoicePaymentId: string | null; billPaymentId: string | null; registryEntryId: string | null }[] = await tx.bankLinePart.findMany({ where: { lineId: line.id, organizationId: orgId }, orderBy: { id: "asc" } })
    if (line.status === "new" && parts.length === 0) throw new BankError("NOT_DECIDED")
    if (ownOnly && (!userId || line.decidedBy !== userId || !line.decidedAt || Date.now() - line.decidedAt.getTime() > OWN_UNDO_MS)) throw new BankError("UNDO_LATE")
    const payOff = async (paymentId: string | null) => {
      const payment = paymentId ? await tx.invoicePayment.findFirst({ where: { id: paymentId, organizationId: orgId }, select: { invoiceId: true, erpDocumentId: true } }) : null
      if (payment?.erpDocumentId) throw new BankError("PAYMENT_IN_BOOKS")
      const removed = payment && await removeInvoicePaymentInTx(tx, orgId, payment.invoiceId, paymentId!)
      if (removed) after.push(async () => {
        const { afterInvoicePaymentRemoved } = await import("@/lib/invoices/record-invoice-payment")
        afterInvoicePaymentRemoved(orgId, removed, { actorUserId: userId, because: "bank line undone" })
      })
    }
    // Everything the transfer was divided into goes back at once; a payment written by hand before it stays where it was.
    for (const part of parts) {
      if (part.kind === "invoice_payment") await payOff(part.invoicePaymentId)
      else if (part.kind === "bill_payment" && part.billPaymentId) await removeBillPaymentInTx(tx, orgId, part.billPaymentId)
      else if (part.registryEntryId) await tx.paymentRegistryEntry.deleteMany({ where: { id: part.registryEntryId, organizationId: orgId } })
    }
    if (parts.length > 0) await tx.bankLinePart.deleteMany({ where: { lineId: line.id, organizationId: orgId } })
    switch (line.outcome) {
      case "invoice_payment":
        await payOff(line.invoicePaymentId)
        break
      case "bill_payment":
        if (line.billPaymentId) await removeBillPaymentInTx(tx, orgId, line.billPaymentId)
        break
      case "order":
        if (line.paymentOrderId) await unexecutePaymentOrderInTx(tx, { orgId, orderId: line.paymentOrderId, billPaymentId: line.billPaymentId })
        break
      case "other":
        if (line.registryEntryId) await tx.paymentRegistryEntry.deleteMany({ where: { id: line.registryEntryId, organizationId: orgId } })
        break
      default:
        break
    }
    await tx.bankStatementLine.update({
      where: { id: line.id },
      data: { status: "new", outcome: null, category: null, invoicePaymentId: null, billPaymentId: null, paymentOrderId: null, registryEntryId: null, decidedBy: null, decidedAt: null },
    })
    await logAudit(orgId, "update", "bank_statement_line", line.id, `${day(line.bookedAt)} ${String(line.amount)} ${line.currency}`, {
      oldValue: { outcome: line.outcome ?? line.status }, newValue: { status: "new" }, userId: userId ?? undefined,
    }, tx)
  })
  for (const step of after) await Promise.resolve(step()).catch((error) => console.error("[bank line] after undo", error instanceof Error ? error.message : error))
}

/** «Confirm every sure one»: each line its own transaction, so one that moved meanwhile does not stop the rest. */
export async function confirmSure(orgId: string, userId: string | null, lineIds: readonly string[]) {
  const lines = await prisma.bankStatementLine.findMany({ where: { organizationId: orgId, id: { in: [...lineIds] }, status: "new", parts: { none: {} } }, select: LINE_SELECT })
  let pool = await candidatesFor(orgId, lines as LineRow[])
  const confirmed: string[] = []
  const skipped: string[] = []
  for (const line of lines as LineRow[]) {
    const found = suggestionsFor(matchLine(line), pool)
    if (!isSure(found)) { skipped.push(line.id); continue }
    try {
      await decideLine(orgId, userId, line.id, { kind: found[0].kind, id: found[0].id })
      confirmed.push(line.id)
      // A document taken by one line is not offered to the next as if nothing had been paid on it.
      pool = pool.filter((candidate) => !(candidate.kind === found[0].kind && candidate.id === found[0].id))
    } catch (error) {
      if (!(error instanceof BankError)) throw error
      skipped.push(line.id)
    }
  }
  return { done: confirmed.length, confirmed, skipped }
}

export { StatementReadError }
