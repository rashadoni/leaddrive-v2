/**
 * The three documents that follow an invoice in the database (ERP card 040; rules V-01, V-01a, V-04, V-04a, B-474, B-475, D-1.3–D-1.5, E-09): written,
 * posted, taken back and marked as every document of the books. What they are of — the counterparty, the contract, the
 * prices, the rates — is read from the invoice; its lines are held while a return of it is posted, so two people do not
 * return the same goods twice.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { saleVatMode } from "@/lib/erp/accounting-settings-store"
import { groupCodes } from "@/lib/erp/account-rules"
import { accountNames } from "@/lib/erp/account-rules-store"
import { readChart } from "@/lib/erp/chart-store"
import { readContracts } from "@/lib/erp/contracts-store"
import { isForeign } from "@/lib/erp/currency"
import { layersAt, readCostFrom } from "@/lib/erp/cost-store"
import { carriesCost } from "@/lib/erp/cost-layers"
import { fromUnits, SCALE, toUnits, type PriceMode, type VatRate } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { RETURN_KINDS, type DocumentState, type ReturnKind } from "@/lib/erp/documents"
import { eqaimeFields, keepEqaimeEntry } from "@/lib/erp/eqaime-numbers-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { bringBookTo, lockDebts, stockOn, type StockLine } from "@/lib/erp/posting-store"
import { returnMoney } from "@/lib/erp/return-facts"
import {
  CLAIM_ACCOUNT, confirmBy, repricedLine, RETURN_FORMS, RETURN_VAT_ACCOUNT, returnCommands, returnedLine, returnTotals, standingLine,
  type LineChange, type LineSums, type ReturnCommand, type ReturnFigures, type ReturnInput, type ReturnTotals, type SourceLine,
} from "@/lib/erp/returns"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

const decimal = (value: unknown, scale: number) => fromUnits(toUnits(String(value ?? "0"), scale), scale)
const money = (value: unknown) => decimal(value, SCALE.money)
const units = (text: string) => toUnits(text, SCALE.money)
const isoDay = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)

// The invoice

interface SourceHead {
  id: string; kind: "sale" | "receipt"; operation: string | null; number: string; date: Date; state: DocumentState; legalEntityId: string; counterpartyId: string | null; contractId: string | null; warehouseId: string | null
  priceMode: PriceMode; incomingNumber: string; incomingDate: Date | null; currency: string; vatInCost: boolean
}
const SOURCE = { vatInCost: true, currency: true, id: true, kind: true, operation: true, number: true, date: true, state: true, legalEntityId: true, counterpartyId: true, contractId: true, warehouseId: true, priceMode: true, incomingNumber: true, incomingDate: true } as const
async function sourceOf(db: Tx, orgId: string, kind: ReturnKind, id: string): Promise<SourceHead> {
  const row: SourceHead | null = await db.erpDocument.findFirst({ where: { organizationId: orgId, id, kind: RETURN_FORMS[kind].source }, select: SOURCE })
  // An act of services brought no goods: there is nothing to return of it.
  if (!row || row.operation === "services") throw new ErpRefusal("RETURN_SOURCE_NOT_FOUND", 404, { field: "sourceId" })
  if (row.state !== "posted") throw new ErpRefusal("RETURN_SOURCE_NOT_POSTED", 409, { field: "sourceId" })
  // A return in currency has not been seen in the program (card 047j): it is refused, not guessed.
  if (isForeign(row.currency)) throw new ErpRefusal("CONTRACT_CURRENCY", 409, { field: "sourceId", currency: row.currency })
  return row
}

interface LineRow {
  documentId: string; lineNo: number; itemId: string; quantity: unknown; price: unknown; amount: unknown; vatRate: string; vat: unknown; total: unknown
  sourceLineNo: number | null; priceBefore: unknown; amountBefore: unknown; vatBefore: unknown; totalBefore: unknown
}
const sums = (row: { amount: unknown; vat: unknown; total: unknown }): LineSums => ({ amount: money(row.amount), vat: decimal(row.vat, SCALE.lineVat), total: money(row.total) })
const beforeOf = (row: LineRow): LineSums | null => (row.priceBefore === null ? null : sums({ amount: row.amountBefore, vat: row.vatBefore, total: row.totalBefore }))

/** The lines of an invoice as they stand after every posted document that followed it but the one that asks. */
async function standingLines(db: Tx, orgId: string, sourceId: string, without: string | null): Promise<SourceLine[]> {
  const [every, after] = await Promise.all([
    db.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: sourceId }, orderBy: { lineNo: "asc" } }) as Promise<LineRow[]>,
    db.erpDocument.findMany({
      where: { organizationId: orgId, basedOnId: sourceId, kind: { in: [...RETURN_KINDS] }, state: "posted", ...(without ? { id: { not: without } } : {}) }, select: { id: true }, orderBy: [{ date: "asc" }, { number: "asc" }],
    }) as Promise<{ id: string }[]>,
  ])
  // Goods go back; a service of the same invoice has been given (rule B-908).
  const services = new Set(((await db.product.findMany({ where: { organizationId: orgId, id: { in: every.map((line) => line.itemId) }, erpKind: "services" }, select: { id: true } })) as { id: string }[]).map((one) => one.id))
  const lines = every.filter((line) => !services.has(line.itemId))
  const rows: LineRow[] = after.length ? await db.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: after.map((one) => one.id) } } }) : []
  const changes = after.flatMap(({ id }) => rows.filter((row) => row.documentId === id && row.sourceLineNo !== null).map((row): LineChange => ({
    lineNo: row.sourceLineNo!, quantity: decimal(row.quantity, SCALE.quantity), price: decimal(row.price, SCALE.priceKept), after: sums(row), before: beforeOf(row),
  })))
  return lines.map((row) => standingLine({ lineNo: row.lineNo, itemId: row.itemId, quantity: decimal(row.quantity, SCALE.quantity), price: decimal(row.price, SCALE.priceKept), vatRate: row.vatRate as VatRate, ...sums(row) }, changes))
}

