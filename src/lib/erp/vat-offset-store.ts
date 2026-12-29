/**
 * «Взаимозачет НДС» in the database (ERP card 039; rules P-03–P-12, I-06, I-07, I-07a, A-68): filled from the register of the VAT, written, posted,
 * taken back and marked as every document of the books. One of an organization a month: the base holds it. A payment or an
 * invoice changed after the document was posted changes nothing in it, and nothing is said of it — as in the program.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { VAT_OFFSET_KIND, type DocumentState } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { BUDGET_VAT, factOf, NO_MONEY, type MoneyLines } from "@/lib/erp/money-books"
import { organizationNow } from "@/lib/erp/organization-clock"
import { bringBookTo, lockDebts } from "@/lib/erp/posting-store"
import { divideOffset, lastDayOf, lineLeft, netOfTaken, offsetCommands, offsetMoment, offsetTotal, type OffsetCommand, type OffsetInput, type OffsetLine, type RegisterSums } from "@/lib/erp/vat-offset"
import { vatRegister } from "@/lib/erp/vat-register"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const dayOf = (value: Date | null) => value?.toISOString().slice(0, 10) ?? ""

/** The invoice of a line as the screen names it. */
export interface OffsetInvoice {
  document: { id: string; kind: "receipt" | "settlement" | "landed_cost"; number: string; date: string }
  counterpartyId: string; counterpartyName: string; contractId: string; contractName: string; incomingNumber: string; incomingDate: string
  /** The whole invoice with VAT, and what of it is paid by now. */
  total: string; settled: string
  goods: boolean; services: boolean
  /** It was closed by an advance, the whole of it. */
  byAdvance: boolean
}
export type OffsetRow = OffsetLine & OffsetInvoice & { /** Goods of it went back, or its price was changed: its line may stand below zero (card 040). */ returned?: true; /** Paid after the document of the month was posted (rule I-06). */ late?: boolean }

// The register

/** What the register of the VAT of purchases has of each posted invoice of an organization (rules P-02, P-04); `ids` — of these alone. */
export async function readRegister(db: Tx, orgId: string, asked: { legalEntityId: string; on: string; ids?: readonly string[]; since?: Date | null }): Promise<(RegisterSums & { id: string; late: boolean })[]> {
  if (asked.ids && !asked.ids.length) return []
  const sum = (of: "amount" | "vat", event: string, ever = false) => Prisma.sql`COALESCE(SUM(v.${Prisma.raw(`"${of}"`)}) FILTER (WHERE v."event" = ${event} ${ever ? Prisma.empty : Prisma.sql`AND v."date" < ${asked.on}::date + 1`}), 0)::text`
  /** An invoice of the days before the books: «сумма начислена» is its debt with the VAT, «НДС начислен» the balance of the VAT entered for it (rule A-83). */
  const opened = Prisma.sql`d."kind" = 'settlement'`
  return (await db.$queryRaw`
    SELECT v."settlementDocumentId" AS "id", CASE WHEN ${opened} THEN (COALESCE(SUM(v."amount" + v."vat") FILTER (WHERE v."event" = 'charged'), 0))::text ELSE ${sum("amount", "charged")} END AS "charged",
           CASE WHEN ${opened} THEN ${sum("vat", "claimed")} ELSE ${sum("vat", "charged")} END AS "chargedVat", ${opened} AS "opened", ${sum("amount", "paid")} AS "paid", ${sum("vat", "paid")} AS "paidVat",
           ${sum("amount", "recognized")} AS "taken", ${sum("vat", "recognized")} AS "takenVat", ${sum("vat", "paid", true)} AS "paidVatEver", ${sum("vat", "recognized", true)} AS "takenVatEver", ${sum("amount", "written", true)} AS "written", ${sum("vat", "written", true)} AS "writtenVat",
           NOT ${opened} AND COALESCE(BOOL_OR(v."event" = 'charged' AND v."documentId" <> v."settlementDocumentId" AND v."date" < ${asked.on}::date + 1), false) AS "changed",
           ${asked.since ? Prisma.sql`COALESCE(BOOL_OR(v."event" = 'paid' AND v."vat" > 0 AND v."date" < ${asked.on}::date + 1 AND COALESCE(p."createdAt", v."saidAt") > ${asked.since}), false)` : Prisma.sql`false`} AS "late"
      FROM ${vatRegister(orgId)}
      JOIN "erp_documents" d ON d."organizationId" = v."organizationId" AND d."id" = v."settlementDocumentId" AND d."state" = 'posted' AND d."kind" IN ('receipt', 'settlement', 'landed_cost')
      ${asked.since ? Prisma.sql`LEFT JOIN "erp_postings" p ON p."organizationId" = v."organizationId" AND p."id" = v."postingId"` : Prisma.empty}
     WHERE v."organizationId" = ${orgId} AND v."side" = 'purchase' AND v."legalEntityId" = ${asked.legalEntityId} AND v."event" IN ('charged', 'paid', 'recognized', 'written', 'claimed')
       ${asked.ids ? Prisma.sql`AND v."settlementDocumentId" IN (${Prisma.join([...asked.ids])})` : Prisma.empty}
     GROUP BY v."settlementDocumentId", d."date", d."number", d."kind"
    HAVING d."kind" IN ('receipt', 'landed_cost') OR COALESCE(SUM(v."vat") FILTER (WHERE v."event" = 'claimed'), 0) > 0
     ORDER BY d."date", d."number"`) as (RegisterSums & { id: string; late: boolean })[]
}

