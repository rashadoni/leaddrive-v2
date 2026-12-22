/**
 * Documents of the books in the database (ERP card 014): the number given in the transaction that first writes the
 * document, «Записать», «Пометить на удаление» and «Снять пометку» on a document that is not posted. Posting is card
 * 015; each document adds its own fields to this frame.
 */
import { prisma, logAudit } from "@/lib/prisma"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { rateOn, type VatRate } from "@/lib/erp/nomenclature"
import {
  documentTotals, fromUnits, lineFigures, SCALE, toUnits,
  type DocumentTotals, type LineFigures, type PriceMode,
} from "@/lib/erp/document-math"
import {
  commandsOf, DEFAULT_PRICE_MODE, documentNumber,
  type DocumentCommand, type DocumentInput, type DocumentKind, type DocumentState,
} from "@/lib/erp/documents"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

export interface DocumentLine extends Omit<LineFigures, "vatEntry"> {
  lineNo: number
  itemId: string
  itemName: string
  unit: string
}
export interface DocumentHead {
  id: string
  kind: DocumentKind
  legalEntityId: string
  legalEntityName: string
  number: string
  /** «2024-09-20T12:00:00»: the organization's wall clock. */
  date: string
  state: DocumentState
  priceMode: PriceMode
  comment: string
  authorName: string
  totals: DocumentTotals
}
export interface DocumentCard extends DocumentHead {
  lines: DocumentLine[]
  commands: DocumentCommand[]
  updatedAt: string
}

const wallClock = (date: Date) => date.toISOString().slice(0, 19)
const asWallClock = (text: string) => new Date(`${text}.000Z`)

// The general setting «Способ расчёта НДС» (rule N-09a)

export async function readVatCalculation(orgId: string): Promise<PriceMode> {
  const row = await prisma.erpAccountingParameters.findFirst({ where: { organizationId: orgId }, select: { vatCalculation: true } })
  return row?.vatCalculation === "in_sum" ? "in_sum" : DEFAULT_PRICE_MODE
}

export async function writeVatCalculation(orgId: string, userId: string, mode: PriceMode): Promise<PriceMode> {
  const before = await readVatCalculation(orgId)
  await prisma.erpAccountingParameters.upsert({
    where: { organizationId: orgId },
    create: { organizationId: orgId, vatCalculation: mode, updatedById: userId },
    update: { vatCalculation: mode, updatedById: userId },
  })
  if (before !== mode) await logAudit(orgId, "update", "erp_accounting_parameters", orgId, "vatCalculation", { oldValue: { vatCalculation: before }, newValue: { vatCalculation: mode }, userId })
  return mode
}

/** The organization's clock now, to the second: the date a new document opens with. */
export async function organizationNow(orgId: string, now = new Date()): Promise<string> {
  const org = await prisma.organization.findFirst({ where: { id: orgId }, select: { settings: true } })
  let zone = organizationTimezone(org?.settings) ?? "Asia/Baku"
  let time: string
  try {
    time = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(now)
  } catch {
    // A zone the platform does not know: the day and the time both read in UTC, as zoneDay does.
    zone = "UTC"
    time = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(now)
  }
  return `${zoneDay(now, zone).day}T${time}`
}

// The lines

async function itemsOf(orgId: string, ids: readonly string[]): Promise<Map<string, { name: string; unit: string }>> {
  const rows: { id: string; name: string; unit: string | null }[] = ids.length
    ? await prisma.product.findMany({ where: { organizationId: orgId, id: { in: [...new Set(ids)] } }, select: { id: true, name: true, unit: true } })
    : []
  return new Map(rows.map((row) => [row.id, { name: row.name, unit: row.unit ?? "" }]))
}

