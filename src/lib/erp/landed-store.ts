/**
 * «Таможня и доставка в цене товара» in the database (ERP card 047k, rules D-14.1–D-14.5, D-14.7, D-14.8): «Yük gömrük bəyannaməsi (idxal)» and «Əlavə xərclərin mədaxili» of an invoice.
 * What each puts on the goods is landed.ts's count; the entries are money-books.ts's. The share of what was sold before the paper came is the closing's (landed-shares-store.ts).
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { isVatExempt, vatHistories } from "@/lib/erp/accounting-settings-store"
import { takeAdvances } from "@/lib/erp/advance-offset"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { contractFor, readContracts } from "@/lib/erp/contracts-store"
import { createCounterparty } from "@/lib/erp/counterparties-store"
import { fromUnits, SCALE, toUnits, type VatRate } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { LANDED_KIND, VAT_WRITEOFF_KIND, type DocumentState } from "@/lib/erp/documents"
import { isForeign } from "@/lib/erp/currency"
import {
  CUSTOMS_ACCOUNT, CUSTOMS_CONTRACT, CUSTOMS_NAME, dearer, IMPORT_VAT_ACCOUNT, landedProblems, landedSums, partFits, typedPercent, typedSum,
  type LandedCard, type LandedGlance, type LandedHome, type LandedInput, type LandedLine, type LandedParty, type LandedPlace, type LandedSource, type LandedWay, type SourceGoods, type Spread,
} from "@/lib/erp/landed"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { advancesAt, landedMoney } from "@/lib/erp/money-books"
import { organizationNow } from "@/lib/erp/organization-clock"
import { bringBookTo, lockDebts } from "@/lib/erp/posting-store"
import { usualDueDate } from "@/lib/erp/payment-terms"
import { readPaymentTerms } from "@/lib/erp/payment-terms-store"
import { vatInside } from "@/lib/erp/payments"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's client or its transaction, as the other ERP stores take it
type Tx = any
const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const quantityText = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.quantity), SCALE.quantity)
const unique = (values: readonly (string | null | undefined)[]) => [...new Set(values.filter((one): one is string => Boolean(one)))]

interface Head {
  id: string; number: string; date: Date; state: DocumentState; operation: LandedWay; legalEntityId: string; basedOnId: string; counterpartyId: string | null; contractId: string | null
  paperNumber: string; paperDate: Date | null; comment: string; authorId: string; updatedAt: Date; postingNo: number; vatInCost: boolean
}
interface LineRow { documentId: string; lineNo: number; part: LandedLine["part"]; name: string; percent: unknown; amount: unknown; vatRate: VatRate; vat: unknown; spread: Spread }
const linesOf = (db: Tx, orgId: string, ids: readonly string[]): Promise<LineRow[]> => (ids.length ? db.erpLandedLine.findMany({ where: { organizationId: orgId, documentId: { in: [...ids] } }, orderBy: [{ documentId: "asc" }, { lineNo: "asc" }] }) : Promise.resolve([]))
const asLine = (row: LineRow): LandedLine => ({ part: row.part, name: row.name, percent: row.percent === null ? null : typedPercent(String(row.percent)), amount: money(row.amount), vatRate: row.vatRate, spread: row.spread })

// The invoice

/** Which invoices goods may become dearer in: posted, of goods, with a sum; from abroad — in currency. */
const SOURCE = { kind: "receipt", state: "posted", OR: [{ operation: null }, { operation: "goods" }] }
interface SourceHead { id: string; number: string; date: Date; incomingNumber: string; legalEntityId: string; counterpartyId: string | null; currency: string; currencyAmount: unknown; rate: unknown }
/** The goods of the invoices, one row for each item: what came, what it cost with the services of the same invoice in it (rule B-907), what the papers but `without` put on it, how many of the batch have left. */
async function goodsOf(db: Tx, orgId: string, ids: readonly string[], without = ""): Promise<Map<string, SourceGoods[]>> {
  const found = new Map<string, SourceGoods[]>()
  if (!ids.length) return found
  const names = Prisma.join([...ids])
  const rows = (await db.$queryRaw`
    SELECT l."documentId", l."itemId", COALESCE(p."name", '') AS "name", COALESCE(p."unit", '') AS "unit", l."quantity"::text AS "quantity", COALESCE(o."amount", l."amount")::text AS "amount", COALESCE(f."added", 0)::text AS "added", COALESCE(g."gone", 0)::text AS "gone"
      FROM (SELECT w."documentId", w."itemId", MIN(w."lineNo") AS "lineNo", SUM(w."quantity") AS "quantity", SUM(w."total" - CASE WHEN o."vatInCost" THEN 0 ELSE round(w."vat", 2) END) AS "amount" FROM "erp_document_lines" w JOIN "erp_documents" o ON o."organizationId" = w."organizationId" AND o."id" = w."documentId" WHERE w."organizationId" = ${orgId} AND w."documentId" IN (${names}) GROUP BY 1, 2) l
      LEFT JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = l."itemId"
      LEFT JOIN (SELECT f."documentId", f."itemId", SUM(f."amount") AS "amount" FROM "erp_facts" f WHERE f."organizationId" = ${orgId} AND f."documentId" IN (${names}) AND f."kind" = 'purchase.goods' GROUP BY 1, 2) o ON o."documentId" = l."documentId" AND o."itemId" = l."itemId"
      LEFT JOIN (SELECT f."layerId", f."itemId", SUM(f."amount") AS "added" FROM "erp_facts" f JOIN "erp_documents" d ON d."organizationId" = f."organizationId" AND d."id" = f."documentId" AND d."kind" IN (${LANDED_KIND}, ${VAT_WRITEOFF_KIND})
                  WHERE f."organizationId" = ${orgId} AND f."layerId" IN (${names}) AND f."kind" IN ('purchase.goods', 'customs.cost') AND f."documentId" <> ${without} GROUP BY 1, 2) f ON f."layerId" = l."documentId" AND f."itemId" = l."itemId"
      LEFT JOIN (SELECT e."layerId", e."itemId", SUM(CASE WHEN e."direction" = 'out' THEN e."quantity" WHEN e."documentId" <> e."layerId" THEN -e."quantity" ELSE 0 END) AS "gone" FROM "wh_value_entries" e
                  WHERE e."organizationId" = ${orgId} AND e."layerId" IN (${names}) GROUP BY 1, 2) g ON g."layerId" = l."documentId" AND g."itemId" = l."itemId"
     WHERE p."erpKind" IS DISTINCT FROM 'services'
     ORDER BY l."documentId", l."lineNo"`) as (SourceGoods & { documentId: string })[]
  for (const { documentId, ...row } of rows) found.set(documentId, [...(found.get(documentId) ?? []), { ...row, quantity: quantityText(row.quantity), amount: money(row.amount), added: money(row.added), gone: quantityText(row.gone) }])
  return found
}
const namesOf = async (orgId: string, ids: readonly (string | null)[]): Promise<Map<string, string>> =>
  new Map(((await prisma.company.findMany({ where: { organizationId: orgId, id: { in: unique(ids) } }, select: { id: true, name: true } })) as LandedParty[]).map((one) => [one.id, one.name]))
