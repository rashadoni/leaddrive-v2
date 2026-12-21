/**
 * A fund's own rules (owner 2026-12-15, «Да, начни»). Until this day a rule could be written and shown, and nothing
 * ever read it: «10% of revenue» put nothing into the fund.
 *
 *  - «% of every customer payment» (`revenue_percentage`): each payment of a customer invoice in the fund's currency,
 *    recorded once the rule is on, puts that share of it into the fund. A payment in another currency is not counted
 *    (there are no exchange rates).
 *  - «A fixed sum every month» (`fixed_monthly`): on the 1st of each month — the organization's day — from the first
 *    1st after the rule was turned on.
 *  - `invoice_paid` was offered before and never said how much: it stays shown, and runs never.
 *
 * Each deposit is one row of the fund's ledger with a key of its own (`relatedType` + `relatedId`, unique in the
 * migration): a payment and a month are counted once, however many runs meet them at once. A payment deleted after
 * it was counted takes its share back — as much of it as the fund still holds.
 *
 * Runs: right after a payment (afterInvoicePaymentRecorded) and in the finance job every six hours, which also does
 * the months and what a payment path without the hook left.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { AggregateVersionConflictError, isUniqueConstraintError } from "@/lib/event-platform"
import { organizationToday } from "@/lib/finance/today"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { FundChangedConcurrentlyError, recordFundMovementInTx } from "@/lib/finance/fund-movement"

export const PERCENT_RULE = "revenue_percentage"
export const MONTHLY_RULE = "fixed_monthly"
/** Offered before 2026-12-15 without an amount; shown, never run. */
export const LEGACY_PAID_RULE = "invoice_paid"
export const RULE_KINDS = [PERCENT_RULE, MONTHLY_RULE] as const
export type FundRuleKind = (typeof RULE_KINDS)[number]

export const FROM_PAYMENT = "rule_payment"
export const FROM_MONTH = "rule_month"
export const PAYMENT_TAKEN_BACK = "rule_reversal"
/** A month further back than this is not paid in any more: a rule that was off that long starts again from now. */
export const MAX_MONTHS_BACK = 12
const PAYMENTS_PER_RUN = 500
/** A payment deleted later than this after its share went in keeps the share: the fund has long lived with it. */
const TAKE_BACK_WITHIN_DAYS = 366

export type FundRuleProblem = "NAME_REQUIRED" | "KIND_UNKNOWN" | "PERCENT_INVALID" | "AMOUNT_INVALID"

export interface FundRuleShape {
  triggerType: string
  /** A share: 0.1 is 10%. */
  percentage: number | null
  fixedAmount: number | null
}

/** What makes a rule unable to run: the screen and the server ask the same. */
export function fundRuleProblem(rule: FundRuleShape & { name?: string }): FundRuleProblem | null {
  if (rule.name !== undefined && !rule.name.trim()) return "NAME_REQUIRED"
  if (rule.triggerType === PERCENT_RULE) {
    const share = rule.percentage
    return share !== null && Number.isFinite(share) && share > 0 && share <= 1 ? null : "PERCENT_INVALID"
  }
  if (rule.triggerType === MONTHLY_RULE) {
    const sum = rule.fixedAmount
    return sum !== null && Number.isFinite(sum) && sum >= 0.01 && sum <= 999_999_999 ? null : "AMOUNT_INVALID"
  }
  return "KIND_UNKNOWN"
}

/** A share of a payment, to the cent: 10% of 1 234.56 is 123.46. Nothing below a cent. */
export function shareOf(payment: number | string | Prisma.Decimal, share: number): Prisma.Decimal | null {
  const amount = new Prisma.Decimal(String(payment)).mul(new Prisma.Decimal(String(share))).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  return amount.gte("0.01") ? amount : null
}

