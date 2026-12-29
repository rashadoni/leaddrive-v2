/**
 * «Прибыль и налог на прибыль» in the database (ERP card 047l; rules D-15.1–D-15.8): the accounts of income and expense month by month, what a person said of them, the
 * entries of the closing, and what the screen shows — all of it counted by profit.ts from one reading of the entries.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { closedFor, readBans } from "@/lib/erp/change-ban-store"
import { bannedUntil } from "@/lib/erp/change-ban"
import { readChart } from "@/lib/erp/chart-store"
import { inTransaction } from "@/lib/erp/document-writes"
import { MONTH_OPERATION_KIND } from "@/lib/erp/documents"
import { FIRST_DAY } from "@/lib/erp/entries-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { NO_MONEY, type EntryLine, type MoneyLines } from "@/lib/erp/money-books"
import { closingMoment, monthsBetween, type KeptState } from "@/lib/erp/month-close"
import { aboutKey } from "@/lib/erp/operations"
import { bringBookTo } from "@/lib/erp/posting-store"
import { BY_ARTICLE, closingLines, ladderOf, monthsToRepeat, partsOf, PROFIT_TAX_ACCOUNT, taxDebt, taxOfMonth, taxUpTo, USUAL_RATE, rateOn, type Ladder, type ProfitAction, type ProfitNote, type ProfitSettings, type ResultPart, type ResultRow, type RetainedAccount, type TaxCount } from "@/lib/erp/profit"
import { lastDayOf } from "@/lib/erp/vat-offset"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Db = any
export interface ProfitPlace { legalEntityId: string; month: string }

const first = (month: string) => new Date(`${month}-01T00:00:00.000Z`)
const monthOf = (day: Date) => day.toISOString().slice(0, 7)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? 0), SCALE.money), SCALE.money)

/** Every account of income and expense, 801, the tax — and whatever the closing itself has written —, a month at a time, to a day. */
export async function readResult(db: Db, orgId: string, legalEntityId: string, to: string): Promise<ResultRow[]> {
  return db.$queryRaw`
    SELECT x."month", x."account", CASE WHEN x."account" ~ '^(711|712|721)' THEN x."article" ELSE '' END AS "article", x."closing", SUM(x."sum")::text AS "sum"
      FROM (SELECT to_char(r."date", 'YYYY-MM') AS "month", v."account", COALESCE(r."costItemId", '') AS "article", false AS "closing", v."sign" * r."amount" AS "sum"
              FROM acc_reflection(${orgId}, ${FIRST_DAY}::date, ${to}::date) r CROSS JOIN LATERAL (VALUES (r."debit", 1), (r."credit", -1)) v("account", "sign")
             WHERE r."legalEntityId" = ${legalEntityId} AND r."debit" IS NOT NULL AND r."credit" IS NOT NULL
            UNION ALL
            SELECT to_char(e."date", 'YYYY-MM'), v."account", COALESCE((SELECT a ->> 'id' FROM jsonb_array_elements(v."about") a WHERE a ->> 'kind' = 'costItems' LIMIT 1), ''), NOT e."manual", v."sign" * e."amount"
              FROM "acc_entries" e CROSS JOIN LATERAL (VALUES (e."debit", e."debitAbout", 1), (e."credit", e."creditAbout", -1)) v("account", "about", "sign")
             WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${legalEntityId} AND e."date" < ${to}::date + 1) x
     WHERE x."closing" OR x."account" ~ '^(6|7|801)' OR x."account" = ${PROFIT_TAX_ACCOUNT}
     GROUP BY 1, 2, 3, 4 HAVING SUM(x."sum") <> 0`
}