/** «% НДС» of each item on the document's day, from the item's history; an item without one has 18 %. */
async function ratesOn(orgId: string, ids: readonly string[], day: string): Promise<Map<string, VatRate>> {
  const rows: { productId: string; validFrom: Date | null; rate: string }[] = ids.length
    ? await prisma.erpItemVatRate.findMany({ where: { organizationId: orgId, productId: { in: [...new Set(ids)] } }, select: { productId: true, validFrom: true, rate: true } })
    : []
  const history = new Map<string, { validFrom: string | null; rate: VatRate }[]>()
  for (const row of rows) {
    const list = history.get(row.productId) ?? []
    list.push({ validFrom: row.validFrom ? row.validFrom.toISOString().slice(0, 10) : null, rate: row.rate as VatRate })
    history.set(row.productId, list)
  }
  return new Map(ids.map((id) => [id, rateOn(history.get(id) ?? [], day) ?? "18"]))
}

interface CountedLine extends LineFigures { itemId: string }

/** Every line counted, or the first line that cannot be: its place and what is wrong with it. */
async function countLines(orgId: string, input: DocumentInput, day: string, mode: PriceMode): Promise<CountedLine[]> {
  const ids = input.lines.map((line) => line.itemId)
  const [items, rates] = await Promise.all([itemsOf(orgId, ids), ratesOn(orgId, ids, day)])
  return input.lines.map((line, index) => {
    if (!items.has(line.itemId)) throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field: "itemId", problem: "unknown" })
    const figures = lineFigures({ quantity: line.quantity, price: line.price, vatRate: line.vatRate ?? rates.get(line.itemId) ?? "18" }, mode)
    if ("problem" in figures) {
      throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field: figures.problem === "tooBig" ? "price" : figures.problem, problem: figures.problem })
    }
    return { ...figures, itemId: line.itemId }
  })
}

const lineData = (orgId: string, documentId: string, lines: readonly CountedLine[]) => lines.map((line, index) => ({
  organizationId: orgId, documentId, lineNo: index + 1, itemId: line.itemId,
  quantity: line.quantity, price: line.price, amount: line.amount, vatRate: line.vatRate, vat: line.vat, total: line.total,
}))

// The number

/**
 * The next number of this organization's kind of document in this year, under a lock of the counter: two documents
 * written at once get two numbers. The counter's row is made by the first document of the year, so a new year starts
 * from 1 (rules A-66, A-68).
 */
async function nextNumber(tx: Tx, orgId: string, legalEntityId: string, kind: DocumentKind, year: number): Promise<string> {
  const entity: { prefix: string } | null = await tx.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { prefix: true } })
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_document_number:${orgId}:${legalEntityId}:${kind}:${year}`}))`
  const counter: { last: number } = await tx.erpDocumentCounter.upsert({
    where: { organizationId_legalEntityId_kind_year: { organizationId: orgId, legalEntityId, kind, year } },
    create: { organizationId: orgId, legalEntityId, kind, year, last: 1 },
    update: { last: { increment: 1 } },
    select: { last: true },
  })
  if (counter.last > 999999) throw new ErpRefusal("NUMBERS_RUN_OUT", 409)
  return documentNumber(entity.prefix, counter.last)
}

// Reading

interface HeadRow {
  id: string; kind: string; legalEntityId: string; number: string; date: Date; state: string; priceMode: string
  comment: string; authorId: string; updatedAt: Date
}
interface LineRow {
  documentId: string; lineNo: number; itemId: string
  quantity: unknown; price: unknown; amount: unknown; vatRate: string; vat: unknown; total: unknown
}
const decimal = (value: unknown, scale: number) => fromUnits(toUnits(String(value), scale), scale)

function linesOf(rows: readonly LineRow[], items: Map<string, { name: string; unit: string }>): (DocumentLine & { vatEntry: string })[] {
  return rows.map((row) => {
    const vat = decimal(row.vat, SCALE.lineVat)
    return {
      lineNo: row.lineNo, itemId: row.itemId, itemName: items.get(row.itemId)?.name ?? "", unit: items.get(row.itemId)?.unit ?? "",
      quantity: decimal(row.quantity, SCALE.quantity), price: decimal(row.price, SCALE.price), amount: decimal(row.amount, SCALE.money),
      vatRate: row.vatRate as VatRate, vat, vatEntry: decimal(vat, SCALE.money), total: decimal(row.total, SCALE.money),
    }
  })
}

