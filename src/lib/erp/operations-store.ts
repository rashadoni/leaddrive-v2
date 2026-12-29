/**
 * «Операции, введенные вручную» in the database (ERP card 027; rules D-4.1–D-4.5): «Операция» and «Сторно документа» are
 * one document with one row of numbers. There is no «Провести»: writing it is posting it. An «Операция» puts its entries
 * into the books and touches neither the warehouses nor the debts; the storno takes back, on its own day, every line the
 * other document has in force in every book. A mark takes the document out of the books, lifting it puts it back.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { groupCodes } from "@/lib/erp/account-rules"
import { readChart } from "@/lib/erp/chart-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { afterInvoiceEffects, syncInvoicePayment, type InvoiceEffect } from "@/lib/erp/crm-invoice-store"
import { ADJUSTMENT_KIND, EXPENSE_REPORT_KIND, LANDED_KIND, OPERATION_KIND, PRODUCTION_KIND, STOCK_DIRECTION, type BookKind } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { MONEY_KINDS } from "@/lib/erp/money-documents"
import { hasMoney, moneyInForce, NO_MONEY, reversedMoney, type MoneyLines } from "@/lib/erp/money-books"
import { readMovements, type Movements } from "@/lib/erp/movements-store"
import { checkAbouts, nameAbouts, type AboutChoice } from "@/lib/erp/operation-about-store"
import { aboutKey, checkLine, operationAccount, type AboutValue, type CheckedLine, type OperationAccount, type OperationInput, type OperationType } from "@/lib/erp/operations"
import { organizationNow } from "@/lib/erp/organization-clock"
import { bringBookTo, linesInForce, reversedStock, type StockLine } from "@/lib/erp/posting-store"
import { foldForSearch } from "@/lib/products/picker-groups"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

const quantityOf = (value: unknown) => fromUnits(toUnits(String(value), SCALE.quantity), SCALE.quantity)
const moneyOf = (value: unknown) => fromUnits(toUnits(String(value ?? 0), SCALE.money), SCALE.money)

// What a document moved, in a few figures

/** The goods, the debts and the VAT of invoices a document moved: below zero — taken away. */
export interface Effect {
  goods: { name: string; unit: string; quantity: string }[]
  debts: { side: "supplier" | "customer"; party: string; amount: string }[]
  /** «НДС поставщиков» and «НДС с продаж» of the invoices. */
  vat: { side: "purchase" | "sale"; amount: string }[]
  /** Our own places: `account` — the bank account's name, "" — the cash desk. */
  money: { account: string; amount: string }[]
}
export async function readEffect(orgId: string, documentId: string): Promise<Effect> {
  const [goods, debts, vat, money] = await Promise.all([
    prisma.$queryRaw`
      SELECT p."name", COALESCE(p."unit", '') AS "unit", SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END)::text AS "quantity"
        FROM "wh_stock_moves" m JOIN "products" p ON p."organizationId" = m."organizationId" AND p."id" = m."itemId"
       WHERE m."organizationId" = ${orgId} AND m."documentId" = ${documentId}
       GROUP BY m."itemId", p."name", p."unit" HAVING SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END) <> 0 ORDER BY p."name"` as Promise<Effect["goods"]>,
    prisma.$queryRaw`
      SELECT s."side", COALESCE(c."name", '') AS "party", SUM(s."amount")::text AS "amount"
        FROM "erp_settlements" s LEFT JOIN "companies" c ON c."organizationId" = s."organizationId" AND c."id" = s."counterpartyId"
       WHERE s."organizationId" = ${orgId} AND s."documentId" = ${documentId} AND s."debtKind" = 'debt'
       GROUP BY s."side", s."counterpartyId", c."name" HAVING SUM(s."amount") <> 0` as Promise<Effect["debts"]>,
    prisma.$queryRaw`
      SELECT "side", SUM("vat")::text AS "amount" FROM "erp_vat_events"
       WHERE "organizationId" = ${orgId} AND "documentId" = ${documentId} AND "event" = 'charged' GROUP BY "side" HAVING SUM("vat") <> 0` as Promise<Effect["vat"]>,
    prisma.$queryRaw`
      SELECT COALESCE(b."bankName", '') AS "account", SUM(CASE m."direction" WHEN 'in' THEN m."amount" ELSE -m."amount" END)::text AS "amount"
        FROM "erp_cash_entries" m LEFT JOIN "bank_accounts" b ON b."organizationId" = m."organizationId" AND b."id" = m."bankAccountId"
       WHERE m."organizationId" = ${orgId} AND m."documentId" = ${documentId}
       GROUP BY m."bankAccountId", b."bankName" HAVING SUM(CASE m."direction" WHEN 'in' THEN m."amount" ELSE -m."amount" END) <> 0 ORDER BY 1` as Promise<Effect["money"]>,
  ])
  return {
    goods: goods.map((one) => ({ ...one, quantity: quantityOf(one.quantity) })), debts: debts.map((one) => ({ ...one, amount: moneyOf(one.amount) })), vat: vat.map((one) => ({ ...one, amount: moneyOf(one.amount) })),
    money: money.map((one) => ({ ...one, amount: moneyOf(one.amount) })),
  }
}

