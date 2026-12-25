/**
 * The incoming e-qaimə as «Склад» receives them (ERP card 024a): read from what «Финансы» has loaded — nothing is taken
 * from the portal here (rule E-01) — with what each supplier calls our items. The receipt itself is written by the one
 * writer of documents (documents-store); this file finds, asks, remembers and holds the invoice.
 */
import { prisma, logAudit } from "@/lib/prisma"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { createCounterparty } from "@/lib/erp/counterparties-store"
import { fromUnits, SCALE, toUnits, type PriceMode } from "@/lib/erp/document-math"
import { incomingNumberOf } from "@/lib/erp/documents"
import {
  differences, expectedLines, goodsLines, invoiceTotal, isCancelled, likelyItems, linesOfInvoice, outsideLines, receiptRefusalOf, supplierKeyOf, wordsKey,
  type EqaimeGlance, type ExpectedLine, type IncomingCard, type IncomingLine, type IncomingList, type IncomingRow, type IncomingView, type LineAnswer, type ReceiptGlance, type SupplierLine,
} from "@/lib/erp/eqaime-receipt"
import { organizationClock, organizationNow } from "@/lib/erp/organization-clock"
import type { FilledLine } from "@/lib/erp/sale-invoice"
import { HOME_COUNTRY } from "@/lib/erp/warehouses"
import { DEAD_E_QAIME_STATUSES } from "@/lib/finance/e-qaime-analysis"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

interface InvoiceRow {
  id: string; ownVoen: string; direction: string; serialNumber: string; kind: string | null; status: string; issuedAt: Date
  counterpartyVoen: string | null; counterpartyName: string; counterpartyCompanyId: string | null; counterpartyCompany: { name: string } | null
  netAmount: unknown; vatAmount: unknown; totalAmount: unknown; items: unknown; billId: string | null
}
const INVOICE = {
  id: true, ownVoen: true, direction: true, serialNumber: true, kind: true, status: true, issuedAt: true, counterpartyVoen: true, counterpartyName: true,
  counterpartyCompanyId: true, counterpartyCompany: { select: { name: true } }, netAmount: true, vatAmount: true, totalAmount: true, items: true, billId: true,
} as const

/** The list looks this far back unless asked for older ones: what came in before «Склад» was begun is not waited for. */
export const INCOMING_DAYS = 90
const ROWS = 400, REFUSED = 8

interface Said { itemId: string | null; factor: string }
const memoryKey = (supplierKey: string, words: { nameKey: string; unitKey: string }) => [supplierKey, words.nameKey, words.unitKey].join("|")
const plainFactor = (value: unknown) => { const text = String(value); return text.includes(".") ? text.replace(/\.?0+$/, "") : text }

/** What was said of the lines of these suppliers. */
async function remembered(orgId: string, supplierKeys: readonly string[]): Promise<Map<string, Said>> {
  if (!supplierKeys.length) return new Map()
  const rows: { supplierKey: string; nameKey: string; unitKey: string; itemId: string | null; factor: unknown }[] = await prisma.erpSupplierItem.findMany({
    where: { organizationId: orgId, supplierKey: { in: [...new Set(supplierKeys)] } }, select: { supplierKey: true, nameKey: true, unitKey: true, itemId: true, factor: true },
  })
  return new Map(rows.map((row) => [memoryKey(row.supplierKey, row), { itemId: row.itemId, factor: plainFactor(row.factor) }]))
}
const answersOf = (invoice: InvoiceRow, lines: readonly SupplierLine[], memory: Map<string, Said>): LineAnswer[] => goodsLines(lines).flatMap((line) => {
  const said = memory.get(memoryKey(supplierKeyOf(invoice), wordsKey(line)))
  return said ? [{ line: line.line, ...said }] : []
})

/** The receipts that stand on these invoices: one each, those marked for deletion left out (rule E-12v). */
async function receiptsOf(orgId: string, eqaimeIds: readonly string[]): Promise<Map<string, ReceiptGlance>> {
  if (!eqaimeIds.length) return new Map()
  const rows: { id: string; number: string; date: Date; state: string; authorId: string; eqaimeId: string }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, eqaimeId: { in: [...eqaimeIds] }, state: { not: "marked" } }, select: { id: true, number: true, date: true, state: true, authorId: true, eqaimeId: true },
  })
  const people: { id: string; name: string | null }[] = rows.length
    ? await prisma.user.findMany({ where: { organizationId: orgId, id: { in: [...new Set(rows.map((row) => row.authorId))] } }, select: { id: true, name: true } })
    : []
  const nameOf = new Map(people.map((one) => [one.id, one.name ?? ""]))
  return new Map(rows.map((row) => [row.eqaimeId, {
    id: row.id, number: row.number, date: row.date.toISOString().slice(0, 19), state: row.state as ReceiptGlance["state"], authorName: nameOf.get(row.authorId) ?? "",
  }]))
}

