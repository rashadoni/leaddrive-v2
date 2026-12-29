/**
 * The bank's statement in «Accounting» (ERP card 034a; rules D-37a–D-37g): a file is loaded, its lines are offered as payments, and what a
 * person confirms is written by the same writer as a payment typed by hand. The file is read and its lines are kept by
 * «Finance»'s own code; here is only what the books do with them.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { BOOKS_CURRENCY, openOn, type BankAccountRow } from "@/lib/erp/bank-accounts"
import { readBankAccounts } from "@/lib/erp/bank-accounts-store"
import { readContracts } from "@/lib/erp/contracts-store"
import { createCounterparty } from "@/lib/erp/counterparties-store"
import { usualContract } from "@/lib/erp/contracts"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { inTransaction, wallClock } from "@/lib/erp/document-writes"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { MoneyKind, MoneyOperation } from "@/lib/erp/money-documents"
import { organizationNow } from "@/lib/erp/organization-clock"
import { COUNTER_ACCOUNT, OPERATION_FORMS, partOn, PURPOSE_MAX, RATE_OF_KIND, settlementSide, type PayForLine, type PaymentInput, type VatKind } from "@/lib/erp/payments"
import { fitsLine, holdStatementLine, readOpenSums, writePayment, type OpenSums, type SettlementGlance } from "@/lib/erp/payments-store"
import { saleVatMode } from "@/lib/erp/accounting-settings-store"
import { COUNTERPARTY_LIMITS, counterpartySchema } from "@/lib/erp/warehouses"
import {
  aimOf, kindOfLine, linesOfAim, momentOfLine, operationOf, partyOf, samePayments, type Aim, type BankLine, type FoundBy, type HandPayment, type KnownParty, type OpenInvoice, type Recorded,
} from "@/lib/erp/statement"
import type { ColumnMap } from "@/lib/finance/bank-statement/columns"
import { compactAccount } from "@/lib/finance/bank-statement/model"
import { readStatementFile } from "@/lib/finance/bank-statement/read"
import { importStatement, sameAccount } from "@/lib/finance/bank-statement/store"
/** What the route of the file needs of the reader: the one door from the books to it is here. */
export { COLUMN_ROLES } from "@/lib/finance/bank-statement/columns"
export { STATEMENT_MAX_BYTES, StatementReadError } from "@/lib/finance/bank-statement/model"
export { BankError } from "@/lib/finance/bank-statement/store"

const units = (value: unknown) => toUnits(String(value ?? "0"), SCALE.money)
const money = (value: unknown) => fromUnits(units(value), SCALE.money)
const isoDay = (date: Date) => date.toISOString().slice(0, 10)

// Loading

export interface UploadInput { fileName: string; bytes: Buffer; bankAccountId?: string; columns?: ColumnMap | null }
const ours = (accounts: readonly BankAccountRow[], day: string) => accounts.filter((one) => one.legalEntityId && openOn(one, day))
/**
 * «Загрузить выписку» (rule D-37a). The account is the one the file names; a file that names none belongs to our only
 * account, and with several a person says whose it is. A file of somebody else's account is not taken.
 */
export async function loadStatement(orgId: string, userId: string, input: UploadInput) {
  const accounts = ours(await readBankAccounts(orgId), (await organizationNow(orgId)).slice(0, 10))
  if (!accounts.length) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404)
  let bankAccountId = input.bankAccountId
  if (bankAccountId && !accounts.some((one) => one.id === bankAccountId)) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404)
  if (!bankAccountId) {
    const read = await readStatementFile({ fileName: input.fileName, bytes: input.bytes, columns: input.columns })
    const written = read.kind === "read" ? read.statement.account : null
    if (compactAccount(written)) {
      const named = accounts.filter((one) => compactAccount(one.accountNumber) && sameAccount(one.accountNumber, written))
      if (named.length !== 1) throw new ErpRefusal("STATEMENT_OTHER_ACCOUNT", 409, { account: written })
      bankAccountId = named[0].id
    } else if (accounts.length === 1) bankAccountId = accounts[0].id
    else return { kind: "account" as const }
  }
  const done = await importStatement(orgId, userId, { bankAccountId, fileName: input.fileName, bytes: input.bytes, columns: input.columns })
  return done.kind === "columns" ? { ...done, bankAccountId } : { ...done, bankAccountId }
}

