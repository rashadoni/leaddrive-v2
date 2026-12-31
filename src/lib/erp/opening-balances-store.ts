/**
 * «Помощник ввода остатков» in the database (ERP card 042; rules A-77–A-81, A-83–A-86, CH-08): the day of an organization, one document for each
 * section, the card of settlement the program makes for each row, and what all of it says to the books — every balance against the
 * helper account 000, on the last second of the day.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { CASH_DESK, accountFor } from "@/lib/erp/account-rules"
import { ensureAccountRules, readRulesInForce } from "@/lib/erp/account-rules-store"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { moveOwnedThings } from "@/lib/erp/assets-store"
import { readBankAccounts } from "@/lib/erp/bank-accounts-store"
import { readChart } from "@/lib/erp/chart-store"
import { contractFor, createContract, readContracts } from "@/lib/erp/contracts-store"
import { readCostFrom } from "@/lib/erp/cost-store"
import { accountInCurrency, inManats } from "@/lib/erp/currency"
import { rateOn } from "@/lib/erp/currency-rates-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { countWaitingPayments, namedPayments, tiePayments } from "@/lib/erp/crm-invoice-store"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, nextNumbers, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { moveOpeningStock } from "@/lib/erp/documents-store"
import { OPENING_BALANCE_KIND, SETTLEMENT_KIND, type DocumentState } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { factOf, NO_MONEY, type FactKind, type MoneyLines, type VatLine } from "@/lib/erp/money-books"
import type { ItemKind } from "@/lib/erp/nomenclature"
import {
  assistantTable, assistantTotals, BUDGET_ACCOUNT, HELPER_ACCOUNT, isDebtSection, isOpeningSection, OPENING_SECTIONS, openingCommands, openingMoment, openingProblems, sectionTotal, sideOfSection, VAT_OF_DEBTS, vatOfBalance, vatRowsAfter, WITH_SETTLEMENT,
  type AssistantRow, type BudgetKind, type DebtKind, type OpeningCommand, type OpeningInput, type OpeningLine, type OpeningSection,
} from "@/lib/erp/opening-balances"
import { debtRows } from "@/lib/erp/opening-debts"
import { organizationNow } from "@/lib/erp/organization-clock"
import type { VatKind } from "@/lib/erp/payments"
import { bringBookTo } from "@/lib/erp/posting-store"
import { writeoffPlaces } from "@/lib/erp/vat-writeoff"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const dayOf = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null
const asDay = (value: string | null) => (value ? new Date(`${value}T00:00:00.000Z`) : null)

// Reading

interface Entity { id: string; name: string; openingOn: Date | null }
async function entityOf(orgId: string, legalEntityId: string): Promise<Entity> {
  const row: Entity | null = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { id: true, name: true, openingOn: true } })
  if (!row) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  return row
}
interface Head { id: string; number: string; date: Date; state: DocumentState; operation: string; postingNo: number; comment: string; authorId: string; updatedAt: Date; numberYear: number }
const headOf = (db: Tx, orgId: string, legalEntityId: string, section: OpeningSection): Promise<Head | null> =>
  db.erpDocument.findFirst({ where: { organizationId: orgId, kind: OPENING_BALANCE_KIND, legalEntityId, operation: section, state: { not: "marked" } } })

interface LineRow {
  settlementDocumentId: string | null; debtKind: string | null; counterpartyId: string | null; contractId: string | null; paperNumber: string; paperDate: Date | null; vatKind: string | null; includesVat: boolean; wholeVat: boolean
  itemKind: string | null; vatAccount: string | null; vatRate: string | null; amount: unknown; vat: unknown; place: string | null; bankAccountId: string | null; budgetKind: string | null; takesPaymentId: string | null; currency: string; currencyAmount: unknown
}
const linesOf = async (db: Tx, orgId: string, documentId: string): Promise<OpeningLine[]> =>
  ((await db.erpOpeningLine.findMany({ where: { organizationId: orgId, documentId }, orderBy: { lineNo: "asc" } })) as LineRow[]).map((row) => ({
    settlementDocumentId: row.settlementDocumentId, debtKind: row.debtKind as DebtKind | null, counterpartyId: row.counterpartyId, contractId: row.contractId, paperNumber: row.paperNumber, paperDate: dayOf(row.paperDate),
    vatKind: row.vatKind as VatKind | null, includesVat: row.includesVat, wholeVat: row.wholeVat, itemKind: row.itemKind as ItemKind | null, vatAccount: row.vatAccount, vatRate: row.vatRate, amount: money(row.amount), vat: money(row.vat),
    place: row.place as OpeningLine["place"], bankAccountId: row.bankAccountId, budgetKind: row.budgetKind as BudgetKind | null, takesPaymentId: row.takesPaymentId, currency: row.currency, currencyAmount: money(row.currencyAmount),
  }))

/** A row with the names the screen says, the number of its card, and whether anything of the books stands on that card already. */
export type ShownLine = OpeningLine & { counterpartyName: string; contractName: string; cardNumber: string; used: boolean }
export interface OpeningCard {
  id: string | null; section: OpeningSection; number: string; date: string; state: DocumentState | null; legalEntityId: string; legalEntityName: string; openingOn: string; comment: string; authorName: string
  lines: ShownLine[]; total: string; commands: OpeningCommand[]; updatedAt: string
}
/** What a row may name: our accounts of the organization, the accounts of the VAT of purchases, and the accounts the rules put to each side. */
export interface OpeningChoice {
  bankAccounts: { id: string; name: string; number: string; kind: string; /** "" — manats. */ currency: string }[]
  vatAccounts: { code: string; name: string }[]
  accounts: Record<"supplier" | "advanceOut" | "customer" | "advanceIn" | "cash", string>; bankAccountCodes: Record<string, string>; inputVat: Record<ItemKind, string>
}