const supplierName = (invoice: InvoiceRow) => (invoice.counterpartyCompany?.name || invoice.counterpartyName || invoice.counterpartyVoen || invoice.serialNumber).trim()

export async function readIncomingList(orgId: string, view: IncomingView, asked: { seesSums: boolean; legalEntityId?: string; older?: boolean; days?: number }): Promise<IncomingList> {
  const entity: { voen: string } | null = asked.legalEntityId ? await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: asked.legalEntityId }, select: { voen: true } }) : null
  const since = new Date(Date.now() - (asked.days ?? INCOMING_DAYS) * 86_400_000)
  const [invoices, clock, any]: [InvoiceRow[], (at: Date) => string, { id: string } | null] = await Promise.all([
    prisma.eQaimeInvoice.findMany({
      where: { organizationId: orgId, direction: "inbox", ...(entity?.voen ? { ownVoen: entity.voen } : {}), ...(asked.older ? {} : { issuedAt: { gte: since } }) },
      select: INVOICE, orderBy: [{ issuedAt: "desc" }, { serialNumber: "desc" }], take: ROWS,
    }),
    organizationClock(orgId),
    prisma.eQaimeInvoice.findFirst({ where: { organizationId: orgId, direction: "inbox" }, select: { id: true } }),
  ])
  const [memory, receipts] = await Promise.all([remembered(orgId, invoices.map(supplierKeyOf)), receiptsOf(orgId, invoices.map((one) => one.id))])
  const lists: Record<IncomingView, IncomingRow[]> = { waiting: [], accepted: [], outside: [] }
  const refused: IncomingRow[] = []
  for (const invoice of invoices) {
    const lines = linesOfInvoice(invoice.items)
    const answers = new Map(answersOf(invoice, lines, memory).map((one) => [one.line, one]))
    const goods = goodsLines(lines).filter((line) => answers.get(line.line)?.itemId !== null)
    const receipt = receipts.get(invoice.id) ?? null
    const refusal = receiptRefusalOf(invoice)
    const row: IncomingRow = {
      id: invoice.id, serial: invoice.serialNumber, day: clock(invoice.issuedAt).slice(0, 10), supplier: supplierName(invoice),
      goods: (goods.length ? goods : lines).slice(0, 2).map((line) => line.name), more: Math.max(0, (goods.length ? goods : lines).length - 2),
      total: asked.seesSums ? invoiceTotal(invoice.totalAmount) : null, asks: goods.filter((line) => !answers.has(line.line)).length, receipt, refusal,
    }
    if (receipt) lists.accepted.push(row)
    else if (refusal) { if (goodsLines(lines).length && refused.length < REFUSED) refused.push(row) }
    else (goods.length ? lists.waiting : lists.outside).push(row)
  }
  // Received and then taken back by the supplier: the warning stands before anything else.
  const taken = lists.accepted.filter((row) => row.refusal === "cancelled")
  return {
    rows: lists[view], counts: { waiting: lists.waiting.length, accepted: lists.accepted.length, outside: lists.outside.length },
    refused: [...taken, ...refused].slice(0, REFUSED), loaded: Boolean(any),
  }
}
/** How many invoices of the last month wait for their goods: the figure of the warehouse's panel. */
export const countIncoming = async (orgId: string, legalEntityId?: string): Promise<number> => (await readIncomingList(orgId, "waiting", { seesSums: false, legalEntityId, days: 31 })).counts.waiting