// Reading

/** The document a storno takes back, or one that may be: what it is, with whom and for how much. */
export interface ReversedGlance { id: string; legalEntityId: string; kind: BookKind; number: string; date: string; counterpartyName: string; /** What a person calls its sum: the debt it made, or its entries. */ sum: string; items: number }
export interface OperationHead {
  id: string
  type: OperationType
  number: string
  date: string
  state: "posted" | "marked"
  legalEntityId: string
  legalEntityName: string
  content: string
  comment: string
  authorName: string
  /** «Сумма операции»: by its entries (rule D-4.2). */
  amount: string
  /** Of a storno — what the document it takes back is called worth, below zero. */
  worth: string
  reversed: ReversedGlance | null
}
interface HeadRow {
  id: string; type: OperationType; number: string; date: string; state: "posted" | "marked"; legalEntityId: string; legalEntityName: string; content: string; comment: string; authorName: string
  amount: string; reversedId: string | null; updatedAt: Date; postingNo: number; authorId: string
}

/** The sums of documents: by their entries — the facts and what was written by hand —, the debt each made, and the money a payment moved. */
async function sumsOf(orgId: string, ids: readonly string[]): Promise<Map<string, { entries: string; debt: string; money: string }>> {
  if (!ids.length) return new Map()
  const some = Prisma.join([...ids])
  const rows = (await prisma.$queryRaw`
    SELECT s."id", SUM(s."entries")::text AS "entries", SUM(s."debt")::text AS "debt", SUM(s."money")::text AS "money" FROM (
      SELECT "documentId" AS "id", "amount" AS "entries", 0 AS "debt", CASE WHEN "placeId" <> '' THEN "amount" ELSE 0 END AS "money" FROM "erp_facts" WHERE "organizationId" = ${orgId} AND "documentId" IN (${some})
      UNION ALL SELECT "documentId", "amount", 0, 0 FROM "acc_entries" WHERE "organizationId" = ${orgId} AND "documentId" IN (${some})
      UNION ALL SELECT "documentId", 0, "amount", 0 FROM "erp_settlements" WHERE "organizationId" = ${orgId} AND "documentId" IN (${some}) AND "debtKind" = 'debt'
    ) s GROUP BY s."id"`) as { id: string; entries: string; debt: string; money: string }[]
  return new Map(rows.map((row) => [row.id, { entries: moneyOf(row.entries), debt: moneyOf(row.debt), money: moneyOf(row.money) }]))
}
const nothing = { entries: "0.00", debt: "0.00", money: "0.00" }
const worthOf = (sums: typeof nothing) => [sums.money, sums.debt].find((one) => /[1-9]/.test(one)) ?? sums.entries

