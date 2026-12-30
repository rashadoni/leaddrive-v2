/**
 * «Списание НДС» in the database (ERP card 040a; rules P-13, P-14, P-14a): made from a posted receipt, it writes Дт the account of the
 * costs Кт the account the VAT waits on, and the register of the VAT hears of it: «Взаимозачет НДС» takes what is written off no more.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { accountNames, ensureAccountRules } from "@/lib/erp/account-rules-store"
import type { ChartAccount } from "@/lib/erp/chart"
import { readChart } from "@/lib/erp/chart-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { VAT_WRITEOFF_KIND, type DocumentState } from "@/lib/erp/documents"
import { refuseWorking } from "@/lib/erp/landed-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { factOf, NO_MONEY, type MoneyLines } from "@/lib/erp/money-books"
import type { ItemKind } from "@/lib/erp/nomenclature"
import { organizationNow } from "@/lib/erp/organization-clock"
import { bringBookTo, lockDebts } from "@/lib/erp/posting-store"
import { offsetCommands } from "@/lib/erp/vat-offset"
import { divided } from "@/lib/erp/landed"
import { intoCost, WRITEOFF_PLACE, writeoffLines, writeoffPlaces, writeoffProblems, writeoffTotal, type BoughtLine, type WriteoffCommand, type WriteoffInput, type WriteoffLine } from "@/lib/erp/vat-writeoff"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const dayOf = (value: Date | null) => value?.toISOString().slice(0, 10) ?? ""

/** The receipt the document stands on, and how its VAT stands without this document. */
export interface WriteoffSource {
  id: string; number: string; date: string; incomingNumber: string; legalEntityId: string; legalEntityName: string
  counterpartyId: string; counterpartyName: string; contractId: string; contractName: string
  /** What we owe by it; what of its VAT no document has taken or written off; whether that is paid. */
  debt: string; left: string; paidOn: string
}
/** What the document may be written on: the accounts of the costs with the articles they keep, the accounts of the VAT. */
export interface WriteoffChoice {
  costs: { code: string; name: string; articles: "otherIncomeExpenses" | "costItems" | null }[]
  vat: { code: string; name: string }[]
  articles: Record<"otherIncomeExpenses" | "costItems", { id: string; name: string }[]>
  usual: { account: string; articleId: string }
}
export interface WriteoffCard {
  id: string | null; number: string; date: string; state: DocumentState | null; source: WriteoffSource
  /** The VAT is a part of what was bought; no account stands then. */ vatInCost: boolean
  costAccount: string; costAccountName: string; articleId: string; comment: string; authorName: string
  lines: WriteoffLine[]; total: string; commands: WriteoffCommand[]; updatedAt: string
}

const SUPPLIED_ARTICLE = "supplied:vat-to-other-expenses"
/** The article the program puts beside 731.10; a person's own of that name is taken as it is. */
async function usualArticle(orgId: string): Promise<string> {
  const named: { id: string } | null = await prisma.erpOtherIncomeExpense.findFirst({ where: { organizationId: orgId, name: WRITEOFF_PLACE.article }, select: { id: true } })
  if (named) return named.id
  await prisma.erpOtherIncomeExpense.createMany({ data: [{ organizationId: orgId, id: SUPPLIED_ARTICLE, name: WRITEOFF_PLACE.article }], skipDuplicates: true })
  return SUPPLIED_ARTICLE
}
const articlesOf = (account: Pick<ChartAccount, "subkonto"> | undefined): "otherIncomeExpenses" | "costItems" | null =>
  account?.subkonto.some((one) => one.kind === "otherIncomeExpenses") ? "otherIncomeExpenses" : account?.subkonto.some((one) => one.kind === "costItems") ? "costItems" : null
