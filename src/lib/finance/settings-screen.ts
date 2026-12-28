/**
 * What «Maliyyə parametrləri» shows (owner 2026-12-28, docs/mockups/finance-settings — «Давай, строй»): the company's
 * invoice, the letter it goes with and the notices of «Finance» — read together, each from where it is kept
 * (`settings.invoice`, `settings.financeNotifications`, the card payments, the company's bot and its mail). Reads only.
 *
 * One page instead of two of the settings: until then the invoice's requisites, its letter, card payments and the bot's
 * token were thirty fields on `/settings/invoice-settings` and `/settings/finance-notifications`.
 */
import { moduleAccessDenial, type AuthResult } from "@/lib/api-auth"
import { markUrlForPage } from "@/lib/company-marks"
import { companyMailState } from "@/lib/company-mail/sender"
import { FINANCE_NOTIF_ROWS, financeTelegramTarget, readFinanceNotifSettings, rowChannels, type FinanceNotifChannel, type FinanceNotifRow } from "@/lib/finance/notification-settings"
import { readPayApproval } from "@/lib/finance/pay/board"
import { organizationToday } from "@/lib/finance/today"
import { generateInvoiceNumber } from "@/lib/invoice-number"
import { invoiceDefaults } from "@/lib/invoices/defaults"
import { letterOf } from "@/lib/invoices/letter"
import { SHEET_COLORS, type SheetColor } from "@/lib/invoices/look"
import { invoiceMailRoad } from "@/lib/invoices/mail-out"
import { readReminderPlan } from "@/lib/invoices/reminder-plan"
import { sellerOf, type InvoiceSeller } from "@/lib/invoices/screen-data"
import { SHEET_LANGUAGES, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { vatPercent } from "@/lib/invoices/vat-rate"
import { readWhatsappSetting } from "@/lib/invoices/whatsapp/sender"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { readKapitalSettings } from "@/lib/payments/kapitalbank/config"
import { prisma } from "@/lib/prisma"
import { TAX_REGIMES, type TaxRegime } from "@/lib/setup-helper"
import { staffGroups, type StaffGroup } from "@/lib/telegram-staff/groups"
import { organizationLocale } from "@/lib/ticketing/customer-locale"

export interface FinanceTelegram {
  /** `lost` — a group was chosen and the bot is no longer in it. */
  state: "none" | "connected" | "lost"
  bot: string | null
  /** The name of the group; null for a chat typed by hand. */
  group: string | null
  groups: StaffGroup[]
}

export interface FinanceSettingsData {
  today: string
  /** The language of the company: what a customer without one of its own is written in. */
  language: SheetLanguage
  /** Nothing about the company is written yet: the page asks three questions first. */
  empty: boolean
  may: { invoice: boolean; notices: boolean }
  invoice: {
    seller: InvoiceSeller
    color: SheetColor
    /** The name in the CRM itself: what the sheet says until the company writes its own. */
    organization: string
    prefix: string
    number: string
    terms: string
    /** `payer` — what the company answered; null — nobody has answered yet. `rate` — of an invoice with VAT, in per cent. */
    vat: { payer: boolean | null; rate: number; regime: TaxRegime | null }
    currency: string
    /** Only for whoever may change them: the addresses open for nobody else. */
    pictures: { signature: string; stamp: string; actSignature: string; hasStamp: boolean }
    act: { name: string; title: string }
  }
  letters: Record<SheetLanguage, { text: string; own: boolean }>
  mail: { address: string; via: "domain" | "smtp" | "platform" } | null
  card: { connected: boolean; active: boolean; test: boolean; login: string }
  notices: { rows: Record<FinanceNotifRow, FinanceNotifChannel[]>; days: number; email: string }
  telegram: FinanceTelegram
  elsewhere: {
    reminders: { on: boolean; days: number[]; whatsapp: boolean }
    /** From what sum a payment is asked about; null — it is not. */
    consent: number | null
    mail: "verified" | "pending" | "failed" | "none"
  }
}

const word = (value: unknown) => (typeof value === "string" ? value.trim() : "")

export async function telegramOfFinance(orgId: string, settings: unknown): Promise<FinanceTelegram> {
  const saved = readFinanceNotifSettings(settings)
  const [bot, groups] = await Promise.all([
    prisma.telegramStaffBot.findFirst({ where: { organizationId: orgId, isActive: true }, select: { botUsername: true } }) as Promise<{ botUsername: string } | null>,
    staffGroups(orgId),
  ])
  const chosen = saved.telegramVia === "company" ? groups.find((group) => group.chatId === saved.telegramChatId) ?? null : null
  const state = saved.telegramVia === "company" ? (chosen ? "connected" : "lost") : financeTelegramTarget(saved) ? "connected" : "none"
  return { state, bot: bot?.botUsername ?? null, group: chosen?.title ?? null, groups: groups.map(({ id, title, addedBy }) => ({ id, title, addedBy })) }
}

export async function loadFinanceSettings(auth: AuthResult): Promise<FinanceSettingsData> {
  const orgId = auth.orgId
  const org = (await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })) as { name: string; settings: unknown } | null
  const settings = (org?.settings ?? {}) as Record<string, unknown>
  const invoice = (settings.invoice ?? {}) as Record<string, unknown>
  const mayInvoice = !moduleAccessDenial(auth, null, "settings", "write", undefined, "/api/v1/settings/invoice")
  const defaults = invoiceDefaults(settings)
  const [number, currency, road, card, telegram, mail] = await Promise.all([
    generateInvoiceNumber(orgId), resolveOrgDefaultCurrency(orgId), invoiceMailRoad(orgId, org?.name, settings), readKapitalSettings(orgId), telegramOfFinance(orgId, settings), companyMailState(orgId),
  ])
  const regime = (TAX_REGIMES as readonly unknown[]).includes(invoice.taxRegime) ? (invoice.taxRegime as TaxRegime) : null
  const notices = readFinanceNotifSettings(settings)
  const picture = (kind: "signature" | "stamp" | "actSignature") => (mayInvoice ? markUrlForPage(orgId, invoice, kind) : "")
  const plan = readReminderPlan(invoice.reminderPlan)
  return {
    today: organizationToday(settings, new Date()).today.toISOString().slice(0, 10),
    language: organizationLocale(settings),
    empty: ![invoice.companyVoen, invoice.companyAddress, invoice.bankAccount].some(word) && regime === null,
    may: { invoice: mayInvoice, notices: !moduleAccessDenial(auth, null, "finance", "write", undefined, "/api/finance/settings") },
    invoice: {
      seller: sellerOf(null, settings, orgId), organization: org?.name ?? "",
      color: SHEET_COLORS.find((one) => one.id === invoice.accentColor)?.id ?? SHEET_COLORS[0].id,
      prefix: defaults.numberPrefix, number, terms: defaults.paymentTerms, currency,
      // A rate of zero was the older way to say «no VAT».
      vat: { regime, payer: regime ? regime === "vat" : invoice.defaultTaxRate === 0 ? false : null, rate: vatPercent(defaults.taxRate) },
      pictures: { signature: picture("signature"), stamp: picture("stamp"), actSignature: picture("actSignature"), hasStamp: !!markUrlForPage(orgId, invoice, "stamp") },
      act: { name: word(invoice.actSignerName), title: word(invoice.actSignerTitle) },
    },
    letters: Object.fromEntries(SHEET_LANGUAGES.map((language) => [language, letterOf(invoice, language)])) as FinanceSettingsData["letters"],
    mail: road.address ? { address: road.address, via: road.via } : null,
    card: { connected: card.configured, active: card.configured && card.isActive, test: card.isTestMode, login: mayInvoice ? card.login : "" },
    notices: { rows: Object.fromEntries(FINANCE_NOTIF_ROWS.map((row) => [row, rowChannels(notices[row])])) as FinanceSettingsData["notices"]["rows"], days: notices.advance.daysBeforeDeadline, email: notices.recipientEmail },
    telegram,
    elsewhere: { reminders: { on: plan.on, days: plan.days, whatsapp: readWhatsappSetting(settings).on }, consent: readPayApproval(settings), mail: mail?.status ?? "none" },
  }
}