interface GlanceRow { id: string; legalEntityId: string; kind: BookKind; number: string; date: string; counterpartyName: string; items: number }
const glanceColumns = Prisma.sql`
  d."id", d."legalEntityId", d."kind", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", COALESCE(c."name", '') AS "counterpartyName",
  (SELECT COUNT(*)::int FROM "erp_document_lines" l WHERE l."organizationId" = d."organizationId" AND l."documentId" = d."id") AS "items"`
async function glancesOf(orgId: string, rows: readonly GlanceRow[]): Promise<Map<string, ReversedGlance>> {
  const sums = await sumsOf(orgId, rows.map((row) => row.id))
  return new Map(rows.map((row) => [row.id, { ...row, sum: worthOf(sums.get(row.id) ?? nothing) }]))
}

async function headsOf(orgId: string, where: Prisma.Sql, take = 1): Promise<(OperationHead & { updatedAt: Date; postingNo: number; authorId: string })[]> {
  const rows = (await prisma.$queryRaw`
    SELECT d."id", d."operation" AS "type", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", d."state", d."legalEntityId", COALESCE(e."name", '') AS "legalEntityName",
           d."content", d."comment", COALESCE(u."name", '') AS "authorName", d."authorId", d."basedOnId" AS "reversedId", d."updatedAt", d."postingNo",
           COALESCE((SELECT SUM(l."amount") FROM "erp_operation_lines" l WHERE l."organizationId" = d."organizationId" AND l."documentId" = d."id"), 0)::text AS "amount"
      FROM "erp_documents" d
      LEFT JOIN "erp_legal_entities" e ON e."organizationId" = d."organizationId" AND e."id" = d."legalEntityId"
      LEFT JOIN "users" u ON u."organizationId" = d."organizationId" AND u."id" = d."authorId"
     WHERE d."organizationId" = ${orgId} AND d."kind" = ${OPERATION_KIND} AND ${where}
     ORDER BY d."date" DESC, d."number" DESC LIMIT ${take}`) as HeadRow[]
  const taken = rows.flatMap((row) => row.reversedId ?? [])
  const [sums, reversed] = await Promise.all([
    sumsOf(orgId, rows.filter((row) => row.type === "reversal").map((row) => row.id)),
    taken.length ? (prisma.$queryRaw`
      SELECT ${glanceColumns} FROM "erp_documents" d LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
       WHERE d."organizationId" = ${orgId} AND d."id" IN (${Prisma.join(taken)})` as Promise<GlanceRow[]>).then((found) => glancesOf(orgId, found)) : new Map<string, ReversedGlance>(),
  ])
  return rows.map(({ reversedId, amount, ...row }) => {
    const own = sums.get(row.id) ?? nothing
    const manual = row.type === "manual"
    return { ...row, amount: manual ? moneyOf(amount) : own.entries, worth: manual ? moneyOf(amount) : worthOf(own), reversed: reversedId ? reversed.get(reversedId) ?? null : null }
  })
}

const LISTED = 500
/** The journal (rule D-4.1): the newest first, of one organization or of all. */
export async function listOperations(orgId: string, { legalEntityId = "" }: { legalEntityId?: string } = {}): Promise<{ operations: OperationHead[]; more: boolean; today: string }> {
  const [rows, now] = await Promise.all([
    headsOf(orgId, Prisma.sql`(${legalEntityId} = '' OR d."legalEntityId" = ${legalEntityId})`, LISTED + 1), organizationNow(orgId),
  ])
  return { operations: rows.slice(0, LISTED).map(({ updatedAt: _at, postingNo: _no, authorId: _by, ...head }) => head), more: rows.length > LISTED, today: now.slice(0, 10) }
}