export async function readWriteoffChoice(orgId: string): Promise<WriteoffChoice> {
  const [chart, articleId] = [await readChart(orgId), await usualArticle(orgId)]
  const { costs, vat } = writeoffPlaces(chart)
  const named = { where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } } as const
  const [otherIncomeExpenses, costItems] = (await Promise.all([prisma.erpOtherIncomeExpense.findMany(named), prisma.erpCostItem.findMany(named)])) as { id: string; name: string }[][]
  // Taken out of the chart, the account is not put: the document waits until a person names another.
  const usual = costs.some((one) => one.code === WRITEOFF_PLACE.account)
  return {
    costs: costs.map((one) => ({ code: one.code, name: one.name, articles: articlesOf(one) })), vat: vat.map(({ code, name }) => ({ code, name })),
    articles: { otherIncomeExpenses, costItems }, usual: usual ? { account: WRITEOFF_PLACE.account, articleId } : { account: "", articleId: "" },
  }
}

/** The receipt, and the rows its VAT makes (rule P-14a); `without` — a write-off that is being changed does not count itself. */
async function readSource(db: Tx, orgId: string, sourceId: string, on: string, without = ""): Promise<{ source: WriteoffSource; rows: WriteoffLine[] }> {
  const [head] = (await db.$queryRaw`
    SELECT d."id", d."number", d."date", d."state", d."incomingNumber", d."legalEntityId", COALESCE(e."name", '') AS "legalEntityName", d."counterpartyId", COALESCE(c."name", '') AS "counterpartyName", d."contractId", COALESCE(k."name", '') AS "contractName",
           COALESCE(s."debt", 0)::text AS "debt", s."paidOn", COALESCE(v."left", 0)::text AS "left"
      FROM "erp_documents" d
      LEFT JOIN "erp_legal_entities" e ON e."organizationId" = d."organizationId" AND e."id" = d."legalEntityId"
      LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
      LEFT JOIN "erp_contracts" k ON k."organizationId" = d."organizationId" AND k."id" = d."contractId"
      LEFT JOIN LATERAL (SELECT SUM(x."amount") AS "debt", MAX(x."date") FILTER (WHERE x."amount" < 0) AS "paidOn" FROM "erp_settlements" x
                          WHERE x."organizationId" = d."organizationId" AND x."settlementDocumentId" = d."id" AND x."side" = 'supplier' AND x."debtKind" = 'debt' AND x."date" < ${on.slice(0, 10)}::date + 1) s ON true
      LEFT JOIN LATERAL (SELECT SUM(CASE x."event" WHEN 'charged' THEN x."vat" ELSE -x."vat" END) AS "left" FROM "erp_vat_events" x
                          WHERE x."organizationId" = d."organizationId" AND x."settlementDocumentId" = d."id" AND x."side" = 'purchase' AND x."event" IN ('charged', 'recognized', 'written') AND x."documentId" <> ${without}) v ON true
     WHERE d."organizationId" = ${orgId} AND d."kind" = 'receipt' AND d."id" = ${sourceId}`) as (Omit<WriteoffSource, "date" | "paidOn" | "counterpartyId" | "contractId"> & { date: Date; state: DocumentState; paidOn: Date | null; counterpartyId: string | null; contractId: string | null })[]
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  if (head.state !== "posted" || !head.counterpartyId || !head.contractId) throw new ErpRefusal("SOURCE_NOT_POSTED", 409, { number: head.number })
  const rows = (await db.$queryRaw`
    SELECT q."itemKind", COALESCE(acc_account_for(${orgId}, 'inputVat', ${head.legalEntityId}, q."itemKind", ${wallClock(head.date).slice(0, 10)}::date), '') AS "vatAccount", q."vatRate", (q."total" - q."vat")::text AS "amount", q."vat"::text AS "vat"
      FROM (SELECT COALESCE(p."erpKind", 'goods') AS "itemKind", l."vatRate", SUM(l."total") AS "total", SUM(ROUND(l."vat", 2)) AS "vat"
              FROM "erp_document_lines" l LEFT JOIN "products" p ON p."organizationId" = l."organizationId" AND p."id" = l."itemId"
             WHERE l."organizationId" = ${orgId} AND l."documentId" = ${sourceId} GROUP BY 1, 2) q
     WHERE q."vat" > 0 ORDER BY q."itemKind", q."vatRate" DESC`) as { itemKind: ItemKind; vatAccount: string; vatRate: string; amount: string; vat: string }[]
  const paidOn = units(money(head.debt)) <= 0n ? dayOf(head.paidOn) : ""
  const { state: _state, ...rest } = head
  return {
    source: { ...rest, date: wallClock(head.date), counterpartyId: head.counterpartyId, contractId: head.contractId, debt: money(head.debt), left: money(head.left), paidOn },
    rows: writeoffLines(rows.map((row) => ({ ...row, amount: money(row.amount), vat: money(row.vat) })), money(head.left), paidOn),
  }
}