// Reading

const SHOWN = 200
export interface PaymentGlance { id: string; kind: MoneyKind; number: string; date: string; state: string; operation: MoneyOperation; counterpartyName: string }
export interface InvoiceChoice { documentId: string; contractId: string; left: string; document: SettlementGlance }
export interface LineOffer {
  operation: MoneyOperation; counterpartyId: string | null; counterpartyName: string; by: FoundBy | null; otherBankAccountId: string | null
  aim: Aim | null; documentIds: string[]; lines: PayForLine[]
  /** What it may pay, for a person to choose from. */
  invoices: InvoiceChoice[]
  /** «Договор», when there are several and no invoice says which. */
  contracts: { id: string; name: string }[]
  /** What only a person can say before it is written; «Вид оплаты» is asked of all of them together. */
  ask: "who" | "which" | "contract" | null
}
export interface StatementLineCard extends Pick<BankLine, "id" | "bankAccountId" | "day" | "direction" | "amount" | "reference"> {
  /** What the bank wrote: the other side and what for. */
  said: string
  /** The other side alone, as the bank names it; a card may be opened for it. */
  party: string
  /** `done` — a payment stands on it; `same` — typed by hand already, to be tied; `offer` — waits for a person. */
  state: "done" | "same" | "offer"
  payment: PaymentGlance | null
  offer: LineOffer | null
}
export interface LoadedDays { id: string; bankName: string; accountNumber: string; legalEntityName: string; days: string[] }
export interface StatementCard {
  id: string; bankAccountId: string; bankName: string; accountNumber: string; from: string; to: string
  /** The bank's own figures, and what the books will have when every line up to that day is written (rule D-37g). */
  check: { opening: string; came: string; went: string; closing: string; books: string; waiting: string; differs: string } | null
}
export interface StatementView {
  now: string; accounts: LoadedDays[]; statement: StatementCard | null; lines: StatementLineCard[]
  /** Lines that wait beyond the ones shown. */
  more: number
  /** «Выделение НДС из дохода» is on: the money of a buyer may send its VAT to the budget. */
  split: boolean
}

interface LineRow {
  id: string; bankAccountId: string; bookedAt: Date; direction: string; amount: unknown; counterpartyName: string | null; counterpartyTaxId: string | null; counterpartyAccount: string | null
  purpose: string | null; bankReference: string | null
}
const lineOf = (row: LineRow): BankLine => ({
  id: row.id, bankAccountId: row.bankAccountId, day: isoDay(row.bookedAt), direction: row.direction as BankLine["direction"], amount: money(row.amount), name: row.counterpartyName ?? "", taxId: row.counterpartyTaxId ?? "",
  account: row.counterpartyAccount ?? "", purpose: row.purpose ?? "", reference: row.bankReference ?? "",
})
const LINE = { id: true, bankAccountId: true, bookedAt: true, direction: true, amount: true, counterpartyName: true, counterpartyTaxId: true, counterpartyAccount: true, purpose: true, bankReference: true } as const

interface DocumentRow { id: string; kind: string; number: string; date: Date; state: string; operation: string; amount: unknown; bankAccountId: string | null; counterpartyId: string | null; statementLineId: string | null; otherBankAccountId: string | null; vatFromDeposit: boolean; depositLineId: string | null }
const DOCUMENT = { id: true, kind: true, number: true, date: true, state: true, operation: true, amount: true, bankAccountId: true, counterpartyId: true, statementLineId: true, otherBankAccountId: true, vatFromDeposit: true, depositLineId: true } as const
const namesOf = async (orgId: string, ids: readonly (string | null)[]): Promise<Map<string, string>> => {
  const wanted = [...new Set(ids.filter((one): one is string => Boolean(one)))]
  const rows: { id: string; name: string }[] = wanted.length ? await prisma.company.findMany({ where: { organizationId: orgId, id: { in: wanted } }, select: { id: true, name: true } }) : []
  return new Map(rows.map((one) => [one.id, one.name]))
}
const glance = (row: DocumentRow, names: Map<string, string>): PaymentGlance => ({
  id: row.id, kind: row.kind as MoneyKind, number: row.number, date: wallClock(row.date), state: row.state, operation: row.operation as MoneyOperation, counterpartyName: names.get(row.counterpartyId ?? "") ?? "",
})