export interface AboutShown extends AboutChoice { kind: string }
export interface OperationLine extends Omit<CheckedLine, "debitAbout" | "creditAbout"> { lineNo: number; debitName: string; creditName: string; debitAbout: AboutShown[]; creditAbout: AboutShown[] }
export interface OperationCard extends OperationHead {
  /** What a person wrote; a storno has none — its entries are the document's. */
  lines: OperationLine[]
  /** The entries as they stand in the books, of a storno; null — it is marked, or an «Операция». */
  movements: Movements | null
  effect: Effect | null
  /** «YYYY-MM» — the entry of a month of wages (card 047d): «Кадры» write it, by hand it is only read. */
  wages: string | null
  updatedAt: string
}
const wagesMonth = async (orgId: string, documentId: string): Promise<string | null> => {
  const row: { month: Date } | null = await prisma.erpWageMonth.findFirst({ where: { organizationId: orgId, documentId }, select: { month: true } })
  return row ? row.month.toISOString().slice(0, 7) : null
}

interface LineRow { lineNo: number; debit: string | null; credit: string | null; debitAbout: AboutValue[]; creditAbout: AboutValue[]; debitQuantity: unknown; creditQuantity: unknown; amount: unknown; content: string }
const lineRows = (db: Tx, orgId: string, documentId: string): Promise<LineRow[]> => db.erpOperationLine.findMany({ where: { organizationId: orgId, documentId }, orderBy: { lineNo: "asc" } })

export async function readOperation(orgId: string, id: string): Promise<OperationCard> {
  const [found] = await headsOf(orgId, Prisma.sql`d."id" = ${id}`)
  if (!found) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const { updatedAt, postingNo: _no, authorId: _by, ...head } = found
  const stands = head.type === "reversal" && head.state === "posted"
  const [rows, movements, effect] = await Promise.all([lineRows(prisma, orgId, id), stands ? readMovements(orgId, id) : null, stands ? readEffect(orgId, id) : null])
  const [wages, nameOf, accounts] = await Promise.all([
    head.type === "manual" ? wagesMonth(orgId, id) : null, nameAbouts(orgId, rows.flatMap((row) => [...row.debitAbout, ...row.creditAbout])),
    prisma.erpAccount.findMany({ where: { organizationId: orgId, code: { in: [...new Set(rows.flatMap((row) => [row.debit, row.credit]).filter((code): code is string => code !== null))] } }, select: { code: true, name: true } }) as Promise<{ code: string; name: string }[]>,
  ])
  const account = new Map(accounts.map((one) => [one.code, one.name]))
  const shown = (values: AboutValue[]) => values.map((value) => ({ kind: value.kind, ...nameOf(value) }))
  return {
    ...head, movements, effect, wages, updatedAt: updatedAt.toISOString(),
    lines: rows.map((row) => ({
      lineNo: row.lineNo, debit: row.debit, credit: row.credit, debitName: account.get(row.debit ?? "") ?? "", creditName: account.get(row.credit ?? "") ?? "", debitAbout: shown(row.debitAbout), creditAbout: shown(row.creditAbout),
      debitQuantity: quantityOf(row.debitQuantity), creditQuantity: quantityOf(row.creditQuantity), amount: moneyOf(row.amount), content: row.content,
    })),
  }
}

/** What «Создать» opens: the organizations, the clock, and the chart to choose from. */
export async function newOperation(orgId: string): Promise<{ date: string; legalEntities: { id: string; name: string }[]; accounts: OperationAccount[] }> {
  const [date, legalEntities, accounts] = await Promise.all([
    organizationNow(orgId),
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } }) as Promise<{ id: string; name: string }[]>, readAccounts(orgId),
  ])
  return { date, legalEntities, accounts }
}
async function readAccounts(orgId: string): Promise<OperationAccount[]> {
  const chart = await readChart(orgId)
  const groups = groupCodes(chart)
  return chart.map((account) => operationAccount(account, groups))
}

