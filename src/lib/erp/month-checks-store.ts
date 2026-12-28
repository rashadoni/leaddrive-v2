/**
 * The checks before a month is closed, in the database (ERP card 045; rules D-5.10–D-5.11, D-4.3, E-09). Each reads what its own section reads — the queue of
 * e-qaimə, the documents without an account, the VAT of the month, the book of money — and writes nothing; the one thing kept is what the bank's statement says.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { readBankAccounts } from "@/lib/erp/bank-accounts-store"
import type { BookReport } from "@/lib/erp/book-check-sheet"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { readCostFrom } from "@/lib/erp/cost-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ADVANCE_INVOICE_KIND, MONTH_OPERATION_KIND, PRODUCTION_KIND, RECONCILIATION_KIND, RETURN_KINDS, SETTLEMENT_KIND, type BookKind } from "@/lib/erp/documents"
import { inTransaction, wallClock } from "@/lib/erp/document-writes"
import { listMissingEqaime } from "@/lib/erp/eqaime-store"
import { FIRST_DAY, readSums } from "@/lib/erp/entries-store"
import { ErpRefusal, listLegalEntities } from "@/lib/erp/legal-entity-store"
import type { Closer } from "@/lib/erp/month-close-store"
import { bookCheck, differenceOf, differs, isBookRole, SHOWN_IN_CHECK, type BookRow, type CheckDocument, type EntrySide, type MoneyPlace, type MonthCheck, type RegisterSum } from "@/lib/erp/month-checks"
import { statementsOnDay, type StatementOnDay } from "@/lib/erp/statement-store"
import { nameAbouts } from "@/lib/erp/operation-about-store"
import { organizationClock, organizationNow } from "@/lib/erp/organization-clock"
import { workshopBalances } from "@/lib/erp/output-cost-store"
import { PRODUCTION_COST_ACCOUNT } from "@/lib/erp/production"
import { confirmBy } from "@/lib/erp/returns"
import { isDay } from "@/lib/erp/stock-reports"
import { readVatMonth } from "@/lib/erp/vat-month-store"
import { lastDayOf, monthBy } from "@/lib/erp/vat-offset"

const units = (sum: unknown) => toUnits(String(sum ?? "0"), SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const first = (month: string) => `${month}-01`
const asDate = (day: string) => new Date(`${day}T00:00:00Z`)
interface Place { id: string; name: string }

const inMonth = (orgId: string, legalEntityId: string, month: string) => ({ organizationId: orgId, legalEntityId, date: { gte: asDate(first(month)), lt: asDate(first(monthBy(month, 1))) } })
const GLANCE = { id: true, kind: true, number: true, date: true, counterpartyId: true } as const
interface GlanceRow { id: string; kind: BookKind; number: string; date: Date; counterpartyId: string | null }
async function glances(orgId: string, rows: readonly GlanceRow[]): Promise<CheckDocument[]> {
  const ids = [...new Set(rows.flatMap((row) => row.counterpartyId ?? []))]
  const names = new Map(ids.length ? ((await prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true } })) as Place[]).map((one) => [one.id, one.name]) : [])
  return rows.map(({ id, kind, number, date, counterpartyId }) => ({ id, kind, number, date: wallClock(date), counterpartyName: names.get(counterpartyId ?? "") ?? "" }))
}

/** What the program makes by itself, or never posts, is not «непроведённый документ» of a person. */
const NOT_POSTED_BY_HAND: string[] = [MONTH_OPERATION_KIND, SETTLEMENT_KIND, RECONCILIATION_KIND, ADVANCE_INVOICE_KIND]
async function drafts(orgId: string, entity: Place, month: string): Promise<MonthCheck> {
  const where = { ...inMonth(orgId, entity.id, month), state: "draft", kind: { notIn: NOT_POSTED_BY_HAND } }
  const [count, rows] = await Promise.all([prisma.erpDocument.count({ where }) as Promise<number>, prisma.erpDocument.findMany({ where, orderBy: [{ date: "asc" }, { number: "asc" }], take: SHOWN_IN_CHECK, select: GLANCE }) as Promise<GlanceRow[]>])
  return { key: "drafts", state: count ? "look" : "fine", count, sum: null, day: null, documents: await glances(orgId, rows), names: [] }
}

