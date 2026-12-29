/**
 * «Корректировка долга» in the database (ERP card 036; rules R-05, R-06, R-06a): written, posted, taken back and marked as every document of
 * the books. Posted, it sets the settlements it names against one another under a lock of the counterparty's debts; what was
 * paid by cost and by VAT moves with them, and the VAT that is in the budget or waits for it stays where it is.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { accountNames, costPlaces, documentAccounts } from "@/lib/erp/account-rules-store"
import {
  ADJUSTMENT_FORMS, adjustmentCommands, adjustmentProblems, pairsOf, partOf, sidesOf, sumOf,
  type Adjustment, type AdjustmentCommand, type AdjustmentInput, type AdjustmentLine, type AdjustmentPart, type Side,
} from "@/lib/erp/adjustments"
import { readContracts } from "@/lib/erp/contracts-store"
import { isForeign } from "@/lib/erp/currency"
import { fromUnits, SCALE, toUnits, type VatRate } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { ADJUSTMENT_KIND, type DocumentState } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { bankRatesOf, factOf, NO_MONEY, openVatOf, paidByAdvance, type FactLine, type MoneyLines, type SettlementLine, type VatLine } from "@/lib/erp/money-books"
import { organizationNow } from "@/lib/erp/organization-clock"
import { readOpenSums, settlementGlances, standingRows, type OpenRow, type SettlementGlance } from "@/lib/erp/payments-store"
import { bringBookTo, lockDebts } from "@/lib/erp/posting-store"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)

export interface AdjustmentLineCard extends AdjustmentLine { document: SettlementGlance | null; contractName: string }
export interface AdjustmentHead {
  id: string; number: string; date: string; state: DocumentState; operation: Adjustment; legalEntityId: string; legalEntityName: string; counterpartyId: string | null; counterpartyName: string
  /** What the document closes. */
  amount: string
}
export interface AdjustmentCard extends AdjustmentHead {
  costAccount: string; costAccountName: string; costItemId: string; comment: string; authorName: string; lines: AdjustmentLineCard[]; commands: AdjustmentCommand[]; updatedAt: string
}
interface Head {
  id: string; number: string; date: Date; state: DocumentState; operation: Adjustment; legalEntityId: string; counterpartyId: string | null; costAccount: string | null; costItemId: string | null
  comment: string; authorId: string; updatedAt: Date; postingNo: number
}
interface LineRow { documentId: string; lineNo: number; part: AdjustmentPart; contractId: string; settlementDocumentId: string; amount: unknown }
const lineRows = (db: Tx, orgId: string, ids: readonly string[]): Promise<LineRow[]> => db.erpAdjustmentLine.findMany({ where: { organizationId: orgId, documentId: { in: [...ids] } }, orderBy: [{ documentId: "asc" }, { lineNo: "asc" }] })
const linesOf = (rows: readonly LineRow[]): AdjustmentLine[] => rows.map((row) => ({ part: row.part, contractId: row.contractId, settlementDocumentId: row.settlementDocumentId, amount: money(row.amount) }))

