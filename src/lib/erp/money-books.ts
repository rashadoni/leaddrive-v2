/**
 * The books of money of a posting (ERP cards 024–026; rules R-01, P-01, P-02, C-01, C-01a, C-03, D-1.2, B-501a): the facts
 * — what happened, with an account only where the document or the policy names it —, the debt by counterparty, contract and settlement document, the VAT of the supplier's invoice, and
 * the value of the goods by batch. They are written and taken back together with the quantities (posting-store.ts), only
 * ever added to; the database holds that they agree (migrations 20270323090000, 20270325090000, 20270326090000).
 */
import { Prisma } from "@prisma/client"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

export type FactKind = "purchase.goods" | "purchase.vat" | "sale.revenue" | "sale.vat" | "sale.cost" | "transfer.goods" | "surplus.goods" | "opening.goods" | "writeoff.cost" | "requisition.cost"
/**
 * `layerId`, `quantity` — of a cost: the batch it left and how much of it (rule B-508). `account` — the one the document
 * itself or the policy of its month names, with its article; "" — the rules of accounts say it, or nobody has yet.
 */
export interface FactLine { legalEntityId: string; kind: FactKind; date: string; itemId: string; layerId: string; account: string; costItemId: string; vatRate: string; quantity: string; amount: string }
export const factOf = (fact: Pick<FactLine, "legalEntityId" | "kind" | "date" | "itemId" | "amount"> & Partial<FactLine>): FactLine => ({ layerId: "", account: "", costItemId: "", vatRate: "", quantity: "0", ...fact })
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
/** What came to a batch or left it: the batch is the document that brought the goods, "" — there was none to take from. */
export interface ValueLine { legalEntityId: string; itemId: string; layerId: string; date: string; direction: "in" | "out"; quantity: string; amount: string }
export interface MoneyLines { facts: FactLine[]; settlements: SettlementLine[]; vat: VatLine[]; value: ValueLine[] }
export const NO_MONEY: MoneyLines = { facts: [], settlements: [], vat: [], value: [] }
/** One posting's money from two hands: what the document says and what its goods cost. */
export const withCost = (money: MoneyLines, cost: Pick<MoneyLines, "facts" | "value">): MoneyLines => ({ ...money, facts: [...money.facts, ...cost.facts], value: [...money.value, ...cost.value] })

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
    const fact = (kind: FactKind, units: bigint): FactLine[] => (units === 0n ? [] : [factOf({ legalEntityId, kind, date, itemId: line.itemId, amount: fromUnits(units, SCALE.money) })])
    return [...fact("purchase.goods", net), ...fact("purchase.vat", tax)]
  })
  // A receipt written without prices has goods and no debt yet: the accountant puts the prices, and the books follow.
  if (goods + vat === 0n) return NO_MONEY
  return {
    ...NO_MONEY, facts,
    settlements: [{ legalEntityId, side: "supplier", counterpartyId, contractId: head.contractId, settlementDocumentId: head.id, debtKind: "debt", date, amount: fromUnits(goods + vat, SCALE.money) }],
    vat: [{ legalEntityId, side: "purchase", counterpartyId, settlementDocumentId: head.id, event: "charged", date, amount: fromUnits(goods, SCALE.money), vat: fromUnits(vat, SCALE.money) }],
  }
}

/** «Выделение НДС из дохода» of the policy of the sale's month (rules A-22, A-22b), `account` — where the VAT waits for the payment. */
export interface SaleVatMode { split: boolean; account: string }
/** «Əlavə dəyər vergisi»: where the VAT of a sale goes the same day when it is not split off (rule C-01a). */
export const BUDGET_VAT = "521.02"
/** The other side of an opening stock (rule A-86). */
export const OPENING_ACCOUNT = "000"

/**
 * What a posted «Реализация» says besides the cost: the revenue by item and rate, its VAT, the customer's debt, «начислено».
 * Split off, the revenue stands without VAT and the VAT waits on its account (rule C-01); not split, the revenue stands
 * with VAT, the VAT once more on 521.02, and it is recognized the day of the sale (rule C-01a) — as the program does.
 */