const entitiesOf = (orgId: string): Promise<{ id: string; name: string }[]> => prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } })

async function sourcesOf(orgId: string, heads: readonly SourceHead[], without = ""): Promise<LandedSource[]> {
  const [free, goods, names, entities, papers] = await Promise.all([vatHistories(orgId), goodsOf(prisma, orgId, heads.map((one) => one.id), without), namesOf(orgId, heads.map((one) => one.counterpartyId)), entitiesOf(orgId), glances(orgId, { basedOnId: { in: heads.map((one) => one.id) }, state: { not: "marked" }, id: { not: without } })])
  return heads.map((head) => {
    const own = goods.get(head.id) ?? []
    return {
      id: head.id, number: head.number, date: wallClock(head.date), incomingNumber: head.incomingNumber, legalEntityId: head.legalEntityId, legalEntityName: entities.find((one) => one.id === head.legalEntityId)?.name ?? "",
      counterpartyId: head.counterpartyId ?? "", counterpartyName: names.get(head.counterpartyId ?? "") ?? "", currency: head.currency, currencyAmount: money(head.currencyAmount), rate: String(head.rate),
      amount: fromUnits(own.reduce((sum, one) => sum + units(one.amount), 0n), SCALE.money), goods: own, papers: papers.filter((one) => one.sourceId === head.id), ...(free.has(head.legalEntityId) ? { vat: free.get(head.legalEntityId) } : {}),
    }
  })
}
const SOURCE_HEAD = { id: true, number: true, date: true, incomingNumber: true, legalEntityId: true, counterpartyId: true, currency: true, currencyAmount: true, rate: true } as const
/** `whatever` — a paper is read though its invoice is out of the books by now. */
async function sourceOf(orgId: string, id: string, without = "", whatever = false): Promise<LandedSource> {
  const head: SourceHead | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id, ...(whatever ? { kind: "receipt" } : SOURCE) }, select: SOURCE_HEAD })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404, { field: "sourceId" })
  return (await sourcesOf(orgId, [head], without))[0]
}

