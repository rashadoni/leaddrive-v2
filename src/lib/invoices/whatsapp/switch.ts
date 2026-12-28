/**
 * Switching WhatsApp reminders on and off, the trial message to oneself, and the half-hourly look at what Meta says of the
 * texts (src/lib/invoices/reminders-tick.ts). Switching on writes to nobody: it hands the texts to Meta, and until Meta
 * approves them the reminders go by letter as before.
 */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { resolveWhatsAppConfig } from "@/lib/whatsapp"
import { signerPhone } from "@/lib/esign/signer-contact"
import { OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { ensureInvoiceViewToken } from "@/lib/payments/kapitalbank/invoice-checkout"
import { keepInvoiceSetting, keepPlanForNew } from "@/lib/invoices/reminder-default"
import { acceptReminderPlan } from "@/lib/invoices/reminder-plan"
import { reminderLocale } from "@/lib/invoices/reminder-words"
import { factsOf, loadReminderSender, readWhatsappSetting, readyLocales, refreshTexts, sendReminderText, storedTexts, valuesOf, type SendDeps, type WrittenInvoice } from "@/lib/invoices/whatsapp/sender"
import { kindOf } from "@/lib/invoices/whatsapp/texts"
import { invoiceWhatsappReadyNotice } from "@/lib/notifications/crm-notice-text"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"

export type SwitchRefusal = "NO_NUMBER" | "BAD_DAYS"

export async function switchWhatsapp(orgId: string, userId: string, input: { on?: boolean; channelConfigId?: string; days?: number[] }, deps: SendDeps = {}): Promise<{ ok: true } | { ok: false; code: SwitchRefusal }> {
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const before = readWhatsappSetting(org?.settings)
  const on = input.on ?? before.on
  const channelConfigId = input.channelConfigId ?? before.channelConfigId
  const plan = input.days ? acceptReminderPlan({ on: true, days: input.days }) : null
  if (input.days && !plan) return { ok: false, code: "BAD_DAYS" }
  // Only a connected number of this organization.
  const config = channelConfigId ? await resolveWhatsAppConfig(orgId, { channelConfigId }) : null
  if ((on || input.channelConfigId) && !config) return { ok: false, code: "NO_NUMBER" }
  if (plan) await keepPlanForNew(orgId, plan)
  if (input.on !== undefined || input.channelConfigId !== undefined) {
    const ready = config ? readyLocales(await storedTexts(orgId, config.id)).length > 0 : false
    await keepInvoiceSetting(orgId, "whatsappReminders", {
      on, channelConfigId: channelConfigId ?? null, by: on && !before.on ? userId : before.by,
      // Texts approved earlier are no news; for a new number Meta's word is.
      readyAt: ready ? before.readyAt ?? new Date().toISOString() : null,
    })
  }
  if (on && config) await refreshTexts(orgId, config, deps)
  return { ok: true }
}

export type TestOutcome = { ok: true; phone: string } | { ok: false; code: "NOT_WORKING" | "NO_PHONE" | "NO_INVOICE" | "WHATSAPP_FAILED" }

/** «Özümə sınaq göndər»: the real text with one of the company's own invoices in it, to the phone of whoever presses. */
export async function sendTestToSelf(orgId: string, userId: string, kind: "before" | "late", deps: SendDeps = {}): Promise<TestOutcome> {
  const sender = await loadReminderSender(orgId)
  if (sender.state !== "working" || !sender.config) return { ok: false, code: "NOT_WORKING" }
  const user: { phone: string | null; verifiedPhone: string | null } | null = await prisma.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { phone: true, verifiedPhone: true } })
  const phone = signerPhone(user?.verifiedPhone, sender.country) ?? signerPhone(user?.phone, sender.country)
  if (!phone) return { ok: false, code: "NO_PHONE" }
  const invoices: WrittenInvoice[] = await prisma.invoice.findMany({
    where: { organizationId: orgId, status: { in: OPEN_INVOICE_STATUSES }, balanceDue: { gt: 0 }, dueDate: { not: null } }, orderBy: { dueDate: "desc" }, take: 200,
    select: { id: true, invoiceNumber: true, balanceDue: true, currency: true, dueDate: true, documentLanguage: true, company: { select: { id: true, name: true, phone: true } }, contact: { select: { id: true, fullName: true, phone: true } } },
  })
  const usable = invoices.filter((invoice) => sender.ready.has(reminderLocale(invoice.documentLanguage)))
  const invoice = usable.find((one) => kindOf(factsOf(one, sender.today)) === kind) ?? usable[0]
  const token = invoice ? await ensureInvoiceViewToken(orgId, invoice.id) : null
  if (!invoice || !token) return { ok: false, code: "NO_INVOICE" }
  const locale = reminderLocale(invoice.documentLanguage)
  const sent = await sendReminderText(sender.config, { to: phone, kind: kindOf(factsOf(invoice, sender.today)) ?? "late", locale, values: valuesOf(sender, invoice, locale), token }, deps)
  return sent.ok ? { ok: true, phone } : { ok: false, code: "WHATSAPP_FAILED" }
}

/** Organizations whose texts Meta has not approved yet are asked about again; the first approval is told once to who switched it on. */
export async function watchTexts(deps: SendDeps = {}): Promise<{ asked: number; ready: number }> {
  const waiting: { id: string; settings: unknown; plan: string; addons: unknown; features: unknown; modules: unknown }[] = await prisma.organization.findMany({
    where: { isActive: true, settings: { path: ["invoice", "whatsappReminders", "on"], equals: true } }, select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true }, take: 1000,
  })
  const total = { asked: 0, ready: 0 }
  for (const org of waiting) {
    const setting = readWhatsappSetting(org.settings)
    if (!setting.channelConfigId || !orgFieldsHaveModule(org as Parameters<typeof orgFieldsHaveModule>[0], "finance")) continue
    try {
      await runWithTenant(org.id, async () => {
        const config = await resolveWhatsAppConfig(org.id, { channelConfigId: setting.channelConfigId })
        if (!config) return
        const before = await storedTexts(org.id, config.id)
        if (before.every((row) => row.state === "approved") && setting.readyAt) return
        total.asked += 1
        if (readyLocales(await refreshTexts(org.id, config, deps)).length === 0 || setting.readyAt) return
        await keepInvoiceSetting(org.id, "whatsappReminders", { on: true, channelConfigId: setting.channelConfigId, by: setting.by, readyAt: new Date().toISOString() })
        total.ready += 1
        const who: { id: string }[] = await prisma.user.findMany({ where: { organizationId: org.id, isActive: true, ...(setting.by ? { id: setting.by } : { role: "admin" }) }, select: { id: true } })
        await notifyPeopleInLanguage({ organizationId: org.id, userIds: who.map((user) => user.id), type: "success", entityType: "invoice", entityId: "whatsapp", kind: "invoice.whatsapp_ready", text: invoiceWhatsappReadyNotice() })
      })
    } catch (error) {
      console.error("[invoice-whatsapp] texts not looked at", error instanceof Error ? error.name : typeof error)
    }
  }
  return total
}
