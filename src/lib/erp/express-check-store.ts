/**
 * «Экспресс-проверка» in the database (ERP card 048; rules D-7.12–D-7.15). Each question is put to what its own section keeps — the settings, the chart, the
 * entries, the checks before a month is closed, the invoices of the CRM — and nothing in the books changes. What is kept is the run itself: when, by whom, and
 * what it found.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { readPolicy, readSettingsOn } from "@/lib/erp/accounting-settings-store"
import type { ChartAccount } from "@/lib/erp/chart"
import { parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import { readChart } from "@/lib/erp/chart-store"
import { invoicesBesideBooks } from "@/lib/erp/crm-invoice-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { inTransaction, wallClock } from "@/lib/erp/document-writes"
import { readAccountSums, readSums, type AccountSum } from "@/lib/erp/entries-store"
import {
  chartWhole, closedAccounts, EXPRESS_KEYS, invoicesPaid, isMissed, knownKeys, monthToCheck, ofMonthCheck, openingWhole, policyStable, policyThere, policyVat, rightPairs, rightSides, signersNamed,
  type ExpressKey, type ExpressResult, type ManualPair, type SaleVat, type SideBalance,
} from "@/lib/erp/express-check"
import { signerOn } from "@/lib/erp/legal-entity"
import { ErpRefusal, readLegalEntity } from "@/lib/erp/legal-entity-store"
import { readTrialState } from "@/lib/erp/opening-check-store"
import { OPENING_BALANCE_KIND, type BookKind } from "@/lib/erp/documents"
import { MONTH_CHECKS } from "@/lib/erp/month-checks"
import { readMonthChecks } from "@/lib/erp/month-checks-store"
import type { Closer } from "@/lib/erp/month-close-store"
import { organizationClock, organizationNow } from "@/lib/erp/organization-clock"
import { lastDayOf, monthBy } from "@/lib/erp/vat-offset"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
interface Place { id: string; name: string }
const first = (month: string) => `${month}-01`
const asDate = (day: string) => new Date(`${day}T00:00:00Z`)
const units = (sum: unknown) => toUnits(String(sum ?? "0"), SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
/** So many runs of a month are kept: the last is what is shown, the one before it says what is new. */
const RUNS_KEPT = 10

// The questions

async function salesByVat(orgId: string, entity: Place, month: string): Promise<SaleVat[]> {
  const rows = (await prisma.$queryRaw`
    SELECT d."id", d."number", d."date", COALESCE(c."name", '') AS "name", bool_or(l."vatRate" = '18') AS "charged", bool_or(l."vatRate" <> '18') AS "free"
      FROM "erp_documents" d JOIN "erp_document_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id" LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
     WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${entity.id} AND d."kind" = 'sale' AND d."state" = 'posted' AND d."date" >= ${first(month)}::date AND d."date" < ${first(monthBy(month, 1))}::date
     GROUP BY d."id", d."number", d."date", c."name" ORDER BY d."date", d."number"`) as (Omit<SaleVat, "date"> & { date: Date })[]
  return rows.map((row) => ({ ...row, date: wallClock(row.date) }))
}