async function invoiceOf(orgId: string, id: string): Promise<InvoiceRow> {
  const invoice: InvoiceRow | null = await prisma.eQaimeInvoice.findFirst({ where: { organizationId: orgId, id }, select: INVOICE })
  if (!invoice) throw new ErpRefusal("EQAIME_NOT_FOUND", 404)
  return invoice
}
/** The company of the supplier: the one the invoice names, or the card with this VÖEN written later. */
async function companyOf(orgId: string, invoice: InvoiceRow): Promise<{ id: string; name: string } | null> {
  if (invoice.counterpartyCompanyId) return { id: invoice.counterpartyCompanyId, name: invoice.counterpartyCompany?.name ?? invoice.counterpartyName }
  if (!invoice.counterpartyVoen) return null
  return prisma.company.findFirst({ where: { organizationId: orgId, voen: invoice.counterpartyVoen }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } })
}
/** A receipt typed by hand with the invoice's number and tied to no invoice (rules E-12v, E-12g). */
async function similarReceipt(client: Tx, orgId: string, serial: string): Promise<{ id: string; number: string; date: string } | null> {
  if (!incomingNumberOf(serial)) return null
  const row: { id: string; number: string; date: Date } | null = await client.erpDocument.findFirst({
    where: { organizationId: orgId, kind: "receipt", state: { not: "marked" }, incomingNumber: serial, eqaimeId: null }, select: { id: true, number: true, date: true }, orderBy: { createdAt: "asc" },
  })
  return row && { id: row.id, number: row.number, date: row.date.toISOString().slice(0, 19) }
}

interface ItemRow { id: string; name: string; unit: string | null }
/** What there is of these items on all warehouses now: beside a name it says which one it is. */
async function stockOfItems(orgId: string, itemIds: readonly string[]): Promise<Map<string, string>> {
  if (!itemIds.length) return new Map()
  const rows = (await prisma.$queryRaw`
    SELECT "itemId", SUM(CASE WHEN "direction" = 'in' THEN "quantity" ELSE -"quantity" END)::text AS "stock"
      FROM "wh_stock_moves" WHERE "organizationId" = ${orgId} AND "itemId" = ANY(${[...itemIds]}) GROUP BY "itemId"`) as { itemId: string; stock: string }[]
  return new Map(rows.map((row) => [row.itemId, fromUnits(toUnits(row.stock, SCALE.quantity), SCALE.quantity)]))
}

export async function readIncoming(orgId: string, id: string, seesSums: boolean): Promise<IncomingCard> {
  const invoice = await invoiceOf(orgId, id)
  const lines = linesOfInvoice(invoice.items)
  const [memory, company, receipts, similar, items, clock]: [Map<string, Said>, { id: string; name: string } | null, Map<string, ReceiptGlance>, IncomingCard["similar"], ItemRow[], (at: Date) => string] = await Promise.all([
    remembered(orgId, [supplierKeyOf(invoice)]), companyOf(orgId, invoice), receiptsOf(orgId, [id]), similarReceipt(prisma, orgId, invoice.serialNumber),
    prisma.product.findMany({ where: { organizationId: orgId, isActive: true, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] }, select: { id: true, name: true, unit: true }, orderBy: { name: "asc" }, take: 5000 }),
    organizationClock(orgId),
  ])
  const answers = answersOf(invoice, lines, memory)
  const said = new Map(answers.map((one) => [one.line, one]))
  const likely = new Map(goodsLines(lines).map((line) => [line.line, likelyItems(line.name, items)]))
  // An item put away since then is still what was said: its name is read by itself.
  const missing = answers.flatMap((one) => (one.itemId && !items.some((item) => item.id === one.itemId) ? [one.itemId] : []))
  const away: ItemRow[] = missing.length ? await prisma.product.findMany({ where: { organizationId: orgId, id: { in: missing } }, select: { id: true, name: true, unit: true } }) : []
  const itemOf = new Map([...items, ...away].map((item) => [item.id, item]))
  const stock = await stockOfItems(orgId, [...new Set([...likely.values()].flat().map((item) => item.id))])
  const hidden = seesSums ? {} : { price: "0.00", amount: "0.00", total: "0.00" }
  return {
    id, serial: invoice.serialNumber, day: clock(invoice.issuedAt).slice(0, 10),
    supplier: { name: company?.name ?? invoice.counterpartyName, voen: invoice.counterpartyVoen ?? "", companyId: company?.id ?? null },
    refusal: receiptRefusalOf(invoice),
    lines: lines.map((line): IncomingLine => {
      const answer = said.get(line.line)
      const item = answer?.itemId ? itemOf.get(answer.itemId) : undefined
      return {
        ...line, ...hidden,
        answer: answer ? { itemId: answer.itemId, itemName: item?.name ?? "", itemUnit: item?.unit ?? "", factor: answer.factor } : null,
        likely: (likely.get(line.line) ?? []).map((one) => ({ id: one.id, name: one.name, unit: one.unit ?? "", stock: stock.get(one.id) ?? "0.000" })),
      }
    }),
    outside: outsideLines(invoice, lines, answers).filter((one) => seesSums || one.kind === "line").map((one) => (seesSums ? one : { ...one, total: "0.00" })),
    net: seesSums ? invoiceTotal(invoice.netAmount) : "0.00", vat: seesSums ? invoiceTotal(invoice.vatAmount) : "0.00", total: seesSums ? invoiceTotal(invoice.totalAmount) : "0.00",
    receipt: receipts.get(id) ?? null, similar, billed: Boolean(invoice.billId),
  }
}