/** «Создать на основании» of a receipt: the document as the program puts it; nothing is written. */
export async function readNewWriteoff(orgId: string, sourceId: string): Promise<WriteoffCard> {
  await ensureAccountRules(orgId)
  const now = await organizationNow(orgId)
  const { source, rows } = await readSource(prisma, orgId, sourceId, now)
  return {
    id: null, number: "", date: now, state: null, source, vatInCost: true, costAccount: "", costAccountName: "", articleId: "", comment: "", authorName: "",
    lines: rows, total: writeoffTotal(rows), commands: offsetCommands(null), updatedAt: "",
  }
}

interface Head {
  id: string; number: string; date: Date; state: DocumentState; legalEntityId: string; counterpartyId: string; contractId: string; basedOnId: string; vatInCost: boolean; costAccount: string | null; costItemId: string | null; otherIncomeId: string | null
  comment: string; authorId: string; updatedAt: Date; postingNo: number
}
const linesOf = async (db: Tx, orgId: string, documentId: string): Promise<WriteoffLine[]> =>
  ((await db.erpVatWriteoffLine.findMany({ where: { organizationId: orgId, documentId }, orderBy: { lineNo: "asc" } })) as { itemKind: ItemKind; vatAccount: string; vatRate: string; amount: unknown; vat: unknown; paidOn: Date | null }[])
    .map((row) => ({ itemKind: row.itemKind, vatAccount: row.vatAccount, vatRate: row.vatRate, amount: money(row.amount), vat: money(row.vat), paidOn: dayOf(row.paidOn) }))

/** The receipt of a document that is there already: it may be taken back since, and the document stays as it is. */
async function standingSource(orgId: string, head: Head): Promise<WriteoffSource> {
  try {
    return (await readSource(prisma, orgId, head.basedOnId, wallClock(head.date), head.id)).source
  } catch (error) {
    if (!(error instanceof ErpRefusal)) throw error
    const [row, entity, party, contract] = (await Promise.all([
      prisma.erpDocument.findFirst({ where: { organizationId: orgId, id: head.basedOnId }, select: { number: true, date: true, incomingNumber: true } }),
      prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: head.legalEntityId }, select: { name: true } }), prisma.company.findFirst({ where: { organizationId: orgId, id: head.counterpartyId }, select: { name: true } }),
      prisma.erpContract.findFirst({ where: { organizationId: orgId, id: head.contractId }, select: { name: true } }),
    ])) as [{ number: string; date: Date; incomingNumber: string } | null, ...({ name: string } | null)[]]
    return {
      id: head.basedOnId, number: row?.number ?? "", date: row ? wallClock(row.date) : "", incomingNumber: row?.incomingNumber ?? "", legalEntityId: head.legalEntityId, legalEntityName: entity?.name ?? "",
      counterpartyId: head.counterpartyId, counterpartyName: party?.name ?? "", contractId: head.contractId, contractName: contract?.name ?? "", debt: "0.00", left: "0.00", paidOn: "",
    }
  }
}

export async function readWriteoff(orgId: string, id: string): Promise<WriteoffCard> {
  const head: Head | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: VAT_WRITEOFF_KIND, id } })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const [lines, source, names, author] = await Promise.all([
    linesOf(prisma, orgId, id), standingSource(orgId, head), accountNames(orgId, head.costAccount ? [head.costAccount] : []),
    (head.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: head.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
  ])
  return {
    id: head.id, number: head.number, date: wallClock(head.date), state: head.state, source, vatInCost: head.vatInCost, costAccount: head.costAccount ?? "", costAccountName: names[head.costAccount ?? ""] ?? "", articleId: head.otherIncomeId ?? head.costItemId ?? "",
    comment: head.comment, authorName: author?.name ?? "", lines, total: writeoffTotal(lines), commands: offsetCommands(head.state), updatedAt: head.updatedAt.toISOString(),
  }
}