export function saleMoney(
  head: { id: string; legalEntityId: string; counterpartyId: string; contractId: string; date: string },
  lines: readonly { itemId: string; quantity: string; vatRate: string; /** With VAT. */ total: string; /** To the kopeck. */ vatEntry: string }[],
  mode: SaleVatMode,
): MoneyLines {
  const { legalEntityId, counterpartyId, date } = head
  let net = 0n
  let vat = 0n
  const facts = lines.flatMap((line): FactLine[] => {
    const total = toUnits(line.total, SCALE.money)
    const tax = toUnits(line.vatEntry, SCALE.money)
    net += total - tax
    vat += tax
    const of = { legalEntityId, date, itemId: line.itemId, vatRate: line.vatRate }
    return [
      ...(total === 0n ? [] : [factOf({ ...of, kind: "sale.revenue", quantity: line.quantity, amount: fromUnits(mode.split ? total - tax : total, SCALE.money) })]),
      ...(tax === 0n ? [] : [factOf({ ...of, kind: "sale.vat", account: mode.split ? mode.account : BUDGET_VAT, amount: fromUnits(tax, SCALE.money) })]),
    ]
  })
  if (net + vat === 0n) return NO_MONEY
  const event = (name: VatLine["event"]): VatLine => ({ legalEntityId, side: "sale", counterpartyId, settlementDocumentId: head.id, event: name, date, amount: fromUnits(net, SCALE.money), vat: fromUnits(vat, SCALE.money) })
  return {
    ...NO_MONEY, facts,
    settlements: [{ legalEntityId, side: "customer", counterpartyId, contractId: head.contractId, settlementDocumentId: head.id, debtKind: "debt", date, amount: fromUnits(net + vat, SCALE.money) }],
    vat: [event("charged"), ...(mode.split ? [] : [event("recognized")])],
  }
}

// One shape for the four: which columns name a line, which ones are its sums.

interface Sum<L> { name: keyof L & string; scale: number }
interface Book<L> { table: string; keys: readonly (keyof L & string)[]; sums: readonly Sum<L>[] }
const AMOUNT = { name: "amount", scale: SCALE.money } as const
const QUANTITY = { name: "quantity", scale: SCALE.quantity } as const
const FACTS: Book<FactLine> = { table: "erp_facts", keys: ["legalEntityId", "kind", "date", "itemId", "layerId", "account", "costItemId", "vatRate"], sums: [AMOUNT, QUANTITY] }
const SETTLEMENTS: Book<SettlementLine> = { table: "erp_settlements", keys: ["legalEntityId", "side", "counterpartyId", "contractId", "settlementDocumentId", "debtKind", "date"], sums: [AMOUNT] }
const VAT: Book<VatLine> = { table: "erp_vat_events", keys: ["legalEntityId", "side", "counterpartyId", "settlementDocumentId", "event", "date"], sums: [AMOUNT, { name: "vat", scale: SCALE.money }] }
const VALUE: Book<ValueLine> = { table: "wh_value_entries", keys: ["legalEntityId", "itemId", "layerId", "date", "direction"], sums: [AMOUNT, QUANTITY] }
const ROWS_A_STATEMENT = 1000

const keyOf = <L>(book: Book<L>, line: L) => book.keys.map((key) => String(line[key])).join("|")

