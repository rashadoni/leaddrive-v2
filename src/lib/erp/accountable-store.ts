/**
 * «Деньги у сотрудников» in the database (ERP card 047i, rules D-12.1–D-12.8): the people, what each of them holds, and «Avans hesabatı». The money is given and brought
 * back by the ordinary documents of the bank and of the cash desk (payments-store.ts); the report brings the goods to the warehouse as a batch of its own, writes what was
 * spent, and pays a debt of ours as a payment would — only the money left us earlier.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import {
  LOST_VAT_ACCOUNT, reportProblems, reportSums, SPENT_ACCOUNTS, SPENT_ARTICLE,
  type AccountableHome, type PersonGlance, type PersonInput, type PersonMoney, type PersonStory, type ReportCard, type ReportInput, type ReportPlace, type SpentOn, type StoryKind, type StoryRow,
} from "@/lib/erp/accountable"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { groupCodes } from "@/lib/erp/account-rules"
import { BOOKS_CURRENCY, shortAccount } from "@/lib/erp/bank-accounts"
import { readBankAccounts } from "@/lib/erp/bank-accounts-store"
import { readChart } from "@/lib/erp/chart-store"
import { contractFor, readContracts } from "@/lib/erp/contracts-store"
import type { CostedLine } from "@/lib/erp/cost-store"
import { lineFigures, SCALE, fromUnits, toUnits, type LineFigures, type VatRate } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { EXPENSE_REPORT_KIND, type DocumentState } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { factOf, NO_MONEY, openVatOf, type FactLine, type MoneyLines, type SettlementLine, type VatLine } from "@/lib/erp/money-books"
import { organizationNow } from "@/lib/erp/organization-clock"
import { paymentVat } from "@/lib/erp/payment-facts"
import { ACCOUNTABLE_ACCOUNT, repayByLine, vatInside } from "@/lib/erp/payments"
import { settlementGlances, standingOf, standingRows, writePayment } from "@/lib/erp/payments-store"
import { bringBookTo, lockDebts, type StockLine } from "@/lib/erp/posting-store"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const quantityText = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.quantity), SCALE.quantity)
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
const byName = <T extends { name: string }>(one: T, two: T) => one.name.localeCompare(two.name, "az")

// The people

const PERSON = { id: true, name: true, userId: true } as const
export const readPeople = (orgId: string): Promise<PersonGlance[]> => prisma.erpPerson.findMany({ where: { organizationId: orgId }, select: PERSON, orderBy: { name: "asc" } })

/** Whoever works in the program: offered beside the people who are here already. */
export async function readUsers(orgId: string): Promise<{ id: string; name: string }[]> {
  const users: { id: string; name: string | null; email: string }[] = await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, platformSupport: false }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" }, take: 500 })
  return users.map((one) => ({ id: one.id, name: one.name?.trim() || one.email }))
}
/** A person who may be given money: one name once — a name already here is that person (rule D-12.2). */
export async function savePerson(orgId: string, userId: string, input: PersonInput): Promise<PersonGlance> {
  const user: { id: string; name: string | null } | null = input.userId ? await prisma.user.findFirst({ where: { organizationId: orgId, id: input.userId }, select: { id: true, name: true } }) : null
  if (input.userId && !user) throw new ErpRefusal("PERSON_NOT_FOUND", 404, { field: "userId" })
  const known = async (): Promise<PersonGlance | null> => (user && (await prisma.erpPerson.findFirst({ where: { organizationId: orgId, userId: user.id }, select: PERSON }))) || prisma.erpPerson.findFirst({ where: { organizationId: orgId, name: { equals: input.name, mode: "insensitive" } }, select: PERSON })
  const before = await known()
  if (before) {
    if (!user || before.userId) return before
    return prisma.erpPerson.update({ where: { organizationId_id: { organizationId: orgId, id: before.id } }, data: { userId: user.id }, select: PERSON })
  }
  try {
    const made: PersonGlance = await prisma.erpPerson.create({ data: { organizationId: orgId, name: input.name, userId: user?.id ?? null }, select: PERSON })
    await logAudit(orgId, "create", "erp_person", made.id, made.name, { newValue: { name: made.name }, userId })
    return made
  } catch (error) {
    const first = isPrisma(error, "P2002") ? await known() : null
    if (!first) throw error
    return first
  }
}

