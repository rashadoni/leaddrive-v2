/**
 * «Закрытие месяца» in the database (ERP card 044; rules D-5.1–D-5.8): the operations of a month, what makes them «Необходимо повторить», and the closing itself,
 * which goes in parts — a month of a shop has thousands of documents. By FIFO an invoice says its cost at once, so the closing posts again, in the order
 * of their days, only the documents after the first one that was entered late (note 31), and «Корректировка стоимости» gives no entries.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { bringWear, takeBackWear } from "@/lib/erp/assets-store"
import { readCostFrom } from "@/lib/erp/cost-store"
import { bringRates, currenciesHeld, takeBackRates } from "@/lib/erp/currency-books"
import { rateOn } from "@/lib/erp/currency-rates-store"
import { asWallClock, inTransaction, nextNumber } from "@/lib/erp/document-writes"
import { ASSET_IN_KIND, ASSET_OUT_KIND, LANDED_KIND, MONTH_OPERATION_KIND, PRODUCTION_KIND, VAT_WRITEOFF_KIND, type BookKind } from "@/lib/erp/documents"
import { bringLateShares, takeBackLateShares } from "@/lib/erp/landed-shares-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { closingMoment, countsOf, MONTH_OPERATIONS, monthsBetween, monthStateOf, monthsToClose, partOfClosing, stateOf, waits, type KeptState, type MonthOperation, type OperationState } from "@/lib/erp/month-close"
import { BAN_OF_CHOICE, choiceOf, type BanChoice } from "@/lib/erp/change-ban"
import { readBans } from "@/lib/erp/change-ban-store"
import { stateWithChecks, type MonthCheck } from "@/lib/erp/month-checks"
import { isMonthSigned } from "@/lib/erp/month-compare-store"
import { booksDiffer, monthsWithoutAccounts, readMonthChecks } from "@/lib/erp/month-checks-store"
import { organizationClock } from "@/lib/erp/organization-clock"
import { bringOutputCost, takeBackOutputCost } from "@/lib/erp/output-cost-store"
import { bringProfit, profitToRepeat, takeBackProfit } from "@/lib/erp/profit-store"
import { postAgain, type CountedTo, type Refused } from "@/lib/erp/post-again"
import { lastDayOf, monthBy, monthsAround } from "@/lib/erp/vat-offset"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
export interface Closer { id: string; name: string }
/** A document the books refused; or, of the output cost, the group or the product it could not count: `name`, without a number. */
export interface MonthProblem { id: string; kind: BookKind; number: string; date: string; code: string; name?: string }
export interface MonthOperationRow {
  operation: MonthOperation; state: OperationState
  /** The day the first late document stands on: «начиная с …»; null — nothing came after the operation. */
  changedFrom: string | null
  executedAt: string | null; authorName: string
  /** «Регламентная операция» of it, «Показать проводки» opens them. */
  document: { id: string; number: string } | null
  problems: MonthProblem[]
}
export interface MonthRun { month: string; authorName: string; mine: boolean; done: number; total: number }
export interface MonthClose {
  legalEntityId: string; legalEntityName: string; month: string; months: { month: string; state: OperationState }[]
  state: OperationState; operations: MonthOperationRow[]; counts: Record<OperationState, number>
  /** The first month the books have; before it there is nothing to close. Null — nothing is written yet. */
  begins: string | null
  /** «Требуется пересчет начиная с периода …»: the first month something was entered in late. */
  recountFrom: string | null
  /** What «Закрыть» will go through, the asked month among them. */
  toClose: string[]
  /** Somebody is closing right now. */
  run: MonthRun | null
  /** Who may still change the month (card 046); null — everyone. */
  ban: { choice: BanChoice; until: string; setByName: string; setAt: string } | null
  /** «Месяц сверен» with the previous program stands (card 048, rule D-8.7); asked of a closed month. */
  compared: boolean | null
  /** The profit and its tax are counted here (card 047l), and no other program is asked for them. */
  countsProfit: boolean
  /** What is looked at before the month is closed (card 045); null — of a month that has not begun, or before the books. */
  checks: MonthCheck[] | null
}

const first = (month: string) => `${month}-01`
/** Somebody who has pressed and gone holds the others no longer than this. */
const STANDS_MS = 2 * 60_000
const PASSES = 5

/** Who presses, as the list and the refusal of another person name them. */
export async function closerOf(orgId: string, userId: string): Promise<Closer> {
  const user: { name: string | null } | null = await prisma.user.findFirst({ where: { organizationId: orgId, id: userId }, select: { name: true } })
  return { id: userId, name: user?.name ?? "" }
}

// What is there

interface KeptRow { month: string; operation: MonthOperation; state: KeptState; executedAt: Date; authorName: string; problems: MonthProblem[]; documentId: string | null; number: string | null; changedFrom: string | null }

/**
 * The days of the lines a posting wrote to the books of goods: a document moved to another day has the one it left among them. The month's own difference (card
 * 047b) stands on its last second and is the news of the month after it: nothing of its own month asks it.
 */
const linesOfGoods = Prisma.sql`(
  SELECT m."legalEntityId", m."date" FROM "wh_stock_moves" m WHERE m."organizationId" = p."organizationId" AND m."postingId" = p."id"
  UNION ALL SELECT v."legalEntityId", CASE WHEN w."kind" = ${MONTH_OPERATION_KIND} THEN v."date" + interval '1 second' ELSE v."date" END
    FROM "wh_value_entries" v JOIN "erp_documents" w ON w."organizationId" = v."organizationId" AND w."id" = v."documentId" WHERE v."organizationId" = p."organizationId" AND v."postingId" = p."id")`
/** Postings that came after a snapshot: by the snapshot itself, and by the clock — a base restored elsewhere counts its transactions anew. */
const after = (seen: Prisma.Sql, at: Prisma.Sql) => Prisma.sql`p."createdAt" > ${at} - interval '10 minutes' AND (p."createdAt" > ${at} OR NOT pg_visible_in_snapshot(p."txid", ${seen}))`