/** The companies of the CRM and whose money the lines written before turned out to be. */
async function knownParties(orgId: string): Promise<{ parties: KnownParty[]; before: Recorded[] }> {
  const [companies, written]: [{ id: string; name: string; voen: string | null; bankAccount: string | null }[], { counterpartyId: string; operation: string; name: string; account: string }[]] = await Promise.all([
    prisma.company.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, voen: true, bankAccount: true } }),
    prisma.$queryRaw`
      SELECT DISTINCT ON (COALESCE(l."counterpartyAccount", ''), COALESCE(l."counterpartyName", '')) d."counterpartyId", d."operation", COALESCE(l."counterpartyName", '') AS "name", COALESCE(l."counterpartyAccount", '') AS "account"
        FROM "erp_documents" d JOIN "bank_statement_lines" l ON l."organizationId" = d."organizationId" AND l."id" = d."statementLineId"
       WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND d."counterpartyId" IS NOT NULL
       ORDER BY COALESCE(l."counterpartyAccount", ''), COALESCE(l."counterpartyName", ''), d."date" DESC` as Promise<{ counterpartyId: string; operation: string; name: string; account: string }[]>,
  ])
  return { parties: companies.map((one) => ({ id: one.id, name: one.name, voen: one.voen ?? "", account: one.bankAccount ?? "" })), before: written.map((one) => ({ ...one, operation: one.operation as MoneyOperation })) }
}

interface OfferPlace { accounts: readonly BankAccountRow[]; parties: readonly KnownParty[]; before: readonly Recorded[]; now: string; open: (key: { side: "supplier" | "customer"; legalEntityId: string; counterpartyId: string }) => Promise<OpenSums> }
/** What one line is offered as; `party` — a person has said whose money it is. */
async function offerFor(orgId: string, line: BankLine, place: OfferPlace, party?: string): Promise<LineOffer> {
  const account = place.accounts.find((one) => one.id === line.bankAccountId)
  const { operation, otherBankAccountId } = operationOf(line, place.accounts)
  const form = OPERATION_FORMS[operation]
  const blank: LineOffer = { operation, counterpartyId: null, counterpartyName: "", by: null, otherBankAccountId, aim: null, documentIds: [], lines: [], invoices: [], contracts: [], ask: null }
  if (!form.settles && !form.party) return blank
  const found = party ? place.parties.find((one) => one.id === party) ?? null : null
  if (party && !found) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
  const known = found ? { party: found, by: null } : partyOf(line, place.parties, place.before)
  if (!known) return { ...blank, ask: "who" }
  const who = { ...blank, counterpartyId: known.party.id, counterpartyName: known.party.name, by: known.by }
  if (!form.settles || !account?.legalEntityId) return who
  const key = { side: settlementSide(form.settles), legalEntityId: account.legalEntityId, counterpartyId: known.party.id }
  const at = momentOfLine(line.day, place.now)
  const open = await place.open(key)
  // Later invoices are not debts of the bank's day, unless the bank names them.
  const invoices = open.debts.map((one): OpenInvoice => ({ documentId: one.documentId, contractId: one.contractId, date: one.date, left: one.left, number: one.document.number, incomingNumber: one.document.incomingNumber }))
  const named = aimOf(line, invoices)
  const seen = named.aim === "named" ? invoices : invoices.filter((one) => one.date.slice(0, 19) <= at)
  const { aim, documentIds } = named.aim === "named" ? named : aimOf(line, seen)
  const choices = open.debts.filter((one) => seen.some((row) => row.documentId === one.documentId)).map((one) => ({ documentId: one.documentId, contractId: one.contractId, left: one.left, document: one.document }))
  if (aim === "several") return { ...who, aim, documentIds: [], invoices: choices, lines: [], ask: "which" }
  const contracts = await readContracts(orgId, { legalEntityId: key.legalEntityId, counterpartyId: key.counterpartyId, kind: form.settles })
  const contractId = usualContract(contracts)?.id ?? null
  const lines = linesOfAim(line, documentIds, seen, contractId)
  const lost = lines.some((one) => !one.contractId)
  return { ...who, aim, documentIds, lines, invoices: choices, contracts: lost ? contracts.filter((one) => !one.closed).map((one) => ({ id: one.id, name: one.name })) : [], ask: lost && contracts.some((one) => !one.closed) ? "contract" : null }
}
function openReader(orgId: string): OfferPlace["open"] {
  const kept = new Map<string, Promise<OpenSums>>()
  return (key) => {
    const name = [key.side, key.legalEntityId, key.counterpartyId].join("|")
    const there = kept.get(name) ?? readOpenSums(orgId, key)
    kept.set(name, there)
    return there
  }
}

