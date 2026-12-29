/**
 * «Движения документа» (ERP cards 026, 027; rules D-2.1–D-2.4, C-02, C-02a, C-03, A-86, D-4.2, D-4.4): what a posted document wrote — its
 * entries with their analytics, the debt, the VAT by settlement document, «НДС Продажи». Read from the books alone, as
 * they are in force: a corrected document shows one version, a technical pair is seen nowhere. An «Операция» shows the
 * entries written by hand; the storno of a document — the entries of that document with a minus.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { PROGRAM_ITEM_ACCOUNTS, SUPPLIED_RULES } from "@/lib/erp/account-rules"
import { readContracts } from "@/lib/erp/contracts-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { wallClock } from "@/lib/erp/document-writes"
import { ADJUSTMENT_KIND, isReturnKind, MONTH_OPERATION_KIND, OPENING_BALANCE_KIND, SETTLEMENT_KIND, isWarehouseKind, RECONCILIATION_KIND, STOCK_DIRECTION, VAT_OFFSET_KIND, VAT_WRITEOFF_KIND, type BookKind, type ReturnKind } from "@/lib/erp/documents"
import { readEntries, type BookSide, type EntryKind } from "@/lib/erp/entries-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { ItemKind } from "@/lib/erp/nomenclature"
import { isMoneyKind, type MoneyOperation } from "@/lib/erp/money-documents"
import { vatOfBalance } from "@/lib/erp/opening-balances"
import { OPERATION_FORMS } from "@/lib/erp/payments"
import { readReflection, type Entry } from "@/lib/erp/reflection-store"

export interface DocumentGlance { id: string; kind: BookKind; number: string; date: string }
/** One line of analytics under an account: a name, or the document it is about. `kind` — a key of `erpChart.subkonto`. */
export interface Analytic { kind: string; text: string; document?: DocumentGlance }
export interface EntrySide extends Omit<BookSide, "about"> { about: Analytic[] }
export type { EntryKind }
export interface MovementEntry { kind: EntryKind; date: string; debit: EntrySide; credit: EntrySide; amount: string; content?: string; /** How much of its currency it is (card 047j). */ currency?: { code: string; amount: string } }
/** «Задолженность дебиторов» and «Задолженность кредиторам»: `byRate` — without VAT, by «% НДС»; empty for a purchase. */
export interface DebtMove { /** «Вид движения»: a payment is «Расход», an invoice «Приход» (rule D-2.3). */ out?: true; party: string; contract: string; document: DocumentGlance; net: string; vat: string; byRate: { rate: string; net: string }[] }
/** «Взаимозачеты НДС» of a purchase, «НДС Разделенные взаиморасчеты с покупателями» of a sale. */
export interface VatMove { out?: true; party: string; contract: string; document: DocumentGlance; charged: string; chargedVat: string; paid: string; paidVat: string }
/** «НДС предъявленный» of goods a buyer brought back (rule V-01b): the program takes their VAT in as if they were bought. */
export interface VatPresented { party: string; contract: string; document: DocumentGlance; account: string; rate: string; date: string; net: string; vat: string; /** Of what: a return names its goods by itself. */ itemKind?: ItemKind; /** «ƏDV dəyərə daxil»: presented by the supplier and gone into the cost the same moment (rule A-13). */ out?: true }
/** «НДС Продажи»: `net` is the revenue as it stands on its account less the VAT — the program's own figure (rule C-02a). */
export interface SaleVatRow { party: string; contract: string; itemKind: ItemKind; rate: string; date: string; net: string; vat: string }
export interface Movements {
  /** `reversed` — «Сторнируемый документ» of a storno. */
  document: DocumentGlance & { legalEntityName: string; counterpartyName: string; reversed: DocumentGlance | null }
  entries: MovementEntry[]
  owed: DebtMove[]
  due: DebtMove[]
  vatOffsets: VatMove[]
  saleVat: SaleVatRow[]
  saleSettlements: VatMove[]
  vatPresented: VatPresented[]
  /** A document of money that writes nothing: its pair has written it. */
  twin?: true
}

const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)

