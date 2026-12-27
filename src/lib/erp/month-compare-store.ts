/** «Сверка с прежней программой» in the database (ERP card 048; rules D-8.1–D-8.7, A-38): our figures out of the entries, theirs out of what a person wrote, the signature that holds while neither changes. */
import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { readChart } from "@/lib/erp/chart-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { inTransaction } from "@/lib/erp/document-writes"
import { FIRST_DAY } from "@/lib/erp/entries-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { COMPARED_ACCOUNTS, compareRows, countCompared, needsReason, type CompareAction, type CompareRow, type FiguresInput, type HereSum, type KeptFigures } from "@/lib/erp/month-compare"
import type { Closer } from "@/lib/erp/month-close-store"
import { organizationClock, organizationNow } from "@/lib/erp/organization-clock"
import { lastDayOf } from "@/lib/erp/vat-offset"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
interface Place { id: string; name: string }
const first = (month: string) => `${month}-01`
const asDate = (day: string) => new Date(`${day}T00:00:00Z`)
const isoDay = (day: Date) => day.toISOString().slice(0, 10)
const money = (value: unknown) => fromUnits(toUnits(String(value), SCALE.money), SCALE.money)
const maybe = (value: unknown) => (value === null ? null : money(value))

export interface CompareSignature { signedBy: string; signedAt: string; reason: string; compared: number; differences: number; /** Nothing it was put under has changed since. */ holds: boolean }
export interface MonthCompare {
  legalEntityId: string; legalEntityName: string; month: string
  rows: CompareRow[]; counts: ReturnType<typeof countCompared>; fingerprint: string; signature: CompareSignature | null
  /** «Сдано» of the return (rule D-8.6). */
  filing: { filedOn: string; amount: string; authorName: string } | null
  /** What stands for this month, and the one set too late for it, which begins with the next (rule D-8.5). */
  tolerance: { amount: string; setOn: string; authorName: string } | null; later: { amount: string; setOn: string } | null
  accounts: { theirs: string; ours: string }[]
}