/** What each person was given, brought back and spent — by the documents, and by the entries written by hand on his account (rule D-12.1). */
interface MovedRow { personId: string; given: string; back: string; spent: string; held: string; lastId: string | null; lastOn: string | null; lastAmount: string | null; lastPurpose: string | null }
function movedRows(orgId: string, asked: { legalEntityId?: string; personId?: string; without?: string }): Promise<MovedRow[]> {
  const of = (one: Prisma.Sql) => Prisma.sql`${asked.legalEntityId ? Prisma.sql`AND ${one}."legalEntityId" = ${asked.legalEntityId}` : Prisma.empty} ${asked.without ? Prisma.sql`AND ${one}."documentId" <> ${asked.without}` : Prisma.empty}`
  return prisma.$queryRaw`
    WITH moved AS (
      SELECT f."otherDocumentId" AS person, f."documentId", f."date", CASE f."kind" WHEN 'payment.accountable' THEN 'given' WHEN 'receipt.accountable' THEN 'back' ELSE 'spent' END AS way, f."amount"
        FROM "erp_facts" f WHERE f."organizationId" = ${orgId} AND f."kind" LIKE '%accountable%' AND f."kind" <> 'accountable.vatLost' AND f."otherDocumentId" <> '' ${of(Prisma.sql`f`)}
      UNION ALL
      SELECT a.value ->> 'id', e."documentId", e."date", side.way, e."amount" FROM "acc_entries" e
        CROSS JOIN LATERAL (VALUES (e."debit", e."debitAbout", 'given'), (e."credit", e."creditAbout", 'spent')) side(code, about, way)
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(side.about, '[]'::jsonb)) a
       WHERE e."organizationId" = ${orgId} AND side.code = ${ACCOUNTABLE_ACCOUNT} AND a.value ->> 'kind' = 'employees' AND a.value ->> 'id' IS NOT NULL ${of(Prisma.sql`e`)}),
    given AS (
      SELECT DISTINCT ON (m.person) m.person, m."documentId", m.on_day, m.amount FROM (
        SELECT person, "documentId", MAX("date") AS on_day, SUM("amount") AS amount FROM moved WHERE way = 'given' GROUP BY 1, 2 HAVING SUM("amount") > 0) m ORDER BY m.person, m.on_day DESC, m."documentId")
    SELECT m.person AS "personId", COALESCE(SUM(m."amount") FILTER (WHERE m.way = 'given'), 0)::text AS "given", COALESCE(SUM(m."amount") FILTER (WHERE m.way = 'back'), 0)::text AS "back",
           COALESCE(SUM(m."amount") FILTER (WHERE m.way = 'spent'), 0)::text AS "spent", SUM(CASE m.way WHEN 'given' THEN m."amount" ELSE -m."amount" END)::text AS "held",
           g."documentId" AS "lastId", to_char(g.on_day, 'YYYY-MM-DD') AS "lastOn", g.amount::text AS "lastAmount", d."purpose" AS "lastPurpose"
      FROM moved m LEFT JOIN given g ON g.person = m.person LEFT JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = g."documentId"
     WHERE ${asked.personId ? Prisma.sql`m.person = ${asked.personId}` : Prisma.sql`true`}
     GROUP BY m.person, g."documentId", g.on_day, g.amount, d."purpose"` as Promise<MovedRow[]>
}
const moneyOf = (person: PersonGlance, row: MovedRow | undefined, today: string, draft: string | null): PersonMoney => ({
  ...person, given: money(row?.given), back: money(row?.back), spent: money(row?.spent), held: money(row?.held), draft,
  last: row?.lastOn ? { on: row.lastOn, amount: money(row.lastAmount), purpose: row.lastPurpose ?? "", days: Math.max(0, daysBetween(row.lastOn, today)) } : null,
})
const readEntities = (orgId: string): Promise<{ id: string; name: string }[]> => prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } })
const entityOf = (entities: readonly { id: string }[], asked: string | undefined): string => {
  const own = asked ? entities.find((one) => one.id === asked) : entities[0]
  if (!own) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  return own.id
}
/** The report of each person that is written and not taken: there is one card to open, and it is this one. */
async function draftsOf(orgId: string, legalEntityId: string, personId?: string): Promise<Map<string, string>> {
  const rows: { id: string; personId: string | null }[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: EXPENSE_REPORT_KIND, state: "draft", legalEntityId, ...(personId ? { personId } : {}) }, select: { id: true, personId: true }, orderBy: { updatedAt: "asc" } })
  return new Map(rows.flatMap((row) => (row.personId ? [[row.personId, row.id] as const] : [])))
}

/** «У кого деньги?»: who holds how much, the longest-waiting first; then those we owe. */
export async function readAccountableHome(orgId: string, asked: { legalEntityId?: string } = {}): Promise<AccountableHome> {
  const [now, entities] = await Promise.all([organizationNow(orgId), readEntities(orgId)])
  const legalEntityId = entityOf(entities, asked.legalEntityId), today = now.slice(0, 10)
  const [known, rows, drafts, users] = await Promise.all([readPeople(orgId), movedRows(orgId, { legalEntityId }), draftsOf(orgId, legalEntityId), readUsers(orgId)])
  const people = known.map((one) => moneyOf(one, rows.find((row) => row.personId === one.id), today, drafts.get(one.id) ?? null)).filter((one) => units(one.held) !== 0n || one.draft)
  const sum = (list: readonly PersonMoney[]) => fromUnits(list.reduce((all, one) => all + units(one.held), 0n), SCALE.money)
  return {
    today, legalEntityId, legalEntities: entities, known, held: sum(people.filter((one) => units(one.held) > 0n)), owed: sum(people.filter((one) => units(one.held) < 0n)).replace("-", ""),
    people: people.sort((one, two) => Number(units(two.held) > 0n) - Number(units(one.held) > 0n) || (two.last?.days ?? 0) - (one.last?.days ?? 0) || byName(one, two)),
    users: users.filter((one) => !known.some((own) => own.userId === one.id)),
  }
}

