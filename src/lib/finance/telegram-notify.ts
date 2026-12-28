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
import type { Locale } from "@/i18n/routing"
import { sendEmail } from "@/lib/email"
import { APP_URL } from "@/lib/domains"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { envelopeShortLetter, envelopeShortNotice,
  billPaymentLetter,
  billPaymentNotice,
  actAnswerLetter, actAnswerNotice, customerAnswerLetter,
  customerAnswerNotice,
  overduePaymentsLetter,
  overduePaymentsNotice,
  payConsentLetter,
  payConsentNotice,
  paymentOrderLetter,
  paymentOrderNotice,
  upcomingDeadlinesLetter,
  upcomingDeadlinesNotice,
  type FinanceDue,
  type FinanceLetterText,
  type NoticeText,
} from "@/lib/notifications/crm-notice-text"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import {
  readFinanceNotifSettings,
  type FinanceNotifCategory,
  type FinanceNotifSettings,
} from "@/lib/finance/notification-settings"
import { financeEmailHtml, financeTelegramText } from "@/lib/finance/notice-letter"
import { FINANCE_NOTICE_PATHS, financeNoticePath, type FinanceNoticeEntity } from "@/lib/finance/notice-paths"
import { sendFinanceTelegram } from "@/lib/finance/telegram-send"
import { loadFinanceTelegramTarget } from "@/lib/finance/telegram-target"

/**
 * Where the organization wants its finance notices, and the language its chat and its letter are written in. Null when
 * that could not be read: the defaults ring the bell, and an organization may have switched it off.
 */
async function readNoticeSettings(orgId: string): Promise<{ settings: FinanceNotifSettings; locale: Locale } | null> {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { settings: true },
    })
    return { settings: readFinanceNotifSettings(org?.settings), locale: organizationLocale(org?.settings) }
  } catch (e) {
    console.error("[Finance Notice] settings not read, nothing is sent:", e)
    return null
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
    entityType: FinanceNoticeEntity | "invoice" | "invoice_act"
    entityId?: string
    /** Who hears it; not named — the organization's administrators. */
    userIds?: string[]
  }
  /** Where the link of the chat and of the letter leads. */
  path: string
}