/** What stands on each account on the last day of the month; of debts — by whoever they are with. */
async function balancesOf(orgId: string, entity: Place, month: string, chart: readonly ChartAccount[]): Promise<{ accounts: SideBalance[]; sides: SideBalance[] }> {
  const known = new Map(chart.map((one) => [one.code, one]))
  const sums: AccountSum[] = await readAccountSums(orgId, { start: first(month), to: lastDayOf(month), legalEntityId: entity.id })
  const accounts = sums.flatMap((one): SideBalance[] => {
    const account = known.get(one.code)
    return account && !account.offBalance ? [{ code: one.code, name: account.name, kind: account.kind, balance: money(units(one.opening) + units(one.debit) - units(one.credit)), party: "" }] : []
  })
  const byParty = accounts.filter((one) => one.kind !== "AP" && known.get(one.code)!.subkonto.some((under) => under.kind === "counterparties" && !under.turnover)).map((one) => one.code)
  if (!byParty.length) return { accounts, sides: accounts }
  const parties = new Map<string, { code: string; party: string; sum: bigint }>()
  for (const entry of await readSums(orgId, { start: first(month), to: lastDayOf(month), legalEntityId: entity.id, codes: byParty })) {
    for (const [side, sign] of [["debit", 1n], ["credit", -1n]] as const) {
      const { code, about } = entry[side]
      if (!code || !byParty.includes(code)) continue
      const who = about.find((one) => one.kind === "counterparties"), key = `${code}|${who?.id ?? ""}`
      const one = parties.get(key) ?? { code, party: who?.text ?? "", sum: 0n }
      one.sum += sign * units(entry.amount)
      parties.set(key, one)
    }
  }
  return { accounts, sides: [...accounts.filter((one) => !byParty.includes(one.code)), ...[...parties.values()].map((one) => ({ code: one.code, name: known.get(one.code)!.name, kind: known.get(one.code)!.kind, balance: money(one.sum), party: one.party }))] }
}

async function openingOf(orgId: string, entity: Place): Promise<Parameters<typeof openingWhole>[0]> {
  const [{ openingOn }, drafts]: [{ openingOn: Date | null }, { id: string; kind: BookKind; number: string; date: Date }[]] = await Promise.all([
    prisma.erpLegalEntity.findFirstOrThrow({ where: { organizationId: orgId, id: entity.id }, select: { openingOn: true } }),
    prisma.erpDocument.findMany({ where: { organizationId: orgId, legalEntityId: entity.id, kind: { in: [OPENING_BALANCE_KIND, "opening"] }, state: "draft" }, select: { id: true, kind: true, number: true, date: true }, orderBy: [{ date: "asc" }, { number: "asc" }] }),
  ])
  const trial = openingOn && await readTrialState(orgId, entity.id, openingOn.toISOString().slice(0, 10))
  return { chosen: openingOn !== null, signed: !trial || trial.state === "live" || trial.signed, drafts: drafts.map((one) => ({ ...one, date: wallClock(one.date) })) }
}

async function writtenByHand(orgId: string, entity: Place, month: string): Promise<ManualPair[]> {
  const rows = (await prisma.$queryRaw`
    SELECT e."documentId", d."number", d."date", COALESCE(e."debit", '') AS "debit", COALESCE(e."credit", '') AS "credit", SUM(e."amount")::text AS "amount"
      FROM "acc_entries" e JOIN "erp_documents" d ON d."organizationId" = e."organizationId" AND d."id" = e."documentId"
     WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${entity.id} AND e."date" >= ${first(month)}::date AND e."date" < ${first(monthBy(month, 1))}::date AND d."operation" = 'manual'
     GROUP BY e."documentId", e."rowNo", d."number", d."date", e."debit", e."credit" HAVING SUM(e."amount") <> 0 ORDER BY d."date", d."number", e."rowNo"`) as (Omit<ManualPair, "date"> & { date: Date })[]
  return rows.map((row) => ({ ...row, date: wallClock(row.date) }))
}