/** What the document says to the books (rule P-14a): «Списан НДС» a row, and the same out of the register of the invoice. */
export function writeoffMoney(
  head: { legalEntityId: string; date: string; sourceId: string; counterpartyId: string; contractId: string; costAccount: string; articleId: string }, lines: readonly WriteoffLine[],
): MoneyLines {
  const { legalEntityId, date } = head
  return {
    ...NO_MONEY,
    facts: lines.map((line) => factOf({
      legalEntityId, kind: "vat.writeoff", date, itemId: "", amount: line.vat, account: head.costAccount, costItemId: head.articleId, placeAccount: line.vatAccount, vatRate: line.vatRate, contractId: head.contractId, settlementDocumentId: head.sourceId,
    })),
    vat: lines.map((line) => ({ legalEntityId, side: "purchase", counterpartyId: head.counterpartyId, settlementDocumentId: head.sourceId, event: "written", date, amount: line.amount, vat: line.vat })),
  }
}

/** What the receipt brought, with the VAT of each line, and the expense a service was taken for. */
async function boughtBy(db: Tx, orgId: string, receiptId: string): Promise<BoughtLine[]> {
  const rows = (await db.$queryRaw`
    SELECT l."itemId", COALESCE(p."erpKind", 'goods') AS "itemKind", l."vatRate", ROUND(l."vat", 2)::text AS "vat", COALESCE(l."costAccount", '') AS "costAccount", COALESCE(l."costItemId", '') AS "costItemId", l."intoPrice", (l."total" - ROUND(l."vat", 2))::text AS "net"
      FROM "erp_document_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId" LEFT JOIN "products" p ON p."organizationId" = l."organizationId" AND p."id" = l."itemId"
     WHERE l."organizationId" = ${orgId} AND l."documentId" = ${receiptId} ORDER BY l."lineNo"`) as (BoughtLine & { intoPrice: boolean; net: string })[]
  const goods = rows.filter((row) => row.itemKind !== "services")
  return rows.flatMap(({ intoPrice, net: _net, ...row }): BoughtLine[] => {
    const parts = intoPrice ? divided(money(row.vat), goods.map((one) => ({ quantity: "0", amount: money(one.net) })), "sum") : null
    // The VAT of a service that lies in the price of the goods goes after it (rule B-907).
    return parts ? goods.map((one, index) => ({ ...row, itemId: one.itemId, vat: parts[index] })) : [{ ...row, vat: money(row.vat) }]
  })
}

/** The same out of the register, and the VAT in what it was paid with: the goods become dearer by their shares, a service costs more (the rules of accounts, 12.14.4). */
function costMoney(head: { legalEntityId: string; date: string; sourceId: string; counterpartyId: string; contractId: string }, lines: readonly WriteoffLine[], bought: readonly BoughtLine[]): MoneyLines {
  const { legalEntityId, date, sourceId } = head
  return {
    ...writeoffMoney({ ...head, costAccount: "", articleId: "" }, lines),
    facts: intoCost(lines, bought).map((one) => (one.costAccount
      ? factOf({ legalEntityId, kind: "vat.writeoff", date, itemId: "", amount: one.amount, account: one.costAccount, costItemId: one.costItemId, placeAccount: one.vatAccount, vatRate: one.vatRate, contractId: head.contractId, settlementDocumentId: sourceId })
      : factOf({ legalEntityId, kind: "vat.cost", date, itemId: one.itemId, layerId: sourceId, amount: one.amount, account: one.vatAccount, vatRate: one.vatRate, settlementDocumentId: sourceId }))),
  }
}

interface Locked { state: DocumentState; updatedAt: Date; postingNo: number; date: Date }
async function lockWriteoff(tx: Tx, orgId: string, id: string): Promise<Locked> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [locked] = (await tx.$queryRaw`
    SELECT "state", "updatedAt", "postingNo", "date" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${VAT_WRITEOFF_KIND} AND "id" = ${id} FOR UPDATE`) as Locked[]
  if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return locked
}

