/**
 * What the books hold in foreign currency, and what a new rate makes of it (ERP card 047j; rules D-13.3–D-13.8). Money and a debt stand twice — in currency and in
 * manats. Before a document touches one of them, and at the end of a month, its manats are brought to the rate of that day: dearer money and a cheaper debt are
 * an income, the other way an expense. The currency itself does not change.
 */
import { Prisma } from "@prisma/client"
import {
  added, BUYING_ACCOUNT, EXCHANGE_GAIN_ACCOUNT, EXCHANGE_LOSS_ACCOUNT, inManats, isZero, less, RATE_GAIN_ACCOUNT, RATE_LOSS_ACCOUNT, rateDifference, SELLING_ACCOUNT,
} from "@/lib/erp/currency"
import { keptRate } from "@/lib/erp/currency-rates-store"
import { factOf, NO_MONEY, type FactKind, type MoneyLines, type SettlementLine } from "@/lib/erp/money-books"
import { closingMoment } from "@/lib/erp/month-close"
import { bringBookTo } from "@/lib/erp/posting-store"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

/** The moment of a document among the others: of two on one second the smaller id is the first; `last` — the operation of a month, after them all. */
export interface Moment { id: string; date: string; last?: boolean }
const before = (at: Moment) => Prisma.sql`l."documentId" <> ${at.id} AND (l."date" < ${at.date}::timestamp OR l."date" = ${at.date}::timestamp AND ${at.last ? Prisma.sql`true` : Prisma.sql`l."documentId" < ${at.id}`})`

export interface HeldMoney { bankAccountId: string; currency: string; amount: string; currencyAmount: string }
export async function heldMoney(tx: Tx, orgId: string, legalEntityId: string, at: Moment, bankAccountId?: string): Promise<HeldMoney[]> {
  return tx.$queryRaw`
    SELECT l."bankAccountId", l."currency", SUM(CASE l."direction" WHEN 'in' THEN l."amount" ELSE -l."amount" END)::text AS "amount", SUM(CASE l."direction" WHEN 'in' THEN l."currencyAmount" ELSE -l."currencyAmount" END)::text AS "currencyAmount"
      FROM "erp_cash_entries" l WHERE l."organizationId" = ${orgId} AND l."legalEntityId" = ${legalEntityId} AND l."currency" <> '' AND ${before(at)} ${bankAccountId ? Prisma.sql`AND l."bankAccountId" = ${bankAccountId}` : Prisma.empty}
     GROUP BY 1, 2 HAVING SUM(CASE l."direction" WHEN 'in' THEN l."amount" ELSE -l."amount" END) <> 0 OR SUM(CASE l."direction" WHEN 'in' THEN l."currencyAmount" ELSE -l."currencyAmount" END) <> 0 ORDER BY 1, 2`
}
export interface HeldDebt { counterpartyId: string; contractId: string; documentId: string; debtKind: "debt" | "advance"; currency: string; amount: string; currencyAmount: string; /** With the number behind the time: the earliest is the first. */ date: string }
export async function heldDebts(tx: Tx, orgId: string, legalEntityId: string, at: Moment, of: { counterpartyId?: string; contractId?: string } = {}): Promise<HeldDebt[]> {
  return tx.$queryRaw`
    SELECT s.*, to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') || d."number" AS "date"
      FROM (SELECT l."counterpartyId", l."contractId", l."settlementDocumentId" AS "documentId", l."debtKind", l."currency", SUM(l."amount")::text AS "amount", SUM(l."currencyAmount")::text AS "currencyAmount"
              FROM "erp_settlements" l WHERE l."organizationId" = ${orgId} AND l."legalEntityId" = ${legalEntityId} AND l."side" = 'supplier' AND l."currency" <> '' AND ${before(at)}
               ${of.counterpartyId ? Prisma.sql`AND l."counterpartyId" = ${of.counterpartyId}` : Prisma.empty} ${of.contractId ? Prisma.sql`AND l."contractId" = ${of.contractId}` : Prisma.empty}
             GROUP BY 1, 2, 3, 4, 5 HAVING SUM(l."amount") <> 0 OR SUM(l."currencyAmount") <> 0) s
      JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = s."documentId" ORDER BY 8, 3`
}

// The difference of rates