/** One line again, with the payer or the receiver a person has named. */
export async function offerLine(orgId: string, lineId: string, party: string): Promise<LineOffer> {
  const row: LineRow | null = await prisma.bankStatementLine.findFirst({ where: { organizationId: orgId, id: lineId }, select: LINE })
  if (!row) throw new ErpRefusal("STATEMENT_LINE_NOT_FOUND", 404)
  const [accounts, known, now] = await Promise.all([readBankAccounts(orgId), knownParties(orgId), organizationNow(orgId)])
  return offerFor(orgId, lineOf(row), { accounts, ...known, now, open: openReader(orgId) }, party)
}

/**
 * «Завести карточку»: nobody in the list is the one the bank names — the bank itself, when it takes its fee. The card gets the VÖEN and the
 * account as the bank wrote them, and the line is offered for it. A company of this very name is taken as it is: pressed twice, there is one card.
 */
export async function addPartyOfLine(orgId: string, userId: string, role: string, lineId: string, name: string): Promise<LineOffer> {
  const row: LineRow | null = await prisma.bankStatementLine.findFirst({ where: { organizationId: orgId, id: lineId }, select: LINE })
  if (!row) throw new ErpRefusal("STATEMENT_LINE_NOT_FOUND", 404)
  const there: { id: string } | null = await prisma.company.findFirst({ where: { organizationId: orgId, name: { equals: name, mode: "insensitive" } }, select: { id: true }, orderBy: { createdAt: "asc" } })
  const { taxId, account } = lineOf(row), voen = taxId.replace(/\D/g, "")
  const card = counterpartySchema.parse({ name, voen: voen.length === 10 ? voen : "", bankAccount: account.length <= COUNTERPARTY_LIMITS.bankAccount ? account.trim() : "" })
  return offerLine(orgId, lineId, there?.id ?? (await createCounterparty(orgId, userId, role, card)).id)
}

/** How much of each payment went through an account: a payment that takes its VAT from the deposit one stands in two statements. */
async function partsOf(db: Pick<typeof prisma, "erpPaymentLine">, orgId: string, rows: readonly Pick<DocumentRow, "id" | "vatFromDeposit" | "otherBankAccountId">[]): Promise<(row: Pick<DocumentRow, "id" | "kind" | "operation" | "vatFromDeposit" | "otherBankAccountId"> & { amount: unknown }, accountId: string) => string> {
  const divided = rows.filter((row) => row.vatFromDeposit && row.otherBankAccountId).map((row) => row.id)
  const lines: { documentId: string; amount: unknown; vatAmount: unknown }[] = divided.length ? await db.erpPaymentLine.findMany({ where: { organizationId: orgId, documentId: { in: divided } }, select: { documentId: true, amount: true, vatAmount: true } }) : []
  return (row, accountId) => partOn(accountId, { ...row, kind: row.kind as MoneyKind, amount: money(row.amount) }, lines.filter((one) => one.documentId === row.id).map((one) => ({ amount: money(one.amount), vatAmount: money(one.vatAmount) })))
}