export async function readProfitSettings(db: Db, orgId: string, legalEntityId: string): Promise<ProfitSettings | null> {
  const row = await db.erpProfitSetting.findFirst({ where: { organizationId: orgId, legalEntityId } })
  return row && { from: monthOf(row.from), rates: row.rates as Record<string, string>, retained: row.retained as RetainedAccount, earlierProfit: money(row.earlierProfit), earlierTax: money(row.earlierTax) }
}
export async function readProfitNotes(db: Db, orgId: string, legalEntityId: string): Promise<ProfitNote[]> {
  const rows: { month: Date; notDeducted: unknown; losses: unknown }[] = await db.erpProfitNote.findMany({ where: { organizationId: orgId, legalEntityId }, orderBy: { month: "asc" } })
  return rows.map((row) => ({ month: monthOf(row.month), notDeducted: money(row.notDeducted), losses: money(row.losses) }))
}

/** Of the months whose result was carried away, the ones it is no longer right for (rule D-15.7). */
export async function profitToRepeat(db: Db, orgId: string, legalEntityId: string, closed: readonly string[]): Promise<Set<string>> {
  const last = [...closed].sort().at(-1), settings = last ? await readProfitSettings(db, orgId, legalEntityId) : null
  if (!last || !settings) return new Set()
  const [rows, notes] = [await readResult(db, orgId, legalEntityId, lastDayOf(last)), await readProfitNotes(db, orgId, legalEntityId)]
  return new Set(monthsToRepeat(rows, closed, settings, notes))
}

/** «Выполнить операцию»: what is said already is not written again. */
export async function bringProfit(tx: Db, orgId: string, userId: string, documentId: string, place: ProfitPlace, now: string): Promise<void> {
  const settings = await readProfitSettings(tx, orgId, place.legalEntityId)
  if (!settings) return
  const [rows, notes] = [await readResult(tx, orgId, place.legalEntityId, lastDayOf(place.month)), await readProfitNotes(tx, orgId, place.legalEntityId)]
  const entries = closingLines(rows, place.month, settings, notes).map((line, index): EntryLine => ({
    legalEntityId: place.legalEntityId, date: closingMoment(place.month), rowNo: String(index + 1), manual: "false", debit: line.debit, credit: line.credit, debitAbout: aboutKey(line.debitAbout), creditAbout: aboutKey(line.creditAbout),
    content: line.step, debitQuantity: "0", creditQuantity: "0", amount: line.amount,
  }))
  await write(tx, orgId, userId, documentId, place.month, now, { ...NO_MONEY, entries })
}
export const takeBackProfit = (tx: Db, orgId: string, userId: string, documentId: string, place: Pick<ProfitPlace, "month">, now: string): Promise<void> => write(tx, orgId, userId, documentId, place.month, now, NO_MONEY)
async function write(tx: Db, orgId: string, userId: string, id: string, month: string, now: string, wanted: MoneyLines): Promise<void> {
  const { postingNo }: { postingNo: number } = await tx.erpDocument.findFirstOrThrow({ where: { organizationId: orgId, id }, select: { postingNo: true } })
  const last = await bringBookTo(tx, orgId, userId, { id, postingNo, date: closingMoment(month), kind: "closing" }, [], now, wanted)
  if (last !== postingNo) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { postingNo: last } })
}

// What the screen shows

export interface ProfitMonth { month: string; profit: string; /** What falls on the month; null — the tax is not counted. */ tax: string | null; closed: boolean }
/** A part of a step with its name: of the article, where the expense has one; of the account otherwise. */
export interface ProfitPart extends Omit<ResultPart, "article"> { /** Of the account by the chart. */ name: string; /** "" — written without an article; null — the account keeps none. */ article: string | null }
export interface ProfitView {
  legalEntityId: string; legalEntityName: string; month: string
  /** The first month of the books; null — nothing is written. */ begins: string | null
  settings: ProfitSettings | null
  /** Where counting may begin, the first of them offered; none — the months are closed for changes. */ mayBeginFrom: string[]
  ladder: Ladder; /** The same since January. */ sinceJanuary: Ladder
  /** What the steps are made of. */ parts: { month: ProfitPart[]; january: ProfitPart[] }
  year: ProfitMonth[]
  /** null — not counted, or not yet in this month. */ tax: { of: TaxCount; month: string; counted: string; paid: string; left: string } | null
  note: ProfitNote
  /** The operation of the month: carried out, to be carried out anew, or not yet; its document. */ operation: { state: "done" | "repeat" | "none"; documentId: string } | null
  usualRate: string
}
const NO_NOTE = { notDeducted: "0.00", losses: "0.00" }

