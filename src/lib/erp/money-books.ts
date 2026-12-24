/**
 * The books of money of a posting (ERP card 024; rules R-01, P-01, P-02, D-1.2): the facts — what happened, without
 * accounts —, the debt by counterparty, contract and settlement document, and the VAT of the supplier's invoice. They
 * are written and taken back together with the quantities (posting-store.ts), only ever added to; the database holds
 * that the three agree (migration 20270323090000_erp_contracts_debt_facts).
 */
import { Prisma } from "@prisma/client"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

export type FactKind = "purchase.goods" | "purchase.vat"
export interface FactLine { legalEntityId: string; kind: FactKind; date: string; itemId: string; amount: string }
export interface SettlementLine {
  legalEntityId: string; side: "supplier" | "customer"; counterpartyId: string; contractId: string
  /** The document the debt stands on: the invoice itself. */
  settlementDocumentId: string
  debtKind: "debt" | "advance"; date: string; amount: string
}
export interface VatLine {
  legalEntityId: string; side: "purchase" | "sale"; counterpartyId: string; settlementDocumentId: string
  event: "charged" | "paid" | "recognized"; date: string
  /** Without VAT. */
  amount: string; vat: string
}
export interface MoneyLines { facts: FactLine[]; settlements: SettlementLine[]; vat: VatLine[] }
export const NO_MONEY: MoneyLines = { facts: [], settlements: [], vat: [] }

/** What a posted «Поступление» says: each item's goods and VAT, the debt with VAT in one sum, «начислено» of the invoice. */
export function purchaseMoney(
  head: { id: string; legalEntityId: string; counterpartyId: string; contractId: string; date: string },
  lines: readonly { itemId: string; /** With VAT. */ total: string; /** To the kopeck. */ vatEntry: string }[],
): MoneyLines {
  const { legalEntityId, counterpartyId, date } = head
  let goods = 0n
  let vat = 0n
  const facts = lines.flatMap((line): FactLine[] => {
    const tax = toUnits(line.vatEntry, SCALE.money)
    const net = toUnits(line.total, SCALE.money) - tax
    goods += net
    vat += tax
    const fact = (kind: FactKind, units: bigint): FactLine[] => (units === 0n ? [] : [{ legalEntityId, kind, date, itemId: line.itemId, amount: fromUnits(units, SCALE.money) }])
    return [...fact("purchase.goods", net), ...fact("purchase.vat", tax)]
  })
  // A receipt written without prices has goods and no debt yet: the accountant puts the prices, and the books follow.
  if (goods + vat === 0n) return NO_MONEY
  return {
    facts,
    settlements: [{ legalEntityId, side: "supplier", counterpartyId, contractId: head.contractId, settlementDocumentId: head.id, debtKind: "debt", date, amount: fromUnits(goods + vat, SCALE.money) }],
    vat: [{ legalEntityId, side: "purchase", counterpartyId, settlementDocumentId: head.id, event: "charged", date, amount: fromUnits(goods, SCALE.money), vat: fromUnits(vat, SCALE.money) }],
  }
}

// One shape for the three: which columns name a line, which ones are its sums.

interface Book<L> { table: string; keys: readonly (keyof L & string)[]; sums: readonly (keyof L & string)[] }
const FACTS: Book<FactLine> = { table: "erp_facts", keys: ["legalEntityId", "kind", "date", "itemId"], sums: ["amount"] }
const SETTLEMENTS: Book<SettlementLine> = { table: "erp_settlements", keys: ["legalEntityId", "side", "counterpartyId", "contractId", "settlementDocumentId", "debtKind", "date"], sums: ["amount"] }
const VAT: Book<VatLine> = { table: "erp_vat_events", keys: ["legalEntityId", "side", "counterpartyId", "settlementDocumentId", "event", "date"], sums: ["amount", "vat"] }
const ROWS_A_STATEMENT = 1000

const keyOf = <L>(book: Book<L>, line: L) => book.keys.map((key) => String(line[key])).join("|")

