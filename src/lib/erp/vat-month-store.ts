/**
 * «НДС за месяц» (ERP card 039; rules I-01, I-06, P-04, P-06a): what the screen of a month shows at once — the months and how each stands, the sum of the
 * month by the entries of 521.02, the document or what «Заполнить» would put into it, and the VAT the month will not take.
 * Nothing is written here.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { isVatExempt, saleVatMode } from "@/lib/erp/accounting-settings-store"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { asWallClock, wallClock } from "@/lib/erp/document-writes"
import { VAT_OFFSET_KIND } from "@/lib/erp/documents"
import { FIRST_DAY } from "@/lib/erp/entries-store"
import { IMPORT_VAT_ACCOUNT } from "@/lib/erp/landed"
import { BUDGET_VAT } from "@/lib/erp/money-books"
import { fillOffset, offsetOfMonth, type OffsetCard, type OffsetRow } from "@/lib/erp/vat-offset-store"
import { writtenOffIn, type WrittenOff } from "@/lib/erp/vat-writeoff-store"
import { lastDayOf, monthsAround, monthState, offsetMoment, vatWaiting, type MonthFigures, type MonthState } from "@/lib/erp/vat-offset"
import { vatRegister } from "@/lib/erp/vat-register"

const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: string) => fromUnits(units(value), SCALE.money)

/** An invoice whose VAT this month does not take. */
export interface WaitingInvoice { id: string; number: string; date: string; incomingNumber: string; counterpartyName: string; debt: string; vat: string }
export interface WaitingVat { total: string; count: number; /** The largest first, so many as the screen opens. */ invoices: WaitingInvoice[] }
export interface VatMonth {
  month: string
  /** The company pays no VAT on the last day of the month (rule A-13). */
  exempt: boolean
  legalEntityId: string
  legalEntityName: string
  /** The day the figures are counted on: the last of the month. */
  on: string
  months: { month: string; state: MonthState }[]
  state: MonthState
  figures: MonthFigures
  document: OffsetCard | null
  /** The entries of the posted document: the account the VAT of each invoice came off; null — no account was found for it yet. */
  written: { settlementDocumentId: string; account: string | null; amount: string }[]
  /** What «Заполнить» gives now: of a month without a document — its table; of a posted one — what is not in it. */
  fill: OffsetRow[]
  /** «Списание НДС» of the month (card 040a). */
  off: WrittenOff[]
  waits: WaitingVat
  lost: WaitingVat
  /** The VAT of sales the buyers have not paid; null — the policy of the month sends it to the budget the day of the sale. */
  buyers: string | null
  splitAccount: string
}

const SHOWN = 100

/** How each month of the strip stands: is there a document, and has it paid VAT that no document took. */
async function statesOf(orgId: string, legalEntityId: string, months: readonly string[], now: string): Promise<{ month: string; state: MonthState }[]> {
  const documents: { date: Date; state: string }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind: VAT_OFFSET_KIND, legalEntityId, state: { not: "marked" }, date: { in: months.map((month) => asWallClock(offsetMoment(month))) } }, select: { date: true, state: true },
  })
  const stateOf = new Map(documents.map((one) => [wallClock(one.date).slice(0, 7), one.state]))
  const sum = (event: string, before: boolean) => Prisma.sql`COALESCE(SUM(v."vat") FILTER (WHERE v."event" = ${event} ${before ? Prisma.sql`AND v."date" < m."on" + 1` : Prisma.empty}), 0)`
  // The same question «Заполнить» asks of each invoice (`lineLeft`).
  const left = (await prisma.$queryRaw`
    SELECT to_char(m."on", 'YYYY-MM') AS "month", EXISTS (
             SELECT 1 FROM (
               SELECT ${sum("paid", true)} AS "paid", ${sum("recognized", true)} AS "taken", CASE WHEN d."kind" = 'settlement' THEN ${sum("claimed", true)} ELSE ${sum("charged", true)} END - ${sum("written", false)} AS "charged", CASE WHEN d."kind" = 'settlement' THEN 1 ELSE ${sum("written", false)} END AS "written", ${sum("paid", false)} AS "paidEver", ${sum("recognized", false)} AS "takenEver",
                      d."kind" IN ('receipt', 'landed_cost') AND COALESCE(BOOL_OR(v."event" = 'charged' AND v."documentId" <> v."settlementDocumentId" AND v."date" < m."on" + 1), false) AS "changed"
                 FROM ${vatRegister(orgId)} JOIN "erp_documents" d ON d."organizationId" = v."organizationId" AND d."id" = v."settlementDocumentId" AND d."state" = 'posted' AND d."kind" IN ('receipt', 'settlement', 'landed_cost')
                WHERE v."organizationId" = ${orgId} AND v."legalEntityId" = ${legalEntityId} AND v."side" = 'purchase' AND v."event" IN ('charged', 'paid', 'recognized', 'written', 'claimed')
                GROUP BY v."settlementDocumentId", d."kind") q
              WHERE CASE WHEN q."changed" THEN LEAST(LEAST(q."paid", q."charged") - q."taken", LEAST(q."paidEver", q."charged") - q."takenEver") <> 0 WHEN q."written" <> 0 THEN LEAST(LEAST(q."paid", q."charged") - q."taken", LEAST(q."paidEver", q."charged") - q."takenEver") > 0 ELSE q."paid" > q."taken" AND q."paidEver" > q."takenEver" END) AS "left"
      FROM unnest(ARRAY[${Prisma.join(months.map(lastDayOf))}]::date[]) m("on")`) as { month: string; left: boolean }[]
  const leftOf = new Map(left.map((one) => [one.month, one.left]))
  return months.map((month) => ({ month, state: monthState(month, now, { posted: stateOf.get(month) === "posted", written: stateOf.get(month) === "draft", left: leftOf.get(month) === true }) }))
}