/** The cards something of the books stands on already: a payment, an invoice that took the advance, a month that took the VAT. */
async function usedCards(db: Tx, orgId: string, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const asked = Prisma.join([...ids])
  const own = Prisma.sql`(SELECT "id" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${OPENING_BALANCE_KIND})`
  const rows = (await db.$queryRaw`
    SELECT s."settlementDocumentId" AS "id" FROM "erp_settlements" s WHERE s."organizationId" = ${orgId} AND s."settlementDocumentId" IN (${asked}) AND s."documentId" NOT IN ${own} GROUP BY 1, s."documentId" HAVING SUM(s."amount") <> 0
    UNION SELECT v."settlementDocumentId" FROM "erp_vat_events" v WHERE v."organizationId" = ${orgId} AND v."settlementDocumentId" IN (${asked}) AND v."documentId" NOT IN ${own} GROUP BY 1, v."documentId" HAVING SUM(v."amount") <> 0 OR SUM(v."vat") <> 0
    UNION SELECT l."settlementDocumentId" FROM "erp_payment_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId" AND d."state" <> 'marked' WHERE l."organizationId" = ${orgId} AND l."settlementDocumentId" IN (${asked})
    UNION SELECT l."settlementDocumentId" FROM "erp_vat_offset_lines" l JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId" AND d."state" <> 'marked' WHERE l."organizationId" = ${orgId} AND l."settlementDocumentId" IN (${asked})`) as { id: string }[]
  return new Set(rows.map((row) => row.id))
}

async function shownLines(orgId: string, lines: readonly OpeningLine[]): Promise<ShownLine[]> {
  const ids = (of: "counterpartyId" | "contractId" | "settlementDocumentId") => [...new Set(lines.flatMap((line) => line[of] ?? []))]
  const cards = ids("settlementDocumentId")
  const [parties, contracts, papers, used] = await Promise.all([
    (lines.length ? prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids("counterpartyId") } }, select: { id: true, name: true } }) : []) as Promise<{ id: string; name: string }[]>,
    ids("contractId").length ? readContracts(orgId, { ids: ids("contractId") }) : [],
    (cards.length ? prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: cards } }, select: { id: true, number: true } }) : []) as Promise<{ id: string; number: string }[]>,
    usedCards(prisma, orgId, cards),
  ])
  const party = new Map(parties.map((one) => [one.id, one.name])), contract = new Map(contracts.map((one) => [one.id, one.name])), paper = new Map(papers.map((one) => [one.id, one.number]))
  return lines.map((line) => ({
    ...line, counterpartyName: party.get(line.counterpartyId ?? "") ?? "", contractName: contract.get(line.contractId ?? "") ?? "", cardNumber: paper.get(line.settlementDocumentId ?? "") ?? "", used: used.has(line.settlementDocumentId ?? ""),
  }))
}

