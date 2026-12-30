/**
 * The entries in force, of the documents and of the ones written by hand (ERP cards 026–028; rules C-02a, D-2.2, D-4.2,
 * D-7.11): `acc_reflection` and `acc_entries` read together, each side with its analytics by name. One reader for «ДтКт»,
 * «Карточка счета», «Журнал проводок» and every report that asks what an account is made of. A version that was
 * corrected, with its storno, adds up to nothing here and is seen nowhere. Nothing is written.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { readChart } from "@/lib/erp/chart-store"
import type { ChartAccount } from "@/lib/erp/chart"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import type { BookKind } from "@/lib/erp/documents"
import { analyticsOf, OWN_BATCH, type EntryFacts } from "@/lib/erp/entry-analytics"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { FactKind } from "@/lib/erp/money-books"
import { nameAbouts, type AboutDocument } from "@/lib/erp/operation-about-store"
import type { ResultStep } from "@/lib/erp/profit"
import type { AboutValue } from "@/lib/erp/operations"
import type { EntryRole } from "@/lib/erp/reflection-store"

/** One line of analytics under an account: a name, or the document it is about. `kind` — a key of `erpChart.subkonto`. */
export interface NamedAbout { kind: string; id?: string; text: string; document?: AboutDocument }
export interface BookSide {
  /** null — no account was found: there is no entry until it is set, and `role` says which one is missing (rule D-1.9). "" — a side left empty by hand, beside an off-balance account. */
  code: string | null
  name: string
  role: EntryRole | "manual"
  about: NamedAbout[]
  /** «Кол.» — of an account that keeps quantities (rule D-2.2). */
  quantity: string | null
  unit: string
}
/** «manual» — an entry of «Операция», with its own «Содержание» and a side that may be empty beside an off-balance account. */
export type EntryKind = FactKind | "manual" | `result.${ResultStep}`
export interface BookEntry {
  /** «N» — the number of the entry in its document. */
  n: number
  documentId: string
  document: AboutDocument
  /** The document is «Сторно документа». */
  reversal: boolean
  legalEntityId: string
  counterpartyId: string | null
  kind: EntryKind
  date: string
  debit: BookSide
  credit: BookSide
  amount: string
  content: string
  /** Of an entry in another currency (card 047j): which, and how much of it; a difference of rates has none. */
  currency?: { code: string; amount: string }
}
/** Which entries are asked: of some days, of one document, of one organization, on some accounts. */
export interface EntriesAsked {
  from?: string
  to?: string
  documentId?: string
  legalEntityId?: string
  codes?: readonly string[]
  /** With the ones that wait for an account («Движения документа» shows them too). */
  waiting?: boolean
}
export const FIRST_DAY = "0001-01-01"
export const LAST_DAY = "9999-12-30"
/** So many entries a report shows one by one; a longer one is asked for a shorter period. */
export const ENTRIES_LIMIT = 20_000

const units = (text: string) => toUnits(text, SCALE.money)
const pieces = (text: string) => toUnits(text, SCALE.quantity)
/** As the program lists them: the cost first, then the revenue, then the VAT; what was written by hand stands as it was written. */
const ORDER: readonly EntryKind[] = ["sale.cost", "advance.customer", "sale.revenue", "sale.vat", "advance.vat", "advance.supplier", "return.advance", "return.restore", "purchase.goods", "purchase.service", "purchase.vat", "vat.cost", "customs.cost", "customs.vat", "customs.vatTaken", "transfer.goods", "surplus.goods", "opening.goods", "opening.supplier", "opening.supplierAdvance", "opening.customer", "opening.customerAdvance", "opening.inputVat", "opening.splitVat", "opening.money", "opening.budget", "opening.budgetOver", "writeoff.cost", "requisition.cost", "production.output", "production.waste", "production.material",
  // A new rate comes before what is paid by it (card 047j).
  "rate.moneyUp", "rate.moneyDown", "rate.debtUp", "rate.debtDown", "rate.advanceUp", "rate.advanceDown", "exchange.out", "exchange.in", "exchange.gain", "exchange.loss",
  "receipt.customer", "receipt.customerAdvance", "receipt.supplier", "receipt.supplierAdvance", "receipt.income", "payment.supplier", "payment.supplierAdvance", "payment.customer", "payment.customerAdvance", "payment.expense", "transfer.money", "vat.due", "vat.back", "vat.offset", "vat.restore", "vat.writeoff", "return.cost", "return.debt", "return.difference", "return.supplierVat", "return.owed", "return.vat", "return.vatExpense", "adjust.advance", "adjust.advanceOut", "adjust.debts", "adjust.writeoff", "manual", "asset.taken", "asset.opening", "asset.openingWear", "asset.wear", "asset.wearOff", "asset.back", "asset.rest", "payment.accountable", "receipt.accountable", "accountable.goods", "accountable.expense", "accountable.vat", "accountable.vatLost", "accountable.supplier", "accountable.supplierAdvance",
  "result.close", "result.before", "result.tax", "result.year"]