async function namesOf(orgId: string, legalEntityIds: string[], userIds: string[]) {
  const [entities, users] = await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId, id: { in: [...new Set(legalEntityIds)] } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.user.findMany({ where: { organizationId: orgId, id: { in: [...new Set(userIds.filter(Boolean))] } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string | null }[]>,
  ])
  return { entity: new Map(entities.map((row) => [row.id, row.name])), user: new Map(users.map((row) => [row.id, row.name ?? ""])) }
}

function headOf(row: HeadRow, lines: readonly { amount: string; vatEntry: string; total: string }[], names: Awaited<ReturnType<typeof namesOf>>): DocumentHead {
  return {
    id: row.id, kind: row.kind as DocumentKind, legalEntityId: row.legalEntityId, legalEntityName: names.entity.get(row.legalEntityId) ?? "",
    number: row.number, date: wallClock(row.date), state: row.state as DocumentState, priceMode: row.priceMode as PriceMode,
    comment: row.comment, authorName: names.user.get(row.authorId) ?? "", totals: documentTotals(lines),
  }
}

/** At most this many documents a list; the newest first. */
export const DOCUMENT_LIST_LIMIT = 500

export async function listDocuments(orgId: string, kind: DocumentKind, options: { legalEntityId?: string } = {}): Promise<{ documents: DocumentHead[]; more: boolean }> {
  const rows: HeadRow[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind, ...(options.legalEntityId ? { legalEntityId: options.legalEntityId } : {}) },
    orderBy: [{ date: "desc" }, { number: "desc" }],
    take: DOCUMENT_LIST_LIMIT + 1,
  })
  const shown = rows.slice(0, DOCUMENT_LIST_LIMIT)
  const lineRows: LineRow[] = shown.length
    ? await prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: shown.map((row) => row.id) } } })
    : []
  const byDocument = new Map<string, LineRow[]>()
  for (const line of lineRows) byDocument.set(line.documentId, [...(byDocument.get(line.documentId) ?? []), line])
  const names = await namesOf(orgId, shown.map((row) => row.legalEntityId), shown.map((row) => row.authorId))
  return {
    documents: shown.map((row) => headOf(row, linesOf(byDocument.get(row.id) ?? [], new Map()), names)),
    more: rows.length > DOCUMENT_LIST_LIMIT,
  }
}

export async function readDocument(orgId: string, kind: DocumentKind, id: string): Promise<DocumentCard> {
  const row: HeadRow | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind, id } })
  if (!row) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const lineRows: LineRow[] = await prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: id }, orderBy: { lineNo: "asc" } })
  const [items, names] = await Promise.all([
    itemsOf(orgId, lineRows.map((line) => line.itemId)),
    namesOf(orgId, [row.legalEntityId], [row.authorId]),
  ])
  const lines = linesOf(lineRows, items)
  return {
    ...headOf(row, lines, names),
    lines: lines.map(({ vatEntry: _entry, ...line }) => line),
    commands: commandsOf(row.state as DocumentState),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** What «Создать» opens: the only organization, the clock now, the general setting of the price mode (rule N-09a). */
export async function newDocument(orgId: string): Promise<{ legalEntityId: string | null; date: string; priceMode: PriceMode; commands: DocumentCommand[] }> {
  const [entities, date, priceMode] = await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true }, take: 2 }) as Promise<{ id: string }[]>,
    organizationNow(orgId),
    readVatCalculation(orgId),
  ])
  return { legalEntityId: entities.length === 1 ? entities[0].id : null, date, priceMode, commands: commandsOf(null) }
}

// «Записать»