/** Goods that went below zero by the end of a day of the month (rule D-5.10.2): the report «Контроль отрицательных остатков» shows them on a date. */
async function negative(orgId: string, entity: Place, month: string): Promise<MonthCheck> {
  const rows = (await prisma.$queryRaw`
    WITH moved AS (
      SELECT m."warehouseId", m."itemId", GREATEST(m."date"::date, ${first(month)}::date) AS "day", SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END) AS "net"
        FROM "wh_stock_moves" m WHERE m."organizationId" = ${orgId} AND m."legalEntityId" = ${entity.id} AND m."date" < ${first(monthBy(month, 1))}::date GROUP BY 1, 2, 3
    ), stood AS (SELECT "warehouseId", "itemId", SUM("net") OVER (PARTITION BY "warehouseId", "itemId" ORDER BY "day") AS "left" FROM moved)
    SELECT p."name" FROM (SELECT DISTINCT "itemId" FROM stood WHERE "left" < 0) s JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = s."itemId" ORDER BY p."name"`) as { name: string }[]
  return { key: "negative", state: rows.length ? "look" : "fine", count: rows.length, sum: null, day: null, documents: [], names: rows.slice(0, SHOWN_IN_CHECK).map((row) => row.name) }
}

async function eqaime(orgId: string, entity: Place, month: string): Promise<MonthCheck> {
  const found = await listMissingEqaime(orgId, { legalEntityId: entity.id, from: first(month), to: lastDayOf(month) })
  return {
    key: "eqaime", state: found.count ? "look" : "fine", count: found.count, sum: null, day: found.documents.map((one) => one.due).sort()[0] ?? null,
    documents: found.documents.slice(0, SHOWN_IN_CHECK).map(({ id, kind, number, date, counterpartyName }) => ({ id, kind, number, date, counterpartyName })), names: [],
  }
}