const WAY: Record<string, StoryKind> = { bank_out: "given", cash_out: "given", bank_in: "back", cash_in: "back", [EXPENSE_REPORT_KIND]: "report", operation: "entry" }
/** One person: everything that was given, spent and brought back, the latest first, with what he held after each. */
export async function readPerson(orgId: string, id: string, asked: { legalEntityId?: string } = {}): Promise<PersonStory> {
  const [person, now, entities] = await Promise.all([prisma.erpPerson.findFirst({ where: { organizationId: orgId, id }, select: PERSON }) as Promise<PersonGlance | null>, organizationNow(orgId), readEntities(orgId)])
  if (!person) throw new ErpRefusal("PERSON_NOT_FOUND", 404)
  const legalEntityId = entityOf(entities, asked.legalEntityId), today = now.slice(0, 10)
  const [[moved], drafts, rows] = await Promise.all([
    movedRows(orgId, { legalEntityId, personId: id }), draftsOf(orgId, legalEntityId, id),
    prisma.$queryRaw`
      WITH moved AS (
        SELECT f."documentId", SUM(CASE WHEN f."kind" = 'payment.accountable' THEN f."amount" WHEN f."kind" = 'accountable.vatLost' THEN 0 ELSE -f."amount" END) AS amount FROM "erp_facts" f
         WHERE f."organizationId" = ${orgId} AND f."legalEntityId" = ${legalEntityId} AND f."kind" LIKE '%accountable%' AND f."otherDocumentId" = ${id} GROUP BY 1
        UNION ALL
        SELECT e."documentId", SUM(CASE WHEN side.debit THEN e."amount" ELSE -e."amount" END) FROM "acc_entries" e
          CROSS JOIN LATERAL (VALUES (e."debit", e."debitAbout", true), (e."credit", e."creditAbout", false)) side(code, about, debit)
         WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${legalEntityId} AND side.code = ${ACCOUNTABLE_ACCOUNT} AND side.about @> jsonb_build_array(jsonb_build_object('kind', 'employees', 'id', ${id}::text)) GROUP BY 1)
      SELECT d."id", d."kind", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", d."state", CASE WHEN d."kind" = 'operation' THEN d."content" WHEN d."purpose" <> '' THEN d."purpose" ELSE d."comment" END AS "note",
             d."amount"::text AS "written", (SELECT SUM(m.amount)::text FROM moved m WHERE m."documentId" = d."id") AS "moved"
        FROM "erp_documents" d
       WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."state" <> 'marked' AND (d."personId" = ${id} OR d."id" IN (SELECT "documentId" FROM moved))
       ORDER BY d."date", d."createdAt"` as Promise<{ id: string; kind: StoryRow["document"]; number: string; date: string; state: DocumentState; note: string; written: string; moved: string | null }[]>,
  ])
  const unposted = rows.filter((row) => row.kind === EXPENSE_REPORT_KIND && row.state !== "posted").map((row) => row.id)
  const written = await sumsOf(orgId, unposted)
  let held = 0n
  const story = rows.map((row): StoryRow => {
    const moves = row.moved === null ? null : units(row.moved)
    if (moves !== null) held += moves
    return { id: row.id, kind: WAY[row.kind], document: row.kind, number: row.number, date: row.date, state: row.state, note: row.note, plus: moves === null ? WAY[row.kind] === "given" : moves > 0n, amount: moves !== null ? fromUnits(moves < 0n ? -moves : moves, SCALE.money) : written.get(row.id) ?? money(row.written), held: moves === null ? null : fromUnits(held, SCALE.money) }
  })
  return { ...moneyOf(person, moved, today, drafts.get(id) ?? null), today, legalEntityId, legalEntities: entities, rows: story.reverse() }
}

// The report

interface Head {
  id: string; number: string; date: Date; state: DocumentState; legalEntityId: string; personId: string | null; warehouseId: string | null; comment: string; authorId: string; updatedAt: Date; postingNo: number; vatInCost: boolean
}
interface GoodsRow { documentId: string; lineNo: number; itemId: string; quantity: unknown; price: unknown; amount: unknown; vatRate: string; vat: unknown; total: unknown; paper: string }
interface SpentRow { documentId: string; lineNo: number; part: string; spentOn: string; name: string; paper: string; amount: unknown; vatRate: string; vat: unknown; costAccount: string | null; costItemId: string | null; counterpartyId: string | null; contractId: string | null }
const goodsRows = (db: Tx, orgId: string, ids: readonly string[]): Promise<GoodsRow[]> => (ids.length ? db.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: [...ids] } }, orderBy: [{ documentId: "asc" }, { lineNo: "asc" }] }) : Promise.resolve([]))
const spentRows = (db: Tx, orgId: string, ids: readonly string[]): Promise<SpentRow[]> => (ids.length ? db.erpReportLine.findMany({ where: { organizationId: orgId, documentId: { in: [...ids] } }, orderBy: [{ documentId: "asc" }, { lineNo: "asc" }] }) : Promise.resolve([]))
async function sumsOf(orgId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const [goods, spent] = await Promise.all([goodsRows(prisma, orgId, ids), spentRows(prisma, orgId, ids)])
  return new Map(ids.map((id) => [id, fromUnits([...goods.filter((row) => row.documentId === id).map((row) => row.total), ...spent.filter((row) => row.documentId === id).map((row) => row.amount)].reduce<bigint>((all, one) => all + units(String(one)), 0n), SCALE.money)]))
}

