/**
 * «Движения документа» (ERP cards 026, 027; rules D-2.1–D-2.4, C-02, C-02a, C-03, A-86, D-4.2, D-4.4): what a posted document wrote — its
 * entries with their analytics, the debt, the VAT by settlement document, «НДС Продажи». Read from the books alone, as
 * they are in force: a corrected document shows one version, a technical pair is seen nowhere. An «Операция» shows the
 * entries written by hand; the storno of a document — the entries of that document with a minus.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { readChart } from "@/lib/erp/chart-store"
import type { ChartAccount } from "@/lib/erp/chart"
import { readContracts } from "@/lib/erp/contracts-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { OPERATION_KIND, STOCK_DIRECTION, type BookKind, type DocumentKind } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { FactKind } from "@/lib/erp/money-books"
import type { ItemKind } from "@/lib/erp/nomenclature"
import { nameAbouts } from "@/lib/erp/operation-about-store"
import type { AboutValue } from "@/lib/erp/operations"
import { readReflection, type Entry, type EntryRole } from "@/lib/erp/reflection-store"

export interface DocumentGlance { id: string; kind: BookKind; number: string; date: string }
/** One line of analytics under an account: a name, or the document it is about. `kind` — a key of `erpChart.subkonto`. */
export interface Analytic { kind: string; text: string; document?: DocumentGlance }
export interface EntrySide {
  /** null — no account was found: there is no entry until it is set, and `role` says which one is missing (rule D-1.9). "" — a side left empty by hand, beside an off-balance account. */
  code: string | null
  name: string
  role: EntryRole | "manual"
  about: Analytic[]
  /** «Кол.» — of an account that keeps quantities (rule D-2.2). */
  quantity: string | null
  unit: string
}
/** «manual» — an entry of «Операция», with its own «Содержание» and a side that may be empty beside an off-balance account. */
export type EntryKind = FactKind | "manual"
export interface MovementEntry { kind: EntryKind; date: string; debit: EntrySide; credit: EntrySide; amount: string; content?: string }
/** «Задолженность дебиторов» and «Задолженность кредиторам»: `byRate` — without VAT, by «% НДС»; empty for a purchase. */
export interface DebtMove { party: string; contract: string; document: DocumentGlance; net: string; vat: string; byRate: { rate: string; net: string }[] }
/** «Взаимозачеты НДС» of a purchase, «НДС Разделенные взаиморасчеты с покупателями» of a sale. */
export interface VatMove { party: string; contract: string; document: DocumentGlance; charged: string; chargedVat: string; paid: string; paidVat: string }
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
}

const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const pieces = (sum: bigint) => fromUnits(sum, SCALE.quantity)
/** As the program lists them: the cost first, then the revenue, then the VAT. */
const ORDER: readonly EntryKind[] = ["sale.cost", "sale.revenue", "sale.vat", "purchase.goods", "purchase.vat", "transfer.goods", "surplus.goods", "opening.goods", "writeoff.cost", "requisition.cost"]
/** What brings a batch of its own: the document itself is «партия». */
const OWN_BATCH: readonly string[] = ["purchase.goods"]

interface Head {
  id: string; kind: BookKind; number: string; date: string; state: string; legalEntityName: string; counterpartyId: string | null; counterpartyName: string; contractId: string | null
  /** The document a storno takes back: its counterparty and contract are the ones above. */
  reversedId: string | null; reversedKind: BookKind | null; reversedNumber: string | null; reversedDate: string | null
}