/** The document of a section as it stands, or the empty one: a section has one document until it is marked for deletion. */
export async function readOpening(orgId: string, legalEntityId: string, section: OpeningSection): Promise<OpeningCard> {
  const entity = await entityOf(orgId, legalEntityId)
  const openingOn = dayOf(entity.openingOn)
  if (!openingOn) throw new ErpRefusal("OPENING_DAY_REQUIRED", 409)
  const head = await headOf(prisma, orgId, legalEntityId, section)
  const [own, author, waits] = await Promise.all([
    head ? linesOf(prisma, orgId, head.id) : [],
    (head?.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: head.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
    // The simple look says of each debt whether its VAT has a row of its own.
    isDebtSection(section) ? headOf(prisma, orgId, legalEntityId, VAT_OF_DEBTS[section]).then((vat) => (vat ? linesOf(prisma, orgId, vat.id) : [])) : [],
  ])
  const withVat = new Set(waits.map((line) => line.settlementDocumentId))
  const lines = await shownLines(orgId, own.map((line) => (isDebtSection(section) ? { ...line, vatWaits: withVat.has(line.settlementDocumentId) } : line)))
  return {
    id: head?.id ?? null, section, number: head?.number ?? "", date: openingMoment(openingOn), state: head?.state ?? null, legalEntityId, legalEntityName: entity.name, openingOn, comment: head?.comment ?? "", authorName: author?.name ?? "",
    lines, total: sectionTotal(section, lines), commands: openingCommands(head?.state ?? null), updatedAt: head?.updatedAt.toISOString() ?? "",
  }
}

export async function readOpeningChoice(orgId: string, legalEntityId: string, day: string): Promise<OpeningChoice> {
  const [rules, chart, bankAccounts] = [await readRulesInForce(orgId), await readChart(orgId), await readBankAccounts(orgId, legalEntityId)]
  const code = (role: Parameters<typeof accountFor>[1]["role"], groupKey = "") => accountFor(rules, { role, legalEntityId, groupKey, day }).code ?? ""
  return {
    bankAccounts: bankAccounts.map((one) => ({ id: one.id, name: one.bankName, number: one.accountNumber, kind: one.kind, currency: one.currency === BOOKS_CURRENCY ? "" : one.currency })), vatAccounts: writeoffPlaces(chart).vat.map(({ code: at, name }) => ({ code: at, name })),
    accounts: { supplier: code("supplier"), advanceOut: code("advanceOut"), customer: code("customer"), advanceIn: code("advanceIn"), cash: code("money", CASH_DESK) },
    bankAccountCodes: Object.fromEntries(bankAccounts.map((one) => [one.id, accountInCurrency(code("money", one.id), one.currency)])), inputVat: { goods: code("inputVat", "goods"), materials: code("inputVat", "materials"), services: code("inputVat", "services") },
  }
}

/** Where a document of the balances, or the card of one of its rows, is opened. */
export async function placeOfOpening(orgId: string, documentId: string): Promise<{ legalEntityId: string; section: OpeningSection; card: string | null } | null> {
  const row: { kind: string; legalEntityId: string; operation: string | null; basedOnId: string | null } | null = await prisma.erpDocument.findFirst({
    where: { organizationId: orgId, id: documentId, kind: { in: [OPENING_BALANCE_KIND, SETTLEMENT_KIND] } }, select: { kind: true, legalEntityId: true, operation: true, basedOnId: true },
  })
  if (!row) return null
  if (row.kind === OPENING_BALANCE_KIND) return isOpeningSection(row.operation ?? "") ? { legalEntityId: row.legalEntityId, section: row.operation as OpeningSection, card: null } : null
  const owner = row.basedOnId ? await placeOfOpening(orgId, row.basedOnId) : null
  return owner && { ...owner, card: documentId }
}

// The first look

export interface SectionGlance { section: OpeningSection; id: string; state: DocumentState; lines: number; debts: number; advances: number; total: string; /** Of debts: without the advances, and the advances alone. */ debtTotal: string; advanceTotal: string }
export interface GoodsGlance { documents: { id: string; number: string; state: DocumentState }[]; items: number; warehouses: number; total: string; posted: string; /** Posted, and their cost stands in no entry: the month the cost is kept from is not chosen, or is another one. */ uncosted: boolean }
export interface OpeningHome {
  legalEntityId: string; legalEntityName: string; openingOn: string | null; today: string; costFrom: string | null
  /** The day the goods entered before stand on, when no day is chosen yet. */ goodsOn: string | null
  sections: SectionGlance[]; goods: GoodsGlance; table: AssistantRow[]; /** What stands on each account itself, not folded: 217.АВ has an account under it and is written to all the same. */ entered: { account: string; debit: string; credit: string }[]; totals: { debit: string; credit: string; difference: string }
  /** Payments the CRM took before the day and no document has yet (rule CH-08). */ paymentsWait: number
}
interface Entered { documentId: string; account: string; debit: string; credit: string }
/** What the posted documents of the balances put on each account, the goods with them. */
async function enteredOf(orgId: string, documents: readonly { id: string; date: Date }[]): Promise<Entered[]> {
  if (!documents.length) return []
  const days = documents.map((one) => dayOf(one.date)!).sort()
  const rows = (await prisma.$queryRaw`
    SELECT r."documentId", r."debit", r."credit", SUM(r."amount")::text AS "amount" FROM acc_reflection(${orgId}, ${days[0]}::date, ${days[days.length - 1]}::date) r
     WHERE r."documentId" IN (${Prisma.join(documents.map((one) => one.id))}) AND r."debit" IS NOT NULL AND r."credit" IS NOT NULL GROUP BY 1, 2, 3`) as { documentId: string; debit: string; credit: string; amount: string }[]
  return rows.map((row) => (row.debit === HELPER_ACCOUNT ? { documentId: row.documentId, account: row.credit, debit: "0.00", credit: money(row.amount) } : { documentId: row.documentId, account: row.debit, debit: money(row.amount), credit: "0.00" }))
}

export async function readOpeningHome(orgId: string, legalEntityId: string): Promise<OpeningHome> {
  await ensureAccountRules(orgId)
  const [entity, now, chart, costFrom, heads, goods] = await Promise.all([
    entityOf(orgId, legalEntityId), organizationNow(orgId), readChart(orgId), readCostFrom(prisma, orgId),
    prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: OPENING_BALANCE_KIND, legalEntityId, state: { not: "marked" } } }) as Promise<Head[]>,
    prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: "opening", legalEntityId, state: { not: "marked" } }, select: { id: true, number: true, state: true, date: true }, orderBy: [{ date: "asc" }, { number: "asc" }] }) as Promise<{ id: string; number: string; state: DocumentState; date: Date }[]>,
  ])
  const openingOn = dayOf(entity.openingOn)
  const [lines, stock, entered, paymentsWait] = await Promise.all([
    (heads.length ? prisma.erpOpeningLine.findMany({ where: { organizationId: orgId, documentId: { in: heads.map((one) => one.id) } }, select: { documentId: true, debtKind: true, amount: true, vat: true } }) : []) as Promise<{ documentId: string; debtKind: string | null; amount: unknown; vat: unknown }[]>,
    (goods.length ? prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: goods.map((one) => one.id) } }, select: { documentId: true, itemId: true, warehouseId: true, total: true } }) : []) as Promise<{ documentId: string; itemId: string; warehouseId: string | null; total: unknown }[]>,
    enteredOf(orgId, [...heads, ...goods].filter((one) => one.state === "posted")),
    openingOn ? countWaitingPayments(orgId, openingOn) : 0,
  ])
  const sections = heads.filter((one) => isOpeningSection(one.operation)).map((one): SectionGlance => {
    const section = one.operation as OpeningSection
    const own = lines.filter((line) => line.documentId === one.id).map((line) => ({ debtKind: line.debtKind, amount: money(line.amount), vat: money(line.vat) }))
    const of = (kind: DebtKind) => own.filter((line) => line.debtKind === kind)
    return { section, id: one.id, state: one.state, lines: own.length, debts: of("debt").length, advances: of("advance").length, total: sectionTotal(section, own), debtTotal: sectionTotal(section, of("debt")), advanceTotal: sectionTotal(section, of("advance")) }
  }).sort((a, b) => OPENING_SECTIONS.indexOf(a.section) - OPENING_SECTIONS.indexOf(b.section))
  const posted = new Set(goods.filter((one) => one.state === "posted").map((one) => one.id))
  const sum = (rows: readonly { total: unknown }[]) => fromUnits(rows.reduce((all, row) => all + units(money(row.total)), 0n), SCALE.money)
  const worth = sum(stock.filter((row) => posted.has(row.documentId)))
  return {
    legalEntityId, legalEntityName: entity.name, openingOn, today: now.slice(0, 10), costFrom, goodsOn: goods.length ? dayOf(goods[0].date) : null, sections,
    goods: {
      documents: goods.map(({ id, number, state }) => ({ id, number, state })), items: new Set(stock.map((row) => row.itemId)).size, warehouses: new Set(stock.flatMap((row) => row.warehouseId ?? [])).size, total: sum(stock), posted: worth,
      uncosted: units(worth) > 0n && !entered.some((one) => posted.has(one.documentId)),
    },
    table: assistantTable(chart, entered), entered: entered.map(({ account, debit, credit }) => ({ account, debit, credit })), totals: assistantTotals(entered), paymentsWait,
  }
}