export async function readReport(orgId: string, id: string): Promise<ReportCard> {
  const head: Head | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind: EXPENSE_REPORT_KIND, id } })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const [goods, spent, settled] = await Promise.all([
    goodsRows(prisma, orgId, [id]), spentRows(prisma, orgId, [id]),
    prisma.$queryRaw`
      SELECT "counterpartyId", "contractId", "settlementDocumentId" AS "documentId", "debtKind", SUM("amount")::text AS "amount" FROM "erp_settlements"
       WHERE "organizationId" = ${orgId} AND "documentId" = ${id} GROUP BY 1, 2, 3, 4 HAVING SUM("amount") <> 0` as Promise<{ counterpartyId: string; contractId: string; documentId: string; debtKind: string; amount: string }[]>,
  ])
  const debts = spent.filter((row) => row.part === "supplier"), expenses = spent.filter((row) => row.part === "expense")
  const ids = (values: readonly (string | null)[]) => [...new Set(values.filter((one): one is string => Boolean(one)))]
  const [entity, person, warehouse, author, items, parties, contracts, articles, glances] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: head.legalEntityId }, select: { name: true } }) as Promise<{ name: string } | null>,
    (head.personId ? prisma.erpPerson.findFirst({ where: { organizationId: orgId, id: head.personId }, select: { name: true } }) : null) as Promise<{ name: string } | null> | null,
    (head.warehouseId ? prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: head.warehouseId }, select: { name: true } }) : null) as Promise<{ name: string } | null> | null,
    (head.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: head.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: ids(goods.map((row) => row.itemId)) } }, select: { id: true, name: true, unit: true } }) as Promise<{ id: string; name: string; unit: string | null }[]>,
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids(debts.map((row) => row.counterpartyId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    readContracts(orgId, { ids: ids(debts.map((row) => row.contractId)) }),
    prisma.erpCostItem.findMany({ where: { organizationId: orgId, id: { in: ids(expenses.map((row) => row.costItemId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    settlementGlances(orgId, ids(settled.map((row) => row.documentId))),
  ])
  const nameOf = (list: readonly { id: string; name: string }[], one: string | null) => list.find((row) => row.id === one)?.name ?? ""
  const card = {
    goods: goods.map((row) => ({ itemId: row.itemId, name: nameOf(items, row.itemId), unit: items.find((one) => one.id === row.itemId)?.unit ?? "", quantity: quantityText(row.quantity), amount: money(row.total), vatRate: row.vatRate as VatRate, vat: money(row.vat), paper: row.paper })),
    expenses: expenses.map((row) => ({ spentOn: (row.spentOn || "other") as SpentOn, name: row.name, amount: money(row.amount), vatRate: row.vatRate as VatRate, vat: money(row.vat), paper: row.paper, costAccount: row.costAccount ?? SPENT_ACCOUNTS.office, costItemId: row.costItemId, costItemName: nameOf(articles, row.costItemId) })),
    // Two lines to one supplier share what was paid of him: it is said once, at the first.
    debts: debts.map((row, index) => ({
      counterpartyId: row.counterpartyId ?? "", counterpartyName: nameOf(parties, row.counterpartyId), contractId: row.contractId, contractName: nameOf(contracts, row.contractId), amount: money(row.amount), paper: row.paper,
      paid: debts.findIndex((one) => one.counterpartyId === row.counterpartyId && one.contractId === row.contractId) !== index ? [] : settled.filter((one) => one.counterpartyId === row.counterpartyId && one.contractId === row.contractId)
        .map((one) => ({ number: glances.get(one.documentId)?.number ?? "", date: glances.get(one.documentId)?.date ?? "", amount: money(one.amount).replace("-", ""), advance: one.debtKind === "advance" })),
    })),
  }
  return {
    id: head.id, number: head.number, date: wallClock(head.date), state: head.state, legalEntityId: head.legalEntityId, legalEntityName: entity?.name ?? "", personId: head.personId ?? "", personName: person?.name ?? "",
    warehouseId: head.warehouseId, warehouseName: warehouse?.name ?? "", comment: head.comment, ...card, sums: reportSums(card), authorName: author?.name ?? "", updatedAt: head.updatedAt.toISOString(),
  }
}

/** What the form of a report needs: the people, the warehouses, our places of money, and what the person holds without this report. */
export async function readReportPlace(orgId: string, asked: { legalEntityId?: string; personId?: string; without?: string } = {}): Promise<ReportPlace> {
  await ensureAccountRules(orgId)
  const entities = await readEntities(orgId)
  const legalEntityId = entityOf(entities, asked.legalEntityId)
  const [now, people, users, [cash], warehouses, moved, accounts, chart, costItems] = await Promise.all([
    organizationNow(orgId), readPeople(orgId), readUsers(orgId),
    prisma.erpCashBalance.findMany({ where: { organizationId: orgId, legalEntityId, bankAccountId: "" }, select: { amount: true } }) as Promise<{ amount: unknown }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } }) as Promise<{ id: string; name: string }[]>,
    asked.personId ? movedRows(orgId, { legalEntityId, personId: asked.personId, without: asked.without }) : [],
    readBankAccounts(orgId, legalEntityId), readChart(orgId),
    prisma.erpCostItem.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<{ id: string; name: string }[]>,
  ])
  const groups = groupCodes(chart)
  return {
    now, legalEntities: entities, people, users: users.filter((one) => !people.some((own) => own.userId === one.id)), cash: money(cash?.amount), warehouses, held: money(moved[0]?.held), given: moved[0]?.lastOn ? { on: moved[0].lastOn, amount: money(moved[0].lastAmount) } : null,
    accounts: accounts.filter((one) => one.currency === BOOKS_CURRENCY && one.kind !== "vat_deposit").map((one) => ({ id: one.id, name: [one.bankName, one.accountNumber && shortAccount(one.accountNumber)].filter(Boolean).join(" "), balance: one.balance })),
    chart: chart.filter((one) => !groups.has(one.code) && !one.offBalance).map(({ code, name }) => ({ code, name })), costItems,
  }
}

interface Spent { goods: (LineFigures & { itemId: string; paper: string })[]; lines: Omit<SpentRow, "documentId" | "lineNo">[] }
/** Everything a report names is ours; what was left out the program puts itself: the office, the article of what it was spent on, the only contract. */
async function checked(orgId: string, input: ReportInput, id?: string): Promise<Spent> {
  const ids = (values: readonly (string | null)[]) => [...new Set(values.filter((one): one is string => Boolean(one)))]
  const items = ids(input.goods.map((line) => line.itemId)), parties = ids(input.debts.map((line) => line.counterpartyId)), codes = ids(input.expenses.map((line) => line.costAccount)), named = ids(input.expenses.map((line) => line.costItemId))
  const [entity, person, warehouse, products, companies, chart, articles, stood] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: input.legalEntityId }, select: { id: true } }),
    prisma.erpPerson.findFirst({ where: { organizationId: orgId, id: input.personId }, select: { id: true } }),
    input.warehouseId ? prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: input.warehouseId }, select: { id: true } }) : null,
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: items } }, select: { id: true, erpKind: true } }) as Promise<{ id: string; erpKind: string | null }[]>,
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: parties } }, select: { id: true } }) as Promise<{ id: string }[]>,
    codes.length ? readChart(orgId) : [], prisma.erpCostItem.findMany({ where: { organizationId: orgId, id: { in: named } }, select: { id: true } }) as Promise<{ id: string }[]>,
    id ? spentRows(prisma, orgId, [id]) : [],
  ])
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  if (!person) throw new ErpRefusal("PERSON_NOT_FOUND", 404, { field: "personId" })
  if (input.warehouseId && !warehouse) throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404, { field: "warehouseId" })
  input.goods.forEach((line, index) => {
    const item = products.find((one) => one.id === line.itemId)
    if (!item) throw new ErpRefusal("ITEM_NOT_FOUND", 404, { field: "itemId", line: index + 1 })
    // A service stands on no shelf: it is what the money was spent on.
    if (item.erpKind === "services") throw new ErpRefusal("REPORT_FIELD", 400, { field: "itemId", problem: "service", part: "goods", line: index + 1 })
  })
  if (parties.some((one) => !companies.some((company) => company.id === one))) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
  const groups = groupCodes(chart)
  const wrong = codes.find((one) => groups.has(one) || !chart.some((account) => account.code === one))
  if (wrong) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { account: wrong })
  if (named.some((one) => !articles.some((article) => article.id === one))) throw new ErpRefusal("COST_ITEM_NOT_FOUND", 404, { field: "costItemId" })
  const usual = await usualArticles(orgId, input.expenses.filter((line) => !line.costItemId).map((line) => line.spentOn))
  const goods = input.goods.map((line, index) => {
    const figures = lineFigures({ quantity: line.quantity, price: "0", amount: line.amount, vatRate: line.vatRate }, "in_sum")
    if ("problem" in figures) throw new ErpRefusal("REPORT_FIELD", 400, { field: figures.problem === "quantity" ? "quantity" : "amount", problem: "sum", part: "goods", line: index + 1 })
    return { ...figures, itemId: line.itemId, paper: line.paper }
  })
  const sum = (text: string, part: string, line: number) => {
    const figures = lineFigures({ quantity: "1", price: "0", amount: text, vatRate: "none" }, "in_sum")
    if ("problem" in figures) throw new ErpRefusal("REPORT_FIELD", 400, { field: "amount", problem: "sum", part, line })
    return figures.total
  }
  const none = { spentOn: "", name: "", costAccount: null, costItemId: null, counterpartyId: null, contractId: null }
  const before = stood.filter((row) => row.part === "supplier")
  return {
    goods,
    lines: [
      ...input.expenses.map((line, index) => {
        const amount = sum(line.amount, "expenses", index + 1)
        return { ...none, part: "expense", spentOn: line.spentOn, name: line.name, paper: line.paper, amount, vatRate: line.vatRate, vat: vatInside(amount, line.vatRate), costAccount: line.costAccount ?? SPENT_ACCOUNTS.office, costItemId: line.costItemId ?? usual.get(line.spentOn) ?? null }
      }),
      ...(await Promise.all(input.debts.map(async (line, index) => ({
        ...none, part: "supplier", paper: line.paper, amount: sum(line.amount, "debts", index + 1), vatRate: "none", vat: "0.00", counterpartyId: line.counterpartyId,
        contractId: await contractFor(orgId, { kind: "supplier", legalEntityId: input.legalEntityId, counterpartyId: line.counterpartyId }, line.contractId, before[index]?.counterpartyId === line.counterpartyId ? before[index]?.contractId : null, BOOKS_CURRENCY),
      })))),
    ],
  }
}
/** «Статья затрат» of what the money is usually spent on: one of the same name is taken as it is, else the program puts its own. */
async function usualArticles(orgId: string, spent: readonly SpentOn[]): Promise<Map<SpentOn, string>> {
  const wanted = [...new Set(spent)]
  if (!wanted.length) return new Map()
  const names = [...new Set(wanted.map((one) => SPENT_ARTICLE[one].name))]
  const find = (): Promise<{ id: string; name: string }[]> => prisma.erpCostItem.findMany({ where: { organizationId: orgId, name: { in: names } }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } })
  let known = await find()
  const missing = names.filter((name) => !known.some((one) => one.name === name))
  if (missing.length) {
    await prisma.erpCostItem.createMany({ data: missing.map((name) => ({ organizationId: orgId, id: Object.values(SPENT_ARTICLE).find((one) => one.name === name)!.id, name })), skipDuplicates: true })
    known = await find()
  }
  return new Map(wanted.flatMap((one) => { const own = known.find((article) => article.name === SPENT_ARTICLE[one].name); return own ? [[one, own.id] as const] : [] }))
}