/** Posts the locked document as it is written: its sums are the accountant's, the register does not refuse them, as in «Взаимозачет НДС» (rule P-07). */
async function postLocked(tx: Tx, orgId: string, userId: string, id: string, now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as Head
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const lines = await linesOf(tx, orgId, id)
  const [problem] = writeoffProblems({ vatInCost: head.vatInCost, costAccount: head.costAccount, lines })
  if (problem) throw new ErpRefusal("REQUIRED", 400, { field: problem.field, ...("line" in problem ? { line: problem.line } : {}) })
  const date = wallClock(head.date)
  await lockDebts(tx, orgId, [{ legalEntityId: head.legalEntityId, side: "supplier", counterpartyId: head.counterpartyId }])
  const of = { legalEntityId: head.legalEntityId, date, sourceId: head.basedOnId, counterpartyId: head.counterpartyId, contractId: head.contractId }
  if (head.vatInCost) await refuseWorking(tx, orgId, head.basedOnId)
  const said = head.vatInCost ? costMoney(of, lines, await boughtBy(tx, orgId, head.basedOnId)) : writeoffMoney({ ...of, costAccount: head.costAccount as string, articleId: head.otherIncomeId ?? head.costItemId ?? "" }, lines)
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date }, [], now, said, {
    document: { id, kind: VAT_WRITEOFF_KIND, legalEntityId: head.legalEntityId, date, source: { id: head.basedOnId, day: "" } },
    lines: said.facts.filter((one) => one.kind === "vat.cost").map((one) => ({ itemId: one.itemId, quantity: "0", amount: one.amount, account: "", costItemId: "" })),
  })
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  return postingNo
}

/** The accounts and the article a document names are ours, and the accounts are such as may stand there (rule P-14a). */
async function placesOf(orgId: string, input: Pick<WriteoffInput, "vatInCost" | "costAccount" | "articleId" | "lines">): Promise<{ vatInCost: boolean; costAccount: string | null; costItemId: string | null; otherIncomeId: string | null }> {
  const chart = await readChart(orgId)
  const { costs, vat } = writeoffPlaces(chart)
  const wrong = input.lines.findIndex((line) => !vat.some((one) => one.code === line.vatAccount))
  if (wrong >= 0) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { account: input.lines[wrong].vatAccount, line: wrong + 1 })
  if (input.vatInCost || !input.costAccount) return { vatInCost: input.vatInCost, costAccount: null, costItemId: null, otherIncomeId: null }
  const account = costs.find((one) => one.code === input.costAccount)
  if (!account) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { account: input.costAccount })
  const list = articlesOf(account)
  const none = { vatInCost: false, costAccount: account.code, costItemId: null, otherIncomeId: null }
  if (!list || !input.articleId) return none
  const where = { where: { organizationId: orgId, id: input.articleId }, select: { id: true } }
  if (!(await (list === "costItems" ? prisma.erpCostItem.findFirst(where) : prisma.erpOtherIncomeExpense.findFirst(where)))) throw new ErpRefusal("COST_ITEM_NOT_FOUND", 404, { field: "articleId" })
  return list === "costItems" ? { ...none, costItemId: input.articleId } : { ...none, otherIncomeId: input.articleId }
}

const facts = (one: WriteoffCard) => ({ state: one.state, vat: one.total, inCost: one.vatInCost, account: one.costAccount, receipt: one.source.number })