/** What stands on accounts at the end of a day, by the entries of the documents and the ones by hand: the debit less the credit. */
export async function readBalances(orgId: string, asked: { legalEntityId: string; day: string; codes: readonly string[]; /** An «Операция» being changed: what it had is not counted. */ without?: string }): Promise<Record<string, string>> {
  if (!asked.codes.length) return {}
  const rows = (await prisma.$queryRaw`
    SELECT s."code", SUM(s."amount")::text AS "amount" FROM (
      SELECT "debit" AS "code", "amount" FROM acc_ledger(${orgId}, '0001-01-01'::date, ${asked.day}::date) WHERE "legalEntityId" = ${asked.legalEntityId} AND "documentId" <> ${asked.without ?? ""}
      UNION ALL SELECT "credit", -"amount" FROM acc_ledger(${orgId}, '0001-01-01'::date, ${asked.day}::date) WHERE "legalEntityId" = ${asked.legalEntityId} AND "documentId" <> ${asked.without ?? ""}
    ) s WHERE s."code" IN (${Prisma.join([...asked.codes])}) GROUP BY s."code"`) as { code: string; amount: string }[]
  const sums = new Map(rows.map((row) => [row.code, moneyOf(row.amount)]))
  return Object.fromEntries(asked.codes.map((code) => [code, sums.get(code) ?? "0.00"]))
}

// «Сторнируемый документ» (rules D-4.4, D-4.5)

/** The kinds a storno takes back: everything that writes to the books. */
const REVERSIBLE: readonly BookKind[] = [...(Object.keys(STOCK_DIRECTION) as BookKind[]), ...MONEY_KINDS, OPERATION_KIND, ADJUSTMENT_KIND, "receipt_correction", PRODUCTION_KIND, EXPENSE_REPORT_KIND, LANDED_KIND]
const FOUND = 20
/** The posted documents to choose from, the newest first; by the number, the counterparty or «Содержание». */
export async function findReversible(orgId: string, asked: { legalEntityId?: string; search?: string; id?: string }): Promise<{ documents: (ReversedGlance & { content: string; reversals: { id: string; number: string; date: string }[] })[]; more: boolean }> {
  const words = foldForSearch((asked.search ?? "").trim())
  const rows = (await prisma.$queryRaw`
    SELECT ${glanceColumns}, d."content" FROM "erp_documents" d LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
     WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND d."kind" IN (${Prisma.join([...REVERSIBLE])}) AND (${asked.legalEntityId ?? ""} = '' OR d."legalEntityId" = ${asked.legalEntityId ?? ""})
       AND (${asked.id ?? ""} = '' OR d."id" = ${asked.id ?? ""})
     ORDER BY d."date" DESC, d."number" DESC LIMIT ${words ? 5000 : FOUND + 1}`) as (GlanceRow & { content: string })[]
  const fits = words ? rows.filter((row) => [row.number, row.counterpartyName, row.content].some((text) => foldForSearch(text).includes(words))) : rows
  const shown = fits.slice(0, FOUND)
  if (!shown.length) return { documents: [], more: false }
  const [glances, taken] = await Promise.all([
    glancesOf(orgId, shown),
    prisma.erpDocument.findMany({
      where: { organizationId: orgId, kind: OPERATION_KIND, state: "posted", basedOnId: { in: shown.map((row) => row.id) } }, select: { id: true, number: true, date: true, basedOnId: true }, orderBy: { date: "asc" },
    }) as Promise<{ id: string; number: string; date: Date; basedOnId: string }[]>,
  ])
  return {
    more: fits.length > FOUND,
    documents: shown.map(({ content, ...row }) => ({ ...glances.get(row.id)!, content, reversals: taken.filter((one) => one.basedOnId === row.id).map((one) => ({ id: one.id, number: one.number, date: wallClock(one.date) })) })),
  }
}