async function hereSums(orgId: string, legalEntityId: string, month: string): Promise<HereSum[]> {
  await ensureAccountRules(orgId)
  const rows = (await prisma.$queryRaw`
    SELECT a."account", l."manual", SUM(CASE WHEN l."date" < ${first(month)}::date THEN a."sign" * l."amount" ELSE 0 END)::text AS "opening",
           SUM(CASE WHEN l."date" >= ${first(month)}::date AND a."sign" = 1 THEN l."amount" ELSE 0 END)::text AS "debit", SUM(CASE WHEN l."date" >= ${first(month)}::date AND a."sign" = -1 THEN l."amount" ELSE 0 END)::text AS "credit"
      FROM acc_ledger(${orgId}, ${FIRST_DAY}::date, ${lastDayOf(month)}::date) l CROSS JOIN LATERAL (VALUES (l."debit", 1), (l."credit", -1)) a("account", "sign")
     WHERE l."legalEntityId" = ${legalEntityId} AND a."account" IN (${Prisma.join([...COMPARED_ACCOUNTS])}) GROUP BY 1, 2`) as HereSum[]
  return rows.map((row) => ({ ...row, opening: money(row.opening), debit: money(row.debit), credit: money(row.credit) }))
}
/** The tolerance is set before the month it is used in; set in the month or after it, it begins with the next one. */
async function tolerancesOf(orgId: string, legalEntityId: string, month: string) {
  const rows: { amount: unknown; setOn: Date; authorName: string }[] = await prisma.erpGoodsTolerance.findMany({ where: { organizationId: orgId, legalEntityId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { amount: true, setOn: true, authorName: true } })
  const named = rows.map((row) => ({ amount: money(row.amount), setOn: isoDay(row.setOn), authorName: row.authorName }))
  return { tolerance: named.find((row) => row.setOn < first(month)) ?? null, later: named[0] && named[0].setOn >= first(month) ? { amount: named[0].amount, setOn: named[0].setOn } : null }
}

export async function readMonthCompare(orgId: string, entity: Place, month: string): Promise<MonthCompare> {
  const where = { organizationId: orgId, legalEntityId: entity.id, month: asDate(first(month)) }
  const [chart, clock, sums, kept, filed, signed, accounts, { tolerance, later }] = await Promise.all([
    readChart(orgId), organizationClock(orgId), hereSums(orgId, entity.id, month),
    prisma.erpMonthFigure.findMany({ where, orderBy: [{ account: "asc" }, { line: "asc" }] }) as Promise<{ account: string; line: string; opening: unknown; debit: unknown; credit: unknown; closing: unknown }[]>,
    prisma.erpVatFiling.findFirst({ where }) as Promise<{ filedOn: Date; amount: unknown; authorName: string } | null>,
    prisma.erpMonthSignature.findFirst({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }) as Promise<{ fingerprint: string; compared: number; differences: number; reason: string; authorName: string; createdAt: Date } | null>,
    prisma.erpClientAccount.findMany({ where: { organizationId: orgId, legalEntityId: entity.id }, orderBy: { theirs: "asc" }, select: { theirs: true, ours: true } }) as Promise<{ theirs: string; ours: string }[]>,
    tolerancesOf(orgId, entity.id, month),
  ])
  const figures = kept.map((row) => ({ account: row.account, line: row.line as KeptFigures["line"], opening: maybe(row.opening), debit: maybe(row.debit), credit: maybe(row.credit), closing: maybe(row.closing) }))
  const rows = compareRows(chart, sums, figures, tolerance?.amount ?? null)
  const fingerprint = createHash("sha256").update(JSON.stringify([month, rows.map(({ account, here, manual, said, outside, state }) => [account, here, manual, said, outside, state])])).digest("hex")
  return {
    legalEntityId: entity.id, legalEntityName: entity.name, month, rows, counts: countCompared(rows), fingerprint, tolerance, later, accounts,
    signature: signed && { signedBy: signed.authorName, signedAt: clock(signed.createdAt), reason: signed.reason, compared: signed.compared, differences: signed.differences, holds: signed.fingerprint === fingerprint },
    filing: filed && { filedOn: isoDay(filed.filedOn), amount: money(filed.amount), authorName: filed.authorName },
  }
}
/** Whether the month stands signed: asked before the general date of the ban, which takes a month without it with a warning (rule D-8.7). */
export const isMonthSigned = async (orgId: string, entity: Place, month: string): Promise<boolean> => {
  const any = await prisma.erpMonthSignature.findFirst({ where: { organizationId: orgId, legalEntityId: entity.id, month: asDate(first(month)) }, select: { id: true } })
  return any !== null && (await readMonthCompare(orgId, entity, month)).signature?.holds === true
}

export async function writeFigures(orgId: string, by: Closer, entity: Place, asked: FiguresInput): Promise<MonthCompare> {
  const where = { organizationId: orgId, legalEntityId: entity.id, month: asDate(first(asked.month)) }
  await inTransaction(async (tx: Tx) => {
    if (asked.whole) await tx.erpMonthFigure.deleteMany({ where: { ...where, line: "said" } })
    for (const { account, line, ...figures } of asked.rows) {
      const key = { ...where, account, line }, data = { ...figures, authorId: by.id, authorName: by.name }
      if (Object.values(figures).every((one) => one === null)) await tx.erpMonthFigure.deleteMany({ where: key })
      else await tx.erpMonthFigure.upsert({ where: { organizationId_legalEntityId_month_account_line: key }, create: { ...key, ...data }, update: data })
    }
  })
  await logAudit(orgId, "update", "erp_month_compare", entity.id, asked.month, { newValue: { month: asked.month, accounts: asked.rows.map((row) => `${row.account}:${row.line}`), whole: asked.whole }, userId: by.id })
  return readMonthCompare(orgId, entity, asked.month)
}

export async function actOnCompare(orgId: string, by: Closer, entity: Place, asked: CompareAction): Promise<MonthCompare> {
  const place = { organizationId: orgId, legalEntityId: entity.id }, month = asDate(first(asked.month)), author = { authorId: by.id, authorName: by.name }
  if (asked.action === "sign") {
    const now = await readMonthCompare(orgId, entity, asked.month)
    // Signed is what the person saw.
    if (now.fingerprint !== asked.fingerprint) throw new ErpRefusal("COMPARISON_CHANGED", 409)
    if (needsReason(now.rows) && !asked.reason) throw new ErpRefusal("REASON_REQUIRED", 400, { field: "reason" })
    await prisma.erpMonthSignature.create({ data: { ...place, month, fingerprint: now.fingerprint, compared: now.counts.compared, differences: now.counts.differences + now.counts.unsaid, reason: asked.reason, ...author } })
  } else if (asked.action === "filing") {
    const key = { ...place, month }
    if (asked.filedOn === null || asked.amount === null) await prisma.erpVatFiling.deleteMany({ where: key })
    else {
      const data = { filedOn: asDate(asked.filedOn), amount: asked.amount, ...author }
      await prisma.erpVatFiling.upsert({ where: { organizationId_legalEntityId_month: key }, create: { ...key, ...data }, update: data })
    }
  } else if (asked.action === "tolerance") {
    await prisma.erpGoodsTolerance.create({ data: { ...place, amount: asked.amount, setOn: asDate((await organizationNow(orgId)).slice(0, 10)), ...author } })
  } else if (asked.ours === null) {
    await prisma.erpClientAccount.deleteMany({ where: { ...place, theirs: asked.theirs } })
  } else {
    await prisma.erpClientAccount.upsert({ where: { organizationId_legalEntityId_theirs: { ...place, theirs: asked.theirs } }, create: { ...place, theirs: asked.theirs, ours: asked.ours, ...author }, update: { ours: asked.ours, ...author } })
  }
  await logAudit(orgId, "update", "erp_month_compare", entity.id, asked.month, { newValue: { ...asked }, userId: by.id })
  return readMonthCompare(orgId, entity, asked.month)
}