/** The rows of a filled table for the screen (rule A-82): the companies of the CRM by their VÖEN or their name; nothing is written. */
export async function readDebtFile(orgId: string, rows: readonly { row: number; values: Record<string, string> }[], side: "suppliers" | "customers") {
  const parties: { id: string; name: string; voen: string | null }[] = await prisma.company.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, voen: true } })
  return debtRows(rows, parties.map((one) => ({ ...one, voen: one.voen ?? "" })), side)
}

// Payments of the CRM taken before the books begin

export { waitingPayments as readWaitingPayments, type WaitingPayment } from "@/lib/erp/crm-invoice-store"
/** A row that takes a payment of the CRM names one of that buyer, of that sum, taken by the evening of the day and by no other document. */
async function checkTaken(orgId: string, lines: readonly OpeningLine[], openingOn: string): Promise<Map<string, string>> {
  const asked = lines.flatMap((line) => line.takesPaymentId ?? [])
  const found = new Map((await namedPayments(orgId, asked)).map((row) => [row.id, row]))
  lines.forEach((line, index) => {
    if (!line.takesPaymentId) return
    const row = found.get(line.takesPaymentId)
    const at = { line: index + 1 }
    if (!row || line.debtKind !== "advance") throw new ErpRefusal("CRM_PAYMENT_NOT_FOUND", 404, at)
    if (row.documentId && row.documentId !== line.settlementDocumentId || asked.filter((one) => one === line.takesPaymentId).length > 1) throw new ErpRefusal("CRM_PAYMENT_TAKEN", 409, at)
    if (row.counterpartyId !== line.counterpartyId) throw new ErpRefusal("INVOICE_OTHER_PARTY", 409, { ...at, field: "counterpartyId" })
    if (row.amount !== line.amount) throw new ErpRefusal("CRM_PAYMENT_DIFFERS", 409, { ...at, field: "amount", amount: row.amount })
    if (row.date > openingOn) throw new ErpRefusal("CRM_PAYMENT_LATER", 409, at)
  })
  return new Map([...found.values()].map((row) => [row.id, row.invoiceId]))
}

// What it says to the books

const inCurrency = ({ currency, currencyAmount }: Pick<OpeningLine, "currency" | "currencyAmount">) => (currency ? { currency, currencyAmount } : {})
/** The books of one section (rules A-79, A-81, A-83–A-86): each balance against 000; the VAT inside a debt stands with the settlements, the VAT to be taken in the register. */
export function openingMoney(section: OpeningSection, head: { legalEntityId: string; date: string }, lines: readonly OpeningLine[]): MoneyLines {
  const { legalEntityId, date } = head
  const fact = (kind: FactKind, amount: string, more: Partial<Parameters<typeof factOf>[0]> = {}) => factOf({ legalEntityId, date, itemId: "", kind, amount, ...more })
  const side = sideOfSection(section)
  if (isDebtSection(section)) {
    return {
      ...NO_MONEY,
      facts: lines.map((line) => fact(`opening.${side}${line.debtKind === "advance" ? "Advance" : ""}` as FactKind, line.amount, { contractId: line.contractId ?? "", settlementDocumentId: line.settlementDocumentId ?? "", ...inCurrency(line) })),
      settlements: lines.map((line) => ({ legalEntityId, side, counterpartyId: line.counterpartyId ?? "", contractId: line.contractId ?? "", settlementDocumentId: line.settlementDocumentId ?? "", debtKind: line.debtKind ?? "debt", date, amount: line.amount, ...inCurrency(line) })),
      vat: lines.map((line): VatLine => {
        const { net, vat } = vatOfBalance(line)
        const event = line.debtKind === "advance" ? (side === "customer" ? "paid" : "settled") : "charged"
        return { legalEntityId, side: side === "customer" ? "sale" : "purchase", counterpartyId: line.counterpartyId ?? "", settlementDocumentId: line.settlementDocumentId ?? "", event, date, amount: net, vat }
      }),
    }
  }
  const at = (line: OpeningLine) => ({ contractId: line.contractId ?? "", settlementDocumentId: line.settlementDocumentId ?? "", account: line.vatAccount ?? "", vatRate: line.vatRate ?? "" })
  switch (section) {
    case "vat": return {
      ...NO_MONEY, facts: lines.map((line) => fact("opening.inputVat", line.vat, at(line))),
      vat: lines.map((line): VatLine => ({ legalEntityId, side: "purchase", counterpartyId: line.counterpartyId ?? "", settlementDocumentId: line.settlementDocumentId ?? "", event: "claimed", date, amount: line.amount, vat: line.vat })),
    }
    case "advances_vat": return { ...NO_MONEY, facts: lines.filter((line) => units(line.vat) > 0n).map((line) => fact("opening.splitVat", line.vat, at(line))) }
    case "money": return {
      ...NO_MONEY, facts: lines.map((line) => fact("opening.money", line.amount, { placeId: line.bankAccountId ?? CASH_DESK, ...inCurrency(line) })),
      cash: lines.map((line) => ({ legalEntityId, bankAccountId: line.bankAccountId ?? "", date, direction: "in", amount: line.amount, ...inCurrency(line) })),
    }
    case "budget": return { ...NO_MONEY, facts: lines.map((line) => fact(line.place === "overpaid" ? "opening.budgetOver" : "opening.budget", line.amount, { account: BUDGET_ACCOUNT, costItemId: line.budgetKind ?? "tax" })) }
    // «НДС по продажам» has no entries (rule A-85): the rows are kept, the books do not hear of them.
    default: return NO_MONEY
  }
}

