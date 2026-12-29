/**
 * «Банковские выписки» and «Кассовые документы» in the database (ERP card 031, rules D-01–D-03): the documents of a
 * journal, and what the book of money says of each day — read from the book, so a document that is not posted stands in
 * the list and moves nothing. Only reading.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { readBankAccounts } from "@/lib/erp/bank-accounts-store"
import { BOOKS_CURRENCY, type BankAccountRow } from "@/lib/erp/bank-accounts"
import { wallClock } from "@/lib/erp/document-writes"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { dayFigures, MONEY_JOURNALS, type DayFigures, type MoneyJournal, type MoneyJournalName, type MoneyKind, type MoneyOperation, type MoneyRow } from "@/lib/erp/money-documents"
import { partOn, throughDeposit } from "@/lib/erp/payments"
import { organizationNow } from "@/lib/erp/organization-clock"

const units = (value: unknown) => toUnits(String(value ?? "0"), SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const isoDay = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)
export const MONEY_LIST_LIMIT = 500
/** How many points the little line of an account has. */
const TREND_DAYS = 14

export interface JournalFilter { legalEntityId?: string; bankAccountId?: string; /** «Получатель / Плательщик» (rule D-03). */ counterpartyId?: string; /** YYYY-MM-DD: the chosen day (rule D-02). */ day?: string }

interface BookDay { day: string; came: string; went: string }
/** What came and went by days, the oldest first: of one account, of all of them together, or of the cash desk. */
async function bookDays(orgId: string, journal: MoneyJournalName, filter: Pick<JournalFilter, "legalEntityId" | "bankAccountId">): Promise<BookDay[]> {
  return (await prisma.$queryRaw`
    SELECT to_char("date", 'YYYY-MM-DD') AS "day",
           COALESCE(SUM("amount") FILTER (WHERE "direction" = 'in'), 0)::text AS "came", COALESCE(SUM("amount") FILTER (WHERE "direction" = 'out'), 0)::text AS "went"
      FROM "erp_cash_entries"
     WHERE "organizationId" = ${orgId} AND ${journal === "cash" ? Prisma.sql`"bankAccountId" = ''` : Prisma.sql`"bankAccountId" <> ''`}
       AND (${filter.legalEntityId ?? ""} = '' OR "legalEntityId" = ${filter.legalEntityId ?? ""}) AND (${filter.bankAccountId ?? ""} = '' OR "bankAccountId" = ${filter.bankAccountId ?? ""})
     GROUP BY 1 ORDER BY 1`) as BookDay[]
}
/** Each asked day with its four figures; a day without a movement starts and ends with what was there. */
function figuresOn(book: readonly BookDay[], asked: readonly string[]): DayFigures[] {
  return [...new Set(asked)].sort().reverse().map((day) => {
    const before = book.filter((one) => one.day < day).reduce((sum, one) => sum + units(one.came) - units(one.went), 0n)
    const on = book.find((one) => one.day === day)
    return dayFigures(day, money(before), on?.came ?? "0", on?.went ?? "0")
  })
}

interface HeadRow {
  id: string; kind: string; number: string; date: Date; state: string; operation: string; amount: unknown; purpose: string; counterpartyId: string | null; personId: string | null
  paperNumber: string; paperDate: Date | null; bankAccountId: string | null; otherBankAccountId: string | null; legalEntityId: string; vatFromDeposit: boolean; currency: string; currencyAmount: unknown
}
const nameOf = async (rows: Promise<{ id: string; name: string }[]>) => new Map((await rows).map((one) => [one.id, one.name]))

