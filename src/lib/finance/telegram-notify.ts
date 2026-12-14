/**
 * Finance Multi-Channel Notifications
 * Sends payment-related alerts via Telegram, Email, and In-App
 * Respects per-org notification settings from Organization.settings.financeNotifications
 *
 * Every channel is addressed from the organization's own settings. Telegram in
 * particular has no installation-wide chat to fall back on — see
 * `notification-settings.ts` for why.
 *
 * The chat and the letter belong to the organization and are written in its
 * language; the bell and the push are each administrator's own and come in
 * theirs. The words are in `notifications/crm-notice-text.ts`.
 */

import { prisma } from "@/lib/prisma"
import { defaultLocale, type Locale } from "@/i18n/routing"
import { sendEmail } from "@/lib/email"
import { APP_URL } from "@/lib/domains"
import { getCurrencySymbol } from "@/lib/constants"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import {
  billPaymentLetter,
  billPaymentNotice,
  overduePaymentsLetter,
  overduePaymentsNotice,
  paymentOrderLetter,
  paymentOrderNotice,
  upcomingDeadlinesLetter,
  upcomingDeadlinesNotice,
  type FinanceLetterText,
  type NoticeText,
} from "@/lib/notifications/crm-notice-text"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import {
  FINANCE_NOTIF_DEFAULTS,
  financeTelegramTarget,
  readFinanceNotifSettings,
  type FinanceNotifCategory,
  type FinanceNotifSettings,
} from "@/lib/finance/notification-settings"
import { financeEmailHtml, financeTelegramText } from "@/lib/finance/notice-letter"
import { FINANCE_NOTICE_PATHS, type FinanceNoticeEntity } from "@/lib/finance/notice-paths"
import { sendFinanceTelegram } from "@/lib/finance/telegram-send"

/** The organization's currency sign; the deployment's when it cannot be read. */
async function financeNoticeCurrencySign(orgId: string): Promise<string> {
  try {
    return getCurrencySymbol(await resolveOrgDefaultCurrency(orgId))
  } catch {
    return getCurrencySymbol()
  }
}

/** Where the organization wants its finance notices, and the language its chat and its letter are written in. */
async function readNoticeSettings(orgId: string): Promise<{ settings: FinanceNotifSettings; locale: Locale }> {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { settings: true },
    })
    return { settings: readFinanceNotifSettings(org?.settings), locale: organizationLocale(org?.settings) }
  } catch {
    return { settings: FINANCE_NOTIF_DEFAULTS, locale: defaultLocale }
  }
}

type FinanceNotice = {
  category: (settings: FinanceNotifSettings) => FinanceNotifCategory
  /** The chat and the letter: the same words, `icon` is the chat's. */
  letter: FinanceLetterText
  icon: string
  /** The bell and the push. `kind` is what a person switches off in their notification settings. */
  bell: {
    text: NoticeText
    type: "info" | "warning" | "success"
    kind: string
    entityType: FinanceNoticeEntity | "invoice"
    entityId?: string
  }
  /** Where the link of the chat and of the letter leads. */
  path: string
}

/** Send a notice to every channel its category has on. Never throws: a notice must not fail the payment it tells of. */
async function sendToChannels(orgId: string, notice: FinanceNotice): Promise<void> {
  const { settings, locale } = await readNoticeSettings(orgId)
  const category = notice.category(settings)
  if (!category.enabled) return

  const words = notice.letter(locale)
  const url = `${APP_URL}${notice.path}`
  const promises: Promise<unknown>[] = []

  // Telegram — the organization's own bot and chat, or nothing at all
  const telegram = financeTelegramTarget(settings)
  if (category.channels.includes("telegram") && telegram) {
    promises.push(sendFinanceTelegram(telegram, financeTelegramText(words, notice.icon, url)))
  }

  // Email
  if (category.channels.includes("email") && settings.recipientEmail) {
    promises.push(
      sendEmail({
        to: settings.recipientEmail,
        subject: words.subject,
        html: financeEmailHtml(words, url),
        organizationId: orgId,
      }).catch((e) => console.error("[Finance Email]", e))
    )
  }

  // In-App — the organization's administrators who still work there
  if (category.channels.includes("inApp")) {
    promises.push(tellAdministrators(orgId, notice.bell).catch((e) => console.error("[Finance InApp]", e)))
  }

  await Promise.allSettled(promises)
}

async function tellAdministrators(orgId: string, bell: FinanceNotice["bell"]): Promise<void> {
  const admins: Array<{ id: string }> = await prisma.user.findMany({
    where: { organizationId: orgId, role: "admin", isActive: true },
    select: { id: true },
  })
  // Fallback: an organization without an administrator — a few of its people.
  const people: Array<{ id: string }> = admins.length > 0 ? admins : await prisma.user.findMany({
    where: { organizationId: orgId, isActive: true },
    select: { id: true },
    take: 5,
  })
  await notifyPeopleInLanguage({ organizationId: orgId, userIds: people.map((person) => person.id), push: true, ...bell })
}