/** The entries of 521.02 by what stands on their other side, and what waits on the account of the split VAT (rule I-01). */
async function figuresOf(orgId: string, legalEntityId: string, month: string, split: string): Promise<{ figures: MonthFigures; buyers: string }> {
  await ensureAccountRules(orgId)
  const from = `${month}-01`
  const other = (side: "debit" | "credit", ...codes: string[]) => Prisma.sql`(${Prisma.join(codes.map((code) => Prisma.sql`l.${Prisma.raw(`"${side}"`)} LIKE ${`${code}%`}`), " OR ")})`
  const owed = Prisma.sql`CASE WHEN l."credit" = ${BUDGET_VAT} THEN l."amount" ELSE -l."amount" END`
  const inMonth = Prisma.sql`l."budget" AND l."date" >= ${from}::date`
  const [row] = (await prisma.$queryRaw`
    SELECT COALESCE(SUM(${owed}) FILTER (WHERE l."budget" AND l."date" < ${from}::date), 0)::text AS "opening",
           COALESCE(SUM(l."amount") FILTER (WHERE ${inMonth} AND l."credit" = ${BUDGET_VAT} AND ${other("debit", "217", "211")}), 0)::text AS "charged",
           COALESCE(SUM(l."amount") FILTER (WHERE ${inMonth} AND l."debit" = ${BUDGET_VAT} AND ${other("credit", "217", "211")}), 0)::text AS "returned",
           COALESCE(SUM(-(${owed})) FILTER (WHERE ${inMonth} AND (${other("credit", "241")} OR ${other("debit", "241")}) AND NOT (${other("credit", IMPORT_VAT_ACCOUNT)} OR ${other("debit", IMPORT_VAT_ACCOUNT)})), 0)::text AS "taken",
           COALESCE(SUM(-(${owed})) FILTER (WHERE ${inMonth} AND (${other("credit", IMPORT_VAT_ACCOUNT)} OR ${other("debit", IMPORT_VAT_ACCOUNT)})), 0)::text AS "border",
           COALESCE(SUM(-(${owed})) FILTER (WHERE ${inMonth} AND (${other("credit", "221", "222", "223", "224")} OR ${other("debit", "221", "222", "223", "224")})), 0)::text AS "paid",
           COALESCE(SUM(${owed}) FILTER (WHERE l."budget"), 0)::text AS "closing",
           COALESCE(SUM(CASE WHEN l."credit" = ${split} THEN l."amount" ELSE -l."amount" END) FILTER (WHERE (l."credit" = ${split}) <> (l."debit" = ${split})), 0)::text AS "buyers"
      FROM (SELECT x.*, (COALESCE(x."credit", '') = ${BUDGET_VAT}) <> (COALESCE(x."debit", '') = ${BUDGET_VAT}) AS "budget" FROM acc_ledger(${orgId}, ${FIRST_DAY}::date, ${lastDayOf(month)}::date) x
             WHERE x."legalEntityId" = ${legalEntityId} AND (x."debit" IN (${BUDGET_VAT}, ${split}) OR x."credit" IN (${BUDGET_VAT}, ${split}))) l`) as (Required<MonthFigures> & { buyers: string })[]
  const { opening, charged, returned, taken, border, paid, closing, buyers } = row
  return { figures: { opening: money(opening), charged: money(charged), returned: money(returned), taken: money(taken), border: money(border), paid: money(paid), closing: money(closing) }, buyers: money(buyers) }
}