interface Locked { state: DocumentState; updatedAt: Date; legalEntityId: string; postingNo: number }
async function lockReport(tx: Tx, orgId: string, id: string): Promise<Locked> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [locked] = (await tx.$queryRaw`SELECT "state", "updatedAt", "legalEntityId", "postingNo" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${EXPENSE_REPORT_KIND} AND "id" = ${id} FOR UPDATE`) as Locked[]
  if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return locked
}

/**
 * Posts the locked report as it is written now: the goods come as its own batch at what was paid for them (D-12.3), each expense goes to its account with its article
 * (D-12.4). Their VAT is never taken and is a part of what was bought (D-12.5; the rules of accounts, 12.13); in a report taken before 30.12.2026 it still goes to the costs apart, and a supplier's debt falls by what was paid — the oldest invoice first (D-12.7).
 */
async function postLocked(tx: Tx, orgId: string, userId: string, id: string, now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as Head
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const [goods, spent] = [await goodsRows(tx, orgId, [id]), await spentRows(tx, orgId, [id])]
  const expenses = spent.filter((row) => row.part === "expense"), debts = spent.filter((row) => row.part === "supplier")
  const typed = (row: { amount: unknown }) => ({ amount: money(row.amount) })
  const [problem] = reportProblems({ warehouseId: head.warehouseId, goods: goods.map((row) => ({ itemId: row.itemId, quantity: quantityText(row.quantity), amount: money(row.total), vatRate: row.vatRate as VatRate })), expenses: expenses.map(typed), debts: debts.map((row) => ({ ...typed(row), counterpartyId: row.counterpartyId })) })
  if (problem) throw new ErpRefusal("REPORT_FIELD", 400, { ...problem })
  const loose = debts.findIndex((row) => !row.contractId)
  if (loose >= 0) throw new ErpRefusal("REPORT_FIELD", 400, { field: "contractId", problem: "required", part: "debts", line: loose + 1 })
  const { legalEntityId } = head, date = wallClock(head.date), personId = head.personId as string
  const of = { legalEntityId, date, otherDocumentId: personId }
  const facts: FactLine[] = []
  const vatOf = (itemId: string, vat: string, rate: string) => {
    if (head.vatInCost || units(vat) === 0n) return
    facts.push(factOf({ ...of, kind: "accountable.vat", itemId, amount: vat, vatRate: rate, account: ACCOUNTABLE_ACCOUNT }), factOf({ ...of, kind: "accountable.vatLost", itemId, amount: vat, vatRate: rate, account: LOST_VAT_ACCOUNT }))
  }
  for (const row of goods) vatOf(row.itemId, money(row.vat), row.vatRate)
  for (const row of expenses) {
    const net = units(money(row.amount)) - (head.vatInCost ? 0n : units(money(row.vat)))
    if (net !== 0n) facts.push(factOf({ ...of, kind: "accountable.expense", itemId: "", amount: fromUnits(net, SCALE.money), account: row.costAccount ?? SPENT_ACCOUNTS.office, placeAccount: ACCOUNTABLE_ACCOUNT, costItemId: row.costItemId ?? "" }))
    vatOf("", money(row.vat), row.vatRate)
  }
  const settlements: SettlementLine[] = []
  const vat: VatLine[] = []
  const parties = [...new Set(debts.map((row) => row.counterpartyId as string))].sort()
  await lockDebts(tx, orgId, parties.map((counterpartyId) => ({ legalEntityId, side: "supplier", counterpartyId })))
  for (const counterpartyId of parties) {
    const place = { legalEntityId, side: "supplier" as const, counterpartyId }
    const lines = debts.filter((row) => row.counterpartyId === counterpartyId).map((row) => ({ contractId: row.contractId as string, amount: money(row.amount), repay: "auto" as const }))
    const repaid = repayByLine("supplier_payment", false, lines, standingOf(await standingRows(tx, orgId, place, id), date))
    settlements.push(...repaid.map((one) => ({ ...place, contractId: one.contractId, settlementDocumentId: one.documentId ?? id, debtKind: one.debtKind, date, amount: one.amount })))
    facts.push(...repaid.map((one) => factOf({ ...of, kind: one.debtKind === "advance" ? "accountable.supplierAdvance" : "accountable.supplier", itemId: "", amount: one.amount.replace("-", ""), placeAccount: ACCOUNTABLE_ACCOUNT, contractId: one.contractId, settlementDocumentId: one.documentId ?? id })))
    vat.push(...paymentVat({
      kind: "cash_out", operation: "supplier_payment", id, legalEntityId, date, amount: fromUnits(lines.reduce((all, line) => all + units(line.amount), 0n), SCALE.money), counterpartyId, bankAccountId: null, otherBankAccountId: null, moneyAccount: null, costAccount: null, costItemId: null, cashFlowItemId: null, vatDue: false,
      lines: lines.map((line) => ({ ...line, vatRate: "none", vatAmount: "0.00", debtAccount: null, advanceAccount: null, cashFlowItemId: null })),
    }, repaid, { split: false }, await openVatOf(tx, orgId, [...new Set(repaid.flatMap((one) => one.documentId ?? []))], "purchase", id)))
  }
  const said: MoneyLines = { ...NO_MONEY, facts, settlements, vat }
  const stock: StockLine[] = goods.map((row) => ({ legalEntityId, itemId: row.itemId, warehouseId: head.warehouseId as string, date, direction: "in", quantity: quantityText(row.quantity), lineNo: row.lineNo }))
  const costed: CostedLine[] = goods.map((row) => ({ itemId: row.itemId, quantity: quantityText(row.quantity), amount: fromUnits(units(money(row.total)) - (head.vatInCost ? 0n : units(money(row.vat))), SCALE.money), account: ACCOUNTABLE_ACCOUNT, costItemId: "" }))
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date }, stock, now, said, { document: { id, kind: EXPENSE_REPORT_KIND, legalEntityId, date, personId }, lines: costed })
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  return postingNo
}