export async function readMoneyJournal(orgId: string, journal: MoneyJournalName, filter: JournalFilter = {}): Promise<Omit<MoneyJournal, "mayWrite">> {
  const kinds: readonly MoneyKind[] = MONEY_JOURNALS[journal]
  const [found, book, now, met]: [HeadRow[], BookDay[], string, { counterpartyId: string | null }[]] = await Promise.all([
    prisma.erpDocument.findMany({
      where: {
        organizationId: orgId, ...(filter.legalEntityId ? { legalEntityId: filter.legalEntityId } : {}),
        OR: [
          ...(filter.bankAccountId ? [{ kind: { in: [...kinds] }, bankAccountId: filter.bankAccountId }, { kind: { in: [...kinds] }, otherBankAccountId: filter.bankAccountId, operation: { in: ["own_transfer", "currency_buy", "currency_sell"] } }, { kind: { in: [...kinds] }, otherBankAccountId: filter.bankAccountId, operation: { in: ["supplier_payment", "customer_payment"] }, vatFromDeposit: true }] : [{ kind: { in: [...kinds] } }]),
          // Cash taken to the bank or from it moves the account too: without it the money of the day would not add up.
          ...(journal === "bank" ? [{ kind: { in: [...MONEY_JOURNALS.cash] }, operation: { in: ["from_bank", "to_bank"] }, otherBankAccountId: filter.bankAccountId ?? { not: null } }] : []),
        ],
        ...(filter.counterpartyId ? { counterpartyId: filter.counterpartyId } : {}),
        ...(filter.day ? { date: { gte: new Date(`${filter.day}T00:00:00.000Z`), lte: new Date(`${filter.day}T23:59:59.000Z`) } } : {}),
      },
      orderBy: [{ date: "desc" }, { number: "desc" }], take: MONEY_LIST_LIMIT + 1,
      select: { id: true, kind: true, number: true, date: true, state: true, operation: true, amount: true, purpose: true, counterpartyId: true, personId: true, paperNumber: true, paperDate: true, bankAccountId: true, otherBankAccountId: true, legalEntityId: true, vatFromDeposit: true, currency: true, currencyAmount: true },
    }),
    bookDays(orgId, journal, filter),
    organizationNow(orgId),
    prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: { in: [...kinds] }, counterpartyId: { not: null } }, distinct: ["counterpartyId"], select: { counterpartyId: true } }),
  ])
  const shown = found.slice(0, MONEY_LIST_LIMIT)
  const ids = (values: (string | null)[]) => [...new Set(values.filter((one): one is string => Boolean(one)))]
  // A payment whose VAT goes through the deposit account is of two of them: the journal of one shows its part (rules D-31, D-31a).
  const divided = shown.filter((row) => row.otherBankAccountId && throughDeposit({ kind: row.kind as MoneyKind, operation: row.operation as MoneyOperation, vatFromDeposit: row.vatFromDeposit }))
  const lines: { documentId: string; amount: unknown; vatAmount: unknown }[] = filter.bankAccountId && divided.length ? await prisma.erpPaymentLine.findMany({ where: { organizationId: orgId, documentId: { in: divided.map((row) => row.id) } }, select: { documentId: true, amount: true, vatAmount: true } }) : []
  const here = (row: HeadRow) => {
    const whole = money(units(row.amount))
    if (!filter.bankAccountId || !divided.includes(row)) return { amount: whole }
    return { amount: partOn(filter.bankAccountId, { ...row, kind: row.kind as MoneyKind, amount: whole }, lines.filter((one) => one.documentId === row.id).map((one) => ({ amount: money(units(one.amount)), vatAmount: money(units(one.vatAmount)) }))), whole }
  }
  const [parties, entities, people] = await Promise.all([
    nameOf(prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids(met.map((row) => row.counterpartyId)) } }, select: { id: true, name: true } })),
    nameOf(prisma.erpLegalEntity.findMany({ where: { organizationId: orgId, id: { in: ids(shown.map((row) => row.legalEntityId)) } }, select: { id: true, name: true } })),
    // Money given to an employee stands in the journal by his name (card 047i).
    nameOf(prisma.erpPerson.findMany({ where: { organizationId: orgId, id: { in: ids(shown.map((row) => row.personId)) } }, select: { id: true, name: true } })),
  ])
  const rows: MoneyRow[] = shown.map((row) => ({
    id: row.id, kind: row.kind as MoneyKind, number: row.number, date: wallClock(row.date), state: row.state as MoneyRow["state"], operation: row.operation as MoneyOperation, ...here(row),
    purpose: row.purpose, counterpartyId: row.counterpartyId, counterpartyName: row.counterpartyId ? parties.get(row.counterpartyId) ?? "" : row.personId ? people.get(row.personId) ?? "" : "", paperNumber: row.paperNumber, paperDate: isoDay(row.paperDate),
    bankAccountId: row.bankAccountId, otherBankAccountId: row.otherBankAccountId, legalEntityId: row.legalEntityId, legalEntityName: entities.get(row.legalEntityId) ?? "",
    ...(row.currency === BOOKS_CURRENCY ? {} : { currency: row.currency, currencyAmount: money(units(row.currencyAmount)) }),
  }))
  const today = now.slice(0, 10)
  return {
    journal, rows, parties: [...parties].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "az")), more: found.length > MONEY_LIST_LIMIT, today,
    days: figuresOn(book, [filter.day ?? today, ...rows.map((row) => row.date.slice(0, 10))]),
    total: money(book.reduce((sum, one) => sum + units(one.came) - units(one.went), 0n)),
  }
}