async function notReflected(orgId: string, entity: Place, from: string, to: string): Promise<GlanceRow[]> {
  await ensureAccountRules(orgId)
  return (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."number", d."date", d."counterpartyId" FROM "erp_documents" d
     WHERE d."organizationId" = ${orgId} AND d."id" IN (SELECT r."documentId" FROM acc_reflection(${orgId}, ${from}::date, ${to}::date) r WHERE r."legalEntityId" = ${entity.id} AND (r."debit" IS NULL OR r."credit" IS NULL))
     ORDER BY d."date", d."number"`) as GlanceRow[]
}
/** Which of the months hold a document without an account: closed, they are not «Выполнено» either (rule D-5.10.6). */
export async function monthsWithoutAccounts(orgId: string, legalEntityId: string, months: readonly string[]): Promise<Set<string>> {
  await ensureAccountRules(orgId)
  const rows = (await prisma.$queryRaw`
    SELECT DISTINCT to_char(r."date", 'YYYY-MM') AS "month" FROM acc_reflection(${orgId}, ${first(months[0])}::date, ${lastDayOf(months[months.length - 1])}::date) r
     WHERE r."legalEntityId" = ${legalEntityId} AND (r."debit" IS NULL OR r."credit" IS NULL)`) as { month: string }[]
  return new Set(rows.map((row) => row.month))
}
/** «Не настроены счета учета (N)» of the month (rule D-5.10.6). */
async function accounts(orgId: string, entity: Place, month: string): Promise<MonthCheck> {
  const rows = await notReflected(orgId, entity, first(month), lastDayOf(month))
  return { key: "accounts", state: rows.length ? "stops" : "fine", count: rows.length, sum: null, day: null, documents: await glances(orgId, rows.slice(0, SHOWN_IN_CHECK)), names: [] }
}

/** «Взаимозачет НДС» of the month (rule D-5.11): not an operation of the closing, a document of its own; null — there is no VAT to take. */
async function vat(orgId: string, entity: Place, month: string, now: string): Promise<MonthCheck | null> {
  const { state, figures, fill } = await readVatMonth(orgId, entity, month, now)
  if (state === "empty") return null
  const waits = fill.reduce((sum, row) => sum + units(row.amount), 0n)
  // What came after the document was posted waits for the next month, or for this one posted anew: it is said, not hidden.
  return { key: "vat", state: state === "posted" && waits <= 0n ? "fine" : "look", count: fill.length, sum: state === "posted" && waits <= 0n ? figures.taken : money(waits), day: null, documents: [], names: [] }
}

/** Invoices of returns the buyer has to confirm till the end of the month, or the tax office cancels them (rule E-09); null — nothing went back. */
async function returns(orgId: string, entity: Place, month: string): Promise<MonthCheck | null> {
  const where = { ...inMonth(orgId, entity.id, month), state: "posted", kind: { in: [...RETURN_KINDS] } }
  const rows: (GlanceRow & { confirmedOn: Date | null; incomingDate: Date | null })[] = await prisma.erpDocument.findMany({ where, orderBy: [{ date: "asc" }, { number: "asc" }], select: { ...GLANCE, confirmedOn: true, incomingDate: true } })
  if (!rows.length) return null
  const open = rows.filter((row) => !row.confirmedOn)
  const until = open.map((row) => confirmBy({ incomingDate: row.incomingDate?.toISOString().slice(0, 10) ?? null, date: wallClock(row.date) })).sort()[0] ?? null
  return { key: "returns", state: open.length ? "look" : "fine", count: open.length, sum: null, day: until, documents: await glances(orgId, open.slice(0, SHOWN_IN_CHECK)), names: [] }
}

/**
 * «Выпуск и расходы цеха» (rule D-5.17): reports without a material, groups that spent and made nothing — their costs go on to the next month —, and what stands on
 * the other accounts 202, which no product takes. Null — there is no workshop here.
 */
async function output(orgId: string, entity: Place, month: string): Promise<MonthCheck | null> {
  // Most companies have no workshop: their books are not read through for it.
  const [any] = (await prisma.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM "erp_facts" f WHERE f."organizationId" = ${orgId} AND f."legalEntityId" = ${entity.id} AND f."account" LIKE '202%')
        OR EXISTS (SELECT 1 FROM "acc_entries" e WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${entity.id} AND (e."debit" LIKE '202%' OR e."credit" LIKE '202%')) AS "spent"`) as { spent: boolean }[]
  if (!any?.spent) return null
  const [made, rows] = (await Promise.all([
    prisma.$queryRaw`
      SELECT DISTINCT f."account", f."itemGroupId" FROM "erp_facts" f JOIN "erp_documents" d ON d."organizationId" = f."organizationId" AND d."id" = f."documentId" AND d."kind" = ${PRODUCTION_KIND} AND d."state" = 'posted'
       WHERE f."organizationId" = ${orgId} AND f."legalEntityId" = ${entity.id} AND f."kind" = 'production.output' AND f."date" >= ${first(month)}::date AND f."date" < ${first(monthBy(month, 1))}::date`,
    prisma.$queryRaw`
      SELECT d."id", d."kind", d."number", d."date", d."counterpartyId" FROM "erp_documents" d
       WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${entity.id} AND d."kind" = ${PRODUCTION_KIND} AND d."state" = 'posted' AND d."date" >= ${first(month)}::date AND d."date" < ${first(monthBy(month, 1))}::date
         AND NOT EXISTS (SELECT 1 FROM "erp_document_lines" l WHERE l."organizationId" = d."organizationId" AND l."documentId" = d."id" AND l."part" = 'material') ORDER BY d."date", d."number"`,
  ])) as [{ account: string | null; itemGroupId: string | null }[], GlanceRow[]]
  const accounts = [...new Set([...made.flatMap((one) => one.account ?? []), PRODUCTION_COST_ACCOUNT])]
  const [pools, [other]] = [await workshopBalances(prisma, orgId, { legalEntityId: entity.id, month }, accounts), (await prisma.$queryRaw`
    SELECT COALESCE(SUM(CASE WHEN r."debit" LIKE '202%' AND r."debit" <> ALL(${accounts}::text[]) THEN r."amount" ELSE 0 END) - SUM(CASE WHEN r."credit" LIKE '202%' AND r."credit" <> ALL(${accounts}::text[]) THEN r."amount" ELSE 0 END), 0)::text AS "sum"
      FROM acc_ledger(${orgId}, ${FIRST_DAY}::date, ${lastDayOf(month)}::date) r WHERE r."legalEntityId" = ${entity.id} AND (r."debit" LIKE '202%' OR r."credit" LIKE '202%')`) as { sum: string }[]]
  const idle = pools.filter((pool) => pool.cost > 0n && !made.some((one) => one.account === pool.account && (!pool.itemGroupId || one.itemGroupId === pool.itemGroupId)))
  const left = units(other?.sum)
  if (!made.length && !idle.length && left === 0n) return null
  const groups = idle.length ? ((await prisma.erpNomenclatureGroup.findMany({ where: { organizationId: orgId, id: { in: idle.map((one) => one.itemGroupId) } }, select: { id: true, name: true } })) as Place[]) : []
  const count = rows.length + idle.length + (left === 0n ? 0 : 1)
  return {
    key: "output", state: count ? "look" : "fine", count, sum: left === 0n ? null : money(left), day: null, documents: await glances(orgId, rows.slice(0, SHOWN_IN_CHECK)),
    names: idle.map((one) => groups.find((group) => group.id === one.itemGroupId)?.name ?? ""),
  }
}