/** What was still to be paid of an invoice at a moment: a return of the same second with a larger number comes after it. */
async function debtAt(db: Tx, orgId: string, side: "customer" | "supplier", sourceId: string, at: { date: string; number: string; without: string }): Promise<string> {
  const [row] = (await db.$queryRaw`
    SELECT COALESCE(SUM(l."amount"), 0)::text AS "left" FROM "erp_settlements" l JOIN "erp_documents" w ON w."organizationId" = l."organizationId" AND w."id" = l."documentId"
     WHERE l."organizationId" = ${orgId} AND l."side" = ${side} AND l."debtKind" = 'debt' AND l."settlementDocumentId" = ${sourceId} AND l."documentId" <> ${at.without}
       AND (l."date" < ${at.date}::timestamp OR l."date" = ${at.date}::timestamp AND w."number" < ${at.number})`) as { left: string }[]
  return money(row?.left)
}

// Choosing the invoice

export interface ReturnSourceRow { id: string; number: string; date: string; incomingNumber: string; counterpartyId: string; counterpartyName: string; goods: number; total: string; left: string; /** Something of it went back already. */ returned: boolean }
const SOURCES = 20
/** The invoices a document of this kind is made from: the latest first, by the name of the counterparty or a number. */
export async function readReturnSources(orgId: string, kind: ReturnKind, asked: { search?: string; legalEntityId?: string } = {}): Promise<ReturnSourceRow[]> {
  const like = `%${(asked.search ?? "").trim().replace(/[\\%_]/g, "\\$&")}%`
  const { source, side } = RETURN_FORMS[kind]
  const rows = (await prisma.$queryRaw`
    SELECT d."id", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", d."incomingNumber", COALESCE(d."counterpartyId", '') AS "counterpartyId", COALESCE(c."name", '') AS "counterpartyName",
           COALESCE(l."goods", 0)::int AS "goods", COALESCE(l."total", 0)::text AS "total", COALESCE(s."left", 0)::text AS "left",
           EXISTS (SELECT 1 FROM "erp_documents" r WHERE r."organizationId" = d."organizationId" AND r."basedOnId" = d."id" AND r."kind" IN (${Prisma.join([...RETURN_KINDS])}) AND r."state" = 'posted') AS "returned"
      FROM "erp_documents" d
      LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
      LEFT JOIN LATERAL (SELECT COUNT(DISTINCT x."itemId") FILTER (WHERE y."erpKind" IS DISTINCT FROM 'services') AS "goods", SUM(x."total") AS "total" FROM "erp_document_lines" x LEFT JOIN "products" y ON y."organizationId" = x."organizationId" AND y."id" = x."itemId" WHERE x."organizationId" = d."organizationId" AND x."documentId" = d."id") l ON true
      LEFT JOIN LATERAL (SELECT SUM(x."amount") AS "left" FROM "erp_settlements" x WHERE x."organizationId" = d."organizationId" AND x."settlementDocumentId" = d."id" AND x."side" = ${side} AND x."debtKind" = 'debt') s ON true
     WHERE d."organizationId" = ${orgId} AND d."kind" = ${source} AND d."state" = 'posted' AND d."operation" IS DISTINCT FROM 'services' AND l."goods" > 0 AND d."currency" = 'AZN' AND (${asked.legalEntityId ?? ""} = '' OR d."legalEntityId" = ${asked.legalEntityId ?? ""})
       AND (${like} = '%%' OR c."name" ILIKE ${like} OR d."number" ILIKE ${like} OR d."incomingNumber" ILIKE ${like})
     ORDER BY d."date" DESC, d."number" DESC LIMIT ${SOURCES}`) as ReturnSourceRow[]
  return rows.map((row) => ({ ...row, total: money(row.total), left: money(row.left) }))
}

