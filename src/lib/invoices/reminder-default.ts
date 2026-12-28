/**
 * What «Bütün yeni hesablar üçün belə olsun» left for a new invoice (`settings.invoice.reminderPlan`, written by
 * …/invoices/[id]/reminder-plan). Every way an invoice is made asks it; nothing there — the CRM reminds nobody by itself.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { readReminderPlan, type ReminderPlan } from "@/lib/invoices/reminder-plan"

export async function planForNewInvoice(orgId: string): Promise<Prisma.InputJsonValue | undefined> {
  try {
    const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    const plan = readReminderPlan(((org?.settings ?? {}) as { invoice?: { reminderPlan?: unknown } }).invoice?.reminderPlan)
    return plan.on ? (plan as unknown as Prisma.InputJsonValue) : undefined
  } catch (error) {
    // An invoice is made all the same: without a plan nothing is sent, and the card can switch it on.
    console.error("[invoices] the reminder plan was not read", error instanceof Error ? error.name : typeof error)
    return undefined
  }
}

/** One key of `settings.invoice`, written in the database: the page «Настройки → Счета» saves its own keys beside it. */
export async function keepInvoiceSetting(orgId: string, key: "reminderPlan" | "whatsappReminders", value: object): Promise<void> {
  await prisma.$executeRaw`UPDATE "organizations" SET "settings" = jsonb_set(CASE WHEN jsonb_typeof("settings"->'invoice') = 'object' THEN "settings" ELSE jsonb_set(COALESCE("settings", '{}'::jsonb), '{invoice}', '{}'::jsonb) END, ARRAY['invoice', ${key}]::text[], ${JSON.stringify(value)}::jsonb) WHERE id = ${orgId}`
}
export const keepPlanForNew = (orgId: string, plan: Pick<ReminderPlan, "on" | "days">) => keepInvoiceSetting(orgId, "reminderPlan", { on: plan.on, days: plan.days })