/** Every question that is asked, put to the books of one month. */
export async function askBooks(orgId: string, entity: Place, month: string, skipped: readonly string[], now: string): Promise<ExpressResult[]> {
  await ensureAccountRules(orgId)
  const asked = new Set(EXPRESS_KEYS.filter((key) => !skipped.includes(key)))
  const last = lastDayOf(month)
  const any = (...keys: readonly ExpressKey[]) => keys.some((key) => asked.has(key))
  const chart = any("chart", "toClose", "sides") ? await readChart(orgId) : []
  const [policy, on, card, cash, opening, balances, sales, pairs, months, invoices] = await Promise.all([
    any("policy", "policyStable") ? readPolicy(orgId, entity.id) : null,
    any("policyVat") ? readSettingsOn(orgId, entity.id, last) : null,
    any("signers") ? readLegalEntity(orgId, entity.id) : null,
    any("signers") ? (prisma.erpCashEntry.count({ where: { organizationId: orgId, legalEntityId: entity.id, bankAccountId: "", date: { gte: asDate(first(month)), lt: asDate(first(monthBy(month, 1))) } } }) as Promise<number>) : 0,
    any("opening") ? openingOf(orgId, entity) : null,
    any("toClose", "sides") ? balancesOf(orgId, entity, month, chart) : null,
    any("policyVat") ? salesByVat(orgId, entity, month) : [],
    any("pairs") ? writtenByHand(orgId, entity, month) : [],
    any(...MONTH_CHECKS) ? readMonthChecks(orgId, entity, month, now) : [],
    any("invoices") ? invoicesBesideBooks(orgId, entity.id, last) : [],
  ])
  const signers = card?.signers ?? []
  const answers: Record<Exclude<ExpressKey, (typeof MONTH_CHECKS)[number]>, () => ExpressResult> = {
    policy: () => policyThere(policy!.records, last), policyStable: () => policyStable(policy!.records, month), policyVat: () => policyVat(on!.vat?.vatExempt ?? false, sales),
    signers: () => signersNamed({ director: signerOn(signers, "director", last), chief_accountant: signerOn(signers, "chief_accountant", last), cashier: signerOn(signers, "cashier", last) }, cash > 0),
    chart: () => chartWhole(chart, parseSupply(CHART_SUPPLY)), opening: () => openingWhole(opening!), toClose: () => closedAccounts(balances!.accounts), sides: () => rightSides(balances!.sides), pairs: () => rightPairs(pairs),
    invoices: () => invoicesPaid(invoices),
  }
  return EXPRESS_KEYS.filter((key) => asked.has(key)).map((key) => ((MONTH_CHECKS as readonly string[]).includes(key) ? ofMonthCheck(key as (typeof MONTH_CHECKS)[number], months.find((one) => one.key === key)) : answers[key as keyof typeof answers]()))
}

// What is kept

export interface ExpressRun { id: string; month: string; night: boolean; authorName: string; /** By the clock of the company. */ at: string; /** Longer ago than a day. */ old: boolean; skipped: ExpressKey[]; results: ExpressResult[] }
export interface ExpressSettings { skipped: ExpressKey[]; nightly: boolean }
interface RunRow { id: string; month: Date; night: boolean; authorName: string; createdAt: Date; skipped: string[]; results: unknown }
interface SettingRow { skipped: string[]; nightly: boolean; nightlySince: Date | null }