// Writing

interface Context { orgId: string; userId: string; legalEntityId: string; openingOn: string; now: string; invoiceOf: ReadonlyMap<string, string> }
/** Two people at one organization's balances queue: a row of debts and its row of the VAT are written together. */
export const holdOpening = async (tx: Tx, orgId: string, legalEntityId: string) => {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_opening:${orgId}:${legalEntityId}`}))`
}
const cardDate = (line: Pick<OpeningLine, "paperDate">, openingOn: string) => asWallClock(line.paperDate ? `${line.paperDate}T00:00:00` : openingMoment(openingOn))

/** The card of each row (rule A-80): made with the row, changed with it, and marked when the row goes. A card of another section is only named. */
async function writeCards(tx: Tx, at: Context, documentId: string, section: OpeningSection, lines: readonly OpeningLine[], state: DocumentState): Promise<OpeningLine[]> {
  const { orgId, legalEntityId, openingOn } = at
  if (!WITH_SETTLEMENT.includes(section)) return [...lines]
  const stood: { id: string; number: string; counterpartyId: string | null; basedOnId: string }[] = await tx.erpDocument.findMany({
    where: { organizationId: orgId, kind: SETTLEMENT_KIND, legalEntityId, state: { not: "marked" }, OR: [{ basedOnId: documentId }, { id: { in: lines.flatMap((line) => line.settlementDocumentId ?? []) } }] }, select: { id: true, number: true, counterpartyId: true, basedOnId: true },
  })
  const card = new Map(stood.map((one) => [one.id, one]))
  const kept = new Set(lines.flatMap((line) => line.settlementDocumentId ?? []))
  lines.forEach((line, index) => {
    if (!line.settlementDocumentId) return
    const there = card.get(line.settlementDocumentId)
    const twice = lines.findIndex((one) => one.settlementDocumentId === line.settlementDocumentId) !== index && section !== "vat"
    if (!there || twice || there.basedOnId !== documentId && there.counterpartyId !== line.counterpartyId) throw new ErpRefusal("SETTLEMENT_DOCUMENT_NOT_FOUND", 404, { line: index + 1 })
  })
  const gone = stood.filter((one) => one.basedOnId === documentId && !kept.has(one.id))
  const moved = lines.flatMap((line) => { const there = card.get(line.settlementDocumentId ?? ""); return there?.basedOnId === documentId && there.counterpartyId !== line.counterpartyId ? [there] : [] })
  const [held] = [...gone, ...moved].length ? await usedCards(tx, orgId, [...gone, ...moved].map((one) => one.id)) : []
  if (held) throw new ErpRefusal("OPENING_ROW_USED", 409, { number: card.get(held)?.number ?? "" })
  if (gone.length) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: { in: gone.map((one) => one.id) } }, data: { state: "marked", takesPaymentId: null, invoiceId: null, updatedAt: new Date() } })
  const fields = (line: OpeningLine) => ({
    date: cardDate(line, openingOn), counterpartyId: line.counterpartyId, contractId: line.contractId, paperNumber: line.paperNumber, paperDate: asDay(line.paperDate), state, takesPaymentId: line.takesPaymentId, invoiceId: line.takesPaymentId ? at.invoiceOf.get(line.takesPaymentId) ?? null : null,
    amount: isDebtSection(section) || section === "advances_vat" ? line.amount : fromUnits(units(line.amount) + units(line.vat), SCALE.money),
  })
  for (const line of lines) if (line.settlementDocumentId && card.get(line.settlementDocumentId)?.basedOnId === documentId) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: line.settlementDocumentId }, data: { ...fields(line), updatedAt: new Date() } })
  const fresh = lines.filter((line) => !line.settlementDocumentId)
  const year = Number(openingOn.slice(0, 4))
  const numbers = await nextNumbers(tx, orgId, legalEntityId, SETTLEMENT_KIND, year, fresh.length)
  const made: { id: string; number: string }[] = fresh.length ? await tx.erpDocument.createManyAndReturn({
    data: fresh.map((line, index) => ({ organizationId: orgId, kind: SETTLEMENT_KIND, legalEntityId, number: numbers[index], numberYear: year, priceMode: "in_sum", authorId: at.userId, basedOnId: documentId, ...fields(line) })), select: { id: true, number: true },
  }) : []
  const idOf = new Map(made.map((one) => [one.number, one.id]))
  let next = 0
  return lines.map((line) => (line.settlementDocumentId ? line : { ...line, settlementDocumentId: idOf.get(numbers[next++]) ?? null }))
}