type Lines = Pick<MoneyLines, "facts" | "settlements" | "cash">
const NOTHING: Lines = { facts: [], settlements: [], cash: [] }
export const together = (all: readonly Partial<Lines>[]): Lines => ({ facts: all.flatMap((one) => one.facts ?? []), settlements: all.flatMap((one) => one.settlements ?? []), cash: all.flatMap((one) => one.cash ?? []) })
const above = (sum: string) => !sum.startsWith("-") && !isZero(sum)
const bare = (sum: string) => sum.replace("-", "")
interface Place { legalEntityId: string; date: string }

/** Our money brought to a sum in manats: dearer — an income, cheaper — an expense. */
export function moneyDifference(place: Place, held: Pick<HeldMoney, "bankAccountId" | "currency">, difference: string): Lines {
  if (isZero(difference)) return NOTHING
  const up = above(difference), amount = bare(difference), { bankAccountId, currency } = held
  return {
    facts: [factOf({ ...place, kind: up ? "rate.moneyUp" : "rate.moneyDown", itemId: "", amount, placeId: bankAccountId, account: up ? RATE_GAIN_ACCOUNT : RATE_LOSS_ACCOUNT, currency })],
    settlements: [], cash: [{ ...place, bankAccountId, direction: up ? "in" : "out", amount, currency }],
  }
}
/** A debt of ours, or an advance we gave: a dearer debt is an expense, a dearer advance an income. */
export function debtDifference(place: Place, held: Pick<HeldDebt, "counterpartyId" | "contractId" | "documentId" | "debtKind" | "currency">, difference: string): Lines {
  if (isZero(difference)) return NOTHING
  const up = above(difference), amount = bare(difference), { counterpartyId, contractId, documentId, debtKind, currency } = held
  const kind: FactKind = debtKind === "debt" ? (up ? "rate.debtUp" : "rate.debtDown") : up ? "rate.advanceUp" : "rate.advanceDown"
  return {
    facts: [factOf({ ...place, kind, itemId: "", amount, placeAccount: up === (debtKind === "advance") ? RATE_GAIN_ACCOUNT : RATE_LOSS_ACCOUNT, contractId, settlementDocumentId: documentId, currency })],
    settlements: [{ ...place, side: "supplier", counterpartyId, contractId, settlementDocumentId: documentId, debtKind, amount: difference, currency }], cash: [],
  }
}

// What a document does

/** Money that leaves a currency account or comes to it: the account is brought to the rate first, and emptied in currency it is empty in manats too. */
export function moneyMoved(place: Place, held: HeldMoney | undefined, of: { bankAccountId: string; currency: string; direction: "in" | "out"; currencyAmount: string; amount: string }, rate: string): Lines {
  const stood = held ?? { ...of, amount: "0.00", currencyAmount: "0.00" }
  const left = of.direction === "in" ? added([stood.currencyAmount, of.currencyAmount]) : less(stood.currencyAmount, of.currencyAmount)
  const ready = isZero(left) ? (of.direction === "in" ? `-${of.amount}` : of.amount) : inManats(stood.currencyAmount, rate)
  return together([held ? moneyDifference(place, stood, less(ready, stood.amount)) : {}, { cash: [{ ...place, bankAccountId: of.bankAccountId, direction: of.direction, amount: of.amount, currency: of.currency, currencyAmount: of.currencyAmount }] }])
}