async function namesOf(orgId: string, rows: readonly Head[]) {
  const ids = (values: (string | null)[]) => [...new Set(values.filter((one): one is string => Boolean(one)))]
  const [entities, parties] = await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId, id: { in: ids(rows.map((row) => row.legalEntityId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids(rows.map((row) => row.counterpartyId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
  ])
  return { entity: new Map(entities.map((row) => [row.id, row.name])), party: new Map(parties.map((row) => [row.id, row.name])) }
}
const headCard = (row: Head, lines: readonly AdjustmentLine[], names: Awaited<ReturnType<typeof namesOf>>): AdjustmentHead => ({
  id: row.id, number: row.number, date: wallClock(row.date), state: row.state, operation: row.operation, legalEntityId: row.legalEntityId, legalEntityName: names.entity.get(row.legalEntityId) ?? "",
  counterpartyId: row.counterpartyId, counterpartyName: row.counterpartyId ? names.party.get(row.counterpartyId) ?? "" : "", amount: sumOf(partOf(lines, "closed")),
})

const LIST_LIMIT = 500
export async function listAdjustments(orgId: string, asked: { legalEntityId?: string } = {}): Promise<{ documents: AdjustmentHead[]; more: boolean }> {
  const rows: Head[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind: ADJUSTMENT_KIND, ...(asked.legalEntityId ? { legalEntityId: asked.legalEntityId } : {}) }, orderBy: [{ date: "desc" }, { number: "desc" }], take: LIST_LIMIT + 1,
  })
  const shown = rows.slice(0, LIST_LIMIT)
  const [lines, names] = await Promise.all([shown.length ? lineRows(prisma, orgId, shown.map((row) => row.id)) : [], namesOf(orgId, shown)])
  return { documents: shown.map((row) => headCard(row, linesOf(lines.filter((line) => line.documentId === row.id)), names)), more: rows.length > LIST_LIMIT }
}

export async function readAdjustment(orgId: string, id: string): Promise<AdjustmentCard> {
  const row: Head | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: ADJUSTMENT_KIND, id } })
  if (!row) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const lines = linesOf(await lineRows(prisma, orgId, [id]))
  const [names, documents, contracts, author, accounts] = await Promise.all([
    namesOf(orgId, [row]), settlementGlances(orgId, lines.map((line) => line.settlementDocumentId)), readContracts(orgId, { ids: lines.map((line) => line.contractId) }),
    (row.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: row.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
    row.costAccount ? accountNames(orgId, [row.costAccount]) : ({} as Record<string, string>),
  ])
  const contractOf = new Map(contracts.map((one) => [one.id, one.name]))
  return {
    ...headCard(row, lines, names), costAccount: row.costAccount ?? "", costAccountName: accounts[row.costAccount ?? ""] ?? "", costItemId: row.costItemId ?? "", comment: row.comment, authorName: author?.name ?? "",
    lines: lines.map((line) => ({ ...line, document: documents.get(line.settlementDocumentId) ?? null, contractName: contractOf.get(line.contractId) ?? "" })),
    commands: adjustmentCommands(row.state), updatedAt: row.updatedAt.toISOString(),
  }
}

export interface AdjustmentOpen { taken: OpenRow[]; closed: OpenRow[]; /** The accounts of the settlements on this day, by the side and the kind of the debt. */ accounts: Record<"supplier" | "advanceOut" | "customer" | "advanceIn", string | null> }
/** «Заполнить»: what is open with the counterparty for the two tabs, whatever contract it stands on. */
export async function readAdjustmentOpen(orgId: string, operation: Adjustment, asked: { legalEntityId: string; counterpartyId: string; at?: string; without?: string }): Promise<AdjustmentOpen> {
  const form = ADJUSTMENT_FORMS[operation]
  const sums = new Map(await Promise.all(sidesOf(operation).map(async (side) => [side, await readOpenSums(orgId, { side, legalEntityId: asked.legalEntityId, counterpartyId: asked.counterpartyId }, { at: asked.at, without: asked.without })] as const)))
  // What a supplier owes for goods we returned is a claim, not an advance: he gives the money back (card 040).
  const rows = (one: { side: Side; debtKind: "debt" | "advance" } | null) => (one ? sums.get(one.side)![one.debtKind === "debt" ? "debts" : "advances"].filter((row) => row.document.kind !== "supplier_return") : [])
  const { settlement } = await documentAccounts(orgId, asked.legalEntityId, (asked.at ?? (await organizationNow(orgId))).slice(0, 10))
  return { taken: rows(form.taken), closed: rows(form.closed), accounts: settlement }
}

/** The part of what was settled on a document that goes with a sum of it: the whole of it with the last. */
function shareOf(of: { net: string; vat: string } | undefined, amount: bigint, whole: boolean): { net: bigint; vat: bigint } {
  const above = (text: string | undefined) => { const sum = units(text ?? "0"); return sum > 0n ? sum : 0n }
  const [net, vat] = [above(of?.net), above(of?.vat)]
  const total = net + vat
  if (total === 0n) return whole ? { net: amount, vat: 0n } : { net: 0n, vat: 0n }
  const taken = amount < total || whole ? amount : total
  const tax = taken >= total ? vat : (vat * taken * 2n + total) / (total * 2n)
  return { net: taken - tax, vat: tax }
}