// The papers

async function glances(orgId: string, where: Record<string, unknown>, take?: number): Promise<LandedGlance[]> {
  const heads: Head[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: LANDED_KIND, ...where }, orderBy: [{ date: "desc" }, { number: "desc" }], ...(take ? { take } : {}) })
  if (!heads.length) return []
  const [lines, sources] = await Promise.all([
    linesOf(prisma, orgId, heads.map((one) => one.id)),
    prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: unique(heads.map((one) => one.basedOnId)) } }, select: { id: true, number: true, counterpartyId: true } }) as Promise<{ id: string; number: string; counterpartyId: string | null }[]>,
  ])
  const names = await namesOf(orgId, [...heads.map((one) => one.counterpartyId), ...sources.map((one) => one.counterpartyId)])
  return heads.map((head) => {
    const source = sources.find((one) => one.id === head.basedOnId), sums = landedSums(lines.filter((line) => line.documentId === head.id).map(asLine), head.vatInCost)
    return {
      id: head.id, way: head.operation, number: head.number, date: wallClock(head.date), state: head.state, counterpartyName: names.get(head.counterpartyId ?? "") ?? "", paperNumber: head.paperNumber,
      sourceId: head.basedOnId, sourceNumber: source?.number ?? "", sourceName: names.get(source?.counterpartyId ?? "") ?? "", cost: sums.cost, total: sums.total,
    }
  })
}

/**
 * What of a paper is not paid. A carrier's bill has debts of its own; with the customs everything runs under one contract (rule D-14.2), and what is owed there is owed for the last declarations.
 */
async function openOf(orgId: string, documentId: string, way: LandedWay, contractId: string | null): Promise<string> {
  if (way === "customs") {
    const rows = contractId ? ((await prisma.$queryRaw`
      SELECT s."settlementDocumentId" AS "id", SUM(s."amount")::text AS "sum", d."kind" = ${LANDED_KIND} AS "declared" FROM "erp_settlements" s JOIN "erp_documents" d ON d."organizationId" = s."organizationId" AND d."id" = s."settlementDocumentId"
       WHERE s."organizationId" = ${orgId} AND s."contractId" = ${contractId} GROUP BY 1, d."kind", d."date", d."number" ORDER BY d."date" DESC, d."number" DESC`) as { id: string; sum: string; declared: boolean }[]) : []
    let left = rows.reduce((sum, row) => sum + units(money(row.sum)), 0n)
    for (const row of rows.filter((one) => one.declared)) {
      const own = units(money(row.sum)), open = left <= 0n ? 0n : left < own ? left : own
      if (row.id === documentId) return fromUnits(open, SCALE.money)
      left -= own
    }
    return "0.00"
  }
  const [row] = (await prisma.$queryRaw`SELECT COALESCE(SUM("amount"), 0)::text AS "open" FROM "erp_settlements" WHERE "organizationId" = ${orgId} AND "settlementDocumentId" = ${documentId} AND "debtKind" = 'debt'`) as { open: string }[]
  return money(row.open)
}