export interface PaidPart { contractId: string; documentId: string | null; debtKind: "debt" | "advance"; /** In currency, as `repayByLine` gives it: a debt falls below zero. */ amount: string }
/** «Оплата поставщику» in currency (rule D-13.5): every invoice it touches is brought to the rate of the day, and is paid by it. `sum` — what left in manats. */
export function supplierPaid(place: Place, id: string, party: { counterpartyId: string; bankAccountId: string; currency: string; cashFlowItemId: string }, parts: readonly PaidPart[], held: { debts: readonly HeldDebt[]; money: HeldMoney | undefined }, rate: string): Lines & { sum: string } {
  const { counterpartyId, bankAccountId, currency } = party
  const paid = parts.map((part) => ({ ...part, documentId: part.documentId ?? id, currencyAmount: bare(part.amount), amount: inManats(bare(part.amount), rate) }))
  const touched = [...new Set(paid.filter((one) => one.debtKind === "debt" && one.documentId !== id).map((one) => one.documentId))]
  const sum = added(paid.map((one) => one.amount))
  const lines = together([
    ...touched.map((documentId) => { const debt = held.debts.find((one) => one.debtKind === "debt" && one.documentId === documentId); return debt ? debtDifference(place, debt, rateDifference(debt, rate)) : {} }),
    ...paid.map((one): Partial<Lines> => ({
      facts: [factOf({ ...place, kind: one.debtKind === "debt" ? "payment.supplier" : "payment.supplierAdvance", itemId: "", amount: one.amount, placeId: bankAccountId, contractId: one.contractId, vatRate: "none", settlementDocumentId: one.documentId, cashFlowItemId: party.cashFlowItemId, currency, currencyAmount: one.currencyAmount })],
      settlements: [settled(place, counterpartyId, one, currency, one.debtKind === "debt" ? "-" : "")],
    })),
    moneyMoved(place, held.money, { bankAccountId, currency, direction: "out", currencyAmount: added(paid.map((one) => one.currencyAmount)), amount: sum }, rate),
  ])
  return { ...lines, sum }
}
const settled = (place: Place, counterpartyId: string, one: { contractId: string; documentId: string; debtKind: "debt" | "advance"; amount: string; currencyAmount: string }, currency: string, sign: "-" | ""): SettlementLine =>
  ({ ...place, side: "supplier", counterpartyId, contractId: one.contractId, settlementDocumentId: one.documentId, debtKind: one.debtKind, amount: `${sign}${one.amount}`, currency, currencyAmount: `${sign}${one.currencyAmount}` })

/**
 * Currency bought or sold (rules D-13.6, D-13.7): it goes through the account of money on its way, stands at the rate of the Central Bank, and what the bank's own
 * rate gave or took is an income or an expense of the same document.
 */
export function exchanged(place: Place, of: { buys: boolean; manatAccountId: string; currencyAccountId: string; currency: string; currencyAmount: string; manats: string; cashFlowItemId: string }, held: HeldMoney | undefined, rate: string): Lines {
  const { buys, currency, currencyAmount, manats, cashFlowItemId } = of
  const worth = inManats(currencyAmount, rate), way = buys ? BUYING_ACCOUNT : SELLING_ACCOUNT
  const inside = { itemId: "", cashFlowItemId, account: way }
  const inCurrency = factOf({ ...place, ...inside, kind: buys ? "exchange.in" : "exchange.out", amount: worth, placeId: of.currencyAccountId, currency, currencyAmount })
  const inHome = factOf({ ...place, ...inside, kind: buys ? "exchange.out" : "exchange.in", amount: manats, placeId: of.manatAccountId })
  // Paid more than it is worth, or got less for it: a loss.
  const gained = buys ? less(worth, manats) : less(manats, worth)
  const apart = isZero(gained) ? [] : [above(gained)
    ? factOf({ ...place, itemId: "", kind: "exchange.gain", amount: gained, account: way, placeAccount: EXCHANGE_GAIN_ACCOUNT })
    : factOf({ ...place, itemId: "", kind: "exchange.loss", amount: bare(gained), account: EXCHANGE_LOSS_ACCOUNT, placeAccount: way })]
  return together([
    moneyMoved(place, held, { bankAccountId: of.currencyAccountId, currency, direction: buys ? "in" : "out", currencyAmount, amount: worth }, rate),
    { facts: [inHome, inCurrency, ...apart], cash: [{ ...place, bankAccountId: of.manatAccountId, direction: buys ? "out" : "in", amount: manats }] },
  ])
}

export interface CurrencyInvoiceLine { itemId: string; currencyAmount: string; /** In manats, to the kopeck. */ amount: string; cost?: { account: string; costItemId: string } }
/**
 * «Поступление» in currency (rule D-13.3): the goods in manats by the rate of its day, the debt in both. An advance it takes is brought to the same rate first. It
 * has no VAT: that is paid to the customs. `taken` — in currency.
 */