// What the screen needs of the invoice

export interface ReturnGoods extends SourceLine {
  itemName: string; unit: string
  /** On the warehouse now, and the batches that would leave, the earliest first: of a return to a supplier. */
  stock: string | null; batches: { number: string; date: string; quantity: string }[]
}
export interface ReturnSource {
  kind: ReturnKind; now: string
  document: { id: string; kind: "sale" | "receipt"; number: string; date: string; incomingNumber: string; incomingDate: string | null }
  legalEntityId: string; legalEntityName: string; counterpartyId: string; counterpartyName: string; contractId: string; contractName: string
  warehouseId: string | null; warehouses: { id: string; name: string }[]; priceMode: PriceMode; lines: ReturnGoods[]
  /** The invoice has its VAT in the cost: nothing of it is restored, and no account is asked for (rule A-13). */
  vatInCost: boolean
  /** What is still to be paid of the invoice, without this document. */
  debt: string
  /** The VAT of the supplier's invoice that is in the budget already (rule B-475). */
  vatTaken: string
  /** «Выделение НДС из дохода» on the day of the sale. */
  split: boolean
  /** The accounts «Счёт НДС» of a return is chosen from: the ones the VAT of purchases stands on. */
  vatAccounts: { code: string; name: string }[]
}
export async function readReturnSource(orgId: string, kind: ReturnKind, sourceId: string, without: { id: string; date: string; number: string; warehouseId: string | null } | null = null): Promise<ReturnSource> {
  const source = await sourceOf(prisma, orgId, kind, sourceId)
  const now = await organizationNow(orgId)
  const { side, goods } = RETURN_FORMS[kind]
  const lines = await standingLines(prisma, orgId, sourceId, without?.id ?? null)
  const items = [...new Set(lines.map((line) => line.itemId))]
  const at = { date: without?.date ?? now, number: without?.number ?? "\uffff", without: without?.id ?? "" }
  const warehouseId = without?.warehouseId ?? source.warehouseId
  const [entity, party, contracts, warehouses, products, debt, [taken], mode, costFrom, chart] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: source.legalEntityId }, select: { name: true } }) as Promise<{ name: string } | null>,
    prisma.company.findFirst({ where: { organizationId: orgId, id: source.counterpartyId ?? "" }, select: { name: true } }) as Promise<{ name: string } | null>,
    readContracts(orgId, { ids: source.contractId ? [source.contractId] : [] }),
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<{ id: string; name: string }[]>,
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: items } }, select: { id: true, name: true, unit: true } }) as Promise<{ id: string; name: string; unit: string | null }[]>,
    debtAt(prisma, orgId, side, sourceId, at),
    (side === "supplier" ? prisma.$queryRaw`SELECT COALESCE(SUM("vat"), 0)::text AS "vat" FROM "erp_vat_events" WHERE "organizationId" = ${orgId} AND "settlementDocumentId" = ${sourceId} AND "side" = 'purchase' AND "event" = 'recognized' AND "documentId" <> ${at.without}` : [{ vat: "0" }]) as Promise<{ vat: string }[]> | { vat: string }[],
    kind === "customer_return" ? saleVatMode(prisma, orgId, source.legalEntityId, wallClock(source.date).slice(0, 10)) : null,
    readCostFrom(prisma, orgId), goods ? readChart(orgId) : [],
  ])
  const groups = groupCodes(chart)
  const product = new Map(products.map((row) => [row.id, row]))
  const leaves = goods === "out"
  const [stock, layers] = await Promise.all([
    leaves && warehouseId ? stockOn(prisma, orgId, { legalEntityId: source.legalEntityId, warehouseId, at: at.date }, items) : new Map<string, string>(),
    leaves && carriesCost(costFrom, kind, at.date) ? layersAt(prisma, orgId, { legalEntityId: source.legalEntityId, date: at.date, without: at.without }, items) : new Map(),
  ])
  const batchIds = [...new Set([...layers.values()].flat().map((one) => one.layerId as string))]
  const papers: { id: string; number: string; date: Date }[] = batchIds.length ? await prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: batchIds } }, select: { id: true, number: true, date: true } }) : []
  const paper = new Map(papers.map((row) => [row.id, row]))
  return {
    kind, now, document: { id: source.id, kind: source.kind, number: source.number, date: wallClock(source.date), incomingNumber: source.incomingNumber, incomingDate: isoDay(source.incomingDate) },
    legalEntityId: source.legalEntityId, legalEntityName: entity?.name ?? "", counterpartyId: source.counterpartyId ?? "", counterpartyName: party?.name ?? "", contractId: source.contractId ?? "", contractName: contracts[0]?.name ?? "",
    warehouseId, warehouses, priceMode: source.priceMode, debt, vatTaken: money(taken?.vat), split: mode?.split === true, vatInCost: source.vatInCost, vatAccounts: chart.filter((one) => one.code.startsWith("241.") && !groups.has(one.code)).map(({ code, name }) => ({ code, name })),
    lines: lines.map((line) => ({
      ...line, itemName: product.get(line.itemId)?.name ?? "", unit: product.get(line.itemId)?.unit ?? "", stock: leaves ? stock.get(line.itemId) ?? "0.000" : null,
      batches: (layers.get(line.itemId) ?? []).flatMap((one: { layerId: string; quantity: bigint }) => { const from = paper.get(one.layerId); return from ? [{ number: from.number, date: wallClock(from.date), quantity: fromUnits(one.quantity, SCALE.quantity) }] : [] }),
    })),
  }
}