/** A line of the statement opened as a payment of its own: what the bank wrote stands in the form already. */
export interface StatementStart { id: string; kind: MoneyKind; legalEntityId: string; bankAccountId: string; date: string; day: string; amount: string; counterpartyId: string | null; counterpartyName: string; paperNumber: string; purpose: string }
export async function startOfLine(orgId: string, lineId: string): Promise<StatementStart> {
  const row: LineRow | null = await prisma.bankStatementLine.findFirst({ where: { organizationId: orgId, id: lineId }, select: LINE })
  if (!row) throw new ErpRefusal("STATEMENT_LINE_NOT_FOUND", 404)
  const taken: { id: string } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, OR: [{ statementLineId: lineId }, { depositLineId: lineId }], state: { not: "marked" } }, select: { id: true } })
  if (taken) throw new ErpRefusal("STATEMENT_LINE_TAKEN", 409, { payment: taken.id })
  const [accounts, known, now] = await Promise.all([readBankAccounts(orgId), knownParties(orgId), organizationNow(orgId)])
  const line = lineOf(row), account = accounts.find((one) => one.id === line.bankAccountId)
  if (!account?.legalEntityId) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404)
  const party = partyOf(line, known.parties, known.before)?.party
  return {
    id: line.id, kind: kindOfLine(line), legalEntityId: account.legalEntityId, bankAccountId: line.bankAccountId, date: momentOfLine(line.day, now), day: line.day, amount: line.amount,
    counterpartyId: party?.id ?? null, counterpartyName: party?.name ?? "", paperNumber: line.reference.slice(0, 40), purpose: line.purpose.slice(0, PURPOSE_MAX),
  }
}