export function invoiceInCurrency(head: Place & { id: string; counterpartyId: string; contractId: string; currency: string; rate: string }, lines: readonly CurrencyInvoiceLine[], taken: readonly { documentId: string; amount: string }[], held: readonly HeldDebt[]): MoneyLines {
  const { id, legalEntityId, date, counterpartyId, contractId, currency, rate } = head, place = { legalEntityId, date }
  const total = added(lines.map((line) => line.amount))
  if (isZero(total)) return NO_MONEY
  const offset = taken.map((one) => ({ ...one, manats: inManats(one.amount, rate), stood: held.find((debt) => debt.debtKind === "advance" && debt.documentId === one.documentId) }))
  const said = together([
    { facts: lines.filter((line) => !isZero(line.amount)).map((line) => factOf({ ...place, kind: line.cost ? "purchase.service" : "purchase.goods", itemId: line.itemId, amount: line.amount, ...line.cost, currency, currencyAmount: line.currencyAmount })) },
    ...offset.map((one) => together([
      one.stood ? debtDifference(place, one.stood, rateDifference(one.stood, rate)) : {},
      {
        facts: [factOf({ ...place, kind: "advance.supplier", itemId: "", amount: one.manats, contractId, settlementDocumentId: one.documentId, currency, currencyAmount: one.amount })],
        settlements: [
          settled(place, counterpartyId, { contractId, documentId: one.documentId, debtKind: "advance", amount: one.manats, currencyAmount: one.amount }, currency, "-"),
          settled(place, counterpartyId, { contractId, documentId: id, debtKind: "debt", amount: one.manats, currencyAmount: one.amount }, currency, "-"),
        ],
      },
    ])),
    { settlements: [settled(place, counterpartyId, { contractId, documentId: id, debtKind: "debt", amount: total, currencyAmount: added(lines.map((line) => line.currencyAmount)) }, currency, "")] },
  ])
  return { ...NO_MONEY, ...said, vat: [{ ...place, side: "purchase", counterpartyId, settlementDocumentId: id, event: "charged", amount: total, vat: "0.00" }] }
}

// «Переоценка валюты», the operation of a month

/** Everything in currency brought to the rate of the last day of the month (rule D-13.8); gives the currencies that have no rate — nothing is written then. */
export async function bringRates(tx: Tx, orgId: string, userId: string, documentId: string, of: { legalEntityId: string; month: string }, now: string): Promise<string[]> {
  const place = { legalEntityId: of.legalEntityId, date: closingMoment(of.month) }, at: Moment = { id: documentId, date: place.date, last: true }
  const [money, debts] = [await heldMoney(tx, orgId, of.legalEntityId, at), await heldDebts(tx, orgId, of.legalEntityId, at)]
  const rates = new Map<string, string>(), missing: string[] = []
  for (const currency of [...new Set([...money, ...debts].map((one) => one.currency))].sort()) {
    const known = await keptRate(tx, orgId, currency, place.date.slice(0, 10))
    if (known) rates.set(currency, known.rate)
    else missing.push(currency)
  }
  if (missing.length) return missing
  await writeRates(tx, orgId, userId, documentId, place.date, now, {
    ...NO_MONEY, ...together([...money.map((one) => moneyDifference(place, one, rateDifference(one, rates.get(one.currency)!))), ...debts.map((one) => debtDifference(place, one, rateDifference(one, rates.get(one.currency)!)))]),
  })
  return []
}
export const takeBackRates = (tx: Tx, orgId: string, userId: string, documentId: string, of: { month: string }, now: string) => writeRates(tx, orgId, userId, documentId, closingMoment(of.month), now, NO_MONEY)
async function writeRates(tx: Tx, orgId: string, userId: string, id: string, date: string, now: string, wanted: MoneyLines) {
  const { postingNo }: { postingNo: number } = await tx.erpDocument.findFirstOrThrow({ where: { organizationId: orgId, id }, select: { postingNo: true } })
  const last = await bringBookTo(tx, orgId, userId, { id, postingNo, date }, [], now, wanted)
  if (last !== postingNo) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { postingNo: last } })
}
/** The currencies the books have something in: their rates are asked before a month is closed. */
export async function currenciesHeld(db: Tx, orgId: string, legalEntityId: string): Promise<string[]> {
  const rows = (await db.$queryRaw`
    SELECT DISTINCT "currency" FROM "erp_cash_entries" WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${legalEntityId} AND "currency" <> ''
    UNION SELECT DISTINCT "currency" FROM "erp_settlements" WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${legalEntityId} AND "currency" <> ''`) as { currency: string }[]
  return rows.map((row) => row.currency).sort()
}