/**
 * Writes a document. The first write gives it its number in the same transaction; a later one replaces its head and
 * lines, if no one wrote it in between. A posted document is changed by card 015; one marked for deletion is written
 * and stays marked. Another organization gives the document a number of its own.
 */
export async function writeDocument(orgId: string, userId: string, kind: DocumentKind, input: DocumentInput & { updatedAt?: string }, id?: string): Promise<DocumentCard> {
  const entity = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: input.legalEntityId }, select: { id: true } })
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  const date = input.date ?? (await organizationNow(orgId))
  const year = Number(date.slice(0, 4))
  const mode = input.priceMode ?? (await readVatCalculation(orgId))
  const lines = await countLines(orgId, input, date.slice(0, 10), mode)

  const written: string = await prisma.$transaction(async (tx: Tx) => {
    if (!id) {
      const number = await nextNumber(tx, orgId, input.legalEntityId, kind, year)
      const row: { id: string } = await tx.erpDocument.create({
        data: { organizationId: orgId, kind, legalEntityId: input.legalEntityId, number, numberYear: year, date: asWallClock(date), priceMode: mode, comment: input.comment, authorId: userId },
        select: { id: true },
      })
      if (lines.length) await tx.erpDocumentLine.createMany({ data: lineData(orgId, row.id, lines) })
      return row.id
    }
    const [locked] = (await tx.$queryRaw`
      SELECT "state", "updatedAt", "legalEntityId", "numberYear", "number" FROM "erp_documents"
      WHERE "organizationId" = ${orgId} AND "kind" = ${kind} AND "id" = ${id} FOR NO KEY UPDATE`) as { state: string; updatedAt: Date; legalEntityId: string; numberYear: number; number: string }[]
    if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
    if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
    if (locked.state === "posted") throw new ErpRefusal("DOCUMENT_POSTED", 409)
    const renumber = locked.legalEntityId !== input.legalEntityId
      ? { legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, kind, year), numberYear: year }
      : {}
    await tx.erpDocument.updateMany({
      where: { organizationId: orgId, id },
      data: { ...renumber, date: asWallClock(date), priceMode: mode, comment: input.comment, updatedAt: new Date() },
    })
    await tx.erpDocumentLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
    if (lines.length) await tx.erpDocumentLine.createMany({ data: lineData(orgId, id, lines) })
    return id
  })
  const card = await readDocument(orgId, kind, written)
  await logAudit(orgId, id ? "update" : "create", `erp_document_${kind}`, written, card.number, {
    newValue: { legalEntityId: card.legalEntityId, date: card.date, priceMode: card.priceMode, lines: card.lines.length, total: card.totals.total },
    userId,
  })
  return card
}

// «Пометить на удаление» and «Снять пометку» (rule D-1.5)

async function setMark(orgId: string, userId: string, kind: DocumentKind, id: string, marked: boolean): Promise<DocumentCard> {
  const from: DocumentState = marked ? "draft" : "marked"
  const changed = await prisma.erpDocument.updateMany({
    where: { organizationId: orgId, kind, id, state: from },
    data: { state: marked ? "marked" : "draft", updatedAt: new Date() },
  })
  if (changed.count === 0) {
    const row: { state: string } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind, id }, select: { state: true } })
    if (!row) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
    // A posted document is unposted by its mark: card 015.
    if (row.state === "posted") throw new ErpRefusal("DOCUMENT_POSTED", 409)
    // Already as asked: pressed twice, or in another tab.
  }
  const card = await readDocument(orgId, kind, id)
  if (changed.count > 0) await logAudit(orgId, "update", `erp_document_${kind}`, id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}

/** The document stays in the list, struck through; nothing is deleted. */
export const markDocument = (orgId: string, userId: string, kind: DocumentKind, id: string) => setMark(orgId, userId, kind, id, true)
/** Back to not posted. */
export const unmarkDocument = (orgId: string, userId: string, kind: DocumentKind, id: string) => setMark(orgId, userId, kind, id, false)