// Reading a document

export interface ReturnLineCard { lineNo: number; itemId: string; itemName: string; unit: string; quantity: string; price: string; vatRate: VatRate; amount: string; vat: string; total: string; before: (LineSums & { price: string }) | null; /** What the goods cost, once it is posted. */ cost: string | null }
export interface ReturnGlance {
  id: string; kind: ReturnKind; number: string; date: string; state: DocumentState; legalEntityId: string; legalEntityName: string; counterpartyId: string; counterpartyName: string; total: string
  sourceNumber: string; incomingNumber: string; confirmedOn: string | null
  /** What is still to be given back — by us to the buyer, by the supplier to us —, or an advance no invoice took yet. */
  left: string
}
export interface ReturnCard extends Omit<ReturnGlance, "sourceNumber"> {
  source: ReturnSource; totals: ReturnTotals; warehouseId: string | null; comment: string; vatAccount: string | null; vatAccountName: string; restoreVat: boolean; incomingDate: string | null; confirmBy: string
  /** What of the invoice was paid when it was posted: it stands on this document. */
  paid: string; lines: ReturnLineCard[]; commands: ReturnCommand[]; authorName: string; updatedAt: string
}
interface Head {
  id: string; kind: ReturnKind; number: string; date: Date; state: DocumentState; legalEntityId: string; counterpartyId: string; contractId: string; warehouseId: string | null; basedOnId: string; priceMode: PriceMode; comment: string
  vatAccount: string | null; restoreVat: boolean; incomingNumber: string; incomingDate: Date | null; confirmedOn: Date | null; authorId: string; updatedAt: Date; postingNo: number
}
const rowsOf = (db: Tx, orgId: string, ids: readonly string[]): Promise<LineRow[]> => db.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: [...ids] } }, orderBy: [{ documentId: "asc" }, { lineNo: "asc" }] })
const totalsOf = (rows: readonly LineRow[]) => returnTotals(rows.map((row) => ({ after: sums(row), before: beforeOf(row) })))

/** What stands on these documents themselves: what they opened, and what of it is left. */
async function standsOn(orgId: string, ids: readonly string[]): Promise<Map<string, { opened: string; left: string }>> {
  const rows = ids.length ? ((await prisma.$queryRaw`
    SELECT "settlementDocumentId" AS "id", COALESCE(SUM("amount") FILTER (WHERE "documentId" = "settlementDocumentId"), 0)::text AS "opened", SUM("amount")::text AS "left"
      FROM "erp_settlements" WHERE "organizationId" = ${orgId} AND "debtKind" = 'advance' AND "settlementDocumentId" IN (${Prisma.join([...ids])}) GROUP BY 1`) as { id: string; opened: string; left: string }[]) : []
  return new Map(rows.map((row) => [row.id, { opened: money(row.opened), left: money(row.left) }]))
}