export async function readLanded(orgId: string, id: string): Promise<LandedCard> {
  const head: Head | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: LANDED_KIND, id } })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const [source, rows, names, contracts, author, open] = await Promise.all([
    sourceOf(orgId, head.basedOnId, id, true), linesOf(prisma, orgId, [id]), namesOf(orgId, [head.counterpartyId]), head.contractId ? readContracts(orgId, { ids: [head.contractId] }) : [],
    (head.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: head.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null, openOf(orgId, id, head.operation, head.contractId),
  ])
  const lines = rows.map(asLine), { goods } = source
  const of = { ...source, goods: undefined, papers: undefined }
  return {
    id, way: head.operation, number: head.number, date: wallClock(head.date), state: head.state, counterpartyId: head.counterpartyId ?? "", counterpartyName: names.get(head.counterpartyId ?? "") ?? "", contractId: head.contractId, contractName: contracts[0]?.name ?? "",
    paperNumber: head.paperNumber, paperDate: head.paperDate?.toISOString().slice(0, 10) ?? null, comment: head.comment, sourceId: head.basedOnId, sourceNumber: source.number, sourceName: source.counterpartyName, legalEntityId: head.legalEntityId, legalEntityName: source.legalEntityName,
    lines, sums: landedSums(lines, head.vatInCost), goods: dearer(goods, lines, head.vatInCost) ?? [], vatInCost: head.vatInCost, source: of, authorName: author?.name ?? "", updatedAt: head.updatedAt.toISOString(), open,
  }
}

/** «Таможня и доставка»: what came from abroad and waits for its declaration, the last papers, what the goods cost with everything, what is between us and the customs. */
export async function readLandedHome(orgId: string, asked: { legalEntityId?: string } = {}, mayWrite = true): Promise<LandedHome> {
  const entities = await entitiesOf(orgId)
  const legalEntityId = entities.some((one) => one.id === asked.legalEntityId) ? asked.legalEntityId! : ""
  const place = legalEntityId ? { legalEntityId } : {}
  const [now, foreign, papers, contracts] = await Promise.all([
    organizationNow(orgId),
    prisma.erpDocument.findMany({ where: { organizationId: orgId, ...SOURCE, ...place, currency: { not: "AZN" } }, select: SOURCE_HEAD, orderBy: [{ date: "desc" }, { number: "desc" }], take: 60 }) as Promise<SourceHead[]>,
    glances(orgId, { ...place, state: { not: "marked" } }, 30),
    prisma.erpContract.findMany({ where: { organizationId: orgId, customs: true, ...place }, select: { id: true, counterpartyId: true, legalEntityId: true }, orderBy: { createdAt: "asc" } }) as Promise<{ id: string; counterpartyId: string; legalEntityId: string }[]>,
  ])
  const declared: { basedOnId: string | null }[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: LANDED_KIND, operation: "customs", state: { not: "marked" }, basedOnId: { in: foreign.map((one) => one.id) } }, select: { basedOnId: true } })
  const waiting = foreign.filter((one) => !declared.some((other) => other.basedOnId === one.id)).slice(0, 12)
  const lately = unique(papers.filter((one) => one.state === "posted").map((one) => one.sourceId)).slice(0, 4)
  const heads: SourceHead[] = lately.length ? await prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: lately } }, select: SOURCE_HEAD }) : []
  const [waits, dearerOnes, parts, owed, border] = await Promise.all([
    sourcesOf(orgId, waiting), sourcesOf(orgId, lately.flatMap((id) => heads.find((one) => one.id === id) ?? [])),
    (lately.length ? prisma.$queryRaw`
      SELECT f."layerId", f."itemId", COALESCE(SUM(f."amount") FILTER (WHERE f."kind" = 'customs.cost'), 0)::text AS "duties", COALESCE(SUM(f."amount") FILTER (WHERE f."kind" = 'purchase.goods'), 0)::text AS "carriage"
        FROM "erp_facts" f JOIN "erp_documents" d ON d."organizationId" = f."organizationId" AND d."id" = f."documentId" AND d."kind" IN (${LANDED_KIND}, ${VAT_WRITEOFF_KIND})
       WHERE f."organizationId" = ${orgId} AND f."layerId" IN (${Prisma.join(lately)}) AND f."kind" IN ('customs.cost', 'purchase.goods') GROUP BY 1, 2` : []) as Promise<{ layerId: string; itemId: string; duties: string; carriage: string }[]>,
    contracts.length ? (prisma.$queryRaw`
      SELECT "contractId", COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END), 0)::text AS "owed" FROM "erp_settlements" WHERE "organizationId" = ${orgId} AND "contractId" IN (${Prisma.join(contracts.map((one) => one.id))}) GROUP BY 1` as Promise<{ contractId: string; owed: string }[]>) : [],
    namesOf(orgId, contracts.map((one) => one.counterpartyId)),
  ])
  return {
    legalEntityId, legalEntities: entities, today: now.slice(0, 10), mayWrite, waiting: waits, papers,
    customs: contracts.map((one) => ({
      legalEntityId: one.legalEntityId, legalEntityName: entities.find((other) => other.id === one.legalEntityId)?.name ?? "", contractId: one.id, counterpartyId: one.counterpartyId, counterpartyName: border.get(one.counterpartyId) ?? "",
      owed: money(owed.find((row) => row.contractId === one.id)?.owed ?? "0"),
    })),
    goods: dearerOnes.flatMap((source) => (dearer(source.goods.map((one) => ({ ...one, added: "0.00" })), []) ?? []).flatMap((one) => {
      const own = parts.find((part) => part.layerId === source.id && part.itemId === one.itemId)
      if (!own) return []
      const [after] = dearer([{ ...one, added: "0.00" }], [{ part: "other", amount: fromUnits(units(money(own.duties)) + units(money(own.carriage)), SCALE.money), vatRate: "none", spread: "quantity" }]) ?? []
      return after ? [{ ...after, sourceId: source.id, duties: money(own.duties), carriage: money(own.carriage) }] : []
    })).slice(0, 8),
  }
}