/**
 * What the output cost is made of costs too that move no goods: the wages of the workshop written by hand, a service, a new word about what stays in work (card
 * 047b). The days of these lines on the accounts of the workshop.
 */
const costsOfWorkshop = Prisma.sql`(
  SELECT f."legalEntityId", f."date" FROM "erp_facts" f WHERE f."organizationId" = p."organizationId" AND f."postingId" = p."id" AND f."account" LIKE '202%'
  UNION ALL SELECT e."legalEntityId", e."date" FROM "acc_entries" e WHERE e."organizationId" = p."organizationId" AND e."postingId" = p."id" AND (e."debit" LIKE '202%' OR e."credit" LIKE '202%'))`
/** The days of what a posting did in currency; the difference a month itself writes is the news of the month after it. */
const linesInCurrency = Prisma.sql`(
  SELECT q."legalEntityId", CASE WHEN w."kind" = ${MONTH_OPERATION_KIND} THEN q."date" + interval '1 second' ELSE q."date" END AS "date"
    FROM (SELECT s."organizationId", s."documentId", s."legalEntityId", s."date" FROM "erp_settlements" s WHERE s."organizationId" = p."organizationId" AND s."postingId" = p."id" AND s."currency" <> ''
          UNION ALL SELECT c."organizationId", c."documentId", c."legalEntityId", c."date" FROM "erp_cash_entries" c WHERE c."organizationId" = p."organizationId" AND c."postingId" = p."id" AND c."currency" <> '') q
    JOIN "erp_documents" w ON w."organizationId" = q."organizationId" AND w."id" = q."documentId")`
async function keptOf(db: Tx, orgId: string, legalEntityId: string): Promise<KeptRow[]> {
  const later = after(Prisma.sql`o."seen"`, Prisma.sql`o."executedAt"`)
  const rows = (await db.$queryRaw`
    SELECT to_char(o."month", 'YYYY-MM') AS "month", o."operation", o."state", o."executedAt", o."authorName", o."problems", o."documentId", d."number",
           CASE WHEN o."state" = 'cancelled' OR o."operation" = 'profit' THEN NULL ELSE to_char(LEAST(
             (SELECT MIN(l."date") FROM "erp_postings" p CROSS JOIN LATERAL ${linesOfGoods} l
               WHERE p."organizationId" = o."organizationId" AND ${later} AND l."legalEntityId" = o."legalEntityId" AND l."date" < o."month" + interval '1 month'),
             CASE WHEN o."operation" = 'output_cost' THEN (SELECT MIN(l."date") FROM "erp_postings" p CROSS JOIN LATERAL ${costsOfWorkshop} l
               WHERE p."organizationId" = o."organizationId" AND ${later} AND l."legalEntityId" = o."legalEntityId" AND l."date" < o."month" + interval '1 month'
                 AND NOT EXISTS (SELECT 1 FROM "erp_documents" w WHERE w."organizationId" = p."organizationId" AND w."id" = p."documentId" AND w."kind" = ${MONTH_OPERATION_KIND}
                                 -- The wear and the late shares of customs and carriage count too — unless this very closing wrote them before the operation (cards 047h, 047k).
                                 AND (w."operation" NOT IN ('wear', 'cost_adjustment') OR p."txid" = o."txid"))) END,
             CASE WHEN o."operation" = 'wear' THEN (SELECT MIN(w."date") FROM "erp_postings" p JOIN "erp_documents" w ON w."organizationId" = p."organizationId" AND w."id" = p."documentId" AND w."kind" IN (${ASSET_IN_KIND}, ${ASSET_OUT_KIND})
               WHERE p."organizationId" = o."organizationId" AND ${later} AND w."legalEntityId" = o."legalEntityId" AND w."date" < o."month" + interval '1 month') END,
             CASE WHEN o."operation" = 'wear' THEN (SELECT MIN(t."fromMonth")::timestamp FROM "erp_asset_terms" t JOIN "erp_assets" a ON a."organizationId" = t."organizationId" AND a."id" = t."assetId" AND a."legalEntityId" = o."legalEntityId"
               WHERE t."organizationId" = o."organizationId" AND t."fromMonth" <= o."month" AND t."updatedAt" > o."executedAt" - interval '10 minutes' AND NOT pg_visible_in_snapshot(t."txid", o."seen")) END,
             -- «Переоценка валюты» (card 047j): something in currency that came later, or another rate of the last day of the month.
             CASE WHEN o."operation" = 'rates' THEN (SELECT MIN(l."date") FROM "erp_postings" p CROSS JOIN LATERAL ${linesInCurrency} l
               WHERE p."organizationId" = o."organizationId" AND ${later} AND l."legalEntityId" = o."legalEntityId" AND l."date" < o."month" + interval '1 month'
                 -- The difference of the month before, written by this very closing, was there when the operation was carried out.
                 AND NOT (p."txid" = o."txid" AND EXISTS (SELECT 1 FROM "erp_documents" w WHERE w."organizationId" = p."organizationId" AND w."id" = p."documentId" AND w."kind" = ${MONTH_OPERATION_KIND}))) END,
             CASE WHEN o."operation" = 'rates' THEN (SELECT MIN(r."day")::timestamp FROM "erp_currency_rates" r WHERE r."organizationId" = o."organizationId" AND r."day" = (o."month" + interval '1 month' - interval '1 day')::date AND r."updatedAt" > o."executedAt") END,
             CASE WHEN o."operation" = 'output_cost' THEN (SELECT MIN(u."month")::timestamp FROM "erp_unfinished_work" u
               WHERE u."organizationId" = o."organizationId" AND u."legalEntityId" = o."legalEntityId" AND u."month" = o."month" AND u."updatedAt" > o."executedAt" - interval '10 minutes' AND NOT pg_visible_in_snapshot(u."txid", o."seen")) END
           ), 'YYYY-MM-DD') END AS "changedFrom"
      FROM "erp_month_operations" o LEFT JOIN "erp_documents" d ON d."organizationId" = o."organizationId" AND d."id" = o."documentId"
     WHERE o."organizationId" = ${orgId} AND o."legalEntityId" = ${legalEntityId} ORDER BY o."month"`) as KeptRow[]
  // Whether the result of a month still stands is counted, not told by times: an account under another rule or another word of a person changes it too (card 047l, rule D-15.7).
  const repeat = await profitToRepeat(db, orgId, legalEntityId, rows.filter((one) => one.operation === "profit" && one.state !== "cancelled").map((one) => one.month))
  return rows.map((one) => (one.operation === "profit" && one.state !== "cancelled" && repeat.has(one.month) ? { ...one, changedFrom: first(one.month) } : one))
}