/** The lines summed by what names them, in the order of the names; a line of nothing drops out. */
function summed<L>(book: Book<L>, lines: readonly L[]): L[] {
  const sums = new Map<string, { line: L; units: bigint[] }>()
  for (const line of lines) {
    const key = keyOf(book, line)
    const before = sums.get(key)
    sums.set(key, { line, units: book.sums.map((sum, index) => (before?.units[index] ?? 0n) + toUnits(String(line[sum]), SCALE.money)) })
  }
  return [...sums.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .filter(([, { units }]) => units.some((one) => one !== 0n))
    .map(([, { line, units }]) => ({ ...line, ...Object.fromEntries(book.sums.map((sum, index) => [sum, fromUnits(units[index], SCALE.money)])) }))
}
export const summedMoney = (money: MoneyLines): MoneyLines => ({ facts: summed(FACTS, money.facts), settlements: summed(SETTLEMENTS, money.settlements), vat: summed(VAT, money.vat) })

const sameBook = <L>(book: Book<L>, a: readonly L[], b: readonly L[]) =>
  a.length === b.length && a.every((line, index) => keyOf(book, line) === keyOf(book, b[index]) && book.sums.every((sum) => line[sum] === b[index][sum]))
/** Both sides summed. */
export const sameMoney = (a: MoneyLines, b: MoneyLines) => sameBook(FACTS, a.facts, b.facts) && sameBook(SETTLEMENTS, a.settlements, b.settlements) && sameBook(VAT, a.vat, b.vat)
export const hasMoney = (money: MoneyLines) => money.facts.length + money.settlements.length + money.vat.length > 0

const minus = (text: string) => fromUnits(-toUnits(text, SCALE.money), SCALE.money)
export const negateMoney = (money: MoneyLines): MoneyLines => ({
  facts: money.facts.map((line) => ({ ...line, amount: minus(line.amount) })),
  settlements: money.settlements.map((line) => ({ ...line, amount: minus(line.amount) })),
  vat: money.vat.map((line) => ({ ...line, amount: minus(line.amount), vat: minus(line.vat) })),
})

const column = (name: string) => Prisma.raw(`"${name}"`)

async function readBook<L>(tx: Tx, orgId: string, documentId: string, book: Book<L>): Promise<L[]> {
  const names = Prisma.join(book.keys.filter((key) => key !== "date").map(column))
  const sums = Prisma.join(book.sums.map((sum) => Prisma.sql`SUM(${column(sum)})::text AS ${column(sum)}`))
  const rows = (await tx.$queryRaw`
    SELECT ${names}, to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", ${sums}
      FROM ${Prisma.raw(`"${book.table}"`)} WHERE "organizationId" = ${orgId} AND "documentId" = ${documentId}
     GROUP BY ${names}, "date"`) as L[]
  return summed(book, rows)
}
/** What a document has in force in the books of money: its lines summed, a corrected one with its storno. */
export async function moneyInForce(tx: Tx, orgId: string, documentId: string): Promise<MoneyLines> {
  return { facts: await readBook(tx, orgId, documentId, FACTS), settlements: await readBook(tx, orgId, documentId, SETTLEMENTS), vat: await readBook(tx, orgId, documentId, VAT) }
}

async function writeBook<L>(tx: Tx, orgId: string, postingId: string, documentId: string, book: Book<L>, lines: readonly L[]) {
  const value = (line: L, key: keyof L & string) => (key === "date" ? Prisma.sql`${line[key] as string}::timestamp` : Prisma.sql`${line[key] as string}`)
  const rows = lines.map((line, index) => Prisma.sql`(${orgId}, ${postingId}, ${index + 1}, ${documentId}, ${Prisma.join(book.keys.map((key) => value(line, key)))}, ${Prisma.join(book.sums.map((sum) => Prisma.sql`${line[sum] as string}::numeric`))})`)
  for (let from = 0; from < rows.length; from += ROWS_A_STATEMENT) {
    await tx.$executeRaw`
      INSERT INTO ${Prisma.raw(`"${book.table}"`)} ("organizationId", "postingId", "lineNo", "documentId", ${Prisma.join([...book.keys, ...book.sums].map(column))})
      VALUES ${Prisma.join(rows.slice(from, from + ROWS_A_STATEMENT))}`
  }
}
export async function writeMoney(tx: Tx, orgId: string, postingId: string, documentId: string, money: MoneyLines) {
  await writeBook(tx, orgId, postingId, documentId, FACTS, money.facts)
  await writeBook(tx, orgId, postingId, documentId, SETTLEMENTS, money.settlements)
  await writeBook(tx, orgId, postingId, documentId, VAT, money.vat)
}

/** The four numbers of a supplier's invoice (rule P-02): «начислено» and «оплачено», each without VAT and its VAT. */
export interface InvoiceVat { charged: string; chargedVat: string; paid: string; paidVat: string }
export async function vatOfInvoices(tx: Tx, orgId: string, documentIds: readonly string[]): Promise<Map<string, InvoiceVat>> {
  if (!documentIds.length) return new Map()
  const rows = (await tx.$queryRaw`
    SELECT "settlementDocumentId" AS "id",
           COALESCE(SUM("amount") FILTER (WHERE "event" = 'charged'), 0)::text AS "charged", COALESCE(SUM("vat") FILTER (WHERE "event" = 'charged'), 0)::text AS "chargedVat",
           COALESCE(SUM("amount") FILTER (WHERE "event" = 'paid'), 0)::text AS "paid", COALESCE(SUM("vat") FILTER (WHERE "event" = 'paid'), 0)::text AS "paidVat"
      FROM "erp_vat_events" WHERE "organizationId" = ${orgId} AND "side" = 'purchase' AND "settlementDocumentId" IN (${Prisma.join([...documentIds])})
     GROUP BY 1`) as ({ id: string } & InvoiceVat)[]
  const money = (text: string) => fromUnits(toUnits(text, SCALE.money), SCALE.money)
  return new Map(rows.map(({ id, charged, chargedVat, paid, paidVat }) => [id, { charged: money(charged), chargedVat: money(chargedVat), paid: money(paid), paidVat: money(paidVat) }]))
}