/** The first month a posted document of the organization stands in, as the closing of months counts it. */
export async function booksBegin(orgId: string, legalEntityId: string): Promise<string | null> {
  const [row] = (await prisma.$queryRaw`
    SELECT to_char(MIN(CASE WHEN d."kind" IN ('opening', 'opening_balance', 'settlement') OR d."kind" = 'asset_in' AND d."operation" = 'owned' THEN d."date" + interval '1 day' ELSE d."date" END), 'YYYY-MM') AS "month" FROM "erp_documents" d
     WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."state" = 'posted' AND d."kind" <> ${MONTH_OPERATION_KIND}`) as { month: string | null }[]
  return row?.month ?? null
}

export async function readProfitView(orgId: string, entity: { id: string; name: string }, month: string, today: string, who: { userId: string; closes: boolean }): Promise<ProfitView> {
  await ensureAccountRules(orgId)
  const year = month.slice(0, 4), now = today.slice(0, 7), end = `${year}-12` < now ? `${year}-12` : now > month ? now : month
  const [settings, notes, begins, bans, operations] = await Promise.all([
    readProfitSettings(prisma, orgId, entity.id), readProfitNotes(prisma, orgId, entity.id), booksBegin(orgId, entity.id), readBans(orgId, entity.id),
    prisma.erpMonthOperation.findMany({ where: { organizationId: orgId, legalEntityId: entity.id, operation: "profit", state: { not: "cancelled" } }, select: { month: true, documentId: true, state: true } }) as Promise<{ month: Date; documentId: string; state: KeptState }[]>,
  ])
  const rows = await readResult(prisma, orgId, entity.id, lastDayOf(end > now ? end : now))
  const closed = new Map(operations.map((one) => [monthOf(one.month), one.documentId]))
  const repeat = settings ? new Set(monthsToRepeat(rows, [...closed.keys()], settings, notes)) : new Set<string>()
  const counts = (one: string) => settings !== null && one >= settings.from
  const months = monthsBetween(begins && begins > `${year}-01` ? begins : `${year}-01`, end)
  const until = bannedUntil(bans, MONTH_OPERATION_KIND, who)
  const free = begins ? monthsBetween(begins, now).filter((one) => until === null || lastDayOf(one) > until) : []
  // Counting begins with this year: what it had before is asked, what the years before it had is not of this tax.
  const own = free.filter((one) => one >= `${now.slice(0, 4)}-01`)
  const debt = taxDebt(rows)
  const raw = { month: partsOf(rows, month, month), january: partsOf(rows, `${year}-01`, month) }, articles = [...new Set(raw.january.flatMap((one) => one.article || []))]
  const [chart, named] = [await readChart(orgId), articles.length ? ((await prisma.erpCostItem.findMany({ where: { organizationId: orgId, id: { in: articles } }, select: { id: true, name: true } })) as { id: string; name: string }[]) : []]
  const accounts = new Map(chart.map((one) => [one.code, one.name])), articleOf = new Map(named.map((one) => [one.id, one.name]))
  const withNames = (parts: readonly ResultPart[]) => parts.map((one): ProfitPart => ({ ...one, name: accounts.get(one.account) ?? "", article: BY_ARTICLE.test(one.account) ? articleOf.get(one.article) ?? "" : null }))
  return {
    legalEntityId: entity.id, legalEntityName: entity.name, month, begins, settings, mayBeginFrom: [...own, ...free.filter((one) => !own.includes(one)).reverse()],
    ladder: ladderOf(rows, month, month), sinceJanuary: ladderOf(rows, `${year}-01`, month), parts: { month: withNames(raw.month), january: withNames(raw.january) },
    year: months.map((one) => ({ month: one, profit: ladderOf(rows, one, one).profit, tax: counts(one) ? taxOfMonth(rows, one, settings!, notes) : null, closed: closed.has(one) && !repeat.has(one) })),
    tax: counts(month) ? { of: taxUpTo(rows, month, settings!, notes), month: taxOfMonth(rows, month, settings!, notes), ...debt } : null,
    note: { month, ...(notes.find((one) => one.month === month) ?? NO_NOTE) },
    operation: counts(month) ? { state: !closed.has(month) ? "none" : repeat.has(month) ? "repeat" : "done", documentId: closed.get(month) ?? "" } : null,
    usualRate: settings ? rateOn(settings.rates, year) : USUAL_RATE,
  }
}