const settingRow = (orgId: string): Promise<SettingRow | null> => prisma.erpExpressSetting.findUnique({ where: { organizationId: orgId }, select: { skipped: true, nightly: true, nightlySince: true } })
/** What the runs before the trial documents were erased found is not in the books any more. */
const erasedAt = async (orgId: string, legalEntityId: string): Promise<Date | null> => ((await prisma.erpTrialStep.findFirst({ where: { organizationId: orgId, legalEntityId, step: "erased" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } })) as { createdAt: Date } | null)?.createdAt ?? null
export async function lastRun(orgId: string, entity: Place, month: string): Promise<RunRow | null> {
  const erased = await erasedAt(orgId, entity.id)
  return prisma.erpExpressRun.findFirst({ where: { organizationId: orgId, legalEntityId: entity.id, month: asDate(first(month)), ...(erased ? { createdAt: { gt: erased } } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] })
}
export const lastNight = async (orgId: string, legalEntityId?: string): Promise<Date | null> =>
  ((await prisma.erpExpressRun.findFirst({ where: { organizationId: orgId, night: true, ...(legalEntityId ? { legalEntityId } : {}) }, orderBy: { createdAt: "desc" }, select: { createdAt: true } })) as { createdAt: Date } | null)?.createdAt ?? null
/** Since when its nights are counted: an organization added after the switch was turned on has missed none before it. */
export async function nightsSince(orgId: string, legalEntityId: string, switched: Date | null): Promise<Date | null> {
  if (!switched) return null
  const { createdAt }: { createdAt: Date } = await prisma.erpLegalEntity.findFirstOrThrow({ where: { organizationId: orgId, id: legalEntityId }, select: { createdAt: true } })
  return createdAt > switched ? createdAt : switched
}
/** Was anything posted before the month under way: without it there is no month that is over. */
export const booksBefore = async (orgId: string, entity: Place, month: string): Promise<boolean> =>
  (await prisma.erpDocument.findFirst({ where: { organizationId: orgId, legalEntityId: entity.id, state: "posted", date: { lt: asDate(first(month)) } }, select: { id: true } })) !== null
export const usualMonth = async (orgId: string, entity: Place, now: string): Promise<string> => monthToCheck(now.slice(0, 10), await booksBefore(orgId, entity, now.slice(0, 7)))

export interface ExpressPage { month: string; legalEntityId: string; legalEntityName: string; run: ExpressRun | null; settings: ExpressSettings; /** The night was asked for and did not come. */ missed: boolean }
export async function readExpress(orgId: string, entity: Place, asked: string | null, at = new Date()): Promise<ExpressPage> {
  const [clock, setting] = await Promise.all([organizationClock(orgId), settingRow(orgId)])
  const month = asked ?? await usualMonth(orgId, entity, clock(at))
  const [run, night, since] = await Promise.all([lastRun(orgId, entity, month), setting?.nightly ? lastNight(orgId, entity.id) : null, nightsSince(orgId, entity.id, setting?.nightly ? setting.nightlySince : null)])
  return {
    month, legalEntityId: entity.id, legalEntityName: entity.name, settings: { skipped: knownKeys(setting?.skipped ?? []), nightly: setting?.nightly ?? false }, missed: isMissed(at, since, night),
    run: run && { id: run.id, month, night: run.night, authorName: run.authorName, at: clock(run.createdAt), old: at.getTime() - run.createdAt.getTime() > 86_400_000, skipped: knownKeys(run.skipped), results: run.results as ExpressResult[] },
  }
}

/** «Выполнить проверку»: `by` null — the night. */
export async function runExpress(orgId: string, by: Closer | null, entity: Place, month: string, at = new Date()): Promise<{ id: string; results: ExpressResult[] }> {
  const now = await organizationNow(orgId, at)
  if (month > now.slice(0, 7)) throw new ErpRefusal("MONTH_AHEAD", 409, { field: "month" })
  const skipped = knownKeys((await settingRow(orgId))?.skipped ?? [])
  const results = await askBooks(orgId, entity, month, skipped, now)
  const where = { organizationId: orgId, legalEntityId: entity.id, month: asDate(first(month)) }
  return inTransaction(async (tx: Tx) => {
    const { id }: { id: string } = await tx.erpExpressRun.create({ data: { ...where, night: by === null, skipped, results, authorId: by?.id ?? "", authorName: by?.name ?? "", createdAt: at }, select: { id: true } })
    const old: { id: string }[] = await tx.erpExpressRun.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: RUNS_KEPT, select: { id: true } })
    if (old.length) await tx.erpExpressRun.deleteMany({ where: { organizationId: orgId, id: { in: old.map((one) => one.id) } } })
    return { id, results }
  })
}

/** «Показать настройки» and «Проверять каждую ночь». The moment it was switched on is the server's: a night before it was not missed. */
export async function writeExpressSettings(orgId: string, userId: string, asked: { skipped?: readonly string[]; nightly?: boolean }): Promise<ExpressSettings> {
  const before = await settingRow(orgId)
  const skipped = asked.skipped ? knownKeys(asked.skipped) : knownKeys(before?.skipped ?? []), nightly = asked.nightly ?? before?.nightly ?? false
  const nightlySince = !nightly ? null : before?.nightly ? before.nightlySince : new Date()
  const data = { skipped, nightly, nightlySince, updatedById: userId }
  await prisma.erpExpressSetting.upsert({ where: { organizationId: orgId }, create: { organizationId: orgId, ...data }, update: data })
  await logAudit(orgId, "update", "erp_express_settings", orgId, "", { oldValue: { skipped: before?.skipped ?? [], nightly: before?.nightly ?? false }, newValue: { skipped, nightly }, userId })
  return { skipped, nightly }
}