// Bank and cash beside the statement

/** The money of the month by its places, and what the statement says of the last day (rules D-5.10.4, D-5.10.5). */
export async function readMonthMoney(orgId: string, entity: Place, month: string): Promise<MoneyPlace[]> {
  const [clock, all] = await Promise.all([organizationClock(orgId), readBankAccounts(orgId, entity.id)])
  const ids = all.map((one) => one.id), last = lastDayOf(month)
  interface Said { bankAccountId: string; amount: unknown; authorName: string; updatedAt: Date }
  const [book, said, statements, loose]: [{ bankAccountId: string; opening: string; came: string; went: string }[], Said[], Map<string, StatementOnDay>, { bankAccountId: string | null; _count: number }[]] = await Promise.all([
    prisma.$queryRaw`
      SELECT "bankAccountId", COALESCE(SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END) FILTER (WHERE "date" < ${first(month)}::date), 0)::text AS "opening",
             COALESCE(SUM("amount") FILTER (WHERE "date" >= ${first(month)}::date AND "direction" = 'in'), 0)::text AS "came", COALESCE(SUM("amount") FILTER (WHERE "date" >= ${first(month)}::date AND "direction" = 'out'), 0)::text AS "went"
        FROM "erp_cash_entries" WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${entity.id} AND "date" < ${first(monthBy(month, 1))}::date GROUP BY 1`,
    prisma.erpMonthBalance.findMany({ where: { organizationId: orgId, legalEntityId: entity.id, month: asDate(first(month)) }, select: { bankAccountId: true, amount: true, authorName: true, updatedAt: true } }),
    statementsOnDay(orgId, ids, { from: first(month), to: last }),
    prisma.erpDocument.groupBy({ by: ["bankAccountId"], where: { ...inMonth(orgId, entity.id, month), state: "posted", kind: { in: ["bank_in", "bank_out"] }, bankConfirmed: false, statementLineId: null }, _count: true }),
  ])
  const place = (bankAccountId: string, name: string, kind: string, number: string): MoneyPlace => {
    const on = book.find((one) => one.bankAccountId === bankAccountId), word = said.find((one) => one.bankAccountId === bankAccountId)
    const opening = units(on?.opening), came = units(on?.came), went = units(on?.went)
    const statement = statements.get(bankAccountId)
    return {
      bankAccountId, name, kind, number, opening: money(opening), came: money(came), went: money(went), closing: money(opening + came - went), said: word ? money(units(word.amount)) : null, saidBy: word?.authorName ?? "", saidAt: word ? clock(word.updatedAt) : null,
      offered: statement?.closing ?? null, waiting: statement?.waiting ?? { count: 0, sum: "0.00" }, unconfirmed: loose.filter((one) => one.bankAccountId === bankAccountId).reduce((sum, one) => sum + one._count, 0),
    }
  }
  const banks = all.filter((one) => (!one.closedOn || one.closedOn >= first(month)) && (!one.openedOn || one.openedOn <= last)).map((one) => place(one.id, one.bankName, one.kind ?? "", one.accountNumber))
  const cash = place("", "", "cash", "")
  return [...banks, ...([cash.opening, cash.came, cash.went].some((sum) => units(sum) !== 0n) || cash.said !== null ? [cash] : [])]
}