/** Writes the document of a section and posts it when asked, or when it is posted already. */
async function writeSection(tx: Tx, at: Context, section: OpeningSection, lines: readonly OpeningLine[], asked: { post: boolean; comment?: string }): Promise<{ id: string; lines: OpeningLine[]; postingNo: number; state: DocumentState }> {
  const { orgId, legalEntityId, openingOn, userId } = at
  const date = openingMoment(openingOn), year = Number(openingOn.slice(0, 4))
  const head = await headOf(tx, orgId, legalEntityId, section)
  const state: DocumentState = asked.post || head?.state === "posted" ? "posted" : "draft"
  const fields = { date: asWallClock(date), amount: sectionTotal(section, lines), ...(asked.comment === undefined ? {} : { comment: asked.comment }) }
  let id = head?.id
  if (id) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...fields, updatedAt: new Date() } })
  else {
    const row: { id: string } = await tx.erpDocument.create({
      data: { organizationId: orgId, kind: OPENING_BALANCE_KIND, operation: section, legalEntityId, number: await nextNumber(tx, orgId, legalEntityId, OPENING_BALANCE_KIND, year), numberYear: year, priceMode: "in_sum", authorId: userId, ...fields }, select: { id: true },
    })
    id = row.id
  }
  if (state === "posted") {
    const [problem] = openingProblems(section, lines, openingOn)
    if (problem) throw new ErpRefusal("OPENING_ROW", 400, { ...problem, section })
  }
  const written = await writeCards(tx, at, id, section, lines, state)
  await tx.erpOpeningLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
  if (written.length) await tx.erpOpeningLine.createMany({ data: written.map(({ vatWaits: _said, paperDate, ...line }, index) => ({ organizationId: orgId, documentId: id, lineNo: index + 1, ...line, paperDate: asDay(paperDate) })) })
  if (state !== "posted") return { id, lines: written, postingNo: head?.postingNo ?? 0, state }
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head?.postingNo ?? 0, date, kind: "opening" }, [], at.now, openingMoney(section, { legalEntityId, date }, written))
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  await tieTaken(tx, orgId, id, written)
  return { id, lines: written, postingNo, state }
}
/** The payment of the CRM a posted row takes has its document of the books, and is let go with it (rule CH-08). */
async function tieTaken(tx: Tx, orgId: string, documentId: string, lines: readonly OpeningLine[]) {
  const cards: { id: string }[] = await tx.erpDocument.findMany({ where: { organizationId: orgId, kind: SETTLEMENT_KIND, basedOnId: documentId }, select: { id: true } })
  await tiePayments(tx, orgId, cards.map((one) => one.id), lines.flatMap((line) => (line.takesPaymentId && line.settlementDocumentId ? [{ paymentId: line.takesPaymentId, documentId: line.settlementDocumentId }] : [])))
}

/** «Без договора» is in manats alone: a debt in currency gets a contract in it, named by the currency until a person writes its number (rule D-13.11). */
const contractInCurrency = (currency: string) => `Müqavilə, ${currency}`
/** «Без договора» stands by itself where the counterparty has no contract, as in the program (28f); of two a person chooses. */
async function contractsOf(orgId: string, userId: string, legalEntityId: string, section: OpeningSection, lines: readonly OpeningLine[]): Promise<OpeningLine[]> {
  if (!WITH_SETTLEMENT.includes(section)) return [...lines]
  const kind = sideOfSection(section)
  const known = new Map<string, string | null>()
  const made: OpeningLine[] = []
  for (const line of lines) {
    if (!line.counterpartyId) { made.push({ ...line, contractId: null }); continue }
    const currency = line.currency || BOOKS_CURRENCY
    const key = `${line.counterpartyId}|${line.contractId ?? ""}|${currency}`
    if (!known.has(key)) {
      const place = { kind, legalEntityId, counterpartyId: line.counterpartyId }
      let found = await contractFor(orgId, place, line.contractId, null, currency)
      if (!found && !(await readContracts(orgId, place)).some((one) => one.currency === currency)) found = (await createContract(orgId, userId, { ...place, ...(line.currency ? { without: false, currency, name: contractInCurrency(currency) } : { without: true, name: "" }), number: "", date: null, validTo: null, closed: false, signed: false, dueSet: false, dueDays: 0 })).id
      known.set(key, found)
    }
    made.push({ ...line, contractId: known.get(key) ?? null })
  }
  return made
}

const spoken = (one: OpeningCard) => ({ state: one.state, total: one.total, lines: one.lines.length })