/** «Bu, sizdə hansı maldır?» answered once for the supplier's words: the next invoice with them asks nothing (rule E-12a). */
export async function rememberLine(orgId: string, userId: string, id: string, input: { line: number; itemId: string | null; factor: string }): Promise<void> {
  const invoice = await invoiceOf(orgId, id)
  const line = goodsLines(linesOfInvoice(invoice.items)).find((one) => one.line === input.line)
  if (!line) throw new ErpRefusal("EQAIME_LINE_UNKNOWN", 404)
  if (input.itemId) {
    const item: { erpKind: string | null } | null = await prisma.product.findFirst({ where: { organizationId: orgId, id: input.itemId }, select: { erpKind: true } })
    if (!item) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
    if (item.erpKind === "services") throw new ErpRefusal("LINE_PROBLEM", 400, { line: input.line, field: "itemId", problem: "service" })
  }
  const words = { organizationId: orgId, supplierKey: supplierKeyOf(invoice), ...wordsKey(line) }
  const said = { itemId: input.itemId, factor: input.itemId ? input.factor : "1", authorId: userId }
  const before: { itemId: string | null; factor: unknown } | null = await prisma.erpSupplierItem.findFirst({ where: words, select: { itemId: true, factor: true } })
  await prisma.erpSupplierItem.upsert({
    where: { organizationId_supplierKey_nameKey_unitKey: words },
    create: { ...words, name: line.name.slice(0, 1000), unit: line.unit.slice(0, 60), ...said }, update: said,
  })
  await logAudit(orgId, before ? "update" : "create", "erp_supplier_item", words.supplierKey, line.name.slice(0, 200), {
    ...(before ? { oldValue: { itemId: before.itemId, factor: plainFactor(before.factor) } } : {}), newValue: { itemId: said.itemId, factor: said.factor }, userId,
  })
}

/** The card of a supplier the CRM does not know yet: the name and the VÖEN of the invoice (rule E-12). */
export async function supplierCard(orgId: string, userId: string, role: string, id: string): Promise<{ id: string; name: string }> {
  const invoice = await invoiceOf(orgId, id)
  const there = await companyOf(orgId, invoice)
  const card = there ?? (await createCounterparty(orgId, userId, role, {
    // The last figure of a VÖEN says whose it is: 1 — a legal entity, 2 — a person.
    erpKind: invoice.counterpartyVoen?.endsWith("2") ? "individual" : "legal", name: invoice.counterpartyName.trim() || invoice.counterpartyVoen || invoice.serialNumber, fullName: "", folderId: null, country: HOME_COUNTRY, voen: invoice.counterpartyVoen ?? "",
    bankName: "", bankAccount: "", address: "", phone: "", contactPersonId: null, comment: "",
  }))
  // The other invoices of the same VÖEN find the card too.
  if (invoice.counterpartyVoen) await prisma.eQaimeInvoice.updateMany({ where: { organizationId: orgId, counterpartyVoen: invoice.counterpartyVoen, counterpartyCompanyId: null }, data: { counterpartyCompanyId: card.id } })
  return { id: card.id, name: card.name }
}

// What the writer of documents asks