/** The first month of the books, the first one goods stand in with a cost — before it there is nothing to adjust (rule D-5.3) — and the first one something was made in. */
interface Beginnings { books: string | null; goods: string | null; output: string | null; /** The first month a thing wears out in. */ wear: string | null; /** The first month with something in currency. */ rates: string | null; /** The first month customs or carriage made goods dearer in. */ landed: string | null; /** The first month whose result is carried to 801 (card 047l). */ profit: string | null }
async function beginningsOf(db: Tx, orgId: string, legalEntityId: string): Promise<Beginnings> {
  const profit: { from: Date } | null = await db.erpProfitSetting.findFirst({ where: { organizationId: orgId, legalEntityId }, select: { from: true } })
  const [[row], costFrom] = (await Promise.all([
    db.$queryRaw`
      SELECT (SELECT to_char(MIN(CASE WHEN d."kind" IN ('opening', 'opening_balance', 'settlement') OR d."kind" = ${ASSET_IN_KIND} AND d."operation" = 'owned' THEN d."date" + interval '1 day' ELSE d."date" END), 'YYYY-MM') FROM "erp_documents" d
               WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."state" = 'posted' AND d."kind" <> ${MONTH_OPERATION_KIND}) AS "books",
             (SELECT to_char(MIN(m."date"), 'YYYY-MM') FROM "wh_stock_moves" m WHERE m."organizationId" = ${orgId} AND m."legalEntityId" = ${legalEntityId}) AS "goods",
             (SELECT to_char(MIN(d."date"), 'YYYY-MM') FROM "erp_documents" d WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."state" = 'posted' AND d."kind" = ${PRODUCTION_KIND}) AS "output",
             (SELECT to_char(MIN(d."date") + interval '1 month', 'YYYY-MM') FROM "erp_documents" d WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."state" = 'posted' AND d."kind" = ${ASSET_IN_KIND}) AS "wear",
             (SELECT to_char(MIN(m."date"), 'YYYY-MM') FROM (SELECT MIN(s."date") AS "date" FROM "erp_settlements" s WHERE s."organizationId" = ${orgId} AND s."legalEntityId" = ${legalEntityId} AND s."currency" <> ''
                UNION ALL SELECT MIN(c."date") FROM "erp_cash_entries" c WHERE c."organizationId" = ${orgId} AND c."legalEntityId" = ${legalEntityId} AND c."currency" <> '') m) AS "rates",
             (SELECT to_char(MIN(d."date"), 'YYYY-MM') FROM "erp_documents" d WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."state" = 'posted' AND (d."kind" = ${LANDED_KIND} OR d."kind" = ${VAT_WRITEOFF_KIND} AND d."vatInCost")) AS "landed"`,
    readCostFrom(db, orgId),
  ])) as [Beginnings[], string | null]
  const cost = costFrom?.slice(0, 7) ?? null
  const costed = (month: string | null) => (month && cost ? (month > cost ? month : cost) : null)
  return { books: row.books, goods: costed(row.goods), output: costed(row.output), wear: row.wear, rates: row.rates, landed: costed(row.landed), profit: profit?.from.toISOString().slice(0, 7) ?? null }
}

const makes = (month: string, begins: Pick<Beginnings, "output">) => begins.output !== null && begins.output <= month
/** What the list of a month is made of: there is no adjustment of goods where no goods are (rule D-5.3), and nothing to count where nothing is made (rule D-5.16). */
const listOf = (month: string, begins: Beginnings): MonthOperation[] => MONTH_OPERATIONS.filter((one) => (one === "repost" ? true : one === "output_cost" ? makes(month, begins) : one === "wear" ? begins.wear !== null && begins.wear <= month : one === "rates" ? begins.rates !== null && begins.rates <= month : one === "profit" ? begins.profit !== null && begins.profit <= month : begins.goods !== null && begins.goods <= month))

function operationsOf(month: string, begins: Beginnings, kept: readonly KeptRow[], clock: (at: Date) => string): MonthOperationRow[] {
  return listOf(month, begins).map((operation) => {
    const row = kept.find((one) => one.month === month && one.operation === operation)
    const carried = row && row.state !== "cancelled" ? row : null
    return {
      operation, state: stateOf(row?.state ?? null, Boolean(row?.changedFrom)), changedFrom: carried?.changedFrom ?? null, executedAt: carried ? clock(carried.executedAt) : null, authorName: carried?.authorName ?? "",
      document: row?.documentId && row.number ? { id: row.documentId, number: row.number } : null, problems: carried?.problems ?? [],
    }
  })
}