/** The entries as rows: a fact with its two accounts, or a line written by hand with what stands under it. */
const entryRows = (orgId: string, asked: EntriesAsked) => Prisma.sql`
  SELECT r."documentId", r."legalEntityId", r."date", r."kind", 0 AS "rowNo", r."itemId", r."layerId", r."costItemId", r."vatRate", r."debitRole", r."creditRole", r."debit", r."credit",
         NULL::jsonb AS "debitAbout", NULL::jsonb AS "creditAbout", '' AS "content", r."amount", COALESCE(r."quantity", 0) AS "debitQuantity", COALESCE(r."quantity", 0) AS "creditQuantity",
         r."placeId", r."otherPlaceId", r."contractId", r."settlementDocumentId", r."cashFlowItemId", r."otherContractId", r."otherDocumentId", r."itemGroupId"
    FROM acc_reflection(${orgId}, ${asked.from ?? FIRST_DAY}::date, ${asked.to ?? LAST_DAY}::date, ${asked.documentId ?? null}::text) r
   WHERE ${asked.waiting ?? false}::boolean OR r."debit" IS NOT NULL AND r."credit" IS NOT NULL
  UNION ALL
  SELECT e."documentId", e."legalEntityId", e."date"::timestamp, CASE WHEN e."manual" THEN 'manual' ELSE 'result.' || e."content" END, e."rowNo", NULL, '', '', '', 'manual', 'manual', COALESCE(e."debit", ''), COALESCE(e."credit", ''),
         e."debitAbout", e."creditAbout", e."content", SUM(e."amount"), SUM(e."debitQuantity"), SUM(e."creditQuantity"), '', '', '', '', '', '', '', ''
    FROM "acc_entries" e
   WHERE e."organizationId" = ${orgId} AND e."date" >= ${asked.from ?? FIRST_DAY}::date AND e."date" < ${asked.to ?? LAST_DAY}::date + 1 AND (${asked.documentId ?? null}::text IS NULL OR e."documentId" = ${asked.documentId ?? null}::text)
   GROUP BY e."documentId", e."legalEntityId", e."date", e."manual", e."rowNo", e."debit", e."credit", e."debitAbout", e."creditAbout", e."content" HAVING SUM(e."amount") <> 0`
/** The document of an entry and the one a storno takes back: the counterparty, the contract and the batch are of that one. «Взаимозачет НДС» has many suppliers: each entry is with its invoice's. */
const withDocument = (orgId: string) => Prisma.sql`
  JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = x."documentId"
  LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = d."organizationId" AND o."id" = d."basedOnId"
  LEFT JOIN "erp_documents" i ON (x."kind" IN ('vat.offset', 'vat.restore') OR x."kind" LIKE 'opening.%' AND x."kind" <> 'opening.goods') AND i."organizationId" = d."organizationId" AND i."id" = x."settlementDocumentId"
  LEFT JOIN "erp_contracts" k ON (x."kind" LIKE 'accountable.supplier%' OR x."kind" LIKE 'rate.%') AND k."organizationId" = d."organizationId" AND k."id" = x."contractId"
  LEFT JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = x."itemId"`