/** «Yaz», and «Hesabatı qəbul et» when asked or when it is posted already: a posted report is corrected in place, as every document is. */
export async function writeReport(orgId: string, userId: string, input: ReportInput, id?: string): Promise<ReportCard> {
  const before = await pressedBefore(orgId, input.key)
  const settle = (reportId: string) => (input.post && input.rest && input.rest.to !== "stays" ? settleRest(orgId, userId, reportId, input.rest, input.key) : null)
  if (before) { await settle(before.documentId); return readReport(orgId, before.documentId) }
  const { goods, lines } = await checked(orgId, input, id)
  const now = await organizationNow(orgId)
  const date = input.date ?? now, year = Number(date.slice(0, 4))
  const fields = { vatInCost: true, date: asWallClock(date), personId: input.personId, warehouseId: goods.length ? input.warehouseId : null, comment: input.comment }
  const stood = id ? await readReport(orgId, id) : null
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId = id ?? "", state: DocumentState = "draft"
      if (!id) {
        const row: { id: string } = await tx.erpDocument.create({ data: { organizationId: orgId, kind: EXPENSE_REPORT_KIND, legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, EXPENSE_REPORT_KIND, year), numberYear: year, priceMode: "in_sum", authorId: userId, ...fields }, select: { id: true } })
        documentId = row.id
      } else {
        const locked = await lockReport(tx, orgId, id)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
        state = locked.state
        const renumber = locked.legalEntityId === input.legalEntityId ? {} : { legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, EXPENSE_REPORT_KIND, year), numberYear: year }
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, ...fields, updatedAt: new Date() } })
        await tx.erpDocumentLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        await tx.erpReportLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
      }
      if (goods.length) await tx.erpDocumentLine.createMany({ data: goods.map((line, index) => ({ organizationId: orgId, documentId, lineNo: index + 1, itemId: line.itemId, quantity: line.quantity, price: line.priceKept ?? line.price, amount: line.amount, vatRate: line.vatRate, vat: line.vat, total: line.total, paper: line.paper })) })
      if (lines.length) await tx.erpReportLine.createMany({ data: lines.map((line, index) => ({ organizationId: orgId, documentId, lineNo: index + 1, ...line })) })
      if (input.post || state === "posted") await keepReceipt(tx, orgId, input.key, documentId, "post", await postLocked(tx, orgId, userId, documentId, now))
      return documentId
    })
  } catch (error) {
    const first = isPrisma(error, "P2002") && input.key ? await pressedBefore(orgId, input.key) : null
    if (first) return readReport(orgId, first.documentId)
    throw error
  }
  const card = await readReport(orgId, written)
  const said = (one: ReportCard) => ({ date: one.date, state: one.state, personId: one.personId, total: one.sums.total, lines: one.goods.length + one.expenses.length + one.debts.length })
  await logAudit(orgId, id ? "update" : "create", `erp_document_${EXPENSE_REPORT_KIND}`, written, card.number, { ...(stood ? { oldValue: said(stood) } : {}), newValue: said(card), userId })
  await settle(written)
  return card
}