/** Get advance warning days from org settings */
export async function getAdvanceDays(orgId: string): Promise<number> {
  return (await readNoticeSettings(orgId)).settings.advance.daysBeforeDeadline
}

// ─── Notification types ────────────────────────────────────────────────

type DueBill = { billNumber: string; vendorName: string; amount: number; dueDate: Date | string }
type DueInvoice = { invoiceNumber: string; companyName: string; amount: number; dueDate: Date | string }

const billRows = (bills: DueBill[]) => bills.map((bill) => ({ number: bill.billNumber, party: bill.vendorName, amount: bill.amount, dueDate: bill.dueDate }))
const invoiceRows = (invoices: DueInvoice[]) => invoices.map((invoice) => ({ number: invoice.invoiceNumber, party: invoice.companyName, amount: invoice.amount, dueDate: invoice.dueDate }))

/** New overdue bills detected */
export async function notifyOverdueBills(bills: DueBill[], orgId: string) {
  if (bills.length === 0) return
  const currency = await financeNoticeCurrencySign(orgId)
  const total = bills.reduce((sum, bill) => sum + bill.amount, 0)
  await sendToChannels(orgId, {
    category: (settings) => settings.overdue,
    letter: overduePaymentsLetter({ of: "bills", rows: billRows(bills), currency }),
    icon: "🔴",
    path: FINANCE_NOTICE_PATHS.bill,
    bell: {
      text: overduePaymentsNotice({ of: "bills", count: bills.length, total, currency }),
      type: "warning", kind: "bill.overdue", entityType: "bill",
    },
  })
}

/** New overdue invoices detected */
export async function notifyOverdueInvoices(invoices: DueInvoice[], orgId: string) {
  if (invoices.length === 0) return
  const currency = await financeNoticeCurrencySign(orgId)
  const total = invoices.reduce((sum, invoice) => sum + invoice.amount, 0)
  await sendToChannels(orgId, {
    category: (settings) => settings.overdue,
    letter: overduePaymentsLetter({ of: "invoices", rows: invoiceRows(invoices), currency }),
    icon: "🔴",
    path: "/finance?tab=receivables",
    bell: {
      text: overduePaymentsNotice({ of: "invoices", count: invoices.length, total, currency }),
      type: "warning", kind: "invoice.overdue", entityType: "invoice",
    },
  })
}

/** Upcoming deadlines */
export async function notifyUpcomingDeadlines(bills: DueBill[], invoices: DueInvoice[], daysAhead: number, orgId: string) {
  if (bills.length === 0 && invoices.length === 0) return
  const currency = await financeNoticeCurrencySign(orgId)
  await sendToChannels(orgId, {
    category: (settings) => settings.advance,
    letter: upcomingDeadlinesLetter({ toPay: billRows(bills), awaiting: invoiceRows(invoices), days: daysAhead, currency }),
    icon: "⏰",
    path: FINANCE_NOTICE_PATHS.finance,
    bell: {
      text: upcomingDeadlinesNotice({ toPay: bills.length, awaiting: invoices.length }),
      type: "info", kind: "finance.deadlines", entityType: "finance",
    },
  })
}

type PaymentOrderNotice = { id: string; orderNumber: string; counterpartyName: string; amount: number; currency: string; purpose: string }

async function notifyPaymentOrder(order: PaymentOrderNotice, state: "executed" | "pending", orgId: string) {
  const words = { number: order.orderNumber, counterparty: order.counterpartyName, amount: order.amount, currency: order.currency, state }
  await sendToChannels(orgId, {
    category: (settings) => settings.paymentOrders,
    letter: paymentOrderLetter({ ...words, purpose: order.purpose }),
    icon: state === "executed" ? "✅" : "🔔",
    path: FINANCE_NOTICE_PATHS.payment_order,
    bell: {
      text: paymentOrderNotice(words),
      type: state === "executed" ? "success" : "info", kind: `payment_order.${state}`, entityType: "payment_order", entityId: order.id,
    },
  })
}

/** Payment order executed */
export const notifyPaymentOrderExecuted = (order: PaymentOrderNotice, orgId: string) => notifyPaymentOrder(order, "executed", orgId)

/** Payment order submitted for approval */
export const notifyPaymentOrderPending = (order: PaymentOrderNotice, orgId: string) => notifyPaymentOrder(order, "pending", orgId)

/** Bill payment recorded */
export async function notifyBillPaymentRecorded(bill: {
  id: string; billNumber: string; vendorName: string; paymentAmount: number; remainingBalance: number; currency: string
}, orgId: string) {
  const words = { number: bill.billNumber, paid: bill.paymentAmount, remaining: bill.remainingBalance, currency: bill.currency }
  await sendToChannels(orgId, {
    category: (settings) => settings.billPayments,
    letter: billPaymentLetter({ ...words, vendor: bill.vendorName }),
    icon: bill.remainingBalance <= 0 ? "✅" : "💸",
    path: FINANCE_NOTICE_PATHS.bill,
    bell: {
      text: billPaymentNotice(words),
      type: "success", kind: "bill.payment_recorded", entityType: "bill", entityId: bill.id,
    },
  })
}