async function headOf(orgId: string, id: string): Promise<Head> {
  const [row] = (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", d."state", COALESCE(e."name", '') AS "legalEntityName",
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
    document: { ...itself, legalEntityName: head.legalEntityName, counterpartyName: head.counterpartyName, reversed }, entries: [], owed: [], due: [], vatOffsets: [], saleVat: [], saleSettlements: [],
  }
  // «ДтКт» is a command of a posted document; one that moves nothing — a count — has no entries at all (rule B-433).
  if (head.state !== "posted") throw new ErpRefusal("DOCUMENT_NOT_POSTED", 409)
  if (head.kind !== OPERATION_KIND && !STOCK_DIRECTION[head.kind]) return empty
  const [rows, chart, settlements, vat] = [
    await readReflection(orgId, { from: head.date.slice(0, 10), to: head.date.slice(0, 10), documentId }), await readChart(orgId), await settlementsOf(orgId, documentId), await vatOf(orgId, documentId),
  ]
  const accounts = new Map(chart.map((account) => [account.code, account]))
  const ids = (values: (string | null | undefined)[]) => [...new Set(values.filter((value): value is string => Boolean(value)))]
  const [items, layers, contracts, costItems, otherIncome] = await Promise.all([
    itemsOf(orgId, ids(rows.map((row) => row.itemId))),
    glancesOf(orgId, ids([...rows.map((row) => row.layerId), ...settlements.map((row) => row.documentId), ...vat.map((row) => row.documentId)])),
    ids([head.contractId, ...settlements.map((row) => row.contractId)]).length ? readContracts(orgId, { ids: ids([head.contractId, ...settlements.map((row) => row.contractId)]) }) : [],
    namesOf(orgId, "erp_cost_items", ids(rows.map((row) => row.costItemId))), namesOf(orgId, "erp_other_income_expenses", ids(rows.map((row) => row.costItemId))),
  ])
  const contractOf = new Map(contracts.map((contract) => [contract.id, contract.name]))
  const contract = contractOf.get(head.contractId ?? "") ?? ""
  const documentOf = (id: string) => (id === head.id ? itself : id === base.id ? base : layers.get(id))

  /** What stands under an account: the analytics its card in the chart keeps, as far as the document says them (rule D-2.2). */
  const about = (account: ChartAccount, row: Entry, role: EntryRole): Analytic[] => account.subkonto.flatMap(({ kind }): Analytic[] => {
    const item = items.get(row.itemId ?? "")
    const named = (text: string | undefined) => (text ? [{ kind, text }] : [])
    const paper = (id: string) => { const document = documentOf(id); return document ? [{ kind, text: document.number, document }] : [] }
    switch (kind) {
      case "items": return named(item?.name)
      // A transfer keeps the batch what it was; goods that left with no batch name none.
      case "batches": return paper(OWN_BATCH.includes(row.kind) ? base.id : row.layerId)
      case "itemGroups": return named(item?.groupName)
      case "vatRates": return row.vatRate && role === "income" ? [{ kind, text: row.vatRate }] : []
      case "counterparties": return named(head.counterpartyName)
      case "contracts": return named(contract)
      case "settlementDocuments": case "issuedInvoices": case "receivedInvoices": return head.counterpartyId ? paper(base.id) : []
      case "costItems": return named(costItems.get(row.costItemId))
      case "otherIncomeExpenses": return named(otherIncome.get(row.costItemId))
      default: return []
    }
  })
  const sideOf = (row: Entry, code: string | null, role: EntryRole): EntrySide => {
    const account = code === null ? undefined : accounts.get(code)
    const item = items.get(row.itemId ?? "")
    return {
      code, name: account?.name ?? "", role, about: account ? about(account, row, role) : item ? [{ kind: "items", text: item.name }] : [],
      quantity: account?.quantity && row.quantity !== null ? row.quantity : null, unit: account?.quantity ? item?.unit ?? "" : "",
    }
  }

  // Rows that say the same of both sides are one entry: the VAT of ten goods stands on 217.АВ once.
  const merged = new Map<string, { entry: MovementEntry; amount: bigint; debit: bigint; credit: bigint }>()
  for (const row of rows) {
    const entry: MovementEntry = { kind: row.kind as FactKind, date: row.date, debit: sideOf(row, row.debit, row.debitRole), credit: sideOf(row, row.credit, row.creditRole), amount: row.amount }
    const face = ({ code, role, about }: EntrySide) => [code, role, about.map((one) => `${one.kind}:${one.document?.id ?? one.text}`)]
    const key = JSON.stringify([entry.kind, entry.date, face(entry.debit), face(entry.credit)])
    const one = merged.get(key) ?? { entry, amount: 0n, debit: 0n, credit: 0n }
    one.amount += units(row.amount)
    one.debit += toUnits(entry.debit.quantity ?? "0", SCALE.quantity)
    one.credit += toUnits(entry.credit.quantity ?? "0", SCALE.quantity)
    merged.set(key, one)
  }
  const entries = [...merged.values()]
    .map(({ entry, amount, debit, credit }) => ({
      ...entry, amount: money(amount),
      debit: { ...entry.debit, quantity: entry.debit.quantity === null ? null : pieces(debit) }, credit: { ...entry.credit, quantity: entry.credit.quantity === null ? null : pieces(credit) },
    }))
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
  const manual: MovementEntry[] = head.kind === OPERATION_KIND ? await manualEntries(orgId, documentId, accounts) : []

  // Not split off, the VAT is recognized the day of the sale: the books tell the two ways apart (rules C-01, C-01a).
  const sales = saleRows(rows, !vat.some((row) => row.side === "sale" && row.recognized))
  const rates = new Map<string, bigint>()
  for (const row of sales) rates.set(row.rate, (rates.get(row.rate) ?? 0n) + row.net)
  const place = (id: string) => documentOf(id) ?? base
  const debts = (side: "supplier" | "customer") => settlements.filter((row) => row.side === side).map((row): DebtMove => {
    const charged = vat.find((one) => one.documentId === row.documentId)
    return {
      party: row.party, contract: contractOf.get(row.contractId) ?? "", document: place(row.documentId), net: charged?.charged ?? row.amount, vat: charged?.chargedVat ?? "0.00",
      byRate: side === "customer" ? [...rates].map(([rate, net]) => ({ rate, net: money(net) })) : [],
    }
  })
  const moves = (side: "purchase" | "sale") => vat.filter((row) => row.side === side).map(({ documentId: id, party, charged, chargedVat, paid, paidVat }): VatMove => ({ party, contract, document: place(id), charged, chargedVat, paid, paidVat }))
  return {
    ...empty, entries: [...entries, ...manual], owed: debts("supplier"), due: debts("customer"), vatOffsets: moves("purchase"), saleSettlements: moves("sale"),
    saleVat: sales.map((row) => ({ party: head.counterpartyName, contract, itemKind: row.itemKind, rate: row.rate, date: head.date, net: money(row.standing - row.vat), vat: money(row.vat) })),
  }
}