/**
 * What is left once the report is taken (rule D-12.6): brought back to the cash desk or to the account — or given on top, when he spent his own. A document of money of its own, the
 * day of the report; the sum is what the books say he holds, not what the screen said.
 */
async function settleRest(orgId: string, userId: string, reportId: string, rest: NonNullable<ReportInput["rest"]>, key?: string): Promise<void> {
  const report = await readReport(orgId, reportId)
  if (report.state !== "posted" || key && (await pressedBefore(orgId, `${key}:rest`))) return
  const [moved] = await movedRows(orgId, { legalEntityId: report.legalEntityId, personId: report.personId })
  const held = units(money(moved?.held))
  if (held === 0n) return
  const bank = rest.to === "bank"
  const kind = held > 0n ? (bank ? "bank_in" : "cash_in") : bank ? "bank_out" : "cash_out"
  await writePayment(orgId, userId, kind, {
    legalEntityId: report.legalEntityId, date: report.date, operation: held > 0n ? "accountable_back" : "accountable_given", bankAccountId: bank ? rest.bankAccountId : null, otherBankAccountId: null, counterpartyId: null, personId: report.personId,
    amount: fromUnits(held < 0n ? -held : held, SCALE.money), paperNumber: "", paperDate: null, purpose: "", comment: "", moneyAccount: null, costAccount: ACCOUNTABLE_ACCOUNT, costItemId: null, vatDue: false, vatPayment: false, vatFromDeposit: false, bankConfirmed: false,
    orderWords: { person: "", basis: "", attached: "" }, lines: [], post: true, ...(key ? { key: `${key}:rest` } : {}),
  })
}