/** The lines summed by what names them, in the order of the names; a line of nothing drops out. */
function summed<L>(book: Book<L>, lines: readonly L[]): L[] {
  const sums = new Map<string, { line: L; units: bigint[] }>()
  for (const line of lines) {
    const key = keyOf(book, line)
    const before = sums.get(key)
    sums.set(key, { line, units: book.sums.map((sum, index) => (before?.units[index] ?? 0n) + toUnits(String(line[sum.name]), sum.scale)) })
  }
  return [...sums.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .filter(([, { units }]) => units.some((one) => one !== 0n))
    .map(([, { line, units }]) => ({ ...line, ...Object.fromEntries(book.sums.map((sum, index) => [sum.name, fromUnits(units[index], sum.scale)])) }))
}
export const summedMoney = (money: MoneyLines): MoneyLines => ({
  facts: summed(FACTS, money.facts), settlements: summed(SETTLEMENTS, money.settlements), vat: summed(VAT, money.vat), value: summed(VALUE, money.value),
})

const sameBook = <L>(book: Book<L>, a: readonly L[], b: readonly L[]) =>
  a.length === b.length && a.every((line, index) => keyOf(book, line) === keyOf(book, b[index]) && book.sums.every((sum) => line[sum.name] === b[index][sum.name]))
/** Both sides summed. */
export const sameMoney = (a: MoneyLines, b: MoneyLines) => sameBook(FACTS, a.facts, b.facts) && sameBook(SETTLEMENTS, a.settlements, b.settlements) && sameBook(VAT, a.vat, b.vat) && sameBook(VALUE, a.value, b.value)
export const hasMoney = (money: MoneyLines) => money.facts.length + money.settlements.length + money.vat.length + money.value.length > 0

const negated = <L>(book: Book<L>, lines: readonly L[]): L[] => lines.map((line) => ({ ...line, ...Object.fromEntries(book.sums.map((sum) => [sum.name, fromUnits(-toUnits(String(line[sum.name]), sum.scale), sum.scale)])) }))
export const negateMoney = (money: MoneyLines): MoneyLines => ({
  facts: negated(FACTS, money.facts), settlements: negated(SETTLEMENTS, money.settlements), vat: negated(VAT, money.vat), value: negated(VALUE, money.value),
})

const column = (name: string) => Prisma.raw(`"${name}"`)

async function readBook<L>(tx: Tx, orgId: string, documentId: string, book: Book<L>): Promise<L[]> {
  const names = Prisma.join(book.keys.filter((key) => key !== "date").map(column))
  const sums = Prisma.join(book.sums.map((sum) => Prisma.sql`COALESCE(SUM(${column(sum.name)}), 0)::text AS ${column(sum.name)}`))
  const rows = (await tx.$queryRaw`
    SELECT ${names}, to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", ${sums}
      FROM ${Prisma.raw(`"${book.table}"`)} WHERE "organizationId" = ${orgId} AND "documentId" = ${documentId}
     GROUP BY ${names}, "date"`) as L[]
  return summed(book, rows)
}
/** What a document has in force in the books of money: its lines summed, a corrected one with its storno. */
export async function moneyInForce(tx: Tx, orgId: string, documentId: string): Promise<MoneyLines> {
  return { facts: await readBook(tx, orgId, documentId, FACTS), settlements: await readBook(tx, orgId, documentId, SETTLEMENTS), vat: await readBook(tx, orgId, documentId, VAT), value: await readBook(tx, orgId, documentId, VALUE) }
}

async function writeBook<L>(tx: Tx, orgId: string, postingId: string, documentId: string, book: Book<L>, lines: readonly L[]) {
  const value = (line: L, key: keyof L & string) => (key === "date" ? Prisma.sql`${line[key] as string}::timestamp` : Prisma.sql`${line[key] as string}`)
  const rows = lines.map((line, index) => Prisma.sql`(${orgId}, ${postingId}, ${index + 1}, ${documentId}, ${Prisma.join(book.keys.map((key) => value(line, key)))}, ${Prisma.join(book.sums.map((sum) => Prisma.sql`${line[sum.name] as string}::numeric`))})`)
  for (let from = 0; from < rows.length; from += ROWS_A_STATEMENT) {
    await tx.$executeRaw`
      INSERT INTO ${Prisma.raw(`"${book.table}"`)} ("organizationId", "postingId", "lineNo", "documentId", ${Prisma.join([...book.keys, ...book.sums.map((sum) => sum.name)].map(column))})
      VALUES ${Prisma.join(rows.slice(from, from + ROWS_A_STATEMENT))}`
  }
}
export async function writeMoney(tx: Tx, orgId: string, postingId: string, documentId: string, money: MoneyLines) {
  await writeBook(tx, orgId, postingId, documentId, FACTS, money.facts)
  await writeBook(tx, orgId, postingId, documentId, SETTLEMENTS, money.settlements)
  await writeBook(tx, orgId, postingId, documentId, VAT, money.vat)
  await writeBook(tx, orgId, postingId, documentId, VALUE, money.value)
}

/** The four numbers of an invoice, a supplier's or our own (rules P-02, C-03): «начислено» and «оплачено», each without VAT and its VAT. */
export interface InvoiceVat { charged: string; chargedVat: string; paid: string; paidVat: string }
export async function vatOfInvoices(tx: Tx, orgId: string, documentIds: readonly string[], side: VatLine["side"] = "purchase"): Promise<Map<string, InvoiceVat>> {
  if (!documentIds.length) return new Map()
  const rows = (await tx.$queryRaw`
    SELECT "settlementDocumentId" AS "id",
           COALESCE(SUM("amount") FILTER (WHERE "event" = 'charged'), 0)::text AS "charged", COALESCE(SUM("vat") FILTER (WHERE "event" = 'charged'), 0)::text AS "chargedVat",
           COALESCE(SUM("amount") FILTER (WHERE "event" = 'paid'), 0)::text AS "paid", COALESCE(SUM("vat") FILTER (WHERE "event" = 'paid'), 0)::text AS "paidVat"
      FROM "erp_vat_events" WHERE "organizationId" = ${orgId} AND "side" = ${side} AND "settlementDocumentId" IN (${Prisma.join([...documentIds])})
     GROUP BY 1`) as ({ id: string } & InvoiceVat)[]
  const money = (text: string) => fromUnits(toUnits(text, SCALE.money), SCALE.money)
  return new Map(rows.map(({ id, charged, chargedVat, paid, paidVat }) => [id, { charged: money(charged), chargedVat: money(chargedVat), paid: money(paid), paidVat: money(paidVat) }]))
}