const LIST_LIMIT = 500
export async function listReturns(orgId: string, asked: { legalEntityId?: string; kind?: ReturnKind; limit?: number } = {}): Promise<{ documents: ReturnGlance[]; more: boolean }> {
  const most = asked.limit ?? LIST_LIMIT
  const rows: Head[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind: asked.kind ?? { in: [...RETURN_KINDS] }, ...(asked.legalEntityId ? { legalEntityId: asked.legalEntityId } : {}) }, orderBy: [{ date: "desc" }, { number: "desc" }], take: most + 1,
  })
  const shown = rows.slice(0, most)
  const ids = <T>(values: (T | null)[]) => [...new Set(values.filter((one): one is T => Boolean(one)))]
  const [lines, stands, entities, parties, sources] = await Promise.all([
    shown.length ? rowsOf(prisma, orgId, shown.map((row) => row.id)) : [], standsOn(orgId, shown.map((row) => row.id)),
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids(shown.map((row) => row.counterpartyId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: ids(shown.map((row) => row.basedOnId)) } }, select: { id: true, number: true } }) as Promise<{ id: string; number: string }[]>,
  ])
  const nameOf = (list: readonly { id: string; name: string }[], id: string) => list.find((one) => one.id === id)?.name ?? ""
  return {
    documents: shown.map((row) => ({
      id: row.id, kind: row.kind, number: row.number, date: wallClock(row.date), state: row.state, legalEntityId: row.legalEntityId, legalEntityName: nameOf(entities, row.legalEntityId), counterpartyId: row.counterpartyId, counterpartyName: nameOf(parties, row.counterpartyId),
      total: totalsOf(lines.filter((line) => line.documentId === row.id)).total, sourceNumber: sources.find((one) => one.id === row.basedOnId)?.number ?? "", incomingNumber: row.incomingNumber, confirmedOn: isoDay(row.confirmedOn), left: stands.get(row.id)?.left ?? "0.00",
    })),
    more: rows.length > most,
  }
}

export async function readReturn(orgId: string, kind: ReturnKind, id: string): Promise<ReturnCard> {
  const head: Head | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind, id } })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const date = wallClock(head.date)
  const [rows, source, author, stands, costs, names] = await Promise.all([
    rowsOf(prisma, orgId, [id]), readSourceAnyway(orgId, kind, head.basedOnId, { id, date, number: head.number, warehouseId: head.warehouseId }),
    (head.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: head.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
    standsOn(orgId, [id]),
    prisma.$queryRaw`SELECT "itemId", SUM("amount")::text AS "amount" FROM "wh_value_entries" WHERE "organizationId" = ${orgId} AND "documentId" = ${id} GROUP BY 1` as Promise<{ itemId: string; amount: string }[]>,
    head.vatAccount ? accountNames(orgId, [head.vatAccount]) : ({} as Record<string, string>),
  ])
  const goods = new Map(source.lines.map((line) => [line.lineNo, line]))
  // The cost of a sale is taken back below zero; on the document it is what the goods cost.
  const cost = new Map(costs.map((row) => [row.itemId, money(row.amount).replace("-", "")]))
  const totals = totalsOf(rows), stand = stands.get(id) ?? { opened: "0.00", left: "0.00" }
  return {
    id, kind, number: head.number, date, state: head.state, legalEntityId: head.legalEntityId, legalEntityName: source.legalEntityName, counterpartyId: head.counterpartyId, counterpartyName: source.counterpartyName, total: totals.total, totals,
    source, warehouseId: head.warehouseId, comment: head.comment, vatAccount: head.vatAccount, vatAccountName: names[head.vatAccount ?? ""] ?? "", restoreVat: head.restoreVat,
    incomingNumber: head.incomingNumber, incomingDate: isoDay(head.incomingDate), confirmedOn: isoDay(head.confirmedOn), confirmBy: confirmBy({ incomingDate: isoDay(head.incomingDate), date }), paid: stand.opened, left: stand.left,
    lines: rows.map((row) => {
      const before = beforeOf(row), own = goods.get(row.sourceLineNo ?? 0)
      return {
        lineNo: row.sourceLineNo ?? row.lineNo, itemId: row.itemId, itemName: own?.itemName ?? "", unit: own?.unit ?? "", quantity: decimal(row.quantity, SCALE.quantity), price: decimal(row.price, SCALE.priceKept), vatRate: row.vatRate as VatRate, ...sums(row),
        before: before && { ...before, price: decimal(row.priceBefore, SCALE.priceKept) }, cost: head.state === "posted" ? cost.get(row.itemId) ?? null : null,
      }
    }),
    commands: returnCommands(head.state), authorName: author?.name ?? "", updatedAt: head.updatedAt.toISOString(),
  }
}
/** An invoice taken back after a return of it was posted does not close the return to whoever reads it. */
async function readSourceAnyway(orgId: string, kind: ReturnKind, sourceId: string, without: { id: string; date: string; number: string; warehouseId: string | null }): Promise<ReturnSource> {
  try {
    return await readReturnSource(orgId, kind, sourceId, without)
  } catch (error) {
    if (!(error instanceof ErpRefusal) || error.code !== "RETURN_SOURCE_NOT_POSTED") throw error
    const head = (await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id: sourceId }, select: SOURCE })) as SourceHead
    const [entity, party, now] = await Promise.all([
      prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: head.legalEntityId }, select: { name: true } }) as Promise<{ name: string } | null>,
      prisma.company.findFirst({ where: { organizationId: orgId, id: head.counterpartyId ?? "" }, select: { name: true } }) as Promise<{ name: string } | null>, organizationNow(orgId),
    ])
    const rows = await rowsOf(prisma, orgId, [without.id])
    const products: { id: string; name: string; unit: string | null }[] = await prisma.product.findMany({ where: { organizationId: orgId, id: { in: rows.map((row) => row.itemId) } }, select: { id: true, name: true, unit: true } })
    return {
      kind, now, document: { id: head.id, kind: head.kind, number: head.number, date: wallClock(head.date), incomingNumber: head.incomingNumber, incomingDate: isoDay(head.incomingDate) }, legalEntityId: head.legalEntityId, legalEntityName: entity?.name ?? "",
      counterpartyId: head.counterpartyId ?? "", counterpartyName: party?.name ?? "", contractId: head.contractId ?? "", contractName: "", warehouseId: without.warehouseId, warehouses: [], priceMode: head.priceMode, debt: "0.00", vatTaken: "0.00", split: false, vatAccounts: [],
      lines: rows.map((row) => {
        const own = products.find((one) => one.id === row.itemId)
        return { lineNo: row.sourceLineNo ?? row.lineNo, itemId: row.itemId, itemName: own?.name ?? "", unit: own?.unit ?? "", quantity: "0.000", sold: decimal(row.quantity, SCALE.quantity), price: decimal(row.price, SCALE.priceKept), vatRate: row.vatRate as VatRate, amount: "0.00", vat: "0.0000", total: "0.00", stock: null, batches: [] }
      }),
    }
  }
}