/** What the document says to the books (rule R-06a). `settled` — what stands paid on each advance, `open` — what each invoice has still to be paid. */
export function adjustmentMoney(
  head: { legalEntityId: string; counterpartyId: string; date: string; operation: Adjustment; costAccount: string; costItemId: string }, lines: readonly AdjustmentLine[],
  known: { settled: ReadonlyMap<string, { net: string; vat: string }>; open: ReadonlyMap<string, { net: string; vat: string }>; /** «% НДС» of the advances paid from the bank. */ rates?: ReadonlyMap<string, VatRate> } = { settled: new Map(), open: new Map() },
): MoneyLines {
  const { legalEntityId, counterpartyId, date, operation } = head
  const form = ADJUSTMENT_FORMS[operation]
  const facts: FactLine[] = [], settlements: SettlementLine[] = [], vat: VatLine[] = []
  const left = new Map<string, { net: string; vat: string }>([...known.settled, ...known.open])
  const settle = (side: Side, documentId: string, sum: { net: bigint; vat: bigint }) => {
    if (sum.net === 0n && sum.vat === 0n) return
    vat.push({ legalEntityId, side: side === "customer" ? "sale" : "purchase", counterpartyId, settlementDocumentId: documentId, event: side === "customer" ? "paid" : "settled", date, amount: fromUnits(sum.net, SCALE.money), vat: fromUnits(sum.vat, SCALE.money) })
  }
  /** What is taken of a document is no longer there for its next pair. */
  const take = (documentId: string, amount: bigint, whole: boolean) => {
    const before = left.get(documentId)
    const sum = shareOf(before, amount, whole)
    if (before) left.set(documentId, { net: fromUnits(units(before.net) - sum.net, SCALE.money), vat: fromUnits(units(before.vat) - sum.vat, SCALE.money) })
    return sum
  }
  for (const { taken, closed, amount } of pairsOf(lines, operation)) {
    const of = { legalEntityId, date, itemId: "", amount }
    const line = (side: Side, debtKind: SettlementLine["debtKind"], one: { contractId: string; settlementDocumentId: string }): SettlementLine => ({ legalEntityId, side, counterpartyId, contractId: one.contractId, settlementDocumentId: one.settlementDocumentId, debtKind, date, amount: `-${amount}` })
    settlements.push(line(form.closed.side, form.closed.debtKind, closed))
    if (!taken || !form.taken) {
      facts.push(factOf({ ...of, kind: "adjust.writeoff", account: head.costAccount, costItemId: head.costItemId, contractId: closed.contractId, settlementDocumentId: closed.settlementDocumentId }))
      continue
    }
    settlements.push(line(form.taken.side, form.taken.debtKind, taken))
    facts.push(factOf({
      ...of, kind: operation === "debts" ? "adjust.debts" : operation === "supplier_advances" ? "adjust.advanceOut" : "adjust.advance",
      contractId: taken.contractId, settlementDocumentId: taken.settlementDocumentId, otherContractId: closed.contractId, otherDocumentId: closed.settlementDocumentId,
    }))
    if (operation === "debts") {
      settle("supplier", taken.settlementDocumentId, take(taken.settlementDocumentId, units(amount), true))
      settle("customer", closed.settlementDocumentId, take(closed.settlementDocumentId, units(amount), true))
    } else {
      // What was paid ahead was paid once: it leaves the payment and stands on the invoice.
      const moved = take(taken.settlementDocumentId, units(amount), false)
      settle(form.taken.side, taken.settlementDocumentId, { net: -moved.net, vat: -moved.vat })
      settle(form.closed.side, closed.settlementDocumentId, moved)
      if (operation === "supplier_advances") vat.push(...paidByAdvance({ legalEntityId, counterpartyId, date }, closed.settlementDocumentId, [{ amount, bankRate: known.rates?.get(taken.settlementDocumentId) }]))
    }
  }
  return { ...NO_MONEY, facts, settlements, vat }
}

// Writing

interface Locked { state: DocumentState; updatedAt: Date; legalEntityId: string; postingNo: number }
async function lockAdjustment(tx: Tx, orgId: string, id: string): Promise<Locked> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [locked] = (await tx.$queryRaw`
    SELECT "state", "updatedAt", "legalEntityId", "postingNo" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${ADJUSTMENT_KIND} AND "id" = ${id} FOR UPDATE`) as Locked[]
  if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return locked
}