/** What the screen says of the invoices: whose they are, how much is paid, goods or services. */
export async function invoicesOf(orgId: string, ids: readonly string[], on: string): Promise<Map<string, OffsetInvoice>> {
  if (!ids.length) return new Map()
  const rows = (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."number", d."date", d."counterpartyId", COALESCE(c."name", '') AS "counterpartyName", d."contractId", COALESCE(k."name", '') AS "contractName", COALESCE(NULLIF(d."paperNumber", ''), d."incomingNumber") AS "incomingNumber", COALESCE(d."paperDate", d."incomingDate") AS "incomingDate",
           COALESCE(f."total", o."total", 0)::text AS "total", COALESCE(s."debt", 0)::text AS "debt", COALESCE(f."advance", 0)::text AS "advance", COALESCE(f."goods", false) OR COALESCE(o."goods", false) AS "goods", COALESCE(f."services", false) OR COALESCE(o."services", false) AS "services"
      FROM "erp_documents" d
      LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
      LEFT JOIN "erp_contracts" k ON k."organizationId" = d."organizationId" AND k."id" = d."contractId"
      LEFT JOIN LATERAL (SELECT SUM(x."amount") FILTER (WHERE x."kind" LIKE 'purchase.%') AS "total", SUM(x."amount") FILTER (WHERE x."kind" = 'advance.supplier') AS "advance",
                                d."kind" <> 'landed_cost' AND COALESCE(SUM(x."amount") FILTER (WHERE x."kind" = 'purchase.goods'), 0) <> 0 AS "goods", d."kind" = 'landed_cost' OR COALESCE(SUM(x."amount") FILTER (WHERE x."kind" = 'purchase.service'), 0) <> 0 AS "services"
                           FROM "erp_facts" x WHERE x."organizationId" = d."organizationId" AND x."documentId" = d."id") f ON true
      LEFT JOIN LATERAL (SELECT SUM(l."amount") FILTER (WHERE l."debtKind" = 'debt') AS "total", BOOL_OR(l."itemKind" IN ('goods', 'materials')) AS "goods", BOOL_OR(l."itemKind" = 'services') AS "services"
                           FROM "erp_opening_lines" l JOIN "erp_documents" w ON w."organizationId" = l."organizationId" AND w."id" = l."documentId" AND w."state" = 'posted'
                          WHERE d."kind" = 'settlement' AND l."organizationId" = d."organizationId" AND l."settlementDocumentId" = d."id") o ON true
      LEFT JOIN LATERAL (SELECT SUM(x."amount") AS "debt" FROM "erp_settlements" x
                          WHERE x."organizationId" = d."organizationId" AND x."settlementDocumentId" = d."id" AND x."side" = 'supplier' AND x."debtKind" = 'debt' AND x."date" < ${on}::date + 1) s ON true
     WHERE d."organizationId" = ${orgId} AND d."id" IN (${Prisma.join([...ids])})`) as {
    id: string; kind: "receipt" | "settlement" | "landed_cost"; number: string; date: Date; counterpartyId: string | null; counterpartyName: string; contractId: string | null; contractName: string; incomingNumber: string; incomingDate: Date | null
    total: string; debt: string; advance: string; goods: boolean; services: boolean
  }[]
  return new Map(rows.map((row) => [row.id, {
    document: { id: row.id, kind: row.kind, number: row.number, date: wallClock(row.date) }, counterpartyId: row.counterpartyId ?? "", counterpartyName: row.counterpartyName, contractId: row.contractId ?? "", contractName: row.contractName,
    incomingNumber: row.incomingNumber, incomingDate: dayOf(row.incomingDate), total: money(row.total), settled: fromUnits(units(money(row.total)) - units(money(row.debt)), SCALE.money),
    goods: row.goods, services: row.services, byAdvance: units(money(row.total)) > 0n && units(money(row.advance)) >= units(money(row.total)),
  }]))
}

/** «Заполнить» — «Doldurmaq» (rules P-04, P-06, P-06a, P-07, P-09, P-12): the invoices with paid VAT that is not taken yet, the write-offs of this very document counted in. */
export async function fillOffset(orgId: string, asked: { legalEntityId: string; on: string; since?: Date | null }): Promise<OffsetRow[]> {
  const found = (await readRegister(prisma, orgId, asked)).flatMap(({ id, late, ...sums }) => { const line = lineLeft(sums); return line ? [{ id, late, line, returned: sums.changed === true }] : [] })
  const invoices = await invoicesOf(orgId, found.map((one) => one.id), asked.on)
  return found.map(({ id, late, line, returned }) => ({ settlementDocumentId: id, ...line, ...invoices.get(id)!, ...(asked.since ? { late } : {}), ...(returned ? { returned: true as const } : {}) }))
}

/** What a month may take on its last day (rule P-04): the figure a payment makes larger, or a write-off smaller. */
export async function vatToTake(orgId: string, legalEntityId: string, month: string): Promise<string> {
  const rows = await readRegister(prisma, orgId, { legalEntityId, on: lastDayOf(month) })
  return offsetTotal(rows.flatMap(({ id: _id, late: _late, ...sums }) => { const line = lineLeft(sums); return line && units(line.amount) > 0n ? [line] : [] }))
}

const PICKED = 30
/** «Добавить»: the posted invoices of suppliers with VAT that is not taken, by the name of the supplier or the number; the sum is for the person to write (rule P-07). */
export async function pickInvoices(orgId: string, asked: { legalEntityId: string; on: string; text: string }): Promise<OffsetRow[]> {
  const like = `%${asked.text.trim().replace(/[\\%_]/g, "\\$&")}%`
  const ids = ((await prisma.$queryRaw`
    SELECT d."id" FROM "erp_documents" d LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
     WHERE d."organizationId" = ${orgId} AND d."kind" IN ('receipt', 'settlement', 'landed_cost') AND d."state" = 'posted' AND d."legalEntityId" = ${asked.legalEntityId} AND d."date" < ${asked.on}::date + 1
       AND (c."name" ILIKE ${like} OR d."number" ILIKE ${like} OR d."incomingNumber" ILIKE ${like} OR d."paperNumber" ILIKE ${like})
       AND EXISTS (SELECT 1 FROM ${vatRegister(orgId)} WHERE v."organizationId" = d."organizationId" AND v."settlementDocumentId" = d."id" AND v."side" = 'purchase' AND v."event" IN (CASE d."kind" WHEN 'settlement' THEN 'claimed' ELSE 'charged' END, 'recognized', 'written')
                    HAVING SUM(CASE WHEN v."event" IN ('charged', 'claimed') THEN v."vat" ELSE -v."vat" END) > 0)
     ORDER BY d."date" DESC, d."number" DESC LIMIT ${PICKED}`) as { id: string }[]).map((row) => row.id)
  const [register, invoices] = [await readRegister(prisma, orgId, { ...asked, ids }), await invoicesOf(orgId, ids, asked.on)]
  const left = (a: string, b: string) => fromUnits(units(a) - units(b), SCALE.money)
  return ids.flatMap((id) => {
    const of = register.find((one) => one.id === id)
    return of ? [{ settlementDocumentId: id, charged: left(left(of.charged, of.taken), of.written ?? "0"), chargedVat: left(left(of.chargedVat, of.takenVat), of.writtenVat ?? "0"), paid: left(of.paid, of.taken), paidVat: left(of.paidVat, of.takenVat), amount: lineLeft(of)?.amount ?? "0.00", ...invoices.get(id)! }] : []
  })
}

// The document

export interface OffsetCard {
  id: string; number: string; date: string; month: string; state: DocumentState; legalEntityId: string; legalEntityName: string; balancesOn: string; comment: string; authorName: string
  amount: string; lines: OffsetRow[]; commands: OffsetCommand[]; updatedAt: string
}
interface Head { id: string; number: string; date: Date; state: DocumentState; legalEntityId: string; balancesOn: Date; comment: string; authorId: string; updatedAt: Date; postingNo: number }
interface LineRow { settlementDocumentId: string; charged: unknown; chargedVat: unknown; paid: unknown; paidVat: unknown; amount: unknown }
const linesOf = async (db: Tx, orgId: string, documentId: string): Promise<OffsetLine[]> =>
  ((await db.erpVatOffsetLine.findMany({ where: { organizationId: orgId, documentId }, orderBy: { lineNo: "asc" } })) as LineRow[]).map((row) => ({
    settlementDocumentId: row.settlementDocumentId, charged: money(row.charged), chargedVat: money(row.chargedVat), paid: money(row.paid), paidVat: money(row.paidVat), amount: money(row.amount),
  }))

export async function readOffset(orgId: string, id: string): Promise<OffsetCard> {
  const row: Head | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: VAT_OFFSET_KIND, id } })
  if (!row) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const lines = await linesOf(prisma, orgId, id)
  const [entity, author, invoices] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: row.legalEntityId }, select: { name: true } }) as Promise<{ name: string } | null>,
    (row.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: row.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
    invoicesOf(orgId, lines.map((line) => line.settlementDocumentId), dayOf(row.balancesOn)),
  ])
  return {
    id: row.id, number: row.number, date: wallClock(row.date), month: wallClock(row.date).slice(0, 7), state: row.state, legalEntityId: row.legalEntityId, legalEntityName: entity?.name ?? "", balancesOn: dayOf(row.balancesOn), comment: row.comment,
    authorName: author?.name ?? "", amount: offsetTotal(lines), lines: lines.map((line) => ({ ...line, ...invoices.get(line.settlementDocumentId)!, ...(line.amount.startsWith("-") ? { returned: true as const } : {}) })), commands: offsetCommands(row.state), updatedAt: row.updatedAt.toISOString(),
  }
}

/** The document of a month: the posted or written one; a marked one is not it. With the moment its last posting was written. */
export async function offsetOfMonth(orgId: string, legalEntityId: string, month: string): Promise<{ card: OffsetCard; since: Date | null } | null> {
  const row: { id: string; state: string; postingNo: number } | null = await prisma.erpDocument.findFirst({
    where: { organizationId: orgId, kind: VAT_OFFSET_KIND, legalEntityId, date: asWallClock(offsetMoment(month)), state: { not: "marked" } }, select: { id: true, state: true, postingNo: true },
  })
  if (!row) return null
  const posting: { createdAt: Date } | null = row.state === "posted" && row.postingNo > 0 ? await prisma.erpPosting.findFirst({ where: { organizationId: orgId, documentId: row.id, postingNo: row.postingNo }, select: { createdAt: true } }) : null
  return { card: await readOffset(orgId, row.id), since: posting?.createdAt ?? null }
}
/** Where one of the documents stands: its organization and its month. */
export async function placeOfOffset(orgId: string, id: string): Promise<{ legalEntityId: string; month: string; marked: boolean } | null> {
  const row: { legalEntityId: string; date: Date; state: string } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: VAT_OFFSET_KIND, id }, select: { legalEntityId: true, date: true, state: true } })
  return row && { legalEntityId: row.legalEntityId, month: wallClock(row.date).slice(0, 7), marked: row.state === "marked" }
}

interface VatPart { itemId: string; vat: string; account?: string }
/** The accounts the VAT of each invoice stands on, by the goods and the rules of its own day (rule P-08): goods, services and equipment have one each. */
async function vatAccountsOf(tx: Tx, orgId: string, ids: readonly string[]): Promise<Map<string, VatPart[]>> {
  if (!ids.length) return new Map()
  const rows = (await tx.$queryRaw`
    SELECT a."documentId", MIN(a."itemId") AS "itemId", SUM(a."vat")::text AS "vat", a."account"
      FROM (SELECT f."documentId", f."itemId", SUM(f."amount") AS "vat", acc_account_for(${orgId}, 'inputVat', f."legalEntityId", CASE WHEN f."itemId" = '' THEN 'services' ELSE COALESCE(p."erpKind", 'goods') END, COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date)) AS "account"
              FROM "erp_facts" f LEFT JOIN "products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
             WHERE f."organizationId" = ${orgId} AND f."documentId" IN (${Prisma.join([...ids])}) AND f."kind" = 'purchase.vat'
             GROUP BY f."documentId", f."itemId", f."legalEntityId", p."erpKind", f."rulesDay", f."date" HAVING SUM(f."amount") <> 0) a
     GROUP BY a."documentId", a."account"
     UNION ALL
    SELECT f."settlementDocumentId", '', SUM(f."amount")::text, f."account" FROM "erp_facts" f
     WHERE f."organizationId" = ${orgId} AND f."settlementDocumentId" IN (${Prisma.join([...ids])}) AND f."kind" = 'opening.inputVat' GROUP BY f."settlementDocumentId", f."account" HAVING SUM(f."amount") <> 0
     ORDER BY "documentId", "account" NULLS LAST`) as { documentId: string; itemId: string; vat: string; account: string }[]
  const found = new Map<string, VatPart[]>()
  // An invoice of the days before the books names its account itself; of the others the rules of their own day say it.
  for (const row of rows) found.set(row.documentId, [...(found.get(row.documentId) ?? []), { itemId: row.itemId, vat: money(row.vat), ...(row.itemId ? {} : { account: row.account }) }])
  return found
}

/**
 * What the document says to the books (rules P-05, P-07, P-08): Дт 521.02 Кт the account of the VAT for each invoice, and one pair of figures off the
 * register. A line below zero gives back what was taken of goods that were returned: Дт the account of the VAT Кт 521.02 (rule V-04).
 */
export function offsetMoney(
  head: { legalEntityId: string; date: string }, lines: readonly { settlementDocumentId: string; counterpartyId: string; contractId: string; invoiceDay: string; amount: string; accounts: readonly VatPart[] }[],
): MoneyLines {
  const taken = lines.filter((line) => units(line.amount) !== 0n)
  return {
    ...NO_MONEY,
    facts: taken.flatMap((line) => divideOffset(line.amount, line.accounts).map((amount, index) => factOf({
      legalEntityId: head.legalEntityId, kind: units(line.amount) < 0n ? "vat.restore" : "vat.offset", date: head.date, itemId: line.accounts[index].itemId, amount: amount.replace("-", ""), account: BUDGET_VAT, placeAccount: line.accounts[index].account ?? "", rulesDay: line.invoiceDay, contractId: line.contractId, settlementDocumentId: line.settlementDocumentId,
    }))),
    vat: taken.map((line) => ({ legalEntityId: head.legalEntityId, side: "purchase", counterpartyId: line.counterpartyId, settlementDocumentId: line.settlementDocumentId, event: "recognized", date: head.date, amount: netOfTaken(line.amount), vat: line.amount })),
  }
}

// Writing

interface Locked { state: DocumentState; updatedAt: Date; postingNo: number; date: Date; legalEntityId: string }
async function lockOffset(tx: Tx, orgId: string, id: string): Promise<Locked> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [locked] = (await tx.$queryRaw`
    SELECT "state", "updatedAt", "postingNo", "date", "legalEntityId" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${VAT_OFFSET_KIND} AND "id" = ${id} FOR UPDATE`) as Locked[]
  if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return locked
}

interface Invoice { id: string; number: string; date: Date; counterpartyId: string | null; contractId: string | null }
const receiptsOf = (db: Tx, orgId: string, legalEntityId: string, ids: readonly string[]): Promise<Invoice[]> =>
  ids.length ? db.erpDocument.findMany({ where: { organizationId: orgId, kind: { in: ["receipt", "settlement", "landed_cost"] }, legalEntityId, id: { in: [...ids] } }, select: { id: true, number: true, date: true, counterpartyId: true, contractId: true } }) : Promise.resolve([])

/** Posts the locked document as it is written: the sums are the person's, the register does not refuse them (rule P-07). */
async function postLocked(tx: Tx, orgId: string, userId: string, id: string, now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as Head
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const lines = await linesOf(tx, orgId, id)
  const { legalEntityId } = head
  const ids = lines.map((line) => line.settlementDocumentId)
  const invoices = new Map((await receiptsOf(tx, orgId, legalEntityId, ids)).map((one) => [one.id, one]))
  // An invoice that is being changed at this moment is read when it is whole.
  await lockDebts(tx, orgId, [...invoices.values()].flatMap((one) => (one.counterpartyId ? [{ legalEntityId, side: "supplier", counterpartyId: one.counterpartyId }] : [])))
  const accounts = await vatAccountsOf(tx, orgId, ids)
  const date = wallClock(head.date)
  const said = offsetMoney({ legalEntityId, date }, lines.map((line, index) => {
    const invoice = invoices.get(line.settlementDocumentId)
    if (!invoice?.counterpartyId) throw new ErpRefusal("SETTLEMENT_DOCUMENT_NOT_FOUND", 404, { line: index + 1 })
    const own = accounts.get(line.settlementDocumentId) ?? []
    if (units(line.amount) !== 0n && own.reduce((sum, one) => sum + units(one.vat), 0n) <= 0n) throw new ErpRefusal("VAT_OFFSET_NO_VAT", 409, { line: index + 1, number: invoice.number })
    return { settlementDocumentId: invoice.id, counterpartyId: invoice.counterpartyId, contractId: invoice.contractId ?? "", invoiceDay: wallClock(invoice.date).slice(0, 10), amount: line.amount, accounts: own }
  }))
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date }, [], now, said)
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  return postingNo
}

/** The month has its document already: the refusal names it (rule P-03). */
async function refuseSecond(orgId: string, legalEntityId: string, month: string): Promise<never> {
  const other: { id: string; number: string } | null = await prisma.erpDocument.findFirst({
    where: { organizationId: orgId, kind: VAT_OFFSET_KIND, legalEntityId, date: asWallClock(offsetMoment(month)), state: { not: "marked" } }, select: { id: true, number: true },
  })
  throw new ErpRefusal("VAT_OFFSET_EXISTS", 409, { documentId: other?.id ?? "", number: other?.number ?? "" })
}

export async function writeOffset(orgId: string, userId: string, input: OffsetInput & { updatedAt?: string }, id?: string): Promise<OffsetCard> {
  const before = await pressedBefore(orgId, input.key)
  if (before) return readOffset(orgId, before.documentId)
  await ensureAccountRules(orgId)
  const { legalEntityId, month, lines } = input
  if (!(await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { id: true } }))) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  const ours = new Set((await receiptsOf(prisma, orgId, legalEntityId, lines.map((line) => line.settlementDocumentId))).map((one) => one.id))
  const wrong = lines.findIndex((line, index) => !ours.has(line.settlementDocumentId) || lines.findIndex((one) => one.settlementDocumentId === line.settlementDocumentId) !== index)
  if (wrong >= 0) throw new ErpRefusal(ours.has(lines[wrong].settlementDocumentId) ? "VAT_OFFSET_TWICE" : "SETTLEMENT_DOCUMENT_NOT_FOUND", ours.has(lines[wrong].settlementDocumentId) ? 409 : 404, { line: wrong + 1 })
  // A line gives VAT back only when goods of its invoice went back, or it became cheaper (rule V-04).
  const below = lines.filter((line) => units(line.amount) < 0n).map((line) => line.settlementDocumentId)
  if (below.length) {
    const register = await readRegister(prisma, orgId, { legalEntityId, on: input.balancesOn ?? lastDayOf(month), ids: below })
    if (below.some((one) => !register.find((row) => row.id === one)?.changed)) throw new ErpRefusal("INVALID", 400, { field: "lines" })
  }
  const now = await organizationNow(orgId)
  const date = asWallClock(offsetMoment(month))
  const year = Number(month.slice(0, 4))
  const fields = { date, balancesOn: new Date(`${input.balancesOn ?? lastDayOf(month)}T00:00:00Z`), comment: input.comment }
  const stood = id ? await readOffset(orgId, id) : null
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId: string
      let state: DocumentState = "draft"
      if (!id) {
        const row: { id: string } = await tx.erpDocument.create({
          data: { organizationId: orgId, kind: VAT_OFFSET_KIND, legalEntityId, number: await nextNumber(tx, orgId, legalEntityId, VAT_OFFSET_KIND, year), numberYear: year, priceMode: "in_sum", authorId: userId, ...fields }, select: { id: true },
        })
        documentId = row.id
      } else {
        const locked = await lockOffset(tx, orgId, id)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
        if (locked.legalEntityId !== legalEntityId || wallClock(locked.date).slice(0, 4) !== month.slice(0, 4)) {
          await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { legalEntityId, number: await nextNumber(tx, orgId, legalEntityId, VAT_OFFSET_KIND, year), numberYear: year } })
        }
        state = locked.state
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...fields, updatedAt: new Date() } })
        await tx.erpVatOffsetLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        documentId = id
      }
      if (lines.length) await tx.erpVatOffsetLine.createMany({ data: lines.map((line, index) => ({ organizationId: orgId, documentId, lineNo: index + 1, ...line })) })
      if (input.post || state === "posted") await keepReceipt(tx, orgId, input.key, documentId, "post", await postLocked(tx, orgId, userId, documentId, now))
      return documentId
    })
  } catch (error) {
    if (!isPrisma(error, "P2002")) throw error
    const first = await pressedBefore(orgId, input.key)
    if (first) return readOffset(orgId, first.documentId)
    return refuseSecond(orgId, legalEntityId, month)
  }
  const card = await readOffset(orgId, written)
  const facts = (one: OffsetCard) => ({ month: one.month, state: one.state, amount: one.amount, lines: one.lines.length })
  await logAudit(orgId, id ? "update" : "create", "erp_document_vat_offset", written, card.number, { ...(stood ? { oldValue: facts(stood) } : {}), newValue: facts(card), userId })
  return card
}

export async function pressOffset(orgId: string, userId: string, id: string, action: "post" | "unpost" | "mark" | "unmark", key?: string): Promise<OffsetCard> {
  const before = await pressedBefore(orgId, key)
  if (before) return readOffset(orgId, before.documentId)
  await ensureAccountRules(orgId)
  const now = await organizationNow(orgId)
  let from = ""
  let place = { legalEntityId: "", month: "" }
  try {
    await inTransaction(async (tx: Tx) => {
      const locked = await lockOffset(tx, orgId, id)
      from = locked.state
      place = { legalEntityId: locked.legalEntityId, month: wallClock(locked.date).slice(0, 7) }
      const state = (to: DocumentState, postingNo = locked.postingNo) => tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, postingNo, updatedAt: new Date() } })
      const takeBack = () => bringBookTo(tx, orgId, userId, { id, postingNo: locked.postingNo, date: wallClock(locked.date) }, [], now)
      let postingNo = locked.postingNo
      if (action === "post") postingNo = await postLocked(tx, orgId, userId, id, now)
      else if ((action === "unpost" || action === "mark") && locked.state === "posted") await state(action === "mark" ? "marked" : "draft", (postingNo = await takeBack()))
      else if (action === "mark" && locked.state === "draft") await state("marked")
      else if (action === "unmark" && locked.state === "marked") await state("draft")
      await keepReceipt(tx, orgId, key, id, action === "unmark" ? "mark" : action, postingNo)
    })
  } catch (error) {
    if (!isPrisma(error, "P2002")) throw error
    if (!(await pressedBefore(orgId, key))) return refuseSecond(orgId, place.legalEntityId, place.month)
  }
  const card = await readOffset(orgId, id)
  if (from && from !== card.state) await logAudit(orgId, "update", "erp_document_vat_offset", id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}