/** The entries written by hand, as they are in force (rule D-4.2): the lines of the «Операция» in their order. */
async function manualEntries(orgId: string, documentId: string, accounts: ReadonlyMap<string, ChartAccount>): Promise<MovementEntry[]> {
  const rows = (await prisma.$queryRaw`
    SELECT to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", "debit", "credit", "debitAbout", "creditAbout", "content",
           SUM("debitQuantity")::text AS "debitQuantity", SUM("creditQuantity")::text AS "creditQuantity", SUM("amount")::text AS "amount"
      FROM "acc_entries" WHERE "organizationId" = ${orgId} AND "documentId" = ${documentId}
     GROUP BY "rowNo", "date", "debit", "credit", "debitAbout", "creditAbout", "content" HAVING SUM("amount") <> 0
     ORDER BY "rowNo"`) as { date: string; debit: string | null; credit: string | null; debitAbout: AboutValue[]; creditAbout: AboutValue[]; content: string; debitQuantity: string; creditQuantity: string; amount: string }[]
  const nameOf = await nameAbouts(orgId, rows.flatMap((row) => [...row.debitAbout, ...row.creditAbout]))
  const items = await itemsOf(orgId, rows.flatMap((row) => [...row.debitAbout, ...row.creditAbout]).flatMap((one) => (one.kind === "items" && one.id ? [one.id] : [])))
  const side = (code: string | null, values: readonly AboutValue[], quantity: string): EntrySide => {
    const moved = toUnits(quantity, SCALE.quantity)
    return {
      // An empty side is said by its empty name: nothing waits for an account here.
      code: code ?? "", name: accounts.get(code ?? "")?.name ?? "", role: "manual",
      about: values.map((value) => { const { text, document } = nameOf(value); return { kind: value.kind, text, ...(document ? { document } : {}) } }),
      quantity: moved === 0n ? null : pieces(moved), unit: items.get(values.find((one) => one.kind === "items")?.id ?? "")?.unit ?? "",
    }
  }
  return rows.map((row) => ({
    kind: "manual", date: row.date, debit: side(row.debit, row.debitAbout, row.debitQuantity), credit: side(row.credit, row.creditAbout, row.creditQuantity), amount: money(units(row.amount)), content: row.content,
  }))
}