interface Head {
  /** «Не зачитывать» of an invoice, its own or of the one a storno takes back (rule R-02a). */
  unsettled: boolean
  /** «ƏDV dəyərə daxil» of a receipt, its own or of the one a storno takes back. */
  vatInCost: boolean
  id: string; kind: BookKind; operation: string | null; number: string; date: string; state: string; legalEntityName: string; counterpartyId: string | null; counterpartyName: string; contractId: string | null
  /** The document a storno takes back: its counterparty and contract are the ones above. */
  reversedId: string | null; reversedKind: BookKind | null; reversedNumber: string | null; reversedDate: string | null
}

async function headOf(orgId: string, id: string): Promise<Head> {
  const [row] = (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."operation", d."number", COALESCE(o."vatInCost", d."vatInCost") AS "vatInCost", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", d."state", COALESCE(o."advanceMode", d."advanceMode") = 'none' AS "unsettled", COALESCE(e."name", '') AS "legalEntityName",
           COALESCE(d."counterpartyId", o."counterpartyId") AS "counterpartyId", COALESCE(c."name", '') AS "counterpartyName", COALESCE(d."contractId", o."contractId") AS "contractId",
           o."id" AS "reversedId", o."kind" AS "reversedKind", o."number" AS "reversedNumber", to_char(o."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "reversedDate"
      FROM "erp_documents" d
      LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = d."organizationId" AND o."id" = d."basedOnId"
      LEFT JOIN "erp_legal_entities" e ON e."organizationId" = d."organizationId" AND e."id" = d."legalEntityId"
      LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = COALESCE(d."counterpartyId", o."counterpartyId")
     WHERE d."organizationId" = ${orgId} AND d."id" = ${id}`) as Head[]
  if (!row) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return row
}

export async function readMovements(orgId: string, documentId: string): Promise<Movements> {
  const head = await headOf(orgId, documentId)
  const itself: DocumentGlance = { id: head.id, kind: head.kind, number: head.number, date: head.date }
  const reversed: DocumentGlance | null = head.reversedId ? { id: head.reversedId, kind: head.reversedKind!, number: head.reversedNumber!, date: head.reversedDate! } : null
  /** The document the debt, the VAT and the batch stand on: a storno names those of the document it takes back. */
  const base = reversed ?? itself
  const empty: Movements = {
    document: { ...itself, legalEntityName: head.legalEntityName, counterpartyName: head.counterpartyName, reversed }, entries: [], owed: [], due: [], vatOffsets: [], saleVat: [], saleSettlements: [], vatPresented: [],
  }
  // «ДтКт» is a command of a posted document; one that moves nothing — a count — has no entries at all (rule B-433).
  // «Регламентная операция не выполнена»: a cancelled one has no entries to show (rule D-5.9).
  if (head.state !== "posted") throw new ErpRefusal(head.kind === MONTH_OPERATION_KIND ? "MONTH_OPERATION_NOT_DONE" : "DOCUMENT_NOT_POSTED", 409)
  if (isWarehouseKind(head.kind) ? !STOCK_DIRECTION[head.kind] : head.kind === RECONCILIATION_KIND || head.kind === SETTLEMENT_KIND) return empty
  // The twin of a transfer moves no money: the other document of the two wrote it (rules D-21–D-23a).
  if (isMoneyKind(head.kind) && !OPERATION_FORMS[head.operation as MoneyOperation].moves) return { ...empty, twin: true }
  const asked = { from: head.date.slice(0, 10), to: head.date.slice(0, 10), documentId }
  const [rows, book, settlements, vat] = [await readReflection(orgId, asked), await readEntries(orgId, { ...asked, waiting: true }), await settlementsOf(orgId, documentId), await vatOf(orgId, documentId)]
  const ids = (values: (string | null | undefined)[]) => [...new Set(values.filter((value): value is string => Boolean(value)))]
  const contractIds = ids([head.contractId, ...settlements.map((row) => row.contractId)])
  const [papers, contracts] = await Promise.all([
    glancesOf(orgId, ids([...settlements.map((row) => row.documentId), ...vat.map((row) => row.documentId)])), contractIds.length ? readContracts(orgId, { ids: contractIds }) : [],
  ])
  const contractOf = new Map(contracts.map((contract) => [contract.id, contract.name]))
  const contract = contractOf.get(head.contractId ?? "") ?? ""
  const side = ({ about, ...rest }: BookSide): EntrySide => ({ ...rest, about: about.map(({ kind, text, document }) => ({ kind, text, ...(document ? { document } : {}) })) })
  const entries = book.map(({ kind, date, debit, credit, amount, content, currency }): MovementEntry => ({ kind, date, debit: side(debit), credit: side(credit), amount, ...(kind === "manual" ? { content } : {}), ...(currency ? { currency } : {}) }))

  if (base.kind === OPENING_BALANCE_KIND) return { ...empty, entries, ...(await openingMoves(orgId, base, reversed ? -1n : 1n)) }
  // A correction moves debts between documents, and every pair of them stands among its entries.
  if (base.kind === ADJUSTMENT_KIND) return { ...empty, entries }
  const place = (id: string): DocumentGlance => (id === head.id ? itself : papers.get(id) ?? base)
  // «Взаимозачет НДС» takes one pair of figures off «начислено» and off «оплачено» of each invoice (rules P-05, P-07).
  if (base.kind === VAT_OFFSET_KIND) return { ...empty, entries, vatOffsets: vat.map(({ documentId: id, party, taken, takenVat, contract: under }) => ({ out: true, party, contract: under, document: place(id), charged: taken, chargedVat: takenVat, paid: taken, paidVat: takenVat })) }
  // «Списание НДС»: what is written off leaves «начислено» of its receipt, and no month waits for it (rule P-14a).
  if (base.kind === VAT_WRITEOFF_KIND) return { ...empty, entries, vatOffsets: vat.map(({ documentId: id, party, written, writtenVat }) => ({ out: true, party, contract, document: place(id), charged: written, chargedVat: writtenVat, paid: "0.00", paidVat: "0.00" })) }
  if (isReturnKind(base.kind)) return { ...empty, entries, ...returnMoves(base.kind, vat, await linesOf(orgId, base.id), { contract, place, itself: base, date: head.date, party: head.counterpartyName, sign: reversed ? -1n : 1n }) }
  // In currency nothing of it is VAT: the debt is what the payment took of each invoice, with the difference of the rate (card 047j).
  if (isMoneyKind(base.kind) && !vat.length && settlements.length) {
    return { ...empty, entries, owed: settlements.map((row) => ({ ...(row.amount.startsWith("-") ? { out: true as const } : {}), party: row.party, contract: contractOf.get(row.contractId) ?? "", document: place(row.documentId), net: money(units(row.amount.replace("-", ""))), vat: "0.00", byRate: [] })) }
  }
  if (isMoneyKind(base.kind)) return { ...empty, entries, ...paymentMoves(vat, await ratesOf(orgId, base.id), { contract: (id) => contractOf.get((settlements.find((row) => row.documentId === id) ?? settlements[0])?.contractId ?? "") ?? "", place, itself }) }

  // Not split off, the VAT is recognized the day of the sale: the books tell the two ways apart (rules C-01, C-01a).
  const sales = saleRows(rows, !vat.some((row) => row.side === "sale" && row.recognized), vat.filter((row) => row.side === "sale").reduce((sum, row) => sum + units(row.chargedVat), 0n))
  const rates = new Map<string, bigint>()
  for (const row of sales) rates.set(row.rate, (rates.get(row.rate) ?? 0n) + row.net)
  /** The debt of the invoice whole, whatever of it an advance closes (rule R-03); «Не зачитывать» writes it the other way, as the program does (R-02a). */
  const debts = (side: "supplier" | "customer"): DebtMove[] => {
    const charged = vat.filter((one) => one.side === (side === "customer" ? "sale" : "purchase"))
    if (!charged.length) return []
    const whole = (of: "charged" | "chargedVat") => money(charged.reduce((sum, one) => sum + units(one[of]), 0n))
    return [{
      ...(head.unsettled ? { out: true as const } : {}), party: charged[0].party, contract, document: base, net: whole("charged"), vat: whole("chargedVat"),
      byRate: side === "customer" ? [...rates].map(([rate, net]) => ({ rate, net: money(net) })) : [],
    }]
  }
  const moves = (side: "purchase" | "sale") => vat.filter((row) => row.side === side && (units(row.charged) !== 0n || units(row.chargedVat) !== 0n)).map(({ documentId: id, party, charged, chargedVat, paid, paidVat }): VatMove => ({ party, contract, document: place(id), charged, chargedVat, paid, paidVat }))
  // «ƏDV dəyərə daxil»: the offset has one sum, while the supplier's debt and what he presented still know his VAT (rule A-13).
  const inCost = head.vatInCost && base.kind === "receipt" ? await linesOf(orgId, base.id) : []
  const sign = reversed ? -1n : 1n, asked18 = inCost.filter((row) => row.vat !== 0n)
  const apart = (row: DebtMove): DebtMove => (asked18.length ? { ...row, net: money(sign * inCost.reduce((sum, one) => sum + one.net, 0n)), vat: money(sign * inCost.reduce((sum, one) => sum + one.vat, 0n)) } : row)
  const presented = asked18.flatMap((row): VatPresented[] => {
    const one = { party: head.counterpartyName, contract, document: base, account: SUPPLIED_RULES[row.itemKind]?.inputVat ?? PROGRAM_ITEM_ACCOUNTS[row.itemKind]?.inputVat ?? "", rate: row.rate, date: head.date, net: money(sign * row.net), vat: money(sign * row.vat), itemKind: row.itemKind }
    return [one, { ...one, out: true }]
  })
  return {
    ...empty, entries, owed: debts("supplier").map(apart), vatPresented: presented, due: debts("customer"), vatOffsets: moves("purchase"), saleSettlements: moves("sale"),
    saleVat: sales.map((row) => ({ party: head.counterpartyName, contract, itemKind: row.itemKind, rate: row.rate, date: head.date, net: money(row.standing - row.vat), vat: money(row.vat) })),
  }
}

/**
 * What the opening balances did to the settlements and the VAT (card 042, rules A-83, A-85): a debt «charged» whole with its VAT and none of it as
 * VAT, the balance of the VAT the other way round, on the same card; an advance the other way; the VAT of sales has no entries and stands here alone.
 */
async function openingMoves(orgId: string, base: DocumentGlance, sign: bigint): Promise<Partial<Movements>> {
  const rows = (await prisma.$queryRaw`
    SELECT d."operation" AS "section", l."settlementDocumentId", COALESCE(s."number", '') AS "number", s."date", COALESCE(c."name", '') AS "party", COALESCE(k."name", '') AS "contract", l."debtKind", l."includesVat", l."wholeVat", l."itemKind", COALESCE(l."vatAccount", '') AS "vatAccount",
           COALESCE(l."vatRate", 'none') AS "vatRate", l."amount"::text AS "amount", l."vat"::text AS "vat"
      FROM "erp_opening_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId"
      LEFT JOIN "erp_documents" s ON s."organizationId" = l."organizationId" AND s."id" = l."settlementDocumentId" LEFT JOIN "companies" c ON c."organizationId" = l."organizationId" AND c."id" = l."counterpartyId"
      LEFT JOIN "erp_contracts" k ON k."organizationId" = l."organizationId" AND k."id" = l."contractId"
     WHERE l."organizationId" = ${orgId} AND l."documentId" = ${base.id} ORDER BY l."lineNo"`) as {
    section: string; settlementDocumentId: string | null; number: string; date: Date | null; party: string; contract: string; debtKind: string | null; includesVat: boolean; wholeVat: boolean; itemKind: ItemKind | null; vatAccount: string; vatRate: string; amount: string; vat: string
  }[]
  const said = (text: string) => money(sign * units(text))
  const found = rows.flatMap((row) => (row.settlementDocumentId && row.date ? [{ ...row, of: { party: row.party, contract: row.contract, document: { id: row.settlementDocumentId, kind: SETTLEMENT_KIND, number: row.number, date: wallClock(row.date) } as DocumentGlance } }] : []))
  const [section] = rows.map((row) => row.section)
  if (section === "suppliers" || section === "customers") {
    const debts = found.map((row): DebtMove => { const { net, vat } = vatOfBalance({ ...row, amount: money(units(row.amount)) }); return { ...(row.debtKind === "advance" ? { out: true as const } : {}), ...row.of, net: said(net), vat: said(vat), byRate: section === "customers" ? [{ rate: row.includesVat ? "18" : "none", net: said(net) }] : [] } })
    if (section === "customers") return { due: debts, saleSettlements: debts.map(({ net, vat, byRate: _rate, ...of }) => ({ ...of, charged: net, chargedVat: vat, paid: "0.00", paidVat: "0.00" })) }
    return { owed: debts, vatOffsets: found.filter((row) => row.debtKind !== "advance").map((row) => ({ ...row.of, charged: said(row.amount), chargedVat: "0.00", paid: "0.00", paidVat: "0.00" })) }
  }
  if (section === "vat") return {
    vatOffsets: found.map((row) => ({ ...row.of, charged: "0.00", chargedVat: said(row.vat), paid: "0.00", paidVat: "0.00" })),
    vatPresented: found.map((row) => ({ ...row.of, account: row.vatAccount, rate: row.vatRate, date: base.date, net: said(row.amount), vat: said(row.vat) })),
  }
  if (section === "advances_vat" || section === "sales_vat") return { saleVat: found.map((row) => ({ party: row.party, contract: row.contract, itemKind: row.itemKind ?? "goods", rate: row.vatRate, date: base.date, net: said(row.amount), vat: said(row.vat) })) }
  return {}
}

/** The goods of a return by the kind of the item and the rate, and the account of its VAT. */
async function linesOf(orgId: string, documentId: string): Promise<{ itemKind: ItemKind; rate: string; net: bigint; vat: bigint; account: string }[]> {
  const rows = (await prisma.$queryRaw`
    SELECT COALESCE(p."erpKind", 'goods') AS "itemKind", l."vatRate" AS "rate", SUM(l."total" - ROUND(l."vat", 2))::text AS "net", SUM(ROUND(l."vat", 2))::text AS "vat", COALESCE(d."vatAccount", '') AS "account"
      FROM "erp_document_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId" LEFT JOIN "products" p ON p."organizationId" = l."organizationId" AND p."id" = l."itemId"
     WHERE l."organizationId" = ${orgId} AND l."documentId" = ${documentId} GROUP BY 1, 2, 5 ORDER BY 1, 2`) as { itemKind: ItemKind; rate: string; net: string; vat: string; account: string }[]
  return rows.map((row) => ({ ...row, net: units(row.net), vat: units(row.vat) }))
}
/**
 * What followed an invoice in the registers (card 040, rules V-01b, V-04, V-04a): what was not paid leaves the debt of the invoice, what was paid stands on
 * the return; goods a buyer brings back are taken in as «Qayıtma», goods that go back to a supplier are sold to him.
 */
function returnMoves(
  kind: ReturnKind, vat: Awaited<ReturnType<typeof vatOf>>, lines: Awaited<ReturnType<typeof linesOf>>,
  { contract, place, itself, date, party, sign }: { contract: string; place: (id: string) => DocumentGlance; itself: DocumentGlance; date: string; party: string; sign: bigint },
): Partial<Movements> {
  const own = vat.find((row) => row.documentId === itself.id), source = vat.find((row) => row.documentId !== itself.id)
  const some = (net: bigint, tax: bigint) => net !== 0n || tax !== 0n
  /** Of the invoice: charged less by the whole, settled less by what was paid — between them is the debt that fell. */
  const open = source ? { net: units(source.settled) - units(source.charged), vat: units(source.settledVat) - units(source.chargedVat) } : { net: 0n, vat: 0n }
  const paid = own ? { net: units(own.settled), vat: units(own.settledVat) } : { net: 0n, vat: 0n }
  const debt = source && some(open.net, open.vat) ? [{ out: true as const, party, contract, document: place(source.documentId), net: money(open.net), vat: money(open.vat), byRate: [] }] : []
  const stands = some(paid.net, paid.vat) ? [{ party, contract, document: itself, net: money(paid.net), vat: money(paid.vat), byRate: [] }] : []
  if (kind === "customer_return") {
    const settled = (row: DebtMove): VatMove => ({ ...(row.out ? { out: true as const } : {}), party, contract, document: row.document, charged: row.net, chargedVat: row.vat, paid: "0.00", paidVat: "0.00" })
    return {
      due: debt.map((row) => ({ ...row, byRate: lines.length === 1 ? [{ rate: lines[0].rate, net: row.net }] : [] })), owed: stands, saleSettlements: [...debt, ...stands].map(settled),
      vatPresented: lines.map((line) => ({ party, contract, document: source ? place(source.documentId) : itself, account: line.account, rate: line.rate, date, net: money(sign * line.net), vat: money(sign * line.vat) })),
    }
  }
  return {
    owed: [...debt, ...stands],
    vatOffsets: source ? [{ party, contract, document: place(source.documentId), charged: source.charged, chargedVat: source.chargedVat, paid: "0.00", paidVat: "0.00" }] : [],
    saleVat: kind === "supplier_return" ? lines.map((line) => ({ party, contract, itemKind: line.itemKind, rate: line.rate, date, net: money(sign * line.net), vat: money(sign * line.vat) })) : [],
  }
}

/** «Ставка НДС» of the lines of a payment, and the invoice each of them names. */
async function ratesOf(orgId: string, documentId: string): Promise<{ rate: string; named: string | null }[]> {
  const rows: { vatRate: string; settlementDocumentId: string | null }[] = await prisma.erpPaymentLine.findMany({ where: { organizationId: orgId, documentId }, select: { vatRate: true, settlementDocumentId: true }, orderBy: { lineNo: "asc" } })
  return rows.map((row) => ({ rate: row.vatRate, named: row.settlementDocumentId }))
}

/**
 * What a payment did to the settlements and to the VAT of the invoices (rules D-2.3, D-26v, P-02, P-06a): with the supplier or the buyer — by
 * its «Сумма НДС»; for the offset — by its sum, and nothing of it from the cash desk. What it made due stands among the entries.
 */
function paymentMoves(vat: Awaited<ReturnType<typeof vatOf>>, lines: { rate: string; named: string | null }[], { contract, place, itself }: { contract: (id: string) => string; place: (id: string) => DocumentGlance; itself: DocumentGlance }): Partial<Movements> {
  const rateOf = (documentId: string) => (lines.find((line) => line.named === documentId) ?? lines[0])?.rate ?? "none"
  const settled = (side: "purchase" | "sale", rows = vat) => rows.filter((row) => row.side === side).flatMap(({ documentId, party, settled: net, settledVat }): DebtMove[] => (units(net) === 0n && units(settledVat) === 0n ? [] : [
    { out: true, party, contract: contract(documentId), document: place(documentId), net, vat: settledVat, byRate: side === "sale" ? [{ rate: rateOf(documentId), net }] : [] },
  ]))
  // Of an invoice «Не зачитывать» the program writes what is paid to «Kreditor borcları», on the payment itself (rule R-02a).
  const apart = settled("sale", vat.filter((row) => row.unsettled)).map((row): DebtMove => ({ ...row, document: itself, byRate: [] }))
  return {
    owed: [...settled("purchase"), ...apart], due: settled("sale", vat.filter((row) => !row.unsettled)),
    vatOffsets: vat.filter((row) => row.side === "purchase" && (units(row.paid) !== 0n || units(row.paidVat) !== 0n)).map(({ documentId, party, charged, chargedVat, paid, paidVat }) => ({ out: true, party, contract: contract(documentId), document: place(documentId), charged, chargedVat, paid, paidVat })),
    saleSettlements: settled("sale").map(({ party, contract: under, document, net, vat: ofVat }) => ({ out: true, party, contract: under, document, charged: net, chargedVat: ofVat, paid: "0.00", paidVat: "0.00" })),
  }
}

/**
 * A sale by the kind of its goods and the rate: `standing` — the revenue as it stands on its account, `net` — without VAT. `charged` — the whole
 * VAT of the sale: a part of it the entries may have on the advance the sale took, and the register of sales has it whole.
 */
function saleRows(rows: readonly Entry[], split: boolean, charged: bigint) {
  const found = new Map<string, { itemKind: ItemKind; rate: string; standing: bigint; vat: bigint }>()
  for (const row of rows) {
    if (row.kind !== "sale.revenue" && row.kind !== "sale.vat") continue
    const key = `${row.itemKind}|${row.vatRate}`
    const one = found.get(key) ?? { itemKind: row.itemKind as ItemKind, rate: row.vatRate, standing: 0n, vat: 0n }
    if (row.kind === "sale.revenue") one.standing += units(row.amount)
    else one.vat += units(row.amount)
    found.set(key, one)
  }
  const taxed = [...found.values()].filter((one) => one.rate === "18")
  let covered = charged - [...found.values()].reduce((sum, one) => sum + one.vat, 0n)
  taxed.forEach((one, index) => {
    if (!split || covered <= 0n) return
    const missing = (one.standing * 18n + 50n) / 100n - one.vat
    const part = index === taxed.length - 1 || missing > covered ? covered : missing > 0n ? missing : 0n
    one.vat += part
    covered -= part
  })
  return [...found.values()].map((one) => ({ ...one, net: split ? one.standing : one.standing - one.vat }))
}

async function glancesOf(orgId: string, ids: readonly string[]): Promise<Map<string, DocumentGlance>> {
  const rows = ids.length ? ((await prisma.$queryRaw`
    SELECT "id", "kind", "number", to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date" FROM "erp_documents"
     WHERE "organizationId" = ${orgId} AND "id" IN (${Prisma.join([...ids])})`) as DocumentGlance[]) : []
  return new Map(rows.map((row) => [row.id, row]))
}
async function settlementsOf(orgId: string, documentId: string) {
  return (await prisma.$queryRaw`
    SELECT s."side", s."contractId", s."settlementDocumentId" AS "documentId", COALESCE(c."name", '') AS "party", SUM(s."amount")::text AS "amount"
      FROM "erp_settlements" s LEFT JOIN "companies" c ON c."organizationId" = s."organizationId" AND c."id" = s."counterpartyId"
     WHERE s."organizationId" = ${orgId} AND s."documentId" = ${documentId}
     GROUP BY s."side", s."contractId", s."settlementDocumentId", c."name" HAVING SUM(s."amount") <> 0`) as { side: string; contractId: string; documentId: string; party: string; amount: string }[]
}
async function vatOf(orgId: string, documentId: string) {
  const rows = (await prisma.$queryRaw`
    SELECT v."side", v."settlementDocumentId" AS "documentId", COALESCE(c."name", '') AS "party",
           COALESCE(SUM(v."amount") FILTER (WHERE v."event" = 'charged'), 0)::text AS "charged", COALESCE(SUM(v."vat") FILTER (WHERE v."event" = 'charged'), 0)::text AS "chargedVat",
           COALESCE(SUM(v."amount") FILTER (WHERE v."event" = 'paid'), 0)::text AS "paid", COALESCE(SUM(v."vat") FILTER (WHERE v."event" = 'paid'), 0)::text AS "paidVat",
           COALESCE(SUM(v."amount") FILTER (WHERE v."event" = CASE v."side" WHEN 'sale' THEN 'paid' ELSE 'settled' END), 0)::text AS "settled", COALESCE(SUM(v."vat") FILTER (WHERE v."event" = CASE v."side" WHEN 'sale' THEN 'paid' ELSE 'settled' END), 0)::text AS "settledVat",
           COALESCE(SUM(v."amount") FILTER (WHERE v."event" = 'recognized'), 0)::text AS "taken", COALESCE(SUM(v."vat") FILTER (WHERE v."event" = 'recognized'), 0)::text AS "takenVat", COALESCE(MAX(k."name"), '') AS "contract",
           COALESCE(SUM(v."amount") FILTER (WHERE v."event" = 'written'), 0)::text AS "written", COALESCE(SUM(v."vat") FILTER (WHERE v."event" = 'written'), 0)::text AS "writtenVat",
           COALESCE(SUM(v."amount") FILTER (WHERE v."event" = 'recognized'), 0) <> 0 AS "recognized", COALESCE(b."advanceMode" = 'none', false) AS "unsettled"
      FROM "erp_vat_events" v LEFT JOIN "companies" c ON c."organizationId" = v."organizationId" AND c."id" = v."counterpartyId"
      LEFT JOIN "erp_documents" b ON b."organizationId" = v."organizationId" AND b."id" = v."settlementDocumentId"
      LEFT JOIN "erp_contracts" k ON k."organizationId" = v."organizationId" AND k."id" = b."contractId"
     WHERE v."organizationId" = ${orgId} AND v."documentId" = ${documentId}
     GROUP BY v."side", v."settlementDocumentId", c."name", b."advanceMode", b."date", b."number" HAVING SUM(v."amount") <> 0 OR SUM(v."vat") <> 0
     ORDER BY b."date", b."number"`) as { side: string; documentId: string; party: string; charged: string; chargedVat: string; paid: string; paidVat: string; settled: string; settledVat: string; taken: string; takenVat: string; written: string; writtenVat: string; contract: string; recognized: boolean; unsettled: boolean }[]
  const text = (value: string) => money(units(value))
  return rows.map((row) => ({ ...row, charged: text(row.charged), chargedVat: text(row.chargedVat), paid: text(row.paid), paidVat: text(row.paidVat), settled: text(row.settled), settledVat: text(row.settledVat), taken: text(row.taken), takenVat: text(row.takenVat), written: text(row.written), writtenVat: text(row.writtenVat) }))
}