interface RunRow { id: string; month: string; /** The month this part goes to; `seen` null — the part has not begun. */ through: string; operation: MonthOperation | null; from: string | null; after: CountedTo | null; seen: string | null; written: number; done: number; total: number; pass: number; problems: MonthProblem[]; authorId: string; authorName: string; startedAt: Date; stands: boolean }
const runOf = async (db: Tx, orgId: string, legalEntityId: string, lock = false): Promise<RunRow | null> => {
  const [row] = (await db.$queryRaw`
    SELECT "id", to_char("month", 'YYYY-MM') AS "month", to_char(COALESCE("through", "month"), 'YYYY-MM') AS "through", "operation", to_char("from", 'YYYY-MM-DD"T"HH24:MI:SS') AS "from", "after", "seen"::text AS "seen", "written", "done", "total", "pass", "problems", "authorId", "authorName", "startedAt",
           "touchedAt" > CURRENT_TIMESTAMP::timestamp(3) - ${STANDS_MS} * interval '1 millisecond' AS "stands"
      FROM "erp_month_runs" WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${legalEntityId} ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`) as RunRow[]
  return row ?? null
}

/** Every month from the first one of the books to `to`, with what it is now. */
function statesThrough(to: string, begins: Beginnings, kept: readonly KeptRow[], clock: (at: Date) => string) {
  return monthsBetween(begins.books ?? to, to).map((month) => ({ month, state: monthStateOf(operationsOf(month, begins, kept, clock)) }))
}

export async function readMonthClose(orgId: string, entity: { id: string; name: string }, asked: string | null, userId = ""): Promise<MonthClose> {
  const [clock, kept, begins, run] = await Promise.all([organizationClock(orgId), keptOf(prisma, orgId, entity.id), beginningsOf(prisma, orgId, entity.id), runOf(prisma, orgId, entity.id)])
  const now = clock(new Date())
  const states = statesThrough(now.slice(0, 7), begins, kept, clock)
  // The screen opens with the earliest month that is over and waits, or the last that is over.
  const month = asked ?? states.find((one) => one.month < now.slice(0, 7) && waits(one.state))?.month ?? monthBy(now.slice(0, 7), begins.books !== null && begins.books < now.slice(0, 7) ? -1 : 0)
  const operations = operationsOf(month, begins, kept, clock)
  const checks = begins.books !== null && month >= begins.books && month <= now.slice(0, 7) ? await readMonthChecks(orgId, entity, month, now) : null
  const state = stateWithChecks(operations, checks ?? [])
  const changed = kept.flatMap((one) => one.changedFrom ?? []).sort()[0]
  const bans = await readBans(orgId, entity.id), choice = choiceOf(bans, month)
  const ban = choice && bans.find((one) => { const { section, scope } = BAN_OF_CHOICE[choice]; return one.scope === scope && (one.section === section || (choice === "nobody" && one.section === "accounting")) && one.until >= lastDayOf(month) })
  const around = monthsAround(month, now), unset = await monthsWithoutAccounts(orgId, entity.id, around)
  const stateIn = (one: string) => { const own = states.find((other) => other.month === one)?.state ?? monthStateOf(operationsOf(one, begins, kept, clock)); return own === "done" && unset.has(one) ? "failed" : own }
  return {
    legalEntityId: entity.id, legalEntityName: entity.name, month,
    months: around.map((one) => ({ month: one, state: one === month ? state : stateIn(one) })),
    state, ban: ban && choice ? { choice, until: ban.until, setByName: ban.setByName, setAt: ban.setAt } : null, compared: state === "done" ? await isMonthSigned(orgId, entity, month) : null, operations, countsProfit: listOf(month, begins).includes("profit"), checks, counts: countsOf(operations), begins: begins.books, recountFrom: changed?.slice(0, 7) ?? null,
    toClose: month > now.slice(0, 7) ? [] : monthsToClose(states.length && states[0].month <= month ? states : [...statesThrough(month, begins, kept, clock)], month),
    run: run?.stands ? { month: run.month, authorName: run.authorName, mine: run.authorId === userId, done: run.done, total: run.total } : null,
  }
}

/** The first month up to `month` that is not «Выполнено», and what is wrong with it; null — all of them are (rule D-6.5a). */
export async function whyNotDone(orgId: string, entity: { id: string; name: string }, month: string): Promise<{ month: string; why: "open" | "repeat" | "failed" | "accounts" | "books" } | null> {
  const [clock, kept, begins] = await Promise.all([organizationClock(orgId), keptOf(prisma, orgId, entity.id), beginningsOf(prisma, orgId, entity.id)])
  if (begins.books === null) return { month, why: "open" }
  if (month < begins.books) return null
  const unset = await monthsWithoutAccounts(orgId, entity.id, [begins.books, month])
  for (const one of statesThrough(month, begins, kept, clock)) {
    if (one.state !== "done") return { month: one.month, why: one.state === "repeat" || one.state === "failed" ? one.state : "open" }
    if (unset.has(one.month)) return { month: one.month, why: "accounts" }
  }
  // The books stand beside the entries from the first day on: what differs in any month differs at the end of the last.
  return (await booksDiffer(orgId, entity, month)) ? { month, why: "books" } : null
}

// The closing

/**
 * The day from which the documents have to ask the batches anew to close `month`: the earliest one something was entered on after a document of a later day. A
 * posting the closing of its own month has seen is no news to that month, and still is to the ones after it: from the first month that has not seen it, when that
 * one had documents already; a month whose documents were refused has seen nothing, and they are tried again. Null — everything was entered in its turn, and
 * nothing is posted again.
 */