/** A sale by the kind of its goods and the rate: `standing` — the revenue as it stands on its account, `net` — without VAT. */
function saleRows(rows: readonly Entry[], split: boolean) {
  const found = new Map<string, { itemKind: ItemKind; rate: string; standing: bigint; vat: bigint }>()
  for (const row of rows) {
    if (row.kind !== "sale.revenue" && row.kind !== "sale.vat") continue
    const key = `${row.itemKind}|${row.vatRate}`
    const one = found.get(key) ?? { itemKind: row.itemKind as ItemKind, rate: row.vatRate, standing: 0n, vat: 0n }
    if (row.kind === "sale.revenue") one.standing += units(row.amount)
    else one.vat += units(row.amount)
    found.set(key, one)
  }
  return [...found.values()].map((one) => ({ ...one, net: split ? one.standing : one.standing - one.vat }))
}

async function itemsOf(orgId: string, ids: readonly string[]) {
  const rows = ids.length ? ((await prisma.$queryRaw`
    SELECT p."id", p."name", COALESCE(p."unit", '') AS "unit", COALESCE(g."name", '') AS "groupName"
      FROM "products" p LEFT JOIN "erp_nomenclature_groups" g ON g."organizationId" = p."organizationId" AND g."id" = p."nomenclatureGroupId"
     WHERE p."organizationId" = ${orgId} AND p."id" IN (${Prisma.join([...ids])})`) as { id: string; name: string; unit: string; groupName: string }[]) : []
  return new Map(rows.map((row) => [row.id, row]))
}
async function glancesOf(orgId: string, ids: readonly string[]): Promise<Map<string, DocumentGlance>> {
  const rows = ids.length ? ((await prisma.$queryRaw`
    SELECT "id", "kind", "number", to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date" FROM "erp_documents"
     WHERE "organizationId" = ${orgId} AND "id" IN (${Prisma.join([...ids])})`) as DocumentGlance[]) : []
  return new Map(rows.map((row) => [row.id, row]))
}
async function namesOf(orgId: string, table: "erp_cost_items" | "erp_other_income_expenses", ids: readonly string[]): Promise<Map<string, string>> {
  const rows = ids.length ? ((await prisma.$queryRaw`
    SELECT "id", "name" FROM ${Prisma.raw(`"${table}"`)} WHERE "organizationId" = ${orgId} AND "id" IN (${Prisma.join([...ids])})`) as { id: string; name: string }[]) : []
  return new Map(rows.map((row) => [row.id, row.name]))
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
           COALESCE(SUM(v."amount") FILTER (WHERE v."event" = 'recognized'), 0) <> 0 AS "recognized"
      FROM "erp_vat_events" v LEFT JOIN "companies" c ON c."organizationId" = v."organizationId" AND c."id" = v."counterpartyId"
     WHERE v."organizationId" = ${orgId} AND v."documentId" = ${documentId}
     GROUP BY v."side", v."settlementDocumentId", c."name" HAVING SUM(v."amount") <> 0 OR SUM(v."vat") <> 0`) as { side: string; documentId: string; party: string; charged: string; chargedVat: string; paid: string; paidVat: string; recognized: boolean }[]
  const text = (value: string) => money(units(value))
  return rows.map((row) => ({ ...row, charged: text(row.charged), chargedVat: text(row.chargedVat), paid: text(row.paid), paidVat: text(row.paidVat) }))
}