/** Posts the locked document as it is written: it takes no more than each settlement has on its day. */
async function postLocked(tx: Tx, orgId: string, userId: string, id: string, now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as Head
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const lines = linesOf(await lineRows(tx, orgId, [id]))
  refuse(head.operation, { ...head, lines })
  const { legalEntityId } = head
  const counterpartyId = head.counterpartyId as string
  const date = wallClock(head.date)
  const form = ADJUSTMENT_FORMS[head.operation]
  const sides = sidesOf(head.operation)
  await lockDebts(tx, orgId, sides.map((side) => ({ legalEntityId, side, counterpartyId })))
  const standing = new Map(await Promise.all(sides.map(async (side) => [side, await standingRows(tx, orgId, { side, legalEntityId, counterpartyId }, id)] as const)))
  lines.forEach((line, index) => {
    const at = line.part === "taken" ? form.taken : form.closed
    const row = at && standing.get(at.side)!.find((one) => one.documentId === line.settlementDocumentId && one.contractId === line.contractId && one.debtKind === at.debtKind && one.date.slice(0, 19) <= date)
    if (units(money(row?.left)) < units(line.amount)) throw new ErpRefusal("ADJUSTMENT_TOO_MUCH", 409, { line: index + 1, part: line.part, documentId: line.settlementDocumentId, left: money(row?.left) })
  })
  const idsOf = (part: AdjustmentPart) => partOf(lines, part).map((line) => line.settlementDocumentId)
  const vatSide = (side: Side) => (side === "customer" ? "sale" as const : "purchase" as const)
  const negated = (known: Awaited<ReturnType<typeof openVatOf>>) => new Map([...known].map(([key, one]) => [key, { net: fromUnits(-units(one.net), SCALE.money), vat: fromUnits(-units(one.vat), SCALE.money) }]))
  const [taken, closed] = [form.taken ? await openVatOf(tx, orgId, idsOf("taken"), vatSide(form.taken.side), id) : new Map(), await openVatOf(tx, orgId, idsOf("closed"), vatSide(form.closed.side), id)]
  // An advance has been paid and not charged: what is open of it stands below zero.
  const rates = await bankRatesOf(tx, orgId, head.operation === "supplier_advances" ? partOf(lines, "taken").map((line) => ({ documentId: line.settlementDocumentId, contractId: line.contractId })) : [])
  const known = { settled: form.taken?.debtKind === "advance" ? negated(taken) : taken, open: closed, rates }
  const said = adjustmentMoney({ legalEntityId, counterpartyId, date, operation: head.operation, costAccount: head.costAccount ?? "", costItemId: head.costItemId ?? "" }, lines, known)
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date }, [], now, said)
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  return postingNo
}
function refuse(operation: Adjustment, asked: { counterpartyId: string | null; costAccount: string | null; lines: readonly AdjustmentLine[] }) {
  const [problem] = adjustmentProblems(operation, asked)
  if (!problem) return
  if (problem.problem === "different") throw new ErpRefusal("ADJUSTMENT_DIFFERENT", 409, { taken: problem.taken, closed: problem.closed, difference: problem.difference })
  throw new ErpRefusal("REQUIRED", 400, { field: problem.field })
}
async function unpostLocked(tx: Tx, orgId: string, userId: string, id: string, locked: Locked, to: "draft" | "marked", now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { date: true } })) as { date: Date }
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: locked.postingNo, date: wallClock(head.date) }, [], now)
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, postingNo, updatedAt: new Date() } })
  return postingNo
}

/** Everything the document names is of this organization and this counterparty. */
async function checked(orgId: string, input: AdjustmentInput): Promise<{ costAccount: string | null; costItemId: string | null }> {
  const { legalEntityId, counterpartyId, lines } = input
  const [entity, party, contracts, documents] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { id: true } }),
    counterpartyId ? prisma.company.findFirst({ where: { organizationId: orgId, id: counterpartyId }, select: { id: true } }) : null,
    readContracts(orgId, { ids: lines.map((line) => line.contractId) }), settlementGlances(orgId, lines.map((line) => line.settlementDocumentId)),
  ])
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  if (counterpartyId && !party) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
  const foreign = contracts.find((one) => isForeign(one.currency))
  if (foreign) throw new ErpRefusal("CONTRACT_CURRENCY", 409, { field: "lines", currency: foreign.currency })
  const ours = new Set(contracts.filter((one) => one.legalEntityId === legalEntityId && one.counterpartyId === counterpartyId).map((one) => one.id))
  const wrong = lines.findIndex((line) => !ours.has(line.contractId) || !documents.has(line.settlementDocumentId) || documents.get(line.settlementDocumentId)?.kind === "supplier_return")
  if (wrong >= 0) throw new ErpRefusal("SETTLEMENT_DOCUMENT_NOT_FOUND", 404, { line: wrong + 1 })
  const seen = new Set(lines.map((line) => `${line.part}|${line.contractId}|${line.settlementDocumentId}`))
  if (seen.size !== lines.length) throw new ErpRefusal("INVALID", 400, { field: "lines" })
  // «Счёт» of a debt written off is never put by the program: empty, the document waits for the accountant (rule R-06a).
  if (input.operation !== "writeoff" || !input.costAccount) return { costAccount: null, costItemId: null }
  return (await costPlaces(orgId, "writeoff", [{ costAccount: input.costAccount, costItemId: input.costItemId }]))[0]
}