/** The form: the invoice asked for, or the last ones to pick from; the carriers we know; who takes the payments at the border. */
export async function readLandedPlace(orgId: string, asked: { sourceId?: string; without?: string; legalEntityId?: string }, mayWrite = true): Promise<LandedPlace> {
  const [now, source] = await Promise.all([organizationNow(orgId), asked.sourceId ? sourceOf(orgId, asked.sourceId, asked.without) : null])
  const [heads, carriers, border] = await Promise.all([
    source ? [] : (prisma.erpDocument.findMany({ where: { organizationId: orgId, ...SOURCE, ...(asked.legalEntityId ? { legalEntityId: asked.legalEntityId } : {}) }, select: SOURCE_HEAD, orderBy: [{ date: "desc" }, { number: "desc" }], take: 30 }) as Promise<SourceHead[]>),
    prisma.$queryRaw`
      SELECT c."id", c."name" FROM "companies" c JOIN (SELECT d."counterpartyId", MAX(d."date") AS "last" FROM "erp_documents" d
         WHERE d."organizationId" = ${orgId} AND d."counterpartyId" IS NOT NULL AND (d."kind" = ${LANDED_KIND} AND d."operation" = 'carriage' OR d."kind" = 'receipt' AND d."operation" = 'services') GROUP BY 1) k ON k."counterpartyId" = c."id"
       WHERE c."organizationId" = ${orgId} ORDER BY k."last" DESC LIMIT 8` as Promise<LandedParty[]>,
    source ? customsParty(orgId, source.legalEntityId) : null,
  ])
  return { today: now.slice(0, 10), mayWrite, source, sources: heads.length ? await sourcesOf(orgId, heads) : [], parties: carriers, customs: border }
}

// The customs