const KNOWN = Prisma.sql`x."kind", x."itemId", CASE WHEN x."kind" LIKE 'production.%' OR x."kind" = 'asset.wear' OR x."kind" IN ('accountable.expense', 'requisition.cost', 'writeoff.cost', 'purchase.service') AND x."debit" LIKE '202%' THEN NULLIF(x."itemGroupId", '') ELSE p."nomenclatureGroupId" END AS "itemGroupId", CASE WHEN x."kind" IN (${Prisma.join([...OWN_BATCH])}) THEN COALESCE(NULLIF(x."layerId", ''), o."id", d."id") ELSE x."layerId" END AS "batchId",
  x."costItemId", x."vatRate", COALESCE(i."counterpartyId", k."counterpartyId", d."counterpartyId", o."counterpartyId") AS "counterpartyId", COALESCE(NULLIF(x."contractId", ''), d."contractId", o."contractId") AS "contractId",
  CASE WHEN x."placeId" <> '' OR x."kind" LIKE 'vat.%' OR x."kind" LIKE 'advance.%' OR x."kind" LIKE 'adjust.%' THEN x."settlementDocumentId" ELSE COALESCE(NULLIF(x."settlementDocumentId", ''), o."id", d."id") END AS "baseId", CASE WHEN x."kind" LIKE 'advance.%' THEN COALESCE(o."id", d."id") ELSE '' END AS "ownId", x."placeId", x."otherPlaceId", x."cashFlowItemId", x."otherContractId", CASE x."kind" WHEN 'asset.taken' THEN d."id" WHEN 'asset.back' THEN d."basedOnId" ELSE x."otherDocumentId" END AS "otherDocumentId",
  x."debitRole", x."creditRole", x."debit", x."credit", x."debitAbout", x."creditAbout"`
const chosen = ({ legalEntityId, codes }: EntriesAsked) => Prisma.sql`
  ${legalEntityId ? Prisma.sql`AND x."legalEntityId" = ${legalEntityId}` : Prisma.empty}
  ${codes ? Prisma.sql`AND (x."debit" = ANY(${[...codes]}::text[]) OR x."credit" = ANY(${[...codes]}::text[]))` : Prisma.empty}`

interface Known extends EntryFacts {
  debitRole: EntryRole | "manual"; creditRole: EntryRole | "manual"; debit: string | null; credit: string | null; debitAbout: AboutValue[] | null; creditAbout: AboutValue[] | null
  amount: string; debitQuantity: string; creditQuantity: string
}
interface EntryRow extends Known { documentId: string; legalEntityId: string; date: string; rowNo: number; content: string; documentKind: BookKind; number: string; reversal: boolean }

/** The two sides of a row by the chart: what stands under each, the quantity where the account keeps it. Names come after. */
function sidesOf(row: Known, accounts: ReadonlyMap<string, ChartAccount>): { debit: BookSide; credit: BookSide } {
  const side = (debit: boolean, code: string | null, role: EntryRole | "manual", written: AboutValue[] | null, quantity: string): BookSide => {
    const account = accounts.get(code ?? "")
    return {
      code, name: account?.name ?? "", role,
      about: written ?? (account ? analyticsOf(account.subkonto, row, role, debit) : code === null && row.itemId ? [{ kind: "items", id: row.itemId, text: "" }] : []),
      quantity: account?.quantity && pieces(quantity) !== 0n ? quantity : null, unit: "",
    }
  }
  return { debit: side(true, row.debit, row.debitRole, row.debitAbout, row.debitQuantity), credit: side(false, row.credit, row.creditRole, row.creditAbout, row.creditQuantity) }
}

/** The names of everything that stands under the accounts, and the units of the goods. */
async function nameSides(orgId: string, sides: readonly BookSide[]): Promise<void> {
  const all = sides.flatMap((side) => side.about)
  const goods = [...new Set(all.flatMap((one) => (one.kind === "items" && one.id ? [one.id] : [])))]
  const [nameOf, products] = await Promise.all([
    nameAbouts(orgId, all), goods.length ? (prisma.product.findMany({ where: { organizationId: orgId, id: { in: goods } }, select: { id: true, unit: true } }) as Promise<{ id: string; unit: string | null }[]>) : [],
  ])
  const unitOf = new Map(products.map((one) => [one.id, one.unit ?? ""]))
  for (const side of sides) {
    if (side.quantity !== null) side.unit = unitOf.get(side.about.find((one) => one.kind === "items")?.id ?? "") ?? ""
    side.about = side.about.flatMap((value) => { const { text, document } = nameOf(value); return text ? [{ ...value, text, ...(document ? { document } : {}) }] : [] })
  }
}

const faceOf = ({ code, role, about }: BookSide) => [code, role, about.map((one) => `${one.kind}:${one.id ?? one.text}`)]