// What a person says

/** «Считать прибыль и налог», the rate, what does not lower the tax. The books are not touched: the months that are closed say by themselves that they are to be closed anew. */
export async function writeProfit(orgId: string, by: { id: string; name: string }, asked: ProfitAction, closes: boolean, today: string): Promise<void> {
  const { legalEntityId } = asked, who = { userId: by.id, closes }
  const refuseClosed = async (month: string) => {
    const until = await closedFor(orgId, { legalEntityId, kind: MONTH_OPERATION_KIND, date: closingMoment(month) }, who)
    if (until) throw new ErpRefusal("PERIOD_CLOSED", 409, { until, field: "month" })
  }
  const before = await readProfitSettings(prisma, orgId, legalEntityId), key = { organizationId: orgId, legalEntityId }, stamp = { setById: by.id, setByName: by.name }
  if (asked.action === "begin") {
    if (before) throw new ErpRefusal("PROFIT_COUNTED", 409)
    const begins = await booksBegin(orgId, legalEntityId)
    if (!begins || asked.month < begins || asked.month > today.slice(0, 7)) throw new ErpRefusal("PROFIT_MONTH", 400, { field: "month" })
    await refuseClosed(asked.month)
    // What was earned before the books belongs to the year they began in the middle of; a year they had whole needs no word.
    const partly = begins > `${asked.month.slice(0, 4)}-01`
    await prisma.erpProfitSetting.create({ data: { ...key, ...stamp, from: first(asked.month), rates: { [asked.month.slice(0, 4)]: money(asked.rate) }, retained: asked.retained, earlierProfit: partly ? asked.earlierProfit : "0", earlierTax: partly ? asked.earlierTax : "0" } })
  } else {
    if (!before) throw new ErpRefusal("PROFIT_NOT_COUNTED", 409)
    if (asked.action === "stop") {
      const stands: { month: Date } | null = await prisma.erpMonthOperation.findFirst({ where: { ...key, operation: "profit", state: { not: "cancelled" } }, orderBy: { month: "asc" }, select: { month: true } })
      if (stands) throw new ErpRefusal("PROFIT_MONTHS_CLOSED", 409, { month: monthOf(stands.month) })
      await prisma.erpProfitSetting.deleteMany({ where: key })
    } else {
      await refuseClosed(asked.month)
      if (asked.month < before.from) throw new ErpRefusal("PROFIT_MONTH", 400, { field: "month" })
      if (asked.action === "change") await prisma.erpProfitSetting.updateMany({ where: key, data: { ...stamp, rates: { ...before.rates, [asked.month.slice(0, 4)]: money(asked.rate) }, retained: asked.retained, updatedAt: new Date() } })
      else {
        const data = { notDeducted: asked.notDeducted, losses: asked.losses, ...stamp, updatedAt: new Date() }
        await inTransaction((tx: Db) => tx.erpProfitNote.upsert({ where: { organizationId_legalEntityId_month: { ...key, month: first(asked.month) } }, create: { ...key, month: first(asked.month), ...data }, update: data }))
      }
    }
  }
  await logAudit(orgId, "update", "erp_profit", legalEntityId, "month" in asked ? asked.month : "", { newValue: asked, userId: by.id })
}
