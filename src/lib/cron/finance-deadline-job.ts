import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { withJobLease } from "@/lib/cron/job-lease"
import { APP_URL } from "@/lib/domains"
import { readFinanceNotifSettings } from "@/lib/finance/notification-settings"
import { financeTelegramText } from "@/lib/finance/notice-letter"
import { sendFinanceTelegram } from "@/lib/finance/telegram-send"
import { loadFinanceTelegramTarget } from "@/lib/finance/telegram-target"
import { sendDueNotices } from "@/lib/finance/due-notices"
import { markOverdue } from "@/lib/finance/mark-overdue"
import { organizationToday } from "@/lib/finance/today"
import { contractsExpiredLetter } from "@/lib/notifications/crm-notice-text"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { expireEndedContracts } from "@/lib/contract-lifecycle/expire-ended"
import { autoRenewEndedContracts } from "@/lib/contract-lifecycle/auto-renew-ended"
import { terminateScheduledContracts } from "@/lib/contract-lifecycle/terminate-scheduled"
import { issueMonthlyContractInvoices } from "@/lib/clm/contract-billing"
import { issueRecurringInvoices } from "@/lib/invoices/recurring-issue"
import { giveBackUndone } from "@/lib/finance/envelopes/actions"
import { tellOfShortEnvelopes } from "@/lib/finance/envelopes/notice"
import { runFundRules } from "@/lib/finance/fund-rules"
import { issueMonthlyBills } from "@/lib/finance/pay/monthly"
import { tellOfMonthly } from "@/lib/finance/pay/actions"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { endingSoonWhere } from "@/lib/contract-lifecycle/list-stats"

export interface FinanceDeadlineSummary {
  overdueBills: number
  overdueInvoices: number
  expiredContracts: number
  expiringContracts: number
  terminatedContracts: number
  /** Contracts given their next term by their own clause (auto-renew-ended.ts). */
  autoRenewedContracts: number
  /** Monthly invoices of contracts' price protocols, made as drafts (src/lib/clm/contract-billing.ts). */
  monthlyContractInvoices: number
  /** Invoices of recurring schedules whose day came (src/lib/invoices/recurring-issue.ts). */
  recurringInvoices: number
  /** The company's own monthly payments whose day is a week away (src/lib/finance/pay/monthly.ts). */
  monthlyBills: number
  /** What funds took by their own rules, and gave back for payments deleted (src/lib/finance/fund-rules.ts). */
  fundDeposits: number
  fundTakenBack: number
  /** Bills and invoices the organizations were told of in this run (src/lib/finance/due-notices.ts). */
  toldOverdue: number
  toldDueSoon: number
  /** Organizations whose passes stopped on an error; the others were done all the same. */
  failedOrganizations: number
}

async function executeFinanceDeadlineJob(now: Date): Promise<FinanceDeadlineSummary> {
  const orgs = await prisma.organization.findMany({ select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true } })
  const summary: FinanceDeadlineSummary = {
    overdueBills: 0,
    overdueInvoices: 0,
    expiredContracts: 0,
    expiringContracts: 0,
    terminatedContracts: 0,
    autoRenewedContracts: 0,
    monthlyContractInvoices: 0,
    recurringInvoices: 0,
    monthlyBills: 0,
    fundDeposits: 0,
    fundTakenBack: 0,
    toldOverdue: 0,
    toldDueSoon: 0,
    failedOrganizations: 0,
  }

  for (const org of orgs) {
    // One organization's error is its own: the organizations after it still get their passes — a contract
    // of theirs must not stay unrenewed or unbilled because somebody else's row would not write.
    try {
      await runOrganization(org, now, summary)
    } catch (e) {
      summary.failedOrganizations++
      console.error(`[Finance Cron] organization ${org.id} failed, the rest go on:`, e)
    }
  }

  console.log(
    `[Finance Cron] overdue bills=${summary.overdueBills}, overdue invoices=${summary.overdueInvoices}, expired contracts=${summary.expiredContracts}, auto-renewed contracts=${summary.autoRenewedContracts}, monthly contract invoices=${summary.monthlyContractInvoices}, recurring invoices=${summary.recurringInvoices}, monthly bills=${summary.monthlyBills}, fund deposits=${summary.fundDeposits}, fund taken back=${summary.fundTakenBack}, expiring contracts=${summary.expiringContracts}, told overdue=${summary.toldOverdue}, told due soon=${summary.toldDueSoon}, failed organizations=${summary.failedOrganizations}`,
  )
  return summary
}