// Writing

interface Counted { line: SourceLine; figures: ReturnFigures; before: SourceLine | null }
/** The asked lines against the invoice as it stands: how much, at what price, and no more than there is. */
function counted(kind: ReturnKind, source: readonly SourceLine[], asked: ReturnInput["lines"], mode: PriceMode): Counted[] {
  const seen = new Set<number>()
  for (const [index, one] of asked.entries()) {
    if (seen.has(one.lineNo) || !source.some((line) => line.lineNo === one.lineNo)) throw new ErpRefusal("INVALID", 400, { field: "lines", line: index + 1 })
    seen.add(one.lineNo)
  }
  return source.flatMap((line): Counted[] => {
    const one = asked.find((row) => row.lineNo === line.lineNo)
    if (kind === "receipt_correction") {
      // Every line of the invoice stands in a correction, changed or not: «до изменения» and «надо».
      if (toUnits(line.quantity, SCALE.quantity) <= 0n) return []
      const figures = repricedLine(line, one?.price ?? line.price, mode)
      if ("problem" in figures) throw new ErpRefusal("RETURN_LINE", 400, { line: line.lineNo, problem: figures.problem })
      return [{ line, figures, before: line }]
    }
    const figures = returnedLine(line, one?.quantity || "0", mode)
    if ("problem" in figures) throw new ErpRefusal(figures.problem === "tooMuch" ? "RETURN_TOO_MUCH" : "RETURN_LINE", figures.problem === "tooMuch" ? 409 : 400, { line: line.lineNo, problem: figures.problem, left: line.quantity })
    return toUnits(figures.quantity, SCALE.quantity) === 0n ? [] : [{ line, figures, before: null }]
  })
}
const lineData = (orgId: string, documentId: string, lines: readonly Counted[]) => lines.map(({ line, figures, before }, index) => ({
  organizationId: orgId, documentId, lineNo: index + 1, sourceLineNo: line.lineNo, itemId: line.itemId, quantity: figures.quantity, price: figures.price, amount: figures.amount, vatRate: line.vatRate, vat: figures.vat, total: figures.total,
  ...(before ? { priceBefore: before.price, amountBefore: before.amount, vatBefore: before.vat, totalBefore: before.total } : {}),
}))

interface Locked { state: DocumentState; updatedAt: Date; postingNo: number; basedOnId: string }
async function lockReturn(tx: Tx, orgId: string, kind: ReturnKind, id: string): Promise<Locked> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [locked] = (await tx.$queryRaw`
    SELECT "state", "updatedAt", "postingNo", "basedOnId" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${kind} AND "id" = ${id} FOR UPDATE`) as Locked[]
  if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return locked
}