const addDays = (day: string, count: number) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000))
/** What the page shows: the days that are loaded, and a statement with the lines of its account that wait — the earlier ones too. */
export async function readStatements(orgId: string, filter: { legalEntityId?: string; statementId?: string } = {}): Promise<StatementView> {
  const now = await organizationNow(orgId)
  const today = now.slice(0, 10), since = addDays(today, -31)
  const all = await readBankAccounts(orgId)
  const accounts = ours(all, today).filter((one) => !filter.legalEntityId || one.legalEntityId === filter.legalEntityId)
  const ids = accounts.map((one) => one.id)
  interface Row { id: string; bankAccountId: string; periodFrom: Date | null; periodTo: Date | null; openingBalance: unknown; closingBalance: unknown }
  const [statements, moved]: [Row[], { bankAccountId: string; bookedAt: Date }[]] = ids.length ? await Promise.all([
    prisma.bankStatement.findMany({ where: { organizationId: orgId, bankAccountId: { in: ids } }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, bankAccountId: true, periodFrom: true, periodTo: true, openingBalance: true, closingBalance: true } }),
    prisma.bankStatementLine.findMany({ where: { organizationId: orgId, bankAccountId: { in: ids }, bookedAt: { gte: new Date(`${since}T00:00:00Z`) } }, distinct: ["bankAccountId", "bookedAt"], select: { bankAccountId: true, bookedAt: true } }),
  ]) : [[], []]
  const loaded = accounts.map((one): LoadedDays => {
    const days = new Set(moved.filter((row) => row.bankAccountId === one.id).map((row) => isoDay(row.bookedAt)))
    for (const row of statements) {
      if (row.bankAccountId !== one.id || !row.periodFrom || !row.periodTo) continue
      for (let day = isoDay(row.periodFrom) < since ? since : isoDay(row.periodFrom); day <= isoDay(row.periodTo) && day <= today; day = addDays(day, 1)) days.add(day)
    }
    return { id: one.id, bankName: one.bankName, accountNumber: one.accountNumber, legalEntityName: one.legalEntityName, days: [...days].sort() }
  })
  const chosen = statements.find((one) => one.id === filter.statementId) ?? (filter.statementId ? null : statements[0] ?? null)
  if (filter.statementId && !chosen) throw new ErpRefusal("STATEMENT_NOT_FOUND", 404)
  const account = chosen && accounts.find((one) => one.id === chosen.bankAccountId)
  if (!chosen || !account) return { now, accounts: loaded, statement: null, lines: [], more: 0, split: false }

  const rows: (LineRow & { statementId: string })[] = await prisma.bankStatementLine.findMany({
    where: { organizationId: orgId, bankAccountId: account.id, OR: [{ statementId: chosen.id }, ...(chosen.periodFrom && chosen.periodTo ? [{ bookedAt: { gte: chosen.periodFrom, lte: chosen.periodTo } }] : []), { bookedAt: { gte: new Date(`${since}T00:00:00Z`) } }] },
    orderBy: [{ bookedAt: "desc" }, { id: "asc" }], select: { ...LINE, statementId: true },
  })
  const inIt = (row: { bookedAt: Date; statementId: string }) => row.statementId === chosen.id || Boolean(chosen.periodFrom && chosen.periodTo && row.bookedAt >= chosen.periodFrom && row.bookedAt <= chosen.periodTo)
  const days = rows.filter(inIt).map((row) => isoDay(row.bookedAt)).sort()
  const from = chosen.periodFrom ? isoDay(chosen.periodFrom) : days[0] ?? today, to = chosen.periodTo ? isoDay(chosen.periodTo) : days.at(-1) ?? today
  const lineIds = rows.map((row) => row.id)
  const earliest = addDays(rows.length ? isoDay(rows.at(-1)!.bookedAt) : from, -4)
  const [taken, loose, parties, mode, bank]: [DocumentRow[], DocumentRow[], Awaited<ReturnType<typeof knownParties>>, { split?: boolean } | null, { net: string | null }[]] = await Promise.all([
    prisma.erpDocument.findMany({ where: { organizationId: orgId, OR: [{ statementLineId: { in: lineIds } }, { depositLineId: { in: lineIds } }], state: { not: "marked" } }, select: DOCUMENT }),
    prisma.erpDocument.findMany({ where: {
      organizationId: orgId, state: { not: "marked" }, date: { gte: new Date(`${earliest}T00:00:00Z`) },
      // The VAT of a payment that left this deposit account is a line of its statement too (card 040a).
      OR: [{ bankAccountId: account.id, statementLineId: null }, { operation: { in: ["supplier_payment", "customer_payment"] }, vatFromDeposit: true, otherBankAccountId: account.id, depositLineId: null }],
    }, select: DOCUMENT }),
    knownParties(orgId), saleVatMode(prisma, orgId, account.legalEntityId as string, to),
    prisma.$queryRaw`
      SELECT SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END)::text AS "net" FROM "erp_cash_entries"
       WHERE "organizationId" = ${orgId} AND "bankAccountId" = ${account.id} AND "date" < ${new Date(`${addDays(to, 1)}T00:00:00Z`)}` as Promise<{ net: string | null }[]>,
  ])
  const paymentOf = new Map(taken.flatMap((row) => [row.statementLineId, row.depositLineId].flatMap((line): [string, DocumentRow][] => (line ? [[line, row]] : []))))
  const parts = await partsOf(prisma, orgId, loose)
  const waiting = rows.filter((row) => !paymentOf.has(row.id))
  const same = samePayments(waiting.map(lineOf), loose.map((row): HandPayment => ({ id: row.id, bankAccountId: account.id, kind: row.kind as MoneyKind, day: wallClock(row.date).slice(0, 10), amount: parts(row, account.id) })))
  const hand = new Map(loose.map((row) => [row.id, row]))
  const names = await namesOf(orgId, [...taken, ...loose.filter((row) => [...same.values()].includes(row.id))].map((row) => row.counterpartyId))
  const place: OfferPlace = { accounts: all, ...parties, now, open: openReader(orgId) }
  // The whole statement, and of the days around it only what still waits.
  const shown = rows.filter((row) => inIt(row) || !paymentOf.has(row.id))
  const lines: StatementLineCard[] = []
  for (const row of shown.slice(0, SHOWN)) {
    const line = lineOf(row)
    const payment = paymentOf.get(row.id) ?? hand.get(same.get(row.id) ?? "") ?? null
    lines.push({
      id: line.id, bankAccountId: line.bankAccountId, day: line.day, direction: line.direction, amount: line.amount, reference: line.reference, said: [line.name, line.purpose].filter(Boolean).join(", "), party: line.name.trim(),
      state: paymentOf.has(row.id) ? "done" : payment ? "same" : "offer", payment: payment && glance(payment, names), offer: paymentOf.has(row.id) ? null : await offerFor(orgId, line, place),
    })
  }
  const total = (some: readonly LineRow[]) => some.reduce((all, row) => all + (row.direction === "in" ? units(row.amount) : -units(row.amount)), 0n)
  const own = rows.filter(inIt)
  const books = units(bank[0]?.net), left = total(waiting.filter((row) => isoDay(row.bookedAt) <= to))
  const check = chosen.closingBalance === null || chosen.closingBalance === undefined ? null : {
    opening: money(chosen.openingBalance ?? fromUnits(units(chosen.closingBalance) - total(own), SCALE.money)), closing: money(chosen.closingBalance),
    came: fromUnits(total(own.filter((row) => row.direction === "in")), SCALE.money), went: fromUnits(-total(own.filter((row) => row.direction === "out")), SCALE.money),
    books: fromUnits(books, SCALE.money), waiting: fromUnits(left, SCALE.money), differs: fromUnits(units(chosen.closingBalance) - books - left, SCALE.money),
  }
  return {
    now, accounts: loaded, lines, more: Math.max(0, shown.length - SHOWN), split: mode?.split === true,
    statement: { id: chosen.id, bankAccountId: account.id, bankName: account.bankName, accountNumber: account.accountNumber, from, to, check },
  }
}