export async function writeOpening(orgId: string, userId: string, section: OpeningSection, input: OpeningInput): Promise<OpeningCard> {
  const { legalEntityId } = input
  if (await pressedBefore(orgId, input.key)) return readOpening(orgId, legalEntityId, section)
  await ensureAccountRules(orgId)
  const stood = await readOpening(orgId, legalEntityId, section)
  const { openingOn } = stood
  const parties = [...new Set(input.lines.flatMap((line) => line.counterpartyId ?? []))]
  const [there, choice, now]: [{ id: string }[], OpeningChoice, string] = await Promise.all([
    parties.length ? prisma.company.findMany({ where: { organizationId: orgId, id: { in: parties } }, select: { id: true } }) : [], readOpeningChoice(orgId, legalEntityId, openingOn), organizationNow(orgId),
  ])
  const ours = new Set(there.map((one) => one.id)), banks = new Set(choice.bankAccounts.map((one) => one.id)), vatAccounts = new Set([...choice.vatAccounts.map((one) => one.code)])
  input.lines.forEach((line, index) => {
    const at = { line: index + 1 }
    if (line.counterpartyId && !ours.has(line.counterpartyId)) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { ...at, field: "counterpartyId" })
    if (line.bankAccountId && !banks.has(line.bankAccountId)) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404, { ...at, field: "bankAccountId" })
    if (section === "vat" && line.vatAccount && !vatAccounts.has(line.vatAccount)) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { ...at, account: line.vatAccount })
  })
  const invoiceOf = await checkTaken(orgId, section === "customers" ? input.lines : [], openingOn)
  const foreign = input.lines.findIndex((line) => line.currency)
  if (foreign >= 0 && section !== "suppliers" && section !== "money") throw new ErpRefusal("OPENING_MANATS_ONLY", 409, { line: foreign + 1 })
  // An account has one currency: whatever a row says, its money is in it.
  const currencyOf = new Map(choice.bankAccounts.map((one) => [one.id, one.currency]))
  const asked = section === "money" ? input.lines.map((line) => ({ ...line, currency: line.place === "bank" ? currencyOf.get(line.bankAccountId ?? "") ?? "" : "" })) : input.lines
  const lines = tidy(section, await contractsOf(orgId, userId, legalEntityId, section, asked))
  const context: Context = { orgId, userId, legalEntityId, openingOn, now, invoiceOf }
  let id = ""
  try {
    await inTransaction(async (tx: Tx) => {
      await holdOpening(tx, orgId, legalEntityId)
      const head = await headOf(tx, orgId, legalEntityId, section)
      if ((head?.updatedAt.toISOString() ?? "") !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
      const before = head ? await linesOf(tx, orgId, head.id) : []
      const vatSection = isDebtSection(section) ? VAT_OF_DEBTS[section] : null
      // The VAT goes out of its own document first: a card nobody names any more may then be marked.
      const said = await writeSection(tx, context, section, lines, { post: input.post === true, comment: input.comment })
      id = said.id
      if (vatSection && isDebtSection(section)) {
        const vatHead = await headOf(tx, orgId, legalEntityId, vatSection)
        const own = vatHead ? await linesOf(tx, orgId, vatHead.id) : []
        const debts = said.lines.flatMap((line) => (line.settlementDocumentId ? [{ ...line, settlementDocumentId: line.settlementDocumentId, vatWaits: waits(section, line) }] : []))
        const next = vatRowsAfter(section, own, debts, before, (kind) => choice.inputVat[kind])
        if (vatHead || next.length) await writeSection(tx, context, vatSection, next, { post: said.state === "posted" })
      }
      await keepReceipt(tx, orgId, input.key, said.id, "post", said.postingNo)
    })
  } catch (error) {
    if (!isPrisma(error, "P2002")) throw error
    if (!(await pressedBefore(orgId, input.key))) throw new ErpRefusal("DOCUMENT_STALE", 409)
  }
  const card = await readOpening(orgId, legalEntityId, section)
  await logAudit(orgId, stood.id ? "update" : "create", "erp_document_opening_balance", id || card.id || "", card.number, { ...(stood.id ? { oldValue: spoken(stood) } : {}), newValue: spoken(card), userId })
  return card
}
/** The VAT of a supplier's advance is not «to be taken» until his invoice comes, and a buyer's debt has none in the budget: of those two the simple look says nothing, and a row the accountant wrote stays. */
const waits = (section: OpeningSection, line: OpeningLine) => (line.debtKind === (section === "suppliers" ? "debt" : "advance") ? line.vatWaits : undefined)
/** Only what the section keeps: a column of another one does not stay in a row. */
function tidy(section: OpeningSection, lines: readonly OpeningLine[]): OpeningLine[] {
  const bare = { debtKind: null, vatKind: null, includesVat: false, wholeVat: false, itemKind: null, vatAccount: null, vatRate: null, vat: "0.00", place: null, bankAccountId: null, budgetKind: null, takesPaymentId: null, currency: "", currencyAmount: "0.00" } as const
  const nobody = { settlementDocumentId: null, counterpartyId: null, contractId: null, paperNumber: "", paperDate: null } as const
  return lines.map((line) => {
    const paper = { settlementDocumentId: line.settlementDocumentId, counterpartyId: line.counterpartyId, contractId: line.contractId, paperNumber: line.paperNumber, paperDate: line.paperDate, amount: line.amount }
    const own = line.currency ? { currency: line.currency, currencyAmount: line.currencyAmount } : {}
    switch (section) {
      case "suppliers": case "customers": return { ...bare, ...paper, debtKind: line.debtKind ?? "debt", vatKind: line.vatKind, includesVat: line.includesVat, wholeVat: line.wholeVat, takesPaymentId: section === "customers" ? line.takesPaymentId : null, ...(line.vatWaits === undefined ? {} : { vatWaits: line.vatWaits }),
        // From abroad there is no VAT on the invoice: it is paid at the customs.
        ...(line.currency ? { ...own, vatKind: "exempt" as const, includesVat: false, wholeVat: false, vatWaits: false } : {}) }
      case "vat": case "sales_vat": return { ...bare, ...paper, itemKind: line.itemKind, vatAccount: section === "vat" ? line.vatAccount : null, vatRate: line.vatRate ?? "18", vat: line.vat }
      case "advances_vat": return { ...bare, ...paper, vatAccount: line.vatAccount, vatRate: "18", vat: vatOfBalance({ amount: line.amount, includesVat: true, wholeVat: false }).vat }
      case "money": return { ...bare, ...nobody, amount: line.amount, place: line.place, bankAccountId: line.place === "bank" ? line.bankAccountId : null, ...own }
      case "budget": return { ...bare, ...nobody, amount: line.amount, place: line.place ?? "owed", budgetKind: line.budgetKind ?? "tax" }
    }
  })
}