/** What the storno of a document will take back: what the document has in the books now. */
export async function previewReversal(orgId: string, documentId: string): Promise<{ document: Awaited<ReturnType<typeof findReversible>>["documents"][number]; movements: Movements; effect: Effect }> {
  const { documents: [document] } = await findReversible(orgId, { id: documentId })
  if (!document) throw new ErpRefusal("DOCUMENT_NOT_POSTED", 409)
  const [movements, effect] = await Promise.all([readMovements(orgId, documentId), readEffect(orgId, documentId)])
  return { document, movements, effect }
}

// «Записать»

interface Locked { id: string; kind: BookKind; operation: string | null; state: string; updatedAt: Date; legalEntityId: string; number: string; postingNo: number; date: Date; basedOnId: string | null }
/** The document and the one it takes back, locked in the order of their ids (step 1 of the order of posting). */
async function lockDocuments(tx: Tx, orgId: string, ids: readonly string[]): Promise<Map<string, Locked>> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const found = new Map<string, Locked>()
  for (const id of [...new Set(ids)].sort()) {
    const [row] = (await tx.$queryRaw`
      SELECT "id", "kind", "operation", "state", "updatedAt", "legalEntityId", "number", "postingNo", "date", "basedOnId" FROM "erp_documents"
       WHERE "organizationId" = ${orgId} AND "id" = ${id} FOR UPDATE`) as Locked[]
    if (row) found.set(id, row)
  }
  return found
}
const ownOf = (locked: Map<string, Locked>, id: string): Locked => {
  const own = locked.get(id)
  if (!own || own.kind !== OPERATION_KIND) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return own
}

/** «Сторнируемый документ»: posted, of the same organization, of a kind that writes to the books. */
function toReverse(reversed: Locked | undefined, legalEntityId: string): Locked {
  if (!reversed || !REVERSIBLE.includes(reversed.kind)) throw new ErpRefusal("REVERSED_NOT_FOUND", 404, { field: "reversedId" })
  if (reversed.state !== "posted") throw new ErpRefusal("REVERSED_NOT_POSTED", 409, { field: "reversedId" })
  if (reversed.legalEntityId !== legalEntityId) throw new ErpRefusal("REVERSED_OTHER_ORGANIZATION", 409, { field: "reversedId" })
  return reversed
}
/** What the written document says to the books: the entries of its lines, or the other document's lines with a minus. */
async function saidBy(tx: Tx, orgId: string, own: { id: string; legalEntityId: string; date: string; reversedId: string | null }, reversed: Locked | undefined): Promise<{ stock: StockLine[]; money: MoneyLines }> {
  if (!own.reversedId) {
    const rows = await lineRows(tx, orgId, own.id)
    const entries = rows.map((row): MoneyLines["entries"][number] => ({
      legalEntityId: own.legalEntityId, date: own.date, rowNo: String(row.lineNo), manual: "true", debit: row.debit ?? "", credit: row.credit ?? "", debitAbout: aboutKey(row.debitAbout), creditAbout: aboutKey(row.creditAbout),
      content: row.content, debitQuantity: quantityOf(row.debitQuantity), creditQuantity: quantityOf(row.creditQuantity), amount: moneyOf(row.amount),
    }))
    return { stock: [], money: { ...NO_MONEY, entries } }
  }
  const { id } = toReverse(reversed, own.legalEntityId)
  const stock = await linesInForce(tx, orgId, id)
  const money = await moneyInForce(tx, orgId, id)
  if (!stock.length && !hasMoney(money)) throw new ErpRefusal("NOTHING_TO_REVERSE", 409, { field: "reversedId" })
  return { stock: reversedStock(stock, own.date), money: reversedMoney(money, own.date) }
}

async function bring(tx: Tx, orgId: string, userId: string, own: { id: string; legalEntityId: string; date: string; reversedId: string | null; postingNo: number }, reversed: Locked | undefined, now: string, updatedAt = new Date()): Promise<number> {
  const { stock, money } = await saidBy(tx, orgId, own, reversed)
  const postingNo = await bringBookTo(tx, orgId, userId, { id: own.id, postingNo: own.postingNo, date: own.date, kind: own.reversedId ? "document_storno" : "manual" }, stock, now, money)
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: own.id }, data: { state: "posted", postingNo, updatedAt } })
  return postingNo
}