const factKey = (row: { documentId: string; kind: string; date: string; itemId: string | null; placeId?: string; contractId: string | null; baseId: string }) => [row.documentId, row.kind, row.date, row.itemId ?? "", row.placeId ?? "", row.kind.startsWith("purchase.") ? "" : row.baseId].join("|")
/** How much of its currency each entry is: asked only where an account of currency stands. */
async function currencyOf(orgId: string, rows: readonly EntryRow[]): Promise<Map<string, { code: string; amount: string }>> {
  const documents = [...new Set(rows.filter((row) => [row.debit, row.credit].some((code) => code && /^(211|222|223|243|531|543)\.2/.test(code))).map((row) => row.documentId))]
  if (!documents.length) return new Map()
  const facts = (await prisma.$queryRaw`
    SELECT f."documentId", f."kind", to_char(f."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", f."itemId", f."placeId", f."contractId", f."settlementDocumentId" AS "baseId", MAX(f."currency") AS "code", SUM(f."currencyAmount")::text AS "amount"
      FROM "erp_facts" f WHERE f."organizationId" = ${orgId} AND f."documentId" = ANY(${documents}::text[]) AND f."currency" <> '' GROUP BY 1, 2, 3, 4, 5, 6, 7 HAVING SUM(f."currencyAmount") <> 0`) as { documentId: string; kind: string; date: string; itemId: string; placeId: string; contractId: string; baseId: string; code: string; amount: string }[]
  return new Map(facts.map((one) => [factKey(one), { code: one.code, amount: one.amount }]))
}

/** The entries one by one, by the day and the document. Rows that say the same of both sides are one entry: the VAT of ten goods stands on its account once. */
export async function readEntries(orgId: string, asked: EntriesAsked): Promise<BookEntry[]> {
  await ensureAccountRules(orgId)
  const [rows, chart] = [
    (await prisma.$queryRaw`
      SELECT x."documentId", x."legalEntityId", to_char(x."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", x."rowNo", x."content", d."kind" AS "documentKind", d."number", o."id" IS NOT NULL AS "reversal", ${KNOWN},
             x."amount"::text AS "amount", x."debitQuantity"::text AS "debitQuantity", x."creditQuantity"::text AS "creditQuantity"
        FROM (${entryRows(orgId, asked)}) x ${withDocument(orgId)}
        LEFT JOIN "erp_documents" b ON b."organizationId" = ${orgId} AND b."id" = x."layerId"
        LEFT JOIN "erp_documents" s ON s."organizationId" = ${orgId} AND s."id" = NULLIF(x."settlementDocumentId", '')
        LEFT JOIN "erp_documents" w ON w."organizationId" = ${orgId} AND w."id" = NULLIF(x."otherDocumentId", '')
       WHERE true ${chosen(asked)}
       ORDER BY x."date", d."number", x."documentId", x."rowNo", x."kind", x."itemId", CASE WHEN COALESCE(o."kind", d."kind") = 'customer_return' THEN b."date" END DESC NULLS LAST, b."date" NULLS LAST, b."number", s."date" NULLS LAST, s."number", CASE WHEN x."kind" IN ('vat.offset', 'vat.writeoff') OR x."kind" LIKE 'payment.%' THEN x."credit" WHEN x."kind" LIKE 'receipt.%' THEN x."debit" END, w."date" NULLS LAST, w."number"
       LIMIT ${ENTRIES_LIMIT + 1}`) as EntryRow[],
    await readChart(orgId),
  ]
  if (rows.length > ENTRIES_LIMIT) throw new ErpRefusal("REPORT_TOO_LONG", 409, { max: ENTRIES_LIMIT })
  const accounts = new Map(chart.map((account) => [account.code, account]))
  const foreign = await currencyOf(orgId, rows)
  const merged = new Map<string, { entry: BookEntry; amount: bigint; debit: bigint; credit: bigint; own: bigint; code: string }>()
  for (const row of rows) {
    const { debit, credit } = sidesOf(row, accounts)
    const entry: BookEntry = {
      n: 0, documentId: row.documentId, document: { id: row.documentId, kind: row.documentKind, number: row.number, date: row.date }, reversal: row.reversal, legalEntityId: row.legalEntityId, counterpartyId: row.counterpartyId,
      kind: row.kind as EntryKind, date: row.date, debit, credit, amount: row.amount, content: row.content,
    }
    // A payment divided by the rates of an invoice has an entry for each of them (rule D-26b).
    const key = JSON.stringify([row.documentId, row.date, row.kind, row.rowNo, row.placeId ? row.vatRate : "", faceOf(debit), faceOf(credit)])
    const one = merged.get(key) ?? { entry, amount: 0n, debit: 0n, credit: 0n, own: 0n, code: "" }
    one.amount += units(row.amount)
    const own = foreign.get(factKey(row))
    if (own) { one.own += units(own.amount); one.code = own.code }
    one.debit += pieces(debit.quantity ?? "0")
    one.credit += pieces(credit.quantity ?? "0")
    merged.set(key, one)
  }
  const entries = [...merged.values()].map(({ entry, amount, debit, credit, own, code }): BookEntry => ({
    ...entry, amount: fromUnits(amount, SCALE.money), ...(own === 0n ? {} : { currency: { code, amount: fromUnits(own, SCALE.money) } }),
    debit: { ...entry.debit, quantity: entry.debit.quantity === null ? null : fromUnits(debit, SCALE.quantity) }, credit: { ...entry.credit, quantity: entry.credit.quantity === null ? null : fromUnits(credit, SCALE.quantity) },
  }))
  await nameSides(orgId, entries.flatMap((entry) => [entry.debit, entry.credit]))
  // The documents stand as the query gave them; inside one the entries go as the program lists them.
  const perDocument = new Map<string, BookEntry[]>()
  for (const entry of entries) perDocument.set(`${entry.date}|${entry.documentId}`, [...(perDocument.get(`${entry.date}|${entry.documentId}`) ?? []), entry])
  return [...perDocument.values()].flatMap((some) => some.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).map((entry, index) => ({ ...entry, n: index + 1 })))
}