/** Posts the locked document as it is written now, on a day of its own (rules V-01a, V-04, B-474, B-475). */
async function postLocked(tx: Tx, orgId: string, userId: string, kind: ReturnKind, id: string, now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as Head
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const { side, goods } = RETURN_FORMS[kind]
  // The returns of one invoice are posted one after another: what one of them takes the next does not find.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_returns:${orgId}:${head.basedOnId}`}))`
  const source = await sourceOf(tx, orgId, kind, head.basedOnId)
  const date = wallClock(head.date), sourceDate = wallClock(source.date)
  if (date < sourceDate) throw new ErpRefusal("RETURN_BEFORE_SOURCE", 409, { field: "date", at: sourceDate })
  if (goods && !head.warehouseId) throw new ErpRefusal("REQUIRED", 400, { field: "warehouseId" })
  const rows = await rowsOf(tx, orgId, [id])
  if (!rows.length) throw new ErpRefusal("REQUIRED", 400, { field: "lines" })
  // «Поле «Счёт НДС» не заполнено» (rule V-04a): nothing puts it there but the accountant.
  if (goods && !head.vatAccount && !source.vatInCost) throw new ErpRefusal("REQUIRED", 400, { field: "vatAccount" })
  const standing = new Map((await standingLines(tx, orgId, source.id, id)).map((line) => [line.lineNo, line]))
  if (goods) for (const row of rows) {
    const left = standing.get(row.sourceLineNo ?? 0)?.quantity ?? "0.000"
    if (toUnits(decimal(row.quantity, SCALE.quantity), SCALE.quantity) > toUnits(left, SCALE.quantity)) throw new ErpRefusal("RETURN_TOO_MUCH", 409, { line: row.sourceLineNo ?? row.lineNo, left })
  }
  const lines = rows.map((row) => {
    const after = sums(row), before = beforeOf(row)
    // Bought with the VAT in the cost, it goes back with it: there is no VAT to restore (rule A-13).
    const tax = source.vatInCost ? 0n : units(money(after.vat)) - (before ? units(money(before.vat)) : 0n)
    const total = units(after.total) - (before ? units(before.total) : 0n)
    return { itemId: row.itemId, quantity: decimal(row.quantity, SCALE.quantity), vatRate: row.vatRate, vat: fromUnits(tax, SCALE.money), net: fromUnits(total - tax, SCALE.money) }
  })
  await lockDebts(tx, orgId, [{ legalEntityId: head.legalEntityId, side, counterpartyId: head.counterpartyId }])
  const debt = await debtAt(tx, orgId, side, source.id, { date, number: head.number, without: id })
  const split = kind === "customer_return" && (await saleVatMode(tx, orgId, head.legalEntityId, sourceDate.slice(0, 10))).split
  const said = returnMoney({
    kind, id, legalEntityId: head.legalEntityId, counterpartyId: head.counterpartyId, contractId: head.contractId, date, sourceId: source.id, sourceDay: sourceDate.slice(0, 10), vatAccount: head.vatAccount ?? "", restoreVat: head.restoreVat,
  }, lines, { split, debt })
  const wanted: StockLine[] = goods ? lines.map((line, index) => ({ legalEntityId: head.legalEntityId, itemId: line.itemId, warehouseId: head.warehouseId!, date, direction: goods, quantity: line.quantity, lineNo: index + 1 })) : []
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date, kind: "return" }, wanted, now, said, {
    document: { id, kind, legalEntityId: head.legalEntityId, date, source: { id: source.id, day: sourceDate.slice(0, 10) } },
    lines: lines.map((line) => ({ itemId: line.itemId, quantity: goods ? line.quantity : "0", amount: line.net, account: kind === "supplier_return" ? CLAIM_ACCOUNT : "", costItemId: "" })),
  })
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  return postingNo
}
async function unpostLocked(tx: Tx, orgId: string, userId: string, id: string, locked: Locked, to: "draft" | "marked", now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { date: true } })) as { date: Date }
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: locked.postingNo, date: wallClock(head.date) }, [], now)
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, postingNo, updatedAt: new Date() } })
  return postingNo
}