const monthKey = (day: Date) => day.toISOString().slice(0, 7)
const nextMonth = (key: string) => {
  const [year, month] = key.split("-").map(Number)
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`
}

/** The months a monthly rule owes by now, oldest first: from the first 1st after it was turned on, at most a year back. */
export function monthsOwed(activeSince: Date, now: Date, orgSettings: unknown): string[] {
  const first = nextMonth(monthKey(organizationToday(orgSettings, activeSince).today))
  const current = monthKey(organizationToday(orgSettings, now).today)
  const months: string[] = []
  for (let month = first; month <= current; month = nextMonth(month)) months.push(month)
  return months.slice(-MAX_MONTHS_BACK)
}

/** The first 1st a monthly rule pays in, as the screen says it. */
export function firstMonthlyDay(activeSince: Date, orgSettings: unknown): string {
  return `${nextMonth(monthKey(organizationToday(orgSettings, activeSince).today))}-01`
}

type Lang = "az" | "ru" | "en"
const MONTHS: Record<Lang, string[]> = {
  az: ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"],
  ru: ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
}
const percentText = (share: number) => `${Number((share * 100).toFixed(2))}%`
const money = (amount: Prisma.Decimal | number | string) => new Prisma.Decimal(String(amount)).toFixed(2)

/** What the fund's history says of a deposit or a taking back, in the organization's language. */
export const movementText = {
  payment: (lang: Lang, rule: string, share: number, invoice: string) => ({
    az: `${rule}: ${invoice} hesabının ödənişindən ${percentText(share)}`,
    ru: `${rule}: ${percentText(share)} от оплаты счёта ${invoice}`,
    en: `${rule}: ${percentText(share)} of the payment of invoice ${invoice}`,
  })[lang],
  month: (lang: Lang, rule: string, month: string) => {
    const [year, index] = month.split("-").map(Number)
    const name = MONTHS[lang][index - 1]
    return ({ az: `${rule}: ${name} ${year}`, ru: `${rule}: ${name} ${year}`, en: `${rule}: ${name} ${year}` })[lang]
  },
  takenBack: (lang: Lang, rule: string, back: Prisma.Decimal, share: Prisma.Decimal) => {
    const all = back.eq(share)
    return ({
      az: all ? `${rule}: ödəniş silindi, ${money(back)} geri götürüldü` : `${rule}: ödəniş silindi, ${money(share)}-dan ${money(back)} geri götürüldü — qalanı fonddan artıq xərclənib`,
      ru: all ? `${rule}: оплата удалена, ${money(back)} возвращено` : `${rule}: оплата удалена, возвращено ${money(back)} из ${money(share)} — остальное из фонда уже потрачено`,
      en: all ? `${rule}: the payment was deleted, ${money(back)} taken back` : `${rule}: the payment was deleted, ${money(back)} of ${money(share)} taken back — the rest was spent from the fund`,
    })[lang]
  },
}

export interface FundRulesRun {
  /** Deposits made by this run. */
  deposits: number
  /** Shares taken back for payments deleted after they were counted. */
  takenBack: number
}

type Rule = { id: string; name: string; fundId: string; triggerType: string; percentage: number | null; fixedAmount: number | null; activeSince: Date }

/**
 * One movement in its own transaction (one movement of a fund per transaction — fund-movement.ts). A key already
 * written means another run counted it: nothing to do. A fund another writer moved at the same instant is asked again.
 * A new writer of a fund's money does the same: `runWithTenant`, not the bypass.
 */
async function moveOnce(orgId: string, work: (tx: Prisma.TransactionClient) => Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Always as the organization itself, never under the all-organizations bypass the finance job runs in: the
      // projection's policy knows only `app.org_id` (migration 20260901100000_fund_event_source_pilot), and the
      // commit check, reading it as the application, would not find the row and refuse the movement.
      return await runWithTenant(orgId, () => prisma.$transaction(work)) as boolean
    } catch (error) {
      if (isUniqueConstraintError(error)) return false
      if (error instanceof AggregateVersionConflictError || error instanceof FundChangedConcurrentlyError) continue
      throw error
    }
  }
  return false
}

/** Every rule of the organization's active funds, once: what payments and months owe, and what deleted payments take back. */
export async function runFundRules(orgId: string, now: Date = new Date()): Promise<FundRulesRun> {
  const run: FundRulesRun = { deposits: 0, takenBack: 0 }
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  if (!org) return run
  const lang = organizationLocale(org.settings) as Lang
  const rules: Rule[] = await prisma.fundRule.findMany({
    where: { organizationId: orgId, isActive: true, triggerType: { in: [...RULE_KINDS] }, fund: { isActive: true } },
    select: { id: true, name: true, fundId: true, triggerType: true, percentage: true, fixedAmount: true, activeSince: true },
    orderBy: { createdAt: "asc" },
  })
  const funds = new Map<string, string>((await prisma.fund.findMany({
    where: { organizationId: orgId, id: { in: [...new Set(rules.map((rule) => rule.fundId))] } },
    select: { id: true, currency: true },
  })).map((fund: { id: string; currency: string }) => [fund.id, fund.currency]))

  for (const rule of rules) {
    if (fundRuleProblem(rule)) continue
    const currency = funds.get(rule.fundId)
    if (!currency) continue
    if (rule.triggerType === PERCENT_RULE) run.deposits += await payInShares(orgId, rule, currency, lang)
    else run.deposits += await payInMonths(orgId, rule, org.settings, now, lang)
  }
  run.takenBack = await takeBackDeletedPayments(orgId, now, lang)
  return run
}

async function payInShares(orgId: string, rule: Rule, currency: string, lang: Lang): Promise<number> {
  const payments = await prisma.invoicePayment.findMany({
    where: { organizationId: orgId, currency, createdAt: { gte: rule.activeSince } },
    select: { id: true, amount: true, invoice: { select: { invoiceNumber: true } } },
    orderBy: { createdAt: "asc" },
    take: PAYMENTS_PER_RUN,
  })
  if (payments.length === 0) return 0
  const counted = new Set((await prisma.fundTransaction.findMany({
    where: { organizationId: orgId, relatedType: FROM_PAYMENT, relatedId: { in: payments.map((payment) => `${rule.id}:${payment.id}`) } },
    select: { relatedId: true },
  })).map((row) => row.relatedId))
  let deposits = 0
  for (const payment of payments) {
    const key = `${rule.id}:${payment.id}`
    if (counted.has(key)) continue
    const share = shareOf(payment.amount, rule.percentage!)
    if (!share) continue
    const moved = await moveOnce(orgId, async (tx) => {
      // The payment may have been deleted between the read and now: no share of what is not there.
      const still = await tx.invoicePayment.findFirst({ where: { id: payment.id, organizationId: orgId }, select: { id: true } })
      if (!still) return false
      await recordFundMovementInTx(tx, {
        orgId, fundId: rule.fundId, type: "auto_allocation", amount: share.toFixed(4),
        description: movementText.payment(lang, rule.name, rule.percentage!, payment.invoice.invoiceNumber),
        relatedType: FROM_PAYMENT, relatedId: key, producer: "finance-fund-rules",
      })
      return true
    })
    if (moved) deposits++
  }
  return deposits
}

async function payInMonths(orgId: string, rule: Rule, orgSettings: unknown, now: Date, lang: Lang): Promise<number> {
  const months = monthsOwed(rule.activeSince, now, orgSettings)
  if (months.length === 0) return 0
  const paid = new Set((await prisma.fundTransaction.findMany({
    where: { organizationId: orgId, relatedType: FROM_MONTH, relatedId: { in: months.map((month) => `${rule.id}:${month}`) } },
    select: { relatedId: true },
  })).map((row) => row.relatedId))
  let deposits = 0
  for (const month of months) {
    const key = `${rule.id}:${month}`
    if (paid.has(key)) continue
    const moved = await moveOnce(orgId, async (tx) => {
      await recordFundMovementInTx(tx, {
        orgId, fundId: rule.fundId, type: "auto_allocation", amount: new Prisma.Decimal(String(rule.fixedAmount)).toFixed(4),
        description: movementText.month(lang, rule.name, month),
        relatedType: FROM_MONTH, relatedId: key, producer: "finance-fund-rules",
      })
      return true
    })
    if (moved) deposits++
  }
  return deposits
}

/** A payment counted into a fund and deleted since: its share goes back out, as much of it as the fund still holds. */
async function takeBackDeletedPayments(orgId: string, now: Date, lang: Lang): Promise<number> {
  const since = new Date(now.getTime() - TAKE_BACK_WITHIN_DAYS * 86_400_000)
  const shares = await prisma.fundTransaction.findMany({
    where: { organizationId: orgId, relatedType: FROM_PAYMENT, createdAt: { gte: since } },
    select: { fundId: true, amount: true, relatedId: true, description: true },
  })
  if (shares.length === 0) return 0
  const paymentOf = (key: string) => key.slice(key.indexOf(":") + 1)
  const still = new Set<string>((await prisma.invoicePayment.findMany({
    where: { organizationId: orgId, id: { in: shares.map((share) => paymentOf(share.relatedId!)) } },
    select: { id: true },
  })).map((payment) => payment.id))
  const gone = shares.filter((share) => !still.has(paymentOf(share.relatedId!)))
  if (gone.length === 0) return 0
  const back = new Set((await prisma.fundTransaction.findMany({
    where: { organizationId: orgId, relatedType: PAYMENT_TAKEN_BACK, relatedId: { in: gone.map((share) => share.relatedId!) } },
    select: { relatedId: true },
  })).map((row) => row.relatedId))
  const ruleNames = new Map<string, string>((await prisma.fundRule.findMany({
    where: { organizationId: orgId, id: { in: gone.map((share) => share.relatedId!.split(":")[0]) } },
    select: { id: true, name: true },
  })).map((rule: { id: string; name: string }) => [rule.id, rule.name]))

  let taken = 0
  for (const share of gone) {
    if (back.has(share.relatedId)) continue
    const ruleName = ruleNames.get(share.relatedId!.split(":")[0]) ?? (share.description ?? "").split(":")[0]
    const moved = await moveOnce(orgId, async (tx) => {
      const fund = await tx.fund.findFirst({ where: { id: share.fundId, organizationId: orgId, isActive: true }, select: { currentBalance: true } })
      if (!fund) return false
      const owed = new Prisma.Decimal(String(share.amount))
      const amount = Prisma.Decimal.min(owed, new Prisma.Decimal(String(fund.currentBalance)))
      // An empty fund has nothing to give back yet: the next run asks again.
      if (amount.lte(0)) return false
      await recordFundMovementInTx(tx, {
        orgId, fundId: share.fundId, type: "withdrawal", amount: amount.toFixed(4),
        description: movementText.takenBack(lang, ruleName, amount, owed),
        relatedType: PAYMENT_TAKEN_BACK, relatedId: share.relatedId, producer: "finance-fund-rules",
      })
      return true
    })
    if (moved) taken++
  }
  return taken
}

/**
 * Right after a payment is recorded or deleted: the fund's share without waiting for the finance job. Never fails the
 * payment — what it misses, the job does.
 */
export function fundRulesSoon(orgId: string): void {
  void runWithTenant(orgId, () => runFundRules(orgId)).catch((error) => console.error(`[fund-rules] ${orgId}:`, error))
}