/** A month of wages is written and taken back by «Кадры» alone (rule D-11.6): by hand its entry is only read. */
async function notOfWages(orgId: string, id: string | undefined, by: "hand" | "wages"): Promise<void> {
  if (id && by === "hand" && (await wagesMonth(orgId, id))) throw new ErpRefusal("WAGES_OWNED", 409)
}

/** The lines of an «Операция» as they will stand, or the first one that cannot. */
async function checkedLines(orgId: string, input: OperationInput, by: "hand" | "wages"): Promise<CheckedLine[]> {
  if (!input.lines.length) throw new ErpRefusal("REQUIRED", 400, { field: "lines" })
  // The wages of whoever sells stand on 711.02, which has the wear of assets under it: the program writes there, a person does not (rule D-11.2).
  const accounts = new Map((await readAccounts(orgId)).map((account) => [account.code, by === "wages" ? { ...account, group: false } : account]))
  const lines = input.lines.map((line, index) => {
    const checked = checkLine(line, accounts)
    if ("problem" in checked) throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, ...checked })
    return checked
  })
  return checkAbouts(orgId, lines)
}

/** «Записать»: the document takes its number at the first writing and stands in the books at once (rules D-4.2, D-4.5). */
export async function writeOperation(orgId: string, userId: string, input: OperationInput & { updatedAt?: string }, id?: string, by: "hand" | "wages" = "hand"): Promise<OperationCard> {
  await notOfWages(orgId, id, by)
  const before = await pressedBefore(orgId, input.key)
  if (before) return readOperation(orgId, before.documentId)
  const entity = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: input.legalEntityId }, select: { id: true } })
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  const stood = id ? await readOperation(orgId, id) : null
  const reversedId = input.reversedId ?? null
  if (stood && (stood.type === "reversal") !== (reversedId !== null)) throw new ErpRefusal(stood.type === "reversal" ? "REQUIRED" : "INVALID", 400, { field: "reversedId" })
  if (stood?.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const lines = reversedId ? [] : await checkedLines(orgId, input, by)
  const now = await organizationNow(orgId)
  const date = input.date ?? now
  const fields = { date: asWallClock(date), content: input.content, comment: input.comment, basedOnId: reversedId }
  const data = (documentId: string) => lines.map((line, index) => ({ organizationId: orgId, documentId, lineNo: index + 1, ...line }))

  const effects: InvoiceEffect[] = []
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      const locked = await lockDocuments(tx, orgId, [...(id ? [id] : []), ...(reversedId ? [reversedId] : [])])
      if (reversedId) toReverse(locked.get(reversedId), input.legalEntityId)
      let documentId: string
      let postingNo = 0
      if (!id) {
        const year = Number(date.slice(0, 4))
        const row: { id: string } = await tx.erpDocument.create({
          data: {
            organizationId: orgId, kind: OPERATION_KIND, operation: reversedId ? "reversal" : "manual", legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, OPERATION_KIND, year),
            numberYear: year, priceMode: "on_top", authorId: userId, ...fields,
          },
          select: { id: true },
        })
        documentId = row.id
      } else {
        const own = ownOf(locked, id)
        if (input.updatedAt && own.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        const year = Number(date.slice(0, 4))
        const renumber = own.legalEntityId === input.legalEntityId ? {} : { legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, OPERATION_KIND, year), numberYear: year }
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, ...fields } })
        await tx.erpOperationLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        documentId = id
        postingNo = own.postingNo
      }
      if (lines.length) await tx.erpOperationLine.createMany({ data: data(documentId) })
      const last = await bring(tx, orgId, userId, { id: documentId, legalEntityId: input.legalEntityId, date, reversedId, postingNo }, reversedId ? locked.get(reversedId) : undefined, now)
      // Taken back, a payment is no longer the CRM invoice's; the one a storno named before is again (card 036).
      for (const one of new Set([reversedId, stood?.reversed?.id].filter((id): id is string => Boolean(id)))) effects.push(...(await syncInvoicePayment(tx, orgId, userId, one)))
      await keepReceipt(tx, orgId, input.key, documentId, "post", last)
      return documentId
    })
  } catch (error) {
    if (isPrisma(error, "P2002") && input.key) {
      const first = await pressedBefore(orgId, input.key)
      if (first) return readOperation(orgId, first.documentId)
    }
    throw error
  }
  afterInvoiceEffects(orgId, userId, effects)
  const card = await readOperation(orgId, written)
  const facts = (one: OperationCard) => ({ date: one.date, content: one.content, amount: one.amount, lines: one.lines.length, ...(one.reversed ? { reversed: one.reversed.number } : {}) })
  await logAudit(orgId, id ? "update" : "create", "erp_document_operation", written, card.number, { ...(stood ? { oldValue: facts(stood) } : {}), newValue: facts(card), userId })
  return card
}