/** The invoices whose VAT is not paid on the day: with a debt still, or paid in a way the program does not take. */
async function waitingOf(orgId: string, legalEntityId: string, on: string): Promise<{ waits: WaitingVat; lost: WaitingVat }> {
  /** Of an invoice of the days before the books the VAT to be taken is its opening balance, not what is inside its debt (rule A-83). */
  const charged = Prisma.sql`CASE v."event" WHEN CASE d."kind" WHEN 'settlement' THEN 'claimed' ELSE 'charged' END THEN v."vat" WHEN 'written' THEN -v."vat" END`
  const rows = (await prisma.$queryRaw`
    SELECT d."id", d."kind", d."number", d."date", COALESCE(NULLIF(d."paperNumber", ''), d."incomingNumber") AS "incomingNumber", COALESCE(c."name", '') AS "counterpartyName", v."charged"::text AS "chargedVat", v."paid"::text AS "paidVat", COALESCE(s."debt", 0)::text AS "debt", COALESCE(s."cash", 0)::text AS "cash"
      FROM (SELECT v."settlementDocumentId" AS "id", COALESCE(SUM(${charged}), 0) AS "charged", COALESCE(SUM(v."vat") FILTER (WHERE v."event" = 'paid'), 0) AS "paid"
              FROM ${vatRegister(orgId)} JOIN "erp_documents" d ON d."organizationId" = v."organizationId" AND d."id" = v."settlementDocumentId" AND d."state" = 'posted' AND d."kind" IN ('receipt', 'settlement', 'landed_cost')
             WHERE v."organizationId" = ${orgId} AND v."legalEntityId" = ${legalEntityId} AND v."side" = 'purchase' AND v."event" IN ('charged', 'paid', 'written', 'claimed') AND v."date" < ${on}::date + 1
             GROUP BY 1 HAVING COALESCE(SUM(${charged}), 0) > COALESCE(SUM(v."vat") FILTER (WHERE v."event" = 'paid'), 0)) v
      JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = v."id"
      LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
      LEFT JOIN LATERAL (SELECT SUM(x."amount") AS "debt", SUM(-x."amount") FILTER (WHERE w."kind" = 'cash_out') AS "cash" FROM "erp_settlements" x JOIN "erp_documents" w ON w."organizationId" = x."organizationId" AND w."id" = x."documentId"
                          WHERE x."organizationId" = d."organizationId" AND x."settlementDocumentId" = d."id" AND x."side" = 'supplier' AND x."debtKind" = 'debt' AND x."date" < ${on}::date + 1) s ON true`) as {
    id: string; number: string; date: Date; incomingNumber: string; counterpartyName: string; chargedVat: string; paidVat: string; debt: string; cash: string
  }[]
  const found = rows.map((row) => ({ row, of: vatWaiting(row) }))
  const sum = (key: "waits" | "lost"): WaitingVat => {
    const some = found.filter(({ of }) => units(of[key]) > 0n).sort((a, b) => (units(b.of[key]) > units(a.of[key]) ? 1 : units(b.of[key]) < units(a.of[key]) ? -1 : a.row.number < b.row.number ? -1 : 1))
    return {
      total: fromUnits(some.reduce((total, { of }) => total + units(of[key]), 0n), SCALE.money), count: some.length,
      invoices: some.slice(0, SHOWN).map(({ row, of }) => ({ id: row.id, number: row.number, date: wallClock(row.date), incomingNumber: row.incomingNumber, counterpartyName: row.counterpartyName, debt: money(row.debt), vat: of[key] })),
    }
  }
  return { waits: sum("waits"), lost: sum("lost") }
}

async function writtenOf(orgId: string, card: OffsetCard): Promise<VatMonth["written"]> {
  if (card.state !== "posted") return []
  const rows = (await prisma.$queryRaw`
    SELECT r."settlementDocumentId", r."credit" AS "account", r."amount"::text AS "amount" FROM acc_reflection(${orgId}, ${`${card.month}-01`}::date, ${lastDayOf(card.month)}::date, ${card.id}) r
      JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = r."settlementDocumentId" ORDER BY d."date", d."number", r."credit"`) as VatMonth["written"]
  return rows.map((row) => ({ ...row, amount: money(row.amount) }))
}

export async function readVatMonth(orgId: string, entity: { id: string; name: string }, month: string, now: string): Promise<VatMonth> {
  const on = lastDayOf(month)
  const [exempt, found, months, mode, { waits, lost }] = await Promise.all([isVatExempt(prisma, orgId, entity.id, on), offsetOfMonth(orgId, entity.id, month), statesOf(orgId, entity.id, monthsAround(month, now), now), saleVatMode(prisma, orgId, entity.id, on), waitingOf(orgId, entity.id, on)])
  const [off, { figures, buyers }, written, fill] = await Promise.all([writtenOffIn(orgId, entity.id, `${month}-01`, on), figuresOf(orgId, entity.id, month, mode.split && mode.account ? mode.account : "217"), found ? writtenOf(orgId, found.card) : [], fillOffset(orgId, { legalEntityId: entity.id, on: found?.card.balancesOn ?? on, since: found?.since })])
  return {
    month, legalEntityId: entity.id, legalEntityName: entity.name, on, months, state: months.find((one) => one.month === month)!.state, figures, document: found?.card ?? null, written, fill, off,
    waits, lost, buyers: mode.split ? buyers : null, splitAccount: mode.account, exempt,
  }
}

/** The month the screen opens with: the latest one that is over and waits, or the last that is over (rule P-03). */
export async function firstMonthOf(orgId: string, legalEntityId: string, now: string): Promise<{ month: string; waits: boolean }> {
  const months = monthsAround(now.slice(0, 7), now)
  const waits = [...(await statesOf(orgId, legalEntityId, months, now))].reverse().find((one) => one.state === "waits")
  return { month: waits?.month ?? months[months.length - 2], waits: Boolean(waits) }
}