/** «Остаток по выписке на конец месяца»: a person's word, kept with the name; null takes it back. */
export async function writeMonthBalance(orgId: string, by: Closer, entity: Place, asked: { month: string; bankAccountId: string; amount: string | null }): Promise<void> {
  if (asked.month > (await organizationNow(orgId)).slice(0, 7)) throw new ErpRefusal("MONTH_AHEAD", 409, { field: "month" })
  if (asked.bankAccountId && !(await readBankAccounts(orgId, entity.id)).some((one) => one.id === asked.bankAccountId)) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404)
  const key = { organizationId: orgId, legalEntityId: entity.id, month: asDate(first(asked.month)), bankAccountId: asked.bankAccountId }
  const before: { amount: unknown } | null = await prisma.erpMonthBalance.findFirst({ where: key, select: { amount: true } })
  await inTransaction(async (tx) => {
    if (asked.amount === null) await tx.erpMonthBalance.deleteMany({ where: key })
    else await tx.erpMonthBalance.upsert({ where: { organizationId_legalEntityId_month_bankAccountId: key }, create: { ...key, amount: asked.amount, authorId: by.id, authorName: by.name }, update: { amount: asked.amount, authorId: by.id, authorName: by.name } })
  })
  await logAudit(orgId, "update", "erp_month_balance", entity.id, asked.month, { oldValue: { amount: before ? money(units(before.amount)) : null }, newValue: { bankAccountId: asked.bankAccountId, amount: asked.amount }, userId: by.id })
}

async function bankAndCash(orgId: string, entity: Place, month: string): Promise<MonthCheck> {
  const places = await readMonthMoney(orgId, entity, month)
  const wrong = places.filter(differs), unsaid = places.filter((place) => place.said === null)
  return {
    key: "money", state: wrong.length || unsaid.length ? "look" : "fine", count: wrong.length || unsaid.length, sum: wrong.length ? money(wrong.reduce((sum, place) => sum + units(differenceOf(place)), 0n)) : null, day: null, documents: [], names: [],
  }
}

// «Сверка данных оперативного и бухгалтерского учета»