export interface MoneyAccount extends BankAccountRow { /** What was on it at the end of each of the last days, the oldest first. */ trend: number[]; /** Of an account in currency (card 047j): what is on it in its own. */ currencyBalance?: string }
/** The accounts of the journal's first look: what is on each, and how it went. */
export async function readMoneyAccounts(orgId: string, legalEntityId?: string): Promise<MoneyAccount[]> {
  const accounts = await readBankAccounts(orgId, legalEntityId)
  const rows = (await prisma.$queryRaw`
    SELECT "bankAccountId", to_char("date", 'YYYY-MM-DD') AS "day", SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END)::text AS "net", SUM(CASE "direction" WHEN 'in' THEN "currencyAmount" ELSE -"currencyAmount" END)::text AS "own"
      FROM "erp_cash_entries" WHERE "organizationId" = ${orgId} AND "bankAccountId" <> '' GROUP BY 1, 2 ORDER BY 2`) as { bankAccountId: string; day: string; net: string; own: string }[]
  return accounts.map((account) => {
    let sum = 0n
    const ends = rows.filter((row) => row.bankAccountId === account.id).map((row) => { sum += units(row.net); return Number(money(sum)) })
    const own = rows.filter((row) => row.bankAccountId === account.id).reduce((all, row) => all + units(row.own), 0n)
    return { ...account, trend: ends.slice(-TREND_DAYS), ...(account.currency === BOOKS_CURRENCY ? {} : { currencyBalance: money(own) }) }
  })
}

/**
 * «На что ушли деньги»: the posted payments of a month by their articles, the largest first; a line of a divided payment may name
 * its own. Money moved between our own places went nowhere.
 */
export async function spentByItem(orgId: string, month: string, legalEntityId?: string): Promise<{ id: string; name: string; amount: string }[]> {
  const rows = (await prisma.$queryRaw`
    SELECT COALESCE(l."cashFlowItemId", d."cashFlowItemId", '') AS "id", COALESCE(i."name", '') AS "name", SUM(COALESCE(l."amount", d."amount"))::text AS "amount"
      FROM "erp_documents" d
      LEFT JOIN "erp_payment_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id"
      LEFT JOIN "erp_cash_flow_items" i ON i."organizationId" = d."organizationId" AND i."id" = COALESCE(l."cashFlowItemId", d."cashFlowItemId")
     WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND d."kind" IN ('bank_out', 'cash_out') AND d."operation" NOT IN ('own_transfer', 'cash_withdrawal', 'to_bank', 'currency_buy', 'currency_sell')
       AND to_char(d."date", 'YYYY-MM') = ${month} AND (${legalEntityId ?? ""} = '' OR d."legalEntityId" = ${legalEntityId ?? ""})
     GROUP BY 1, 2 ORDER BY SUM(COALESCE(l."amount", d."amount")) DESC, 2`) as { id: string; name: string; amount: string }[]
  return rows.map((row) => ({ ...row, amount: money(units(row.amount)) }))
}