/** Entries summed by what stands on both sides: what a balance and a turnover are counted from. `before` — of the days before the period. */
export interface SummedEntry { before: boolean; debit: BookSide; credit: BookSide; amount: string }

export async function readSums(orgId: string, asked: EntriesAsked & { /** The first day of the period; everything earlier is the opening balance. */ start: string }): Promise<SummedEntry[]> {
  await ensureAccountRules(orgId)
  const rows = (await prisma.$queryRaw`
    SELECT s."before", s."kind", s."itemId", s."itemGroupId", s."batchId", s."costItemId", s."vatRate", s."counterpartyId", s."contractId", s."baseId", s."ownId", s."placeId", s."otherPlaceId", s."cashFlowItemId", s."otherContractId", s."otherDocumentId", s."debitRole", s."creditRole", s."debit", s."credit", s."debitAbout", s."creditAbout",
           SUM(s."amount")::text AS "amount", SUM(s."debitQuantity")::text AS "debitQuantity", SUM(s."creditQuantity")::text AS "creditQuantity"
      FROM (SELECT x."date" < ${asked.start}::date AS "before", ${KNOWN}, x."amount", x."debitQuantity", x."creditQuantity"
              FROM (${entryRows(orgId, { ...asked, from: undefined })}) x ${withDocument(orgId)} WHERE true ${chosen(asked)}) s
     GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22`) as (Known & { before: boolean })[]
  const accounts = new Map((await readChart(orgId)).map((account) => [account.code, account]))
  const sums = rows.map((row): SummedEntry => ({ before: row.before, ...sidesOf(row, accounts), amount: row.amount }))
  await nameSides(orgId, sums.flatMap((sum) => [sum.debit, sum.credit]))
  return sums
}

/** What moved on each account: the debit less the credit before the period, and the two turnovers of the period. */
export interface AccountSum { code: string; opening: string; debit: string; credit: string }
export async function readAccountSums(orgId: string, asked: { start: string; to: string; legalEntityId?: string }): Promise<AccountSum[]> {
  await ensureAccountRules(orgId)
  return (await prisma.$queryRaw`
    SELECT s."code", COALESCE(SUM(s."signed") FILTER (WHERE s."before"), 0)::text AS "opening",
           COALESCE(SUM(s."signed") FILTER (WHERE NOT s."before" AND s."side" = 1), 0)::text AS "debit", COALESCE(SUM(-s."signed") FILTER (WHERE NOT s."before" AND s."side" = -1), 0)::text AS "credit"
      FROM (SELECT v."code", v."side", l."amount" * v."side" AS "signed", l."date" < ${asked.start}::date AS "before"
              FROM acc_ledger(${orgId}, ${FIRST_DAY}::date, ${asked.to}::date) l CROSS JOIN LATERAL (VALUES (l."debit", 1), (l."credit", -1)) v("code", "side")
             WHERE v."code" IS NOT NULL ${asked.legalEntityId ? Prisma.sql`AND l."legalEntityId" = ${asked.legalEntityId}` : Prisma.empty}) s
     GROUP BY s."code"`) as AccountSum[]
}