// Writing

/** What the loaded statements say of an account at the end of a day: its balance, and the lines since `from` that no payment of the books has. */
export interface StatementOnDay { closing: string | null; waiting: { count: number; sum: string } }
export async function statementsOnDay(orgId: string, accountIds: readonly string[], period: { from: string; to: string }): Promise<Map<string, StatementOnDay>> {
  if (!accountIds.length) return new Map()
  const [statements, lines]: [{ bankAccountId: string; periodTo: Date; closingBalance: unknown }[], { bankAccountId: string; day: string; direction: string; amount: string; taken: boolean }[]] = await Promise.all([
    prisma.bankStatement.findMany({ where: { organizationId: orgId, bankAccountId: { in: [...accountIds] }, periodTo: { gte: new Date(`${period.to}T00:00:00Z`) }, closingBalance: { not: null } }, orderBy: [{ periodTo: "asc" }, { createdAt: "desc" }], select: { bankAccountId: true, periodTo: true, closingBalance: true } }),
    prisma.$queryRaw`
      SELECT l."bankAccountId", to_char(l."bookedAt", 'YYYY-MM-DD') AS "day", l."direction", l."amount"::text AS "amount",
             EXISTS (SELECT 1 FROM "erp_documents" d WHERE d."organizationId" = l."organizationId" AND (d."statementLineId" = l."id" OR d."depositLineId" = l."id") AND d."state" <> 'marked') AS "taken"
        FROM "bank_statement_lines" l WHERE l."organizationId" = ${orgId} AND l."bankAccountId" IN (${Prisma.join([...accountIds])}) AND l."bookedAt" >= ${period.from}::date`,
  ])
  const net = (rows: typeof lines) => rows.reduce((sum, row) => sum + (row.direction === "in" ? units(row.amount) : -units(row.amount)), 0n)
  return new Map(accountIds.map((id) => {
    const own = lines.filter((row) => row.bankAccountId === id), statement = statements.find((one) => one.bankAccountId === id)
    // A statement that ends later says the balance of its own day: what moved after the asked one is taken back off it.
    const after = statement ? own.filter((row) => row.day > period.to && row.day <= isoDay(statement.periodTo)) : []
    const waiting = own.filter((row) => row.day <= period.to && !row.taken)
    return [id, { closing: statement ? fromUnits(units(statement.closingBalance) - net(after), SCALE.money) : null, waiting: { count: waiting.length, sum: fromUnits(net(waiting), SCALE.money) } }]
  }))
}