export interface EqaimeFill {
  legalEntityId: string | null; counterpartyId: string | null; counterpartyName: string; incomingNumber: string; incomingDate: string; priceMode: PriceMode
  lines: (FilledLine & { amount: string })[]
}
/** The receipt an invoice opens: its organization by our VÖEN, the supplier, the number, the day and the goods (rule E-12). */
export async function fillFromEqaime(orgId: string, id: string): Promise<EqaimeFill> {
  const invoice = await invoiceOf(orgId, id)
  const lines = linesOfInvoice(invoice.items)
  const [memory, company, entities, clock]: [Map<string, Said>, { id: string; name: string } | null, { id: string; voen: string }[], (at: Date) => string] = await Promise.all([
    remembered(orgId, [supplierKeyOf(invoice)]), companyOf(orgId, invoice),
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, voen: true }, orderBy: { createdAt: "asc" } }), organizationClock(orgId),
  ])
  const expected = expectedLines(lines, answersOf(invoice, lines, memory))
  const items: ItemRow[] = await prisma.product.findMany({ where: { organizationId: orgId, id: { in: expected.map((one) => one.itemId) } }, select: { id: true, name: true, unit: true } })
  const itemOf = new Map(items.map((item) => [item.id, item]))
  const own = entities.find((one) => one.voen === invoice.ownVoen) ?? (entities.length === 1 && !entities[0].voen ? entities[0] : null)
  return {
    legalEntityId: own?.id ?? null, counterpartyId: company?.id ?? null, counterpartyName: company?.name ?? "",
    incomingNumber: incomingNumberOf(invoice.serialNumber) ?? "", incomingDate: clock(invoice.issuedAt).slice(0, 10), priceMode: "on_top",
    lines: expected.map((one) => ({
      itemId: one.itemId, itemName: itemOf.get(one.itemId)?.name ?? "", unit: itemOf.get(one.itemId)?.unit ?? "", quantity: one.quantity, vatRate: one.vatRate, amount: one.amount,
      price: priceOf(one),
    })),
  }
}
const priceOf = ({ amount, quantity }: Pick<ExpectedLine, "amount" | "quantity">) => {
  const by = toUnits(quantity, SCALE.quantity)
  return by > 0n ? fromUnits((toUnits(amount, SCALE.money) * 10n ** BigInt(SCALE.quantity) * 2n + by) / (by * 2n), SCALE.price) : "0.00"
}

/** What the invoice says of each of its lines now: kept with the receipt, so a later answer does not change it. Lines nobody spoke of refuse. */
export async function answersFor(orgId: string, id: string): Promise<{ answers: LineAnswer[]; expected: ExpectedLine[] }> {
  const invoice = await invoiceOf(orgId, id)
  const lines = linesOfInvoice(invoice.items)
  const answers = answersOf(invoice, lines, await remembered(orgId, [supplierKeyOf(invoice)]))
  const silent = goodsLines(lines).length - answers.length
  if (silent > 0) throw new ErpRefusal("EQAIME_LINES", 409, { count: silent })
  return { answers, expected: expectedLines(lines, answers) }
}

/**
 * The invoice held until the receipt is written (rule E-12v): two presses at once make one receipt, and the second is
 * told which. A number that already stands in a receipt typed by hand is not written a second time.
 */
export async function holdInvoice(tx: Tx, orgId: string, id: string): Promise<void> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [invoice] = (await tx.$queryRaw`
    SELECT "direction", "kind", "status", "serialNumber" FROM "e_qaime_invoices" WHERE "organizationId" = ${orgId} AND "id" = ${id} FOR NO KEY UPDATE`) as { direction: string; kind: string | null; status: string; serialNumber: string }[]
  if (!invoice) throw new ErpRefusal("EQAIME_NOT_FOUND", 404)
  const refusal = receiptRefusalOf(invoice)
  if (refusal) throw new ErpRefusal("EQAIME_REFUSED", 409, { reason: refusal })
  const there: { id: string } | null = await tx.erpDocument.findFirst({ where: { organizationId: orgId, eqaimeId: id, state: { not: "marked" } }, select: { id: true } })
  if (there) throw new ErpRefusal("EQAIME_TAKEN", 409, { documentId: there.id })
  const similar = await similarReceipt(tx, orgId, invoice.serialNumber)
  if (similar) throw new ErpRefusal("EQAIME_SIMILAR", 409, { documentId: similar.id, number: similar.number })
}

/** A receipt typed by hand takes the invoice of its own number: one invoice, one receipt, one debt. */
export async function tieReceipt(orgId: string, userId: string, id: string, documentId: string): Promise<void> {
  const invoice = await invoiceOf(orgId, id)
  const lines = linesOfInvoice(invoice.items)
  const answers = answersOf(invoice, lines, await remembered(orgId, [supplierKeyOf(invoice)]))
  await prisma.$transaction(async (tx: Tx) => {
    await tx.$executeRaw`SELECT 1 FROM "e_qaime_invoices" WHERE "organizationId" = ${orgId} AND "id" = ${id} FOR NO KEY UPDATE`
    if (await tx.erpDocument.findFirst({ where: { organizationId: orgId, eqaimeId: id, state: { not: "marked" } }, select: { id: true } })) throw new ErpRefusal("EQAIME_TAKEN", 409)
    const tied = await tx.erpDocument.updateMany({
      where: { organizationId: orgId, id: documentId, kind: "receipt", state: { not: "marked" }, incomingNumber: invoice.serialNumber, eqaimeId: null }, data: { eqaimeId: id, eqaimeLines: answers },
    })
    if (tied.count !== 1) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  })
  await logAudit(orgId, "update", "erp_document_receipt", documentId, invoice.serialNumber, { newValue: { eqaimeId: id }, userId })
}