export async function writeAdjustment(orgId: string, userId: string, input: AdjustmentInput & { updatedAt?: string }, id?: string): Promise<AdjustmentCard> {
  const before = await pressedBefore(orgId, input.key)
  if (before) return readAdjustment(orgId, before.documentId)
  const place = await checked(orgId, input)
  // The program writes no document whose tabs differ, not even as a draft.
  const unequal = adjustmentProblems(input.operation, { ...input, ...place }).find((one) => one.problem === "different")
  if (unequal) refuse(input.operation, { counterpartyId: "-", costAccount: "-", lines: input.lines })
  const now = await organizationNow(orgId)
  const date = input.date ?? now
  const year = Number(date.slice(0, 4))
  const fields = { date: asWallClock(date), operation: input.operation, counterpartyId: input.counterpartyId, comment: input.comment, ...place }
  const data = (documentId: string) => input.lines.map((line, index) => {
    const at = line.part === "taken" ? ADJUSTMENT_FORMS[input.operation].taken : ADJUSTMENT_FORMS[input.operation].closed
    if (!at) throw new ErpRefusal("INVALID", 400, { field: "lines" })
    return { organizationId: orgId, documentId, lineNo: index + 1, part: line.part, side: at.side, debtKind: at.debtKind, contractId: line.contractId, settlementDocumentId: line.settlementDocumentId, amount: line.amount }
  })
  const stood = id ? await readAdjustment(orgId, id) : null
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId: string
      let state: DocumentState = "draft"
      if (!id) {
        const row: { id: string } = await tx.erpDocument.create({
          data: { organizationId: orgId, kind: ADJUSTMENT_KIND, legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, ADJUSTMENT_KIND, year), numberYear: year, priceMode: "in_sum", authorId: userId, ...fields }, select: { id: true },
        })
        documentId = row.id
      } else {
        const locked = await lockAdjustment(tx, orgId, id)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
        state = locked.state
        const renumber = locked.legalEntityId === input.legalEntityId ? {} : { legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, ADJUSTMENT_KIND, year), numberYear: year }
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, ...fields, updatedAt: new Date() } })
        await tx.erpAdjustmentLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        documentId = id
      }
      if (input.lines.length) await tx.erpAdjustmentLine.createMany({ data: data(documentId) })
      if (input.post || state === "posted") await keepReceipt(tx, orgId, input.key, documentId, "post", await postLocked(tx, orgId, userId, documentId, now))
      return documentId
    })
  } catch (error) {
    if (isPrisma(error, "P2002") && input.key) {
      const first = await pressedBefore(orgId, input.key)
      if (first) return readAdjustment(orgId, first.documentId)
    }
    throw error
  }
  const card = await readAdjustment(orgId, written)
  const facts = (one: AdjustmentCard) => ({ date: one.date, operation: one.operation, state: one.state, amount: one.amount, counterpartyId: one.counterpartyId, lines: one.lines.length })
  await logAudit(orgId, id ? "update" : "create", "erp_document_debt_adjustment", written, card.number, { ...(stood ? { oldValue: facts(stood) } : {}), newValue: facts(card), userId })
  return card
}

export async function pressAdjustment(orgId: string, userId: string, id: string, action: "post" | "unpost" | "mark" | "unmark", key?: string): Promise<AdjustmentCard> {
  const before = await pressedBefore(orgId, key)
  if (before) return readAdjustment(orgId, before.documentId)
  const now = await organizationNow(orgId)
  let from = ""
  try {
    await inTransaction(async (tx: Tx) => {
      const locked = await lockAdjustment(tx, orgId, id)
      from = locked.state
      const state = (to: DocumentState) => tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, updatedAt: new Date() } })
      let postingNo = locked.postingNo
      if (action === "post") postingNo = await postLocked(tx, orgId, userId, id, now)
      else if (action === "unpost" && locked.state === "posted") postingNo = await unpostLocked(tx, orgId, userId, id, locked, "draft", now)
      else if (action === "mark" && locked.state === "posted") postingNo = await unpostLocked(tx, orgId, userId, id, locked, "marked", now)
      else if (action === "mark" && locked.state === "draft") await state("marked")
      else if (action === "unmark" && locked.state === "marked") await state("draft")
      await keepReceipt(tx, orgId, key, id, action === "unmark" ? "mark" : action, postingNo)
    })
  } catch (error) {
    if (!(isPrisma(error, "P2002") && key)) throw error
  }
  const card = await readAdjustment(orgId, id)
  if (from && from !== card.state) await logAudit(orgId, "update", "erp_document_debt_adjustment", id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}