export async function writeReturn(orgId: string, userId: string, kind: ReturnKind, input: ReturnInput & { updatedAt?: string }, id?: string): Promise<ReturnCard> {
  const pressed = await pressedBefore(orgId, input.key)
  if (pressed) return readReturn(orgId, kind, pressed.documentId)
  const stood: Head | null = id ? await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind, id } }) : null
  if (id && !stood) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  if (stood && stood.basedOnId !== input.sourceId) throw new ErpRefusal("INVALID", 400, { field: "sourceId" })
  const source = await sourceOf(prisma, orgId, kind, input.sourceId)
  // A return that waits for a counterparty or a contract has an invoice that was posted without them: there is none.
  if (!source.counterpartyId || !source.contractId) throw new ErpRefusal("RETURN_SOURCE_NOT_FOUND", 404, { field: "sourceId" })
  const { goods } = RETURN_FORMS[kind]
  const warehouseId = goods ? (input.warehouseId === undefined ? stood?.warehouseId ?? source.warehouseId : input.warehouseId) : null
  if (warehouseId && !(await prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: warehouseId }, select: { id: true } }))) throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404, { field: "warehouseId" })
  const vatAccount = !goods ? null : input.vatAccount === undefined ? stood ? stood.vatAccount : kind === "customer_return" ? RETURN_VAT_ACCOUNT : null : input.vatAccount || null
  if (vatAccount && vatAccount !== RETURN_VAT_ACCOUNT) {
    const chart = await readChart(orgId)
    if (groupCodes(chart).has(vatAccount) || !chart.some((one) => one.code === vatAccount)) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { field: "vatAccount", account: vatAccount })
  }
  const now = await organizationNow(orgId)
  const date = input.date ?? (stood ? wallClock(stood.date) : now)
  const year = Number(date.slice(0, 4))
  const lines = counted(kind, await standingLines(prisma, orgId, source.id, id ?? null), input.lines, source.priceMode)
  const fields = {
    date: asWallClock(date), priceMode: source.priceMode, comment: input.comment, warehouseId, vatAccount, restoreVat: kind === "receipt_correction" ? input.restoreVat ?? stood?.restoreVat ?? true : false,
    counterpartyId: source.counterpartyId, contractId: source.contractId, vatInCost: source.vatInCost && kind !== "customer_return", ...eqaimeFields(input),
  }
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId: string
      let state: DocumentState = "draft"
      if (!id) {
        const row: { id: string } = await tx.erpDocument.create({
          data: { organizationId: orgId, kind, legalEntityId: source.legalEntityId, number: await nextNumber(tx, orgId, source.legalEntityId, kind, year), numberYear: year, authorId: userId, basedOnId: source.id, ...fields }, select: { id: true },
        })
        documentId = row.id
      } else {
        const locked = await lockReturn(tx, orgId, kind, id)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
        state = locked.state
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...fields, updatedAt: new Date() } })
        await tx.erpDocumentLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        documentId = id
      }
      if (lines.length) await tx.erpDocumentLine.createMany({ data: lineData(orgId, documentId, lines) })
      await keepEqaimeEntry(tx, orgId, userId, documentId, stood ?? { incomingNumber: "", incomingDate: null })
      if (input.post || state === "posted") await keepReceipt(tx, orgId, input.key, documentId, "post", await postLocked(tx, orgId, userId, kind, documentId, now))
      return documentId
    })
  } catch (error) {
    if (isPrisma(error, "P2002") && input.key) {
      const first = await pressedBefore(orgId, input.key)
      if (first) return readReturn(orgId, kind, first.documentId)
    }
    throw error
  }
  const card = await readReturn(orgId, kind, written)
  await logAudit(orgId, id ? "update" : "create", `erp_document_${kind}`, written, card.number, {
    ...(stood ? { oldValue: { date: wallClock(stood.date), state: stood.state } } : {}), newValue: { date: card.date, state: card.state, total: card.total, sourceId: source.id, lines: card.lines.length }, userId,
  })
  return card
}

export async function pressReturn(orgId: string, userId: string, kind: ReturnKind, id: string, action: "post" | "unpost" | "mark" | "unmark", key?: string): Promise<ReturnCard> {
  const pressed = await pressedBefore(orgId, key)
  if (pressed) return readReturn(orgId, kind, pressed.documentId)
  const now = await organizationNow(orgId)
  let from = ""
  try {
    await inTransaction(async (tx: Tx) => {
      const locked = await lockReturn(tx, orgId, kind, id)
      from = locked.state
      const state = (to: DocumentState) => tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, updatedAt: new Date() } })
      let postingNo = locked.postingNo
      if (action === "post") postingNo = await postLocked(tx, orgId, userId, kind, id, now)
      else if (action === "unpost" && locked.state === "posted") postingNo = await unpostLocked(tx, orgId, userId, id, locked, "draft", now)
      else if (action === "mark" && locked.state === "posted") postingNo = await unpostLocked(tx, orgId, userId, id, locked, "marked", now)
      else if (action === "mark" && locked.state === "draft") await state("marked")
      else if (action === "unmark" && locked.state === "marked") await state("draft")
      await keepReceipt(tx, orgId, key, id, action === "unmark" ? "mark" : action, postingNo)
    })
  } catch (error) {
    if (!(isPrisma(error, "P2002") && key)) throw error
  }
  const card = await readReturn(orgId, kind, id)
  if (from && from !== card.state) await logAudit(orgId, "update", `erp_document_${kind}`, id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}