interface Border { counterpartyId: string; contractId: string }
async function borderOf(orgId: string, legalEntityId: string): Promise<Border | null> {
  const row: { id: string; counterpartyId: string } | null = await prisma.erpContract.findFirst({ where: { organizationId: orgId, legalEntityId, customs: true }, select: { id: true, counterpartyId: true } })
  return row && { contractId: row.id, counterpartyId: row.counterpartyId }
}
/** A company of ours that is the customs already: by the contract, or by its name. */
async function customsParty(orgId: string, legalEntityId: string): Promise<LandedParty | null> {
  const border = await borderOf(orgId, legalEntityId)
  const row: LandedParty | null = await prisma.company.findFirst({ where: { organizationId: orgId, ...(border ? { id: border.counterpartyId } : { name: { equals: CUSTOMS_NAME, mode: "insensitive" } }) }, select: { id: true, name: true } })
  return row
}
/** «Dövlət Gömrük Komitəsi» and its «Depozit» (rule D-14.2): the first declaration makes them, and every one after stands on the same. */
async function ensureBorder(orgId: string, userId: string, legalEntityId: string, named: string | null): Promise<Border> {
  const stood = await borderOf(orgId, legalEntityId)
  if (stood) return stood
  const other: { counterpartyId: string } | null = await prisma.erpContract.findFirst({ where: { organizationId: orgId, customs: true }, select: { counterpartyId: true } })
  const known = named ?? other?.counterpartyId ?? (await customsParty(orgId, legalEntityId))?.id
  if (named && !(await prisma.company.findFirst({ where: { organizationId: orgId, id: named }, select: { id: true } }))) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
  const counterpartyId = known ?? (await createCounterparty(orgId, userId, "superadmin", { erpKind: "legal", name: CUSTOMS_NAME, fullName: CUSTOMS_NAME, folderId: null, country: "", voen: "", bankName: "", bankAccount: "", address: "", phone: "", contactPersonId: null, comment: "" })).id
  try {
    const row: { id: string } = await prisma.erpContract.create({ data: { organizationId: orgId, kind: "other", legalEntityId, counterpartyId, name: CUSTOMS_CONTRACT, number: CUSTOMS_CONTRACT, customs: true, createdById: userId }, select: { id: true } })
    await logAudit(orgId, "create", "erp_contract", row.id, CUSTOMS_CONTRACT, { newValue: { kind: "other", legalEntityId, counterpartyId, customs: true }, userId })
    return { contractId: row.id, counterpartyId }
  } catch (error) {
    // Two declarations written at once: the second finds what the first made.
    const first = isPrisma(error, "P2002") ? await borderOf(orgId, legalEntityId) : null
    if (first) return first
    throw error
  }
}
/** Which of these contracts are with the customs: what is paid under them stands on 538.01, the debt and what lies ahead alike (rule D-14.2). */
export async function customsContracts(db: Tx, orgId: string, ids: readonly (string | null)[]): Promise<Set<string>> {
  const asked = unique(ids)
  return new Set(asked.length ? ((await db.erpContract.findMany({ where: { organizationId: orgId, id: { in: asked }, customs: true }, select: { id: true } })) as { id: string }[]).map((one) => one.id) : [])
}

// Writing

interface Locked { state: DocumentState; updatedAt: Date; postingNo: number; basedOnId: string; operation: string }
async function lockLanded(tx: Tx, orgId: string, id: string): Promise<Locked> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [locked] = (await tx.$queryRaw`SELECT "state", "updatedAt", "postingNo", "basedOnId", "operation" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${LANDED_KIND} AND "id" = ${id} FOR UPDATE`) as Locked[]
  if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return locked
}

/** A thing of this invoice works with us already: what it cost is said by its own document, and a paper that comes after does not reach it (rule D-14.7). */
export async function refuseWorking(tx: Tx, orgId: string, sourceId: string): Promise<void> {
  const [row] = (await tx.$queryRaw`
    SELECT COALESCE(p."name", '') AS "name" FROM "erp_facts" f LEFT JOIN "products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = ${orgId} AND f."kind" = 'asset.taken' AND f."layerId" = ${sourceId} GROUP BY f."itemId", p."name" HAVING SUM(f."quantity") > 0 LIMIT 1`) as { name: string }[]
  if (row) throw new ErpRefusal("LANDED_WORKING", 409, { field: "sourceId", name: row.name })
}

/** Posts the locked paper as it is written now: the goods become dearer by their shares, and a carrier's bill closes with what was paid to him ahead. */
async function postLocked(tx: Tx, orgId: string, userId: string, id: string, now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as Head
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const lines = (await linesOf(tx, orgId, [id])).map(asLine), goods = (await goodsOf(tx, orgId, [head.basedOnId], id)).get(head.basedOnId) ?? []
  const source: { state: string } | null = await tx.erpDocument.findFirst({ where: { organizationId: orgId, id: head.basedOnId }, select: { state: true } })
  if (source?.state !== "posted") throw new ErpRefusal("LANDED_SOURCE", 409, { field: "sourceId" })
  const [problem] = landedProblems({ way: head.operation, counterpartyId: head.counterpartyId, contractId: head.contractId, lines }, goods)
  if (problem) throw new ErpRefusal("LANDED_FIELD", 400, { ...problem })
  if (!head.counterpartyId || !head.contractId) throw new ErpRefusal("LANDED_FIELD", 400, { field: "contractId", problem: "required" })
  await refuseWorking(tx, orgId, head.basedOnId)
  const after = dearer(goods, lines, head.vatInCost) ?? [], sums = landedSums(lines, head.vatInCost), date = wallClock(head.date)
  const place = { id, legalEntityId: head.legalEntityId, counterpartyId: head.counterpartyId, contractId: head.contractId, date }
  await lockDebts(tx, orgId, [{ legalEntityId: head.legalEntityId, side: "supplier", counterpartyId: head.counterpartyId }])
  const standing = head.operation === "customs" ? { advances: [], vat: [] } : await advancesAt(tx, orgId, "supplier", { ...place, number: head.number })
  const money = landedMoney(
    { ...place, sourceId: head.basedOnId, vatInCost: head.vatInCost, border: head.operation === "customs" ? { account: CUSTOMS_ACCOUNT, vatAccount: IMPORT_VAT_ACCOUNT } : null },
    after.map((one) => ({ itemId: one.itemId, amount: one.extra })), sums.vat, { taken: takeAdvances(sums.total, standing.advances, "auto"), vat: standing.vat },
  )
  const costed = after.map((one) => ({ itemId: one.itemId, quantity: "0", amount: one.extra, account: "", costItemId: "" }))
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date }, [], now, money, { document: { id, kind: LANDED_KIND, legalEntityId: head.legalEntityId, date, source: { id: head.basedOnId, day: "" } }, lines: costed })
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  return postingNo
}