async function lateFrom(db: Tx, orgId: string, legalEntityId: string, month: string, costFrom: string | null): Promise<string | null> {
  if (!costFrom || costFrom.slice(0, 7) > month) return null
  const [row] = (await db.$queryRaw`
    SELECT to_char(MIN(GREATEST(p."day", n."month")), 'YYYY-MM-DD"T"HH24:MI:SS') AS "from"
      FROM (SELECT * FROM (
              SELECT q."day", q."createdAt", q."txid", MAX(q."last") OVER (ORDER BY q."createdAt", q."id" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS "before"
                FROM (SELECT p."id", p."createdAt", p."txid", MIN(l."date") AS "day", MAX(l."date") AS "last" FROM "erp_postings" p CROSS JOIN LATERAL ${linesOfGoods} l
                       WHERE p."organizationId" = ${orgId} AND l."legalEntityId" = ${legalEntityId} GROUP BY p."id", p."createdAt", p."txid") q) w WHERE w."before" > w."day") p
      CROSS JOIN LATERAL (
        SELECT MIN(m)::timestamp AS "month" FROM generate_series(date_trunc('month', p."day"), ${first(month)}::timestamp, interval '1 month') m
          LEFT JOIN "erp_month_operations" o ON o."organizationId" = ${orgId} AND o."legalEntityId" = ${legalEntityId} AND o."month" = m::date AND o."operation" = 'repost' AND o."state" = 'done'
         WHERE o."seen" IS NULL OR ${after(Prisma.sql`o."seen"`, Prisma.sql`o."executedAt"`)}) n
     WHERE n."month" IS NOT NULL AND p."before" > GREATEST(p."day", n."month")`) as { from: string | null }[]
  const start = `${costFrom}T00:00:00`
  return row.from === null ? null : row.from > start ? row.from : start
}
/** The documents a closing posts again: of this organization, from the day to the end of the month. */
const between = (legalEntityId: string, from: string, month: string) => Prisma.sql`d."legalEntityId" = ${legalEntityId} AND d."date" >= ${from}::timestamp AND d."date" < ${first(monthBy(month, 1))}::date`

export interface MonthProgress { closed: string[] | null; done: number; total: number; /** The month the part under way goes to. */ month: string }

async function openRun(tx: Tx, orgId: string, by: Closer, asked: { legalEntityId: string; month: string; operation: MonthOperation | null }): Promise<RunRow> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_month_run:${orgId}:${asked.legalEntityId}`}))`
  const run = await runOf(tx, orgId, asked.legalEntityId, true)
  if (run?.stands && run.authorId !== by.id) throw new ErpRefusal("MONTH_BUSY", 409, { by: run.authorName, month: run.month })
  if (run && run.authorId === by.id && run.month === asked.month && run.operation === asked.operation) return run.seen === null ? beginPass(tx, orgId, by, asked, { id: run.id, pass: 1, from: null, through: run.through }) : run
  const through = asked.operation ? asked.month : await partAfter(tx, orgId, asked, "")
  return beginPass(tx, orgId, by, asked, { id: run?.id ?? randomUUID(), pass: 1, from: null, through, anew: true })
}
/** The month the next part of a closing goes to, after the one that is closed. */
async function partAfter(tx: Tx, orgId: string, asked: { legalEntityId: string; month: string }, after: string): Promise<string> {
  const [clock, kept, begins] = [await organizationClock(orgId), await keptOf(tx, orgId, asked.legalEntityId), await beginningsOf(tx, orgId, asked.legalEntityId)]
  return partOfClosing(statesThrough(asked.month, begins, kept, clock).filter((one) => waits(one.state)).map(({ month }) => ({ month, makes: makes(month, begins) || (begins.landed !== null && begins.landed <= month) })), asked.month, after)
}
/** A pass through the documents: `seen` is what was there before it, so that a document entered meanwhile is noticed. */
async function beginPass(tx: Tx, orgId: string, by: Closer, asked: { legalEntityId: string; month: string; operation: MonthOperation | null }, at: { id: string; pass: number; from: string | null; through: string; /** The first part of a closing. */ anew?: boolean }): Promise<RunRow> {
  const costFrom = await readCostFrom(tx, orgId)
  const late = asked.operation && asked.operation !== "repost" ? null : await lateFrom(tx, orgId, asked.legalEntityId, at.through, costFrom)
  const from = at.from && (!late || at.from < late) ? at.from : late
  const [{ count: total }] = from ? ((await tx.$queryRaw`SELECT COUNT(*)::int AS "count" FROM "erp_documents" d WHERE d."organizationId" = ${orgId} AND d."state" = 'posted' AND ${between(asked.legalEntityId, from, at.through)}
      AND EXISTS (SELECT 1 FROM "wh_stock_moves" m WHERE m."organizationId" = d."organizationId" AND m."documentId" = d."id" UNION ALL SELECT 1 FROM "wh_value_entries" v WHERE v."organizationId" = d."organizationId" AND v."documentId" = d."id")`) as { count: number }[]) : [{ count: 0 }]
  await tx.$executeRaw`
    INSERT INTO "erp_month_runs" ("organizationId", "legalEntityId", "id", "month", "through", "operation", "from", "after", "seen", "written", "done", "total", "pass", "problems", "authorId", "authorName", "startedAt", "touchedAt")
    VALUES (${orgId}, ${asked.legalEntityId}, ${at.id}, ${first(asked.month)}::date, ${first(at.through)}::date, ${asked.operation}, ${from}::timestamp, NULL, pg_current_snapshot(), 0, 0, ${total}, ${at.pass}, '[]', ${by.id}, ${by.name}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT ("organizationId", "legalEntityId") DO UPDATE SET "id" = EXCLUDED."id", "month" = EXCLUDED."month", "through" = EXCLUDED."through", "operation" = EXCLUDED."operation", "from" = EXCLUDED."from", "after" = NULL, "seen" = EXCLUDED."seen", "written" = 0, "done" = 0,
      "total" = EXCLUDED."total", "pass" = EXCLUDED."pass", "problems" = '[]', "authorId" = EXCLUDED."authorId", "authorName" = EXCLUDED."authorName", "startedAt" = CASE WHEN ${at.anew ?? false} THEN CURRENT_TIMESTAMP ELSE "erp_month_runs"."startedAt" END, "touchedAt" = CURRENT_TIMESTAMP`
  return (await runOf(tx, orgId, asked.legalEntityId))!
}