export type ReportAction = "post" | "unpost" | "mark" | "unmark"
export const isReportAction = (word: unknown): word is ReportAction => typeof word === "string" && ["post", "unpost", "mark", "unmark"].includes(word)
/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку»: nothing is deleted. */
export async function pressReport(orgId: string, userId: string, id: string, action: ReportAction, key?: string): Promise<ReportCard> {
  const before = await pressedBefore(orgId, key)
  if (before) return readReport(orgId, before.documentId)
  const now = await organizationNow(orgId)
  let from = ""
  await inTransaction(async (tx: Tx) => {
    const locked = await lockReport(tx, orgId, id)
    from = locked.state
    let postingNo = locked.postingNo
    if (action === "post") postingNo = await postLocked(tx, orgId, userId, id, now)
    else if (action === "unmark") { if (locked.state === "marked") await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "draft", updatedAt: new Date() } }) }
    else {
      const to = action === "mark" ? "marked" : "draft"
      if (locked.state === "posted") {
        const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { date: true } })) as { date: Date }
        postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo, date: wallClock(head.date) }, [], now)
      }
      if (locked.state !== "marked") await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, postingNo, updatedAt: new Date() } })
    }
    await keepReceipt(tx, orgId, key, id, action === "unmark" ? "mark" : action, postingNo)
  })
  const card = await readReport(orgId, id)
  if (from && from !== card.state) await logAudit(orgId, "update", `erp_document_${EXPENSE_REPORT_KIND}`, id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}