export interface NamedBookRow extends BookRow { name: string }
/** The books of goods, money and settlements beside the entries, on the last day of the period (rules D-5.10.7, D-5.10.8). */
export async function readBookCheck(orgId: string, entity: Place, period: { from: string; to: string }): Promise<NamedBookRow[]> {
  const costFrom = await readCostFrom(prisma, orgId)
  const end = Prisma.sql`${period.to}::date + 1`, before = Prisma.sql`FILTER (WHERE x."date" < ${period.from}::date)`
  const [registers, sums] = await Promise.all([
    prisma.$queryRaw`
      SELECT x."role", x."objectId", COALESCE(SUM(x."amount") ${before}, 0)::text AS "opening", SUM(x."amount")::text AS "closing" FROM (
        SELECT CASE s."side" WHEN 'supplier' THEN CASE s."debtKind" WHEN 'debt' THEN 'supplier' ELSE 'advanceOut' END ELSE CASE s."debtKind" WHEN 'debt' THEN 'customer' ELSE 'advanceIn' END END AS "role", s."counterpartyId" AS "objectId", s."date", s."amount"
          FROM "erp_settlements" s WHERE s."organizationId" = ${orgId} AND s."legalEntityId" = ${entity.id} AND s."date" < ${end}
        UNION ALL SELECT 'money', c."bankAccountId", c."date", CASE c."direction" WHEN 'in' THEN c."amount" ELSE -c."amount" END
          FROM "erp_cash_entries" c WHERE c."organizationId" = ${orgId} AND c."legalEntityId" = ${entity.id} AND c."date" < ${end}
        ${costFrom ? Prisma.sql`UNION ALL SELECT 'stock', v."itemId", v."date", CASE v."direction" WHEN 'in' THEN v."amount" ELSE -v."amount" END
          FROM "wh_value_entries" v WHERE v."organizationId" = ${orgId} AND v."legalEntityId" = ${entity.id} AND v."date" < ${end}` : Prisma.empty}) x
       GROUP BY 1, 2` as Promise<RegisterSum[]>,
    readSums(orgId, { start: period.from, to: period.to, legalEntityId: entity.id }),
  ])
  const nameOf = new Map<string, string>()
  const sides: EntrySide[] = []
  for (const sum of sums) {
    for (const side of ["debit", "credit"] as const) {
      const { code, role, about } = sum[side]
      if (!code || (role !== "manual" && !isBookRole(role))) continue
      // «Касса» has nothing under it: it is the one place without an account of a bank.
      const object = about.find((one) => one.kind === "counterparties" || one.kind === "bankAccounts" || one.kind === "items")
      if (object?.id) nameOf.set(object.id, object.text)
      sides.push({ role, account: code, objectId: object?.id ?? "", before: sum.before, side, amount: sum.amount })
    }
  }
  const rows = bookCheck(registers, sides)
  const unnamed = rows.filter((row) => row.objectId && !nameOf.has(row.objectId))
  if (unnamed.length) {
    const kindOf = { money: "bankAccounts", goods: "items", suppliers: "counterparties", customers: "counterparties" } as const
    const ask = unnamed.map((row) => ({ kind: kindOf[row.section], id: row.objectId, text: "" }))
    const named = await nameAbouts(orgId, ask)
    for (const one of ask) nameOf.set(one.id, named(one).text)
  }
  return rows.map((row) => ({ ...row, name: nameOf.get(row.objectId) ?? "" }))
}
/** The report as it was asked for; without words — the month under way of the first organization. */
export async function bookReportOf(orgId: string, params: URLSearchParams): Promise<BookReport> {
  const [entities, now] = [await listLegalEntities(orgId), await organizationNow(orgId)]
  const month = now.slice(0, 7), organization = params.get("organization")
  const from = params.get("from") ?? first(month), to = params.get("to") ?? lastDayOf(month)
  if (!isDay(from) || !isDay(to) || from > to) throw new ErpRefusal("INVALID", 400, { field: "from" })
  const entity = organization === null ? entities[0] : entities.find((one) => one.id === organization)
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  return { from, to, legalEntityId: entity.id, legalEntityName: entity.name, rows: await readBookCheck(orgId, entity, { from, to }), notReflected: (await notReflected(orgId, entity, FIRST_DAY, to)).length }
}
async function books(orgId: string, entity: Place, month: string): Promise<MonthCheck> {
  const rows = (await readBookCheck(orgId, entity, { from: FIRST_DAY < first(month) ? first(month) : FIRST_DAY, to: lastDayOf(month) })).filter((row) => row.differsAtEnd)
  return { key: "books", state: rows.length ? "error" : "fine", count: rows.length, sum: rows.length ? money(rows.reduce((sum, row) => { const left = units(row.difference.closing); return sum + (left < 0n ? -left : left) }, 0n)) : null, day: null, documents: [], names: rows.slice(0, SHOWN_IN_CHECK).map((row) => row.name) }
}

export const booksDiffer = async (orgId: string, entity: Place, month: string) => (await books(orgId, entity, month)).state === "error"

/** Every check of a month, in the order of the rule. Those a month has nothing for are not in it (rule D-5.3). */
export async function readMonthChecks(orgId: string, entity: Place, month: string, now: string): Promise<MonthCheck[]> {
  const found = await Promise.all([drafts(orgId, entity, month), negative(orgId, entity, month), eqaime(orgId, entity, month), bankAndCash(orgId, entity, month), accounts(orgId, entity, month), books(orgId, entity, month), vat(orgId, entity, month, now), returns(orgId, entity, month), output(orgId, entity, month)])
  return found.flatMap((one) => one ?? [])
}