/**
 * One part of «Выполнить закрытие месяца»: so many documents posted again, and when none is left — the operations of every month that waited, the earliest
 * first. The screen asks again while `closed` is null.
 */
export async function closeMonth(orgId: string, by: Closer, asked: { legalEntityId: string; month: string; operation?: MonthOperation }): Promise<MonthProgress> {
  const want = { legalEntityId: asked.legalEntityId, month: asked.month, operation: asked.operation ?? null }
  await checkPlace(orgId, want)
  if (!want.operation || want.operation === "rates") await askRates(orgId, want)
  await ensureAccountRules(orgId)
  const run = await inTransaction((tx: Tx) => openRun(tx, orgId, by, want))
  let { after: cursor, problems, written, done } = run
  let left = 0
  if (run.from && !(run.done > 0 && !cursor)) {
    const [{ seen }] = (await prisma.$queryRaw`SELECT pg_current_snapshot()::text AS "seen"`) as { seen: string }[]
    const part = await postAgain(orgId, by.id, between(want.legalEntityId, run.from, run.through), cursor)
    const [{ count }] = part.ids.length ? ((await prisma.$queryRaw`
      SELECT COUNT(*)::int AS "count" FROM "erp_postings" p WHERE p."organizationId" = ${orgId} AND p."documentId" IN (${Prisma.join(part.ids)}) AND NOT pg_visible_in_snapshot(p."txid", ${seen}::pg_snapshot)`) as { count: number }[]) : [{ count: 0 }]
    problems = [...problems, ...part.failed.map(({ id, kind, number, date, code }: Refused) => ({ id, kind, number, date, code }))]
    written += count
    done += part.done
    cursor = part.next
    left = part.left
    await prisma.$executeRaw`
      UPDATE "erp_month_runs" SET "after" = ${cursor ? JSON.stringify(cursor) : null}::jsonb, "written" = ${written}, "done" = ${done}, "problems" = ${JSON.stringify(problems)}::jsonb, "touchedAt" = CURRENT_TIMESTAMP
       WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${want.legalEntityId} AND "id" = ${run.id}`
  }
  if (left > 0) return { closed: null, done, total: Math.max(run.total, done + left), month: run.through }
  return finish(orgId, by, want, { ...run, written, problems, done })
}

/** The rates of the last days of the months a closing goes through: asked of the bank before the transaction, which never waits for the network. */
async function askRates(orgId: string, asked: { legalEntityId: string; month: string }): Promise<void> {
  const [clock, kept, begins, held] = await Promise.all([organizationClock(orgId), keptOf(prisma, orgId, asked.legalEntityId), beginningsOf(prisma, orgId, asked.legalEntityId), currenciesHeld(prisma, orgId, asked.legalEntityId)])
  if (!held.length) return
  const months = monthsBetween(begins.rates ?? asked.month, asked.month).filter((month) => operationsOf(month, begins, kept, clock).some((one) => one.operation === "rates" && waits(one.state)))
  for (const month of months) for (const currency of held) await rateOn(orgId, currency, lastDayOf(month))
}