/** «Провести», «Отменить проведение», «Пометить на удаление»; the cards of the rows go with their document. */
export async function pressOpening(orgId: string, userId: string, section: OpeningSection, input: { legalEntityId: string; action: "post" | "unpost" | "mark"; key?: string }): Promise<OpeningCard> {
  const { legalEntityId, action } = input
  if (await pressedBefore(orgId, input.key)) return readOpening(orgId, legalEntityId, section)
  await ensureAccountRules(orgId)
  const [stood, now] = await Promise.all([readOpening(orgId, legalEntityId, section), organizationNow(orgId)])
  try {
    await inTransaction(async (tx: Tx) => {
      await holdOpening(tx, orgId, legalEntityId)
      const head = await headOf(tx, orgId, legalEntityId, section)
      if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
      if (action === "post") {
        const said = await writeSection(tx, { orgId, userId, legalEntityId, openingOn: stood.openingOn, now, invoiceOf: await invoicesOfTaken(tx, orgId, head.id) }, section, await linesOf(tx, orgId, head.id), { post: true })
        return keepReceipt(tx, orgId, input.key, head.id, "post", said.postingNo)
      }
      if (action === "mark") {
        const own: { id: string; number: string }[] = await tx.erpDocument.findMany({ where: { organizationId: orgId, kind: SETTLEMENT_KIND, basedOnId: head.id, state: { not: "marked" } }, select: { id: true, number: true } })
        const [held] = await usedCards(tx, orgId, own.map((one) => one.id))
        const named: { settlementDocumentId: string } | null = held ? null : await tx.erpOpeningLine.findFirst({ where: { organizationId: orgId, documentId: { not: head.id }, settlementDocumentId: { in: own.map((one) => one.id) } }, select: { settlementDocumentId: true } })
        const at = held ?? named?.settlementDocumentId
        if (at) throw new ErpRefusal("OPENING_ROW_USED", 409, { number: own.find((one) => one.id === at)?.number ?? "" })
      }
      const postingNo = head.state === "posted" ? await bringBookTo(tx, orgId, userId, { id: head.id, postingNo: head.postingNo, date: wallClock(head.date), kind: "opening" }, [], now) : head.postingNo
      const state: DocumentState = action === "mark" ? "marked" : "draft"
      await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: head.id }, data: { state, postingNo, updatedAt: new Date() } })
      await tx.erpDocument.updateMany({ where: { organizationId: orgId, kind: SETTLEMENT_KIND, basedOnId: head.id, state: { not: "marked" } }, data: { state, ...(action === "mark" ? { takesPaymentId: null, invoiceId: null } : {}), updatedAt: new Date() } })
      await tieTaken(tx, orgId, head.id, [])
      await keepReceipt(tx, orgId, input.key, head.id, action, postingNo)
    })
  } catch (error) {
    if (!isPrisma(error, "P2002") || !(await pressedBefore(orgId, input.key))) throw error
  }
  const card = await readOpening(orgId, legalEntityId, section)
  await logAudit(orgId, "update", "erp_document_opening_balance", stood.id ?? "", stood.number, { oldValue: { state: stood.state }, newValue: { state: action === "mark" ? "marked" : card.state }, userId })
  return card
}
async function invoicesOfTaken(tx: Tx, orgId: string, documentId: string): Promise<Map<string, string>> {
  const cards: { takesPaymentId: string; invoiceId: string }[] = await tx.erpDocument.findMany({ where: { organizationId: orgId, kind: SETTLEMENT_KIND, basedOnId: documentId, takesPaymentId: { not: null }, invoiceId: { not: null } }, select: { takesPaymentId: true, invoiceId: true } })
  return new Map(cards.map((one) => [one.takesPaymentId, one.invoiceId]))
}

/** Manats that stood by the rate of the day before stand by the rate of the new one; those a person wrote stay (rule D-13.13). Asked before the transaction: a rate may have to be fetched. */
async function ratesOfDays(orgId: string, legalEntityId: string, before: string | null, after: string): Promise<(line: OpeningLine) => OpeningLine> {
  const same = (line: OpeningLine) => line
  if (!before || before === after) return same
  const heads: { id: string }[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: OPENING_BALANCE_KIND, legalEntityId, state: { not: "marked" } }, select: { id: true } })
  const used: { currency: string }[] = heads.length ? await prisma.erpOpeningLine.findMany({ where: { organizationId: orgId, documentId: { in: heads.map((one) => one.id) }, currency: { not: "" } }, distinct: ["currency"], select: { currency: true } }) : []
  const rates = new Map<string, { was: string; now: string }>()
  for (const { currency } of used) {
    const [was, now] = [await rateOn(orgId, currency, before), await rateOn(orgId, currency, after)]
    if (was && now) rates.set(currency, { was: was.rate, now: now.rate })
  }
  return (line) => { const rate = rates.get(line.currency); return rate && line.amount === inManats(line.currencyAmount, rate.was) ? { ...line, amount: inManats(line.currencyAmount, rate.now) } : line }
}

/**
 * «Дата ввода остатков» (rules A-77, A-77a, A-78): set once, or changed — and then every document of the balances goes to the new day, posted
 * ones with their entries, the goods with them. A paper of a day after the new one stops it: that day there was no such debt.
 */
export async function writeOpeningDay(orgId: string, userId: string, legalEntityId: string, openingOn: string): Promise<OpeningHome> {
  await ensureAccountRules(orgId)
  const [entity, now] = await Promise.all([entityOf(orgId, legalEntityId), organizationNow(orgId)])
  const before = dayOf(entity.openingOn)
  const atNewRate = await ratesOfDays(orgId, legalEntityId, before, openingOn)
  await inTransaction(async (tx: Tx) => {
    await holdOpening(tx, orgId, legalEntityId)
    await tx.erpLegalEntity.updateMany({ where: { organizationId: orgId, id: legalEntityId }, data: { openingOn: asDay(openingOn), updatedAt: new Date() } })
    const context: Context = { orgId, userId, legalEntityId, openingOn, now, invoiceOf: new Map() }
    const year = Number(openingOn.slice(0, 4))
    const heads: Head[] = await tx.erpDocument.findMany({ where: { organizationId: orgId, kind: OPENING_BALANCE_KIND, legalEntityId, state: { not: "marked" } } })
    // The debts before the VAT that names them.
    for (const head of heads.sort((a, b) => OPENING_SECTIONS.indexOf(a.operation as OpeningSection) - OPENING_SECTIONS.indexOf(b.operation as OpeningSection))) {
      if (head.numberYear !== year) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: head.id }, data: { number: await nextNumber(tx, orgId, legalEntityId, OPENING_BALANCE_KIND, year), numberYear: year } })
      await writeSection(tx, { ...context, invoiceOf: await invoicesOfTaken(tx, orgId, head.id) }, head.operation as OpeningSection, (await linesOf(tx, orgId, head.id)).map(atNewRate), { post: head.state === "posted" })
    }
    const goods: { id: string }[] = await tx.erpDocument.findMany({ where: { organizationId: orgId, kind: "opening", legalEntityId, state: { not: "marked" } }, select: { id: true }, orderBy: [{ date: "asc" }, { number: "asc" }] })
    for (const one of goods) await moveOpeningStock(tx, orgId, userId, one.id, openingMoment(openingOn), now)
    await moveOwnedThings(tx, orgId, userId, legalEntityId, openingMoment(openingOn), now)
  })
  if (before !== openingOn) await logAudit(orgId, "update", "erp_legal_entity", legalEntityId, entity.name, { oldValue: { openingOn: before }, newValue: { openingOn }, userId })
  return readOpeningHome(orgId, legalEntityId)
}