/** Send a notice to every channel its category has on. Never throws: a notice must not fail the payment it tells of. */
async function sendToChannels(orgId: string, notice: FinanceNotice): Promise<void> {
  const read = await readNoticeSettings(orgId)
  if (!read) return
  const { settings, locale } = read
  const category = notice.category(settings)
  if (!category.enabled) return

  const words = notice.letter(locale)
  const url = `${APP_URL}${notice.path}`
  const promises: Promise<unknown>[] = []

  // Telegram — the organization's own bot and chat, or nothing at all
  const telegram = category.channels.includes("telegram") ? await loadFinanceTelegramTarget(orgId, settings) : null
  if (telegram) {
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

async function tellAdministrators(orgId: string, { userIds, ...bell }: FinanceNotice["bell"]): Promise<void> {
  if (userIds?.length) return void (await notifyPeopleInLanguage({ organizationId: orgId, userIds, push: true, ...bell }))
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

// ─── Notification types ────────────────────────────────────────────────

/** Bills or invoices that went overdue. Which of them, and that each is told of once, is due-notices.ts. */
async function notifyOverdue(of: "bills" | "invoices", rows: FinanceDue[], orgId: string) {
  if (rows.length === 0) return
  const bills = of === "bills"
  await sendToChannels(orgId, {
    category: (settings) => settings.overdue,
    letter: overduePaymentsLetter({ of, rows }),
    icon: "🔴",
    path: bills ? FINANCE_NOTICE_PATHS.bill : "/invoices?view=customers",
    bell: {
      text: overduePaymentsNotice({ of, rows }),
      type: "warning", kind: bills ? "bill.overdue" : "invoice.overdue", entityType: bills ? "bill" : "invoice",
    },
  })
}

export const notifyOverdueBills = (bills: FinanceDue[], orgId: string) => notifyOverdue("bills", bills, orgId)
export const notifyOverdueInvoices = (invoices: FinanceDue[], orgId: string) => notifyOverdue("invoices", invoices, orgId)

/** Upcoming deadlines */
export async function notifyUpcomingDeadlines(bills: FinanceDue[], invoices: FinanceDue[], daysAhead: number, orgId: string) {
  if (bills.length === 0 && invoices.length === 0) return
  await sendToChannels(orgId, {
    category: (settings) => settings.advance,
    letter: upcomingDeadlinesLetter({ toPay: bills, awaiting: invoices, days: daysAhead }),
    icon: "⏰",
    path: FINANCE_NOTICE_PATHS.finance,
    bell: {
      text: upcomingDeadlinesNotice({ toPay: bills.length, awaiting: invoices.length }),
      type: "info", kind: "finance.deadlines", entityType: "finance",
    },
  })
}

/** An envelope that will not be full by its day: told once a day it is due (src/lib/finance/envelopes/notice.ts). */
export async function notifyEnvelopeShort(one: { id: string; name: string; lack: number; currency: string; days: number }, orgId: string) {
  await sendToChannels(orgId, {
    category: (settings) => settings.advance,
    letter: envelopeShortLetter(one), icon: "💰", path: financeNoticePath("fund", one.id)!,
    bell: { text: envelopeShortNotice(one), type: "warning", kind: "fund.short", entityType: "fund", entityId: one.id },
  })
}

type PaymentOrderNotice = { id: string; orderNumber: string; counterpartyName: string; amount: number; currency: string; purpose: string }

async function notifyPaymentOrder(order: PaymentOrderNotice, state: "executed" | "pending", orgId: string) {
  const words = { number: order.orderNumber, counterparty: order.counterpartyName, amount: order.amount, currency: order.currency, state }
  await sendToChannels(orgId, {
    category: (settings) => settings.paymentOrders,
    letter: paymentOrderLetter({ ...words, purpose: order.purpose }),
    icon: state === "executed" ? "✅" : "🔔",
    path: financeNoticePath("payment_order", order.id)!,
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
    path: financeNoticePath("bill", bill.id)!,
    bell: {
      text: billPaymentNotice(words),
      type: "success", kind: "bill.payment_recorded", entityType: "bill", entityId: bill.id,
    },
  })
}

/** A customer said something on the page of an invoice, or the day they promised has passed. */
export async function notifyCustomerAnswer(one: Parameters<typeof customerAnswerLetter>[0] & { invoiceId: string; userIds: string[] }, orgId: string): Promise<void> {
  const { invoiceId, userIds, ...words } = one
  await sendToChannels(orgId, {
    category: (settings) => settings.answers,
    letter: customerAnswerLetter(words),
    icon: words.said === "question" ? "❓" : words.said === "passed" ? "⏰" : "💬",
    path: `/invoices/${invoiceId}`,
    bell: { text: customerAnswerNotice(words), type: words.said === "passed" ? "warning" : "info", kind: "invoice.customer_answered", entityType: "invoice", entityId: invoiceId, userIds },
  })
}

/** What a customer answered to an act of reconciliation: told like their word on an invoice, by the same choice of the settings. */
export async function notifyActAnswered(one: Parameters<typeof actAnswerLetter>[0] & { id: string; userIds: string[] }, orgId: string): Promise<void> {
  const { id, userIds, ...words } = one
  await sendToChannels(orgId, {
    category: (settings) => settings.answers,
    letter: actAnswerLetter(words),
    icon: words.agreed ? "✅" : "⚠️",
    path: `/invoices/reconcile/act-${id}`,
    bell: { text: actAnswerNotice(words), type: words.agreed ? "success" : "warning", kind: "invoice.act_answered", entityType: "invoice_act", entityId: id, userIds },
  })
}

export interface PayConsentNotice { kind: "bill" | "order"; id: string; number: string; party: string; about: string; amount: number; currency: string }

/** Somebody must agree to a payment: the organization's administrators, by every channel its settings name. */
export async function notifyPayConsentAsked(pay: PayConsentNotice, orgId: string): Promise<void> {
  const words = { ...pay, state: "asked" as const, by: null, reason: null }
  const entityType = pay.kind === "bill" ? "bill" as const : "payment_order" as const
  await sendToChannels(orgId, {
    category: (settings) => settings.paymentOrders,
    letter: payConsentLetter(words),
    icon: "🔔",
    path: financeNoticePath(entityType, pay.id)!,
    bell: { text: payConsentNotice(words), type: "info", kind: "bill.consent_asked", entityType, entityId: pay.id },
  })
}

/** The answer — to the person who raised the payment, unless it was they who gave it. Never throws. */
export async function notifyPayConsentAnswered(pay: PayConsentNotice, answer: { given: boolean; by: string | null; reason: string | null; to: string | null; from: string | null }, orgId: string): Promise<void> {
  if (!answer.to || answer.to === answer.from) return
  await notifyPeopleInLanguage({
    organizationId: orgId, userIds: [answer.to], push: true, text: payConsentNotice({ ...pay, state: answer.given ? "given" : "refused", by: answer.by, reason: answer.reason }),
    type: answer.given ? "success" : "warning", kind: "bill.consent_answered", entityType: pay.kind === "bill" ? "bill" : "payment_order", entityId: pay.id,
  }).catch((error) => console.error("[Finance InApp]", error))
}