async function finish(orgId: string, by: Closer, asked: { legalEntityId: string; month: string; operation: MonthOperation | null }, run: RunRow): Promise<MonthProgress> {
  const clock = await organizationClock(orgId), { through } = run
  const { closed, documents, failed: refused, over } = await inTransaction(async (tx: Tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_month_run:${orgId}:${asked.legalEntityId}`}))`
    const stands = await runOf(tx, orgId, asked.legalEntityId, true)
    if (!stands || stands.id !== run.id) throw new ErpRefusal("MONTH_BUSY", 409, { by: stands?.authorName ?? "", month: stands?.month ?? asked.month })
    // One statement, one look: what came since the pass began, and the snapshot the operations will be told by.
    const [now] = (await tx.$queryRaw`
      SELECT pg_current_snapshot()::text AS "seen", (
        SELECT COUNT(*)::int FROM "erp_postings" p WHERE p."organizationId" = ${orgId} AND NOT pg_visible_in_snapshot(p."txid", ${run.seen}::pg_snapshot)
           AND EXISTS (SELECT 1 FROM ${linesOfGoods} l WHERE l."legalEntityId" = ${asked.legalEntityId} AND l."date" < ${first(monthBy(through, 1))}::date)) AS "came"`) as { seen: string; came: number }[]
    if (now.came > run.written && run.pass < PASSES) {
      await beginPass(tx, orgId, by, asked, { id: run.id, pass: run.pass + 1, from: run.from, through })
      return { closed: null, documents: [] as { id: string; number: string; month: string }[], failed: 0, over: false }
    }
    const [kept, begins] = [await keptOf(tx, orgId, asked.legalEntityId), await beginningsOf(tx, orgId, asked.legalEntityId)]
    const months = monthsBetween(begins.books && begins.books < through ? begins.books : through, through)
    const names: string[] = [], documents: { id: string; number: string; month: string }[] = []
    let failures = 0, wrote = false
    for (const month of months) {
      // What an earlier part of this very closing has carried out stays as it came out: refused documents of it are not «done» because this part met none.
      if (kept.some((one) => one.month === month && one.executedAt >= stands.startedAt)) continue
      const list = operationsOf(month, begins, kept, clock).filter((one) => waits(one.state) && (!asked.operation || (one.operation === asked.operation && (month === asked.month || asked.operation === "repost"))))
      const todo = list.map((one) => one.operation)
      // What wore out in the workshop is a cost of what it made: the wear written anew asks for the output cost anew, in the same press.
      if (!asked.operation && todo.includes("wear") && makes(month, begins) && !todo.includes("output_cost")) todo.push("output_cost")
      // The result stands on every operation before it, and the tax of a month on the months before: what this press has written anew asks for it in the same press.
      if (!asked.operation && !todo.includes("profit") && listOf(month, begins).includes("profit") && (todo.length > 0 || (wrote && (await profitToRepeat(tx, orgId, asked.legalEntityId, [month])).size > 0))) todo.push("profit")
      wrote ||= todo.length > 0
      for (const operation of todo) {
        const document = operation === "repost" ? null : await documentOf(tx, orgId, by.id, asked.legalEntityId, month, operation)
        if (document) documents.push({ ...document, month })
        const failed: MonthProblem[] = operation === "repost" ? run.problems.filter((one) => one.date.slice(0, 7) === month) : operation === "output_cost" && document
          ? (await bringOutputCost(tx, orgId, by.id, document.id, { legalEntityId: asked.legalEntityId, month }, clock(new Date()))).map((one) => ({ id: one.id, kind: PRODUCTION_KIND, number: "", name: one.name, date: lastDayOf(month), code: one.code })) : []
        if (operation === "rates" && document) failed.push(...(await bringRates(tx, orgId, by.id, document.id, { legalEntityId: asked.legalEntityId, month }, clock(new Date()))).map((currency): MonthProblem => ({ id: document.id, kind: MONTH_OPERATION_KIND, number: "", name: currency, date: lastDayOf(month), code: "RATE_NEEDED" })))
        if (operation === "cost_adjustment" && document) await bringLateShares(tx, orgId, by.id, document.id, { legalEntityId: asked.legalEntityId, month }, clock(new Date()))
        if (operation === "profit" && document) await bringProfit(tx, orgId, by.id, document.id, { legalEntityId: asked.legalEntityId, month }, clock(new Date()))
        if (operation === "wear" && document) await bringWear(tx, orgId, by.id, document.id, { legalEntityId: asked.legalEntityId, month }, clock(new Date()))
        failures += failed.length
        await tx.$executeRaw`
          INSERT INTO "erp_month_operations" ("organizationId", "legalEntityId", "month", "operation", "state", "documentId", "seen", "problems", "authorId", "authorName", "executedAt")
          VALUES (${orgId}, ${asked.legalEntityId}, ${first(month)}::date, ${operation}, ${failed.length ? "failed" : "done"}, ${document?.id ?? null}, ${now.seen}::pg_snapshot, ${JSON.stringify(failed)}::jsonb, ${by.id}, ${by.name}, CURRENT_TIMESTAMP)
          ON CONFLICT ("organizationId", "legalEntityId", "month", "operation") DO UPDATE SET "state" = EXCLUDED."state", "documentId" = EXCLUDED."documentId", "seen" = EXCLUDED."seen", "problems" = EXCLUDED."problems",
            "authorId" = EXCLUDED."authorId", "authorName" = EXCLUDED."authorName", "executedAt" = EXCLUDED."executedAt", "txid" = pg_current_xact_id()`
      }
      if (list.length) names.push(month)
    }
    const last = asked.operation !== null || through >= asked.month
    // The next part begins with the next request: the documents of the months after ask the batches as this one has left them.
    if (last) await tx.erpMonthRun.deleteMany({ where: { organizationId: orgId, legalEntityId: asked.legalEntityId } })
    else await tx.$executeRaw`UPDATE "erp_month_runs" SET "through" = ${first(await partAfter(tx, orgId, asked, through))}::date, "seen" = NULL, "from" = NULL, "after" = NULL, "touchedAt" = CURRENT_TIMESTAMP WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${asked.legalEntityId}`
    return { closed: names, documents, failed: failures, over: last }
  })
  if (!closed) return { closed: null, done: 0, total: run.total, month: through }
  for (const month of closed) {
    await logAudit(orgId, "update", "erp_month_close", asked.legalEntityId, month, { newValue: { month, operation: asked.operation ?? "all", document: documents.find((one) => one.month === month)?.number ?? "", failed: refused }, userId: by.id })
  }
  return { closed: over ? closed : null, done: run.done, total: Math.max(run.total, run.done), month: through }
}

/** «Регламентная операция» of the month: the one that is there is posted again under its own number, or a new one is made. */
async function documentOf(tx: Tx, orgId: string, userId: string, legalEntityId: string, month: string, operation: MonthOperation): Promise<{ id: string; number: string }> {
  const date = asWallClock(closingMoment(month))
  const stood: { id: string; number: string } | null = await tx.erpDocument.findFirst({ where: { organizationId: orgId, legalEntityId, kind: MONTH_OPERATION_KIND, operation, date, state: { not: "marked" } }, select: { id: true, number: true } })
  if (stood) {
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: stood.id }, data: { state: "posted", updatedAt: new Date() } })
    return stood
  }
  const year = Number(month.slice(0, 4))
  return tx.erpDocument.create({
    data: { organizationId: orgId, kind: MONTH_OPERATION_KIND, operation, legalEntityId, number: await nextNumber(tx, orgId, legalEntityId, MONTH_OPERATION_KIND, year), numberYear: year, date, state: "posted", priceMode: "in_sum", authorId: userId },
    select: { id: true, number: true },
  })
}