export interface LineAnswer {
  lineId: string; operation: MoneyOperation; counterpartyId?: string | null; otherBankAccountId?: string | null; lines?: PayForLine[]; vatKind?: VatKind | null; vatDue?: boolean
}
export interface LineResult { lineId: string; payment: { id: string; kind: MoneyKind; number: string } | null; /** Why it was not written: a refusal of the writer, said at the line. */ code?: string; field?: string }
/** «Записать» (rule D-37g): each line by itself — one that is refused does not keep the others from the books. */
export async function writeLines(orgId: string, userId: string, answers: readonly LineAnswer[]): Promise<LineResult[]> {
  const now = await organizationNow(orgId)
  const accounts = await readBankAccounts(orgId)
  const rows: LineRow[] = await prisma.bankStatementLine.findMany({ where: { organizationId: orgId, id: { in: answers.map((one) => one.lineId) } }, select: LINE })
  const found = new Map(rows.map((row) => [row.id, lineOf(row)]))
  const results: LineResult[] = []
  // One after another, the oldest first: a payment takes the invoices the earlier one has left.
  for (const answer of [...answers].sort((a, b) => (found.get(a.lineId)?.day ?? "").localeCompare(found.get(b.lineId)?.day ?? ""))) {
    const line = found.get(answer.lineId)
    try {
      if (!line) throw new ErpRefusal("STATEMENT_LINE_NOT_FOUND", 404)
      const account = accounts.find((one) => one.id === line.bankAccountId)
      if (!account?.legalEntityId) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404)
      if (account.currency !== BOOKS_CURRENCY) throw new ErpRefusal("BANK_ACCOUNT_CURRENCY", 409)
      const vatKind = answer.vatKind ?? null
      const input: PaymentInput = {
        legalEntityId: account.legalEntityId, date: momentOfLine(line.day, now), operation: answer.operation, bankAccountId: line.bankAccountId, otherBankAccountId: answer.otherBankAccountId ?? null, counterpartyId: answer.counterpartyId ?? null,
        amount: line.amount, paperNumber: line.reference.slice(0, 40), paperDate: line.day, purpose: line.purpose.slice(0, PURPOSE_MAX), comment: "", moneyAccount: null, costAccount: COUNTER_ACCOUNT[answer.operation] ?? null, costItemId: null, personId: null,
        vatDue: answer.operation === "customer_payment" && answer.vatDue === true, vatPayment: false, vatFromDeposit: false, bankConfirmed: true, orderWords: { person: "", basis: "", attached: "" },
        lines: OPERATION_FORMS[answer.operation]?.settles ? (answer.lines ?? []).map((one) => ({ ...one, vatRate: vatKind ? RATE_OF_KIND[vatKind] : "none", vatKind, debtAccount: null, advanceAccount: null })) : [],
        statementLineId: line.id, post: true,
      }
      const payment = await writePayment(orgId, userId, kindOfLine(line), input)
      results.push({ lineId: line.id, payment: { id: payment.id, kind: payment.kind, number: payment.number } })
    } catch (error) {
      if (!(error instanceof ErpRefusal)) throw error
      results.push({ lineId: answer.lineId, payment: null, code: error.code, ...(typeof error.more?.field === "string" ? { field: error.more.field } : {}) })
    }
  }
  return results
}

/** The line is the payment that was typed by hand: tied, and nothing is written a second time (rule D-37b). */
export async function tieLine(orgId: string, userId: string, lineId: string, paymentId: string): Promise<void> {
  const number = await inTransaction(async (tx) => {
    const line = await holdStatementLine(tx, orgId, lineId, null)
    const [row] = (await tx.$queryRaw`
      SELECT "kind", "bankAccountId", "amount"::text AS "amount", "state", "number", "statementLineId", "id", "operation", "otherBankAccountId", "vatFromDeposit", "depositLineId" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "id" = ${paymentId} FOR UPDATE`) as { kind: MoneyKind; bankAccountId: string | null; amount: string; state: string; number: string; statementLineId: string | null; id: string; operation: string; otherBankAccountId: string | null; vatFromDeposit: boolean; depositLineId: string | null }[]
    if (!row || row.state === "marked") throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
    const ofDeposit = row.vatFromDeposit && row.otherBankAccountId === line.bankAccountId
    const amount = (await partsOf(tx, orgId, [row]))(row, line.bankAccountId)
    if ((ofDeposit ? row.depositLineId : row.statementLineId) || !fitsLine(line, { kind: row.kind, bankAccountId: ofDeposit ? row.otherBankAccountId : row.bankAccountId, amount })) throw new ErpRefusal("STATEMENT_LINE_DIFFERS", 409)
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: paymentId }, data: { ...(ofDeposit ? { depositLineId: lineId } : { statementLineId: lineId, bankConfirmed: true }), updatedAt: new Date() } })
    return row.number
  })
  await logAudit(orgId, "update", "erp_document_statement_line", paymentId, number, { newValue: { statementLineId: lineId }, userId })
}