type JobOrganization = { id: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }

async function runOrganization(org: JobOrganization, now: Date, summary: FinanceDeadlineSummary): Promise<void> {
  const overdue = await markOverdue(org.id, organizationToday(org.settings, now).today)
  summary.overdueBills += overdue.bills
  summary.overdueInvoices += overdue.invoices

  // A contract terminated from a later day is «Расторгнут» once that day comes
  // (src/lib/contract-lifecycle/terminate-scheduled.ts) — before the expiry pass.
  summary.terminatedContracts += await terminateScheduledContracts(org.id, now)

  // A contract whose own clause renews it gets its next term instead of «Истёк»
  // (src/lib/contract-lifecycle/auto-renew-ended.ts) — before the expiry pass.
  summary.autoRenewedContracts += await autoRenewEndedContracts(org.id, now)

  // A contract is over once its last day has passed, not when that day begins
  // (src/lib/contract-lifecycle/expire-ended.ts).
  const expiredContracts = { count: await expireEndedContracts(org.id, now) }
  summary.expiredContracts += expiredContracts.count

  // A protocol's monthly invoice once its day came — after the expiry pass, so a contract that
  // ended gets none (src/lib/clm/contract-billing.ts). Only where the organization has Finance: an invoice is
  // that module's, and one with Contracts alone could neither see nor send it (audit 2026-12-03).
  if (orgFieldsHaveModule(org, "finance")) summary.monthlyContractInvoices += await issueMonthlyContractInvoices(org.id, now)

  // Recurring invoices whose day came, and what funds take by their own rules — the module's own.
  if (orgFieldsHaveModule(org, "finance")) {
    summary.recurringInvoices += (await issueRecurringInvoices(org.id, now)).length
    const monthly = await issueMonthlyBills(org.id, now)
    summary.monthlyBills += monthly.length
    await tellOfMonthly(org.id, monthly)
    const funds = await runFundRules(org.id, now)
    summary.fundDeposits += funds.deposits
    summary.fundTakenBack += funds.takenBack
    await giveBackUndone(org.id, now)
  }

  const thirtyDaysFromNow = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
  summary.expiringContracts += await prisma.contract.count({
    where: {
      organizationId: org.id,
      // in force, not renewing by itself, not being terminated — as every reader of «ending soon»
      ...endingSoonWhere(),
      endDate: { gt: now, lte: thirtyDaysFromNow },
    },
  })

  // Each organization hears about its own items in its own chat, through its
  // own bot, in its own language, and only if it asked for overdue notices in
  // Telegram. This loop used to post every organization's counts to one
  // installation-wide chat.
  const notif = readFinanceNotifSettings(org.settings)
  const telegram = notif.overdue.enabled && notif.overdue.channels.includes("telegram")
    ? await loadFinanceTelegramTarget(org.id, notif)
    : null
  if (telegram && expiredContracts.count > 0) {
    await sendFinanceTelegram(
      telegram,
      financeTelegramText(contractsExpiredLetter({ count: expiredContracts.count })(organizationLocale(org.settings)), "📋", `${APP_URL}/contracts`),
    )
  }

  // Which bills and invoices went overdue and which are coming due: once a day, in the morning, each told of once.
  // Not tied to the two updates above — the Finance overview moves a bill to «overdue» as well. The module's own: a
  // company without Finance could not open what it was told of.
  if (orgFieldsHaveModule(org, "finance")) {
    const told = await sendDueNotices(org, now)
    await tellOfShortEnvelopes(org, now)
    summary.toldOverdue += told.overdue
    summary.toldDueSoon += told.dueSoon
  }
}

export function runFinanceDeadlineJob(now: Date = new Date()) {
  return runWithRlsBypass(() =>
    withJobLease(
      { name: "finance-deadlines", ttlMs: 15 * 60_000 },
      () => executeFinanceDeadlineJob(now),
    ),
  )
}