async function checkPlace(orgId: string, asked: { legalEntityId: string; month: string; operation: MonthOperation | null }): Promise<void> {
  if (!(await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: asked.legalEntityId }, select: { id: true } }))) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  const clock = await organizationClock(orgId)
  if (asked.month > clock(new Date()).slice(0, 7)) throw new ErpRefusal("MONTH_AHEAD", 409, { field: "month" })
  if (!asked.operation) return
  const [kept, begins] = await Promise.all([keptOf(prisma, orgId, asked.legalEntityId), beginningsOf(prisma, orgId, asked.legalEntityId)])
  const list = operationsOf(asked.month, begins, kept, clock)
  if (!list.some((one) => one.operation === asked.operation)) throw new ErpRefusal("MONTH_OPERATION_ABSENT", 409, { operation: asked.operation })
  // The adjustment stands on what the documents cost: they are counted before it (the order of the list, rule D-5.1).
  const before = asked.operation === "repost" ? undefined : list.slice(0, list.findIndex((one) => one.operation === asked.operation)).find((one) => one.state !== "done")
  if (before) throw new ErpRefusal("MONTH_ORDER", 409, { operation: before.operation })
  // What a month made costs what its materials cost, and those come from the months before it: they are closed first (rules D-5.6, D-5.16).
  // So is the tax: it is the one of the year less what the months before have counted (rule D-15.3).
  if (asked.operation !== "output_cost" && asked.operation !== "profit") return
  const { operation } = asked
  const open = operation === "profit" ? monthsBetween(begins.profit ?? asked.month, monthBy(asked.month, -1)).find((month) => operationsOf(month, begins, kept, clock).some((one) => one.operation === "profit" && waits(one.state)))
    : statesThrough(monthBy(asked.month, -1), begins, kept, clock).find((one) => one.month < asked.month && waits(one.state) && makes(one.month, begins))?.month
  if (open) throw new ErpRefusal("MONTH_ORDER", 409, { operation, month: open })
}

// «Отменить операцию»

/** Its document stays in the list, not posted, with its number and its month (rules D-5.8, D-5.9a); the documents of the month are not touched. */
export async function cancelOperations(orgId: string, by: Closer, asked: { legalEntityId: string; month: string; operations: readonly MonthOperation[] }): Promise<void> {
  await checkPlace(orgId, { ...asked, operation: null })
  // Documents posted again stay posted: there is nothing of theirs to take back.
  const operations = asked.operations.filter((one) => one !== "repost")
  if (!operations.length) throw new ErpRefusal("MONTH_OPERATION_ABSENT", 409, { operation: "repost" })
  const cancelled = await inTransaction(async (tx: Tx) => { await holdClosing(tx, orgId, by, asked.legalEntityId); return cancelIn(tx, orgId, by, { ...asked, operations }) })
  if (cancelled.length) await logAudit(orgId, "update", "erp_month_close", asked.legalEntityId, asked.month, { newValue: { month: asked.month, cancelled }, userId: by.id })
}
/** Nobody else is closing: what is taken back is not being carried out at this moment. */
export async function holdClosing(tx: Tx, orgId: string, by: Closer, legalEntityId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_month_run:${orgId}:${legalEntityId}`}))`
  const run = await runOf(tx, orgId, legalEntityId, true)
  if (run?.stands && run.authorId !== by.id) throw new ErpRefusal("MONTH_BUSY", 409, { by: run.authorName, month: run.month })
}
export async function cancelIn(tx: Tx, orgId: string, by: Closer, asked: { legalEntityId: string; month: string; operations: readonly MonthOperation[] }): Promise<string[]> {
  const where = { organizationId: orgId, legalEntityId: asked.legalEntityId, month: new Date(`${first(asked.month)}T00:00:00Z`), operation: { in: asked.operations }, state: { not: "cancelled" } }
  const rows: { documentId: string | null; operation: string }[] = await tx.erpMonthOperation.findMany({ where, select: { documentId: true, operation: true } })
  const ids = rows.flatMap((row) => row.documentId ?? [])
  // Its entries go with it: what was made stands at the planned price again (rule D-5.16).
  const counted = rows.find((row) => row.operation === "output_cost")?.documentId
  if (counted) await takeBackOutputCost(tx, orgId, by.id, counted, { legalEntityId: asked.legalEntityId, month: asked.month }, (await organizationClock(orgId))(new Date()))
  const adjusted = rows.find((row) => row.operation === "cost_adjustment")?.documentId
  if (adjusted) await takeBackLateShares(tx, orgId, by.id, adjusted, { month: asked.month }, (await organizationClock(orgId))(new Date()))
  const worn = rows.find((row) => row.operation === "wear")?.documentId
  if (worn) await takeBackWear(tx, orgId, by.id, worn, { month: asked.month }, (await organizationClock(orgId))(new Date()))
  const carried = rows.find((row) => row.operation === "profit")?.documentId
  if (carried) await takeBackProfit(tx, orgId, by.id, carried, { month: asked.month }, (await organizationClock(orgId))(new Date()))
  const brought = rows.find((row) => row.operation === "rates")?.documentId
  if (brought) await takeBackRates(tx, orgId, by.id, brought, { month: asked.month }, (await organizationClock(orgId))(new Date()))
  if (ids.length) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id: { in: ids } }, data: { state: "draft", updatedAt: new Date() } })
  await tx.erpMonthOperation.updateMany({ where, data: { state: "cancelled", problems: [], authorId: by.id, authorName: by.name, executedAt: new Date() } })
  return rows.map((row) => row.operation)
}

/** «Отменить закрытие месяца» (rules D-5.9, D-5.9a): everything carried out for the month, at once; its documents posted again stay so. */
export const cancelMonth = (orgId: string, by: Closer, asked: { legalEntityId: string; month: string }) => cancelOperations(orgId, by, { ...asked, operations: MONTH_OPERATIONS })

/** The months closed from this one on, of those that have something to carry out anew: a document of this month changes what they count (rule D-6.8). */
export async function closedFrom(orgId: string, legalEntityId: string, month: string): Promise<string[]> {
  const kept = await keptOf(prisma, orgId, legalEntityId)
  return [...new Set(kept.filter((one) => one.month >= month && one.operation !== "repost" && one.state !== "cancelled").map((one) => one.month))].sort()
}

/** The month a «Регламентная операция» opens in. */
export async function placeOfOperation(orgId: string, id: string): Promise<{ legalEntityId: string; month: string } | null> {
  const row: { legalEntityId: string; date: Date } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id, kind: MONTH_OPERATION_KIND }, select: { legalEntityId: true, date: true } })
  return row && { legalEntityId: row.legalEntityId, month: row.date.toISOString().slice(0, 7) }
}