/** «Yaz», and «Keçir» when asked or when it is posted already: a posted paper is corrected in place, as every document is. */
export async function writeLanded(orgId: string, userId: string, input: LandedInput, id?: string): Promise<LandedCard> {
  const before = await pressedBefore(orgId, input.key)
  if (before) return readLanded(orgId, before.documentId)
  await ensureAccountRules(orgId)
  const [source, stood, now] = await Promise.all([sourceOf(orgId, input.sourceId, id), id ? readLanded(orgId, id) : null, organizationNow(orgId)])
  if (stood && stood.way !== input.way) throw new ErpRefusal("LANDED_FIELD", 400, { field: "lines", problem: "required" })
  const wrong = input.lines.findIndex((line) => !partFits(input.way, line.part))
  if (wrong >= 0) throw new ErpRefusal("LANDED_FIELD", 400, { field: "lines", problem: "required", line: wrong + 1 })
  const bad = input.lines.findIndex((line) => !typedSum(line.amount))
  if (bad >= 0) throw new ErpRefusal("LANDED_FIELD", 400, { field: "amount", problem: "sum", line: bad + 1 })
  const { legalEntityId } = source
  let counterpartyId = input.counterpartyId, contractId: string | null = null
  if (input.way === "customs") ({ counterpartyId, contractId } = await ensureBorder(orgId, userId, legalEntityId, input.counterpartyId))
  else if (counterpartyId) {
    if (!(await prisma.company.findFirst({ where: { organizationId: orgId, id: counterpartyId }, select: { id: true } }))) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
    contractId = await contractFor(orgId, { kind: "supplier", legalEntityId, counterpartyId }, input.contractId, stood?.counterpartyId === counterpartyId ? stood.contractId : null, BOOKS_CURRENCY)
  }
  const date = input.date ?? stood?.date ?? now, year = Number(date.slice(0, 4))
  // The customs are paid at once; a carrier waits as long as his contract, or the company's own terms, say.
  const [terms, agreed] = input.way === "carriage" && contractId ? await Promise.all([readPaymentTerms(orgId), readContracts(orgId, { ids: [contractId] })]) : [null, []]
  const dueDate = terms ? usualDueDate("receipt", date, terms, agreed[0] ?? null) : date.slice(0, 10)
  // A company that pays no VAT on this day has nowhere to put it but the goods (rule A-13).
  const vatInCost = await isVatExempt(prisma, orgId, legalEntityId, date.slice(0, 10))
  const fields = { vatInCost, dueDate: new Date(`${dueDate}T00:00:00.000Z`), date: asWallClock(date), operation: input.way, basedOnId: source.id, counterpartyId, contractId, paperNumber: input.paperNumber, paperDate: input.paperDate ? new Date(`${input.paperDate}T00:00:00.000Z`) : null, comment: input.comment }
  const lines = input.lines.map((line, index) => {
    const amount = typedSum(line.amount)!, vatRate = line.part === "service" ? line.vatRate : "none"
    return { organizationId: orgId, lineNo: index + 1, part: line.part, name: line.name, percent: line.part === "duty" ? typedPercent(line.percent) : null, amount, vatRate, vat: vatInside(amount, vatRate), spread: line.spread }
  })
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId = id ?? "", state: DocumentState = "draft"
      if (!id) {
        const row: { id: string } = await tx.erpDocument.create({ data: { organizationId: orgId, kind: LANDED_KIND, legalEntityId, number: await nextNumber(tx, orgId, legalEntityId, LANDED_KIND, year), numberYear: year, priceMode: "in_sum", authorId: userId, ...fields }, select: { id: true } })
        documentId = row.id
      } else {
        const locked = await lockLanded(tx, orgId, id)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
        state = locked.state
        const renumber = stood?.legalEntityId === legalEntityId ? {} : { legalEntityId, number: await nextNumber(tx, orgId, legalEntityId, LANDED_KIND, year), numberYear: year }
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, ...fields, updatedAt: new Date() } })
        await tx.erpLandedLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
      }
      if (lines.length) await tx.erpLandedLine.createMany({ data: lines.map((line) => ({ ...line, documentId })) })
      if (input.post || state === "posted") await keepReceipt(tx, orgId, input.key, documentId, "post", await postLocked(tx, orgId, userId, documentId, now))
      return documentId
    })
  } catch (error) {
    const first = isPrisma(error, "P2002") && input.key ? await pressedBefore(orgId, input.key) : null
    if (first) return readLanded(orgId, first.documentId)
    throw error
  }
  const card = await readLanded(orgId, written)
  const said = (one: LandedCard) => ({ date: one.date, state: one.state, way: one.way, source: one.sourceNumber, total: one.sums.total, cost: one.sums.cost, lines: one.lines.length })
  await logAudit(orgId, id ? "update" : "create", `erp_document_${LANDED_KIND}`, written, card.number, { ...(stood ? { oldValue: said(stood) } : {}), newValue: said(card), userId })
  return card
}