export async function writeWriteoff(orgId: string, userId: string, input: WriteoffInput & { updatedAt?: string }, id?: string): Promise<WriteoffCard> {
  const before = await pressedBefore(orgId, input.key)
  if (before) return readWriteoff(orgId, before.documentId)
  await ensureAccountRules(orgId)
  const stood = id ? await readWriteoff(orgId, id) : null
  // A document stays on the receipt it was made from.
  if (stood && stood.source.id !== input.sourceId) throw new ErpRefusal("INVALID", 400, { field: "sourceId" })
  const now = await organizationNow(orgId)
  const date = input.date ?? stood?.date ?? now
  const { source } = stood ?? (await readSource(prisma, orgId, input.sourceId, date))
  const fields = { date: asWallClock(date), comment: input.comment, ...(await placesOf(orgId, input)) }
  const year = Number(date.slice(0, 4))
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId: string
      let state: DocumentState = "draft"
      if (!id) {
        const row: { id: string } = await tx.erpDocument.create({
          data: {
            organizationId: orgId, kind: VAT_WRITEOFF_KIND, legalEntityId: source.legalEntityId, number: await nextNumber(tx, orgId, source.legalEntityId, VAT_WRITEOFF_KIND, year), numberYear: year, priceMode: "in_sum", authorId: userId,
            basedOnId: source.id, counterpartyId: source.counterpartyId, contractId: source.contractId, ...fields,
          }, select: { id: true },
        })
        documentId = row.id
      } else {
        const locked = await lockWriteoff(tx, orgId, id)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
        state = locked.state
        const renumber = wallClock(locked.date).slice(0, 4) === date.slice(0, 4) ? {} : { number: await nextNumber(tx, orgId, source.legalEntityId, VAT_WRITEOFF_KIND, year), numberYear: year }
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, ...fields, updatedAt: new Date() } })
        await tx.erpVatWriteoffLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        documentId = id
      }
      if (input.lines.length) {
        await tx.erpVatWriteoffLine.createMany({ data: input.lines.map(({ paidOn, ...line }, index) => ({ organizationId: orgId, documentId, lineNo: index + 1, settlementDocumentId: source.id, ...line, paidOn: paidOn ? new Date(`${paidOn}T00:00:00.000Z`) : null })) })
      }
      if (input.post || state === "posted") await keepReceipt(tx, orgId, input.key, documentId, "post", await postLocked(tx, orgId, userId, documentId, now))
      return documentId
    })
  } catch (error) {
    const first = isPrisma(error, "P2002") ? await pressedBefore(orgId, input.key) : null
    if (!first) throw error
    return readWriteoff(orgId, first.documentId)
  }
  const card = await readWriteoff(orgId, written)
  await logAudit(orgId, id ? "update" : "create", "erp_document_vat_writeoff", written, card.number, { ...(stood ? { oldValue: facts(stood) } : {}), newValue: facts(card), userId })
  return card
}

export async function pressWriteoff(orgId: string, userId: string, id: string, action: "post" | "unpost" | "mark" | "unmark", key?: string): Promise<WriteoffCard> {
  const before = await pressedBefore(orgId, key)
  if (before) return readWriteoff(orgId, before.documentId)
  await ensureAccountRules(orgId)
  const now = await organizationNow(orgId)
  let from = ""
  try {
    await inTransaction(async (tx: Tx) => {
      const locked = await lockWriteoff(tx, orgId, id)
      from = locked.state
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
    if (!isPrisma(error, "P2002") || !(await pressedBefore(orgId, key))) throw error
  }
  const card = await readWriteoff(orgId, id)
  if (from && from !== card.state) await logAudit(orgId, "update", "erp_document_vat_writeoff", id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}

/** What was written off in a month, for «НДС за месяц». */
export interface WrittenOff { id: string; number: string; date: string; counterpartyName: string; receiptNumber: string; vat: string }
export async function writtenOffIn(orgId: string, legalEntityId: string, from: string, to: string): Promise<WrittenOff[]> {
  const rows = (await prisma.$queryRaw`
    SELECT d."id", d."number", d."date", COALESCE(c."name", '') AS "counterpartyName", COALESCE(r."number", '') AS "receiptNumber", SUM(l."vat")::text AS "vat"
      FROM "erp_documents" d JOIN "erp_vat_writeoff_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id"
      LEFT JOIN "erp_documents" r ON r."organizationId" = d."organizationId" AND r."id" = d."basedOnId" LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
     WHERE d."organizationId" = ${orgId} AND d."kind" = ${VAT_WRITEOFF_KIND} AND d."state" = 'posted' AND d."legalEntityId" = ${legalEntityId} AND d."date" >= ${from}::date AND d."date" < ${to}::date + 1
     GROUP BY d."id", d."number", d."date", c."name", r."number" ORDER BY d."date", d."number"`) as (Omit<WrittenOff, "date"> & { date: Date })[]
  return rows.map((row) => ({ ...row, date: wallClock(row.date), vat: money(row.vat) }))
}