const isAnswer = (one: unknown): one is LineAnswer => Boolean(one) && typeof one === "object" && typeof (one as LineAnswer).line === "number"
/** What a receipt says of its invoice as it is now, against what was said of the lines when the goods came. */
export async function readEqaimeGlance(orgId: string, id: string, kept: unknown, came: readonly { itemId: string; itemName: string; unit: string; quantity: string; total: string }[]): Promise<{ glance: EqaimeGlance; expected: ExpectedLine[] } | null> {
  const invoice: InvoiceRow | null = await prisma.eQaimeInvoice.findFirst({ where: { organizationId: orgId, id }, select: INVOICE })
  if (!invoice) return null
  const lines = linesOfInvoice(invoice.items)
  const answers = Array.isArray(kept) ? kept.filter(isAnswer) : []
  const expected = expectedLines(lines, answers)
  const day = (await organizationNow(orgId, invoice.issuedAt)).slice(0, 10)
  // A receipt tied by its number before anyone said what its lines are has nothing to compare by items.
  const short = goodsLines(lines).length > answers.length ? [] : differences(expected, came)
  const known = new Map(came.map((one) => [one.itemId, one]))
  const unknown = short.map((one) => one.itemId).filter((itemId) => !known.has(itemId))
  const items: ItemRow[] = unknown.length ? await prisma.product.findMany({ where: { organizationId: orgId, id: { in: unknown } }, select: { id: true, name: true, unit: true } }) : []
  const nameOf = (itemId: string) => known.get(itemId) ?? { itemName: items.find((item) => item.id === itemId)?.name ?? "", unit: items.find((item) => item.id === itemId)?.unit ?? "" }
  const sum = (rows: readonly { total: string }[]) => rows.reduce((all, one) => all + toUnits(one.total, SCALE.money), 0n)
  return {
    expected,
    glance: {
      id, serial: invoice.serialNumber, day, cancelled: isCancelled(invoice), total: invoiceTotal(invoice.totalAmount), outside: outsideLines(invoice, lines, answers),
      short: short.map((one) => ({ ...one, itemName: nameOf(one.itemId).itemName, unit: nameOf(one.itemId).unit })),
      difference: goodsLines(lines).length > answers.length ? "0.00" : fromUnits(sum(expected) - sum(came), SCALE.money), billed: Boolean(invoice.billId),
    },
  }
}

/** Receipts whose invoice the supplier took back afterwards: the accountant sees them until the invoice is replaced (rule E-12v). */
export async function cancelledAfter(orgId: string, legalEntityId?: string): Promise<{ count: number; first: { documentId: string; number: string; serial: string; supplier: string }[] }> {
  const rows: { id: string; number: string; eqaimeId: string; counterpartyId: string | null }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind: "receipt", state: "posted", eqaimeId: { not: null }, ...(legalEntityId ? { legalEntityId } : {}) },
    select: { id: true, number: true, eqaimeId: true, counterpartyId: true }, orderBy: { date: "desc" }, take: 5000,
  })
  if (!rows.length) return { count: 0, first: [] }
  const dead: { id: string; serialNumber: string; counterpartyName: string }[] = await prisma.eQaimeInvoice.findMany({
    where: { organizationId: orgId, id: { in: rows.map((row) => row.eqaimeId) }, status: { in: [...DEAD_E_QAIME_STATUSES] } }, select: { id: true, serialNumber: true, counterpartyName: true },
  })
  const deadOf = new Map(dead.map((one) => [one.id, one]))
  const found = rows.filter((row) => deadOf.has(row.eqaimeId))
  return { count: found.length, first: found.slice(0, 3).map((row) => ({ documentId: row.id, number: row.number, serial: deadOf.get(row.eqaimeId)!.serialNumber, supplier: deadOf.get(row.eqaimeId)!.counterpartyName })) }
}