export const LANDED_ACTIONS = ["post", "unpost", "mark", "unmark"] as const
export type LandedAction = (typeof LANDED_ACTIONS)[number]
export const isLandedAction = (word: unknown): word is LandedAction => typeof word === "string" && (LANDED_ACTIONS as readonly string[]).includes(word)
/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку»: nothing is deleted. */
export async function pressLanded(orgId: string, userId: string, id: string, action: LandedAction, key?: string): Promise<LandedCard> {
  const before = await pressedBefore(orgId, key)
  if (before) return readLanded(orgId, before.documentId)
  const now = await organizationNow(orgId)
  let from = ""
  await inTransaction(async (tx: Tx) => {
    const locked = await lockLanded(tx, orgId, id)
    from = locked.state
    let { postingNo } = locked
    if (action === "post") postingNo = await postLocked(tx, orgId, userId, id, now)
    else if (action === "unmark") { if (locked.state === "marked") await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "draft", updatedAt: new Date() } }) }
    else {
      if (locked.state === "posted") {
        const { date } = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { date: true } })) as { date: Date }
        postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo, date: wallClock(date) }, [], now)
      }
      if (locked.state !== "marked") await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: action === "mark" ? "marked" : "draft", postingNo, updatedAt: new Date() } })
    }
    await keepReceipt(tx, orgId, key, id, action === "unmark" ? "mark" : action, postingNo)
  })
  const card = await readLanded(orgId, id)
  if (from && from !== card.state) await logAudit(orgId, "update", `erp_document_${LANDED_KIND}`, id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}

/** The papers that stand on an invoice: it is not taken out of the books from under them (rule D-14.7). */
export async function refuseUnderPapers(tx: Tx, orgId: string, documentId: string): Promise<void> {
  const row: { number: string; kind: string } | null = await tx.erpDocument.findFirst({ where: { organizationId: orgId, basedOnId: documentId, state: "posted", OR: [{ kind: LANDED_KIND }, { kind: VAT_WRITEOFF_KIND, vatInCost: true }] }, select: { number: true, kind: true } })
  if (row) throw new ErpRefusal(row.kind === LANDED_KIND ? "LANDED_ON_INVOICE" : "VAT_ON_INVOICE", 409, { number: row.number })
}
/** Whether an invoice is from abroad: it waits for its declaration. */
export const waitsForCustoms = (source: Pick<LandedSource, "currency" | "papers">): boolean => isForeign(source.currency) && !source.papers.some((one) => one.way === "customs")