/** «Пометить на удаление» takes the document out of the books, «Снять пометку» puts it back as it is written (rule D-1.5). */
export async function markOperation(orgId: string, userId: string, id: string, marked: boolean, by: "hand" | "wages" = "hand"): Promise<OperationCard> {
  await notOfWages(orgId, id, by)
  const { reversed } = await readOperation(orgId, id)
  const now = await organizationNow(orgId)
  let effects: InvoiceEffect[] = []
  await inTransaction(async (tx: Tx) => {
    const locked = await lockDocuments(tx, orgId, [id, ...(reversed ? [reversed.id] : [])])
    const own = ownOf(locked, id)
    if ((own.state === "marked") === marked) return
    const date = wallClock(own.date)
    if (!marked) {
      await bring(tx, orgId, userId, { ...own, date, reversedId: own.basedOnId }, own.basedOnId ? locked.get(own.basedOnId) : undefined, now)
      if (reversed) effects = await syncInvoicePayment(tx, orgId, userId, reversed.id)
      return
    }
    const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: own.postingNo, date }, [], now)
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "marked", postingNo, updatedAt: new Date() } })
    if (reversed) effects = await syncInvoicePayment(tx, orgId, userId, reversed.id)
  })
  afterInvoiceEffects(orgId, userId, effects)
  const card = await readOperation(orgId, id)
  await logAudit(orgId, "update", "erp_document_operation", id, card.number, { newValue: { state: card.state }, userId })
  return card
}

/** The storno of a document whose lines in the books have changed — the cost was counted anew — takes back what it has now. */
export async function repeatReversal(orgId: string, userId: string, id: string): Promise<void> {
  const row: { basedOnId: string | null } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id, kind: OPERATION_KIND, operation: "reversal", state: "posted" }, select: { basedOnId: true } })
  if (!row?.basedOnId) return
  const reversedId = row.basedOnId
  const now = await organizationNow(orgId)
  await inTransaction(async (tx: Tx) => {
    const locked = await lockDocuments(tx, orgId, [id, reversedId])
    const own = ownOf(locked, id)
    if (own.state !== "posted" || own.basedOnId !== reversedId) return
    await bring(tx, orgId, userId, { ...own, date: wallClock(own.date), reversedId }, locked.get(reversedId), now, own.updatedAt)
  })
}
/** The stornos of a document, taken again (`repeatReversal`). */
export async function repeatReversalsOf(orgId: string, userId: string, documentId: string): Promise<void> {
  const rows: { id: string }[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: OPERATION_KIND, basedOnId: documentId, state: "posted" }, select: { id: true }, orderBy: { date: "asc" } })
  for (const { id } of rows) await repeatReversal(orgId, userId, id)
}
