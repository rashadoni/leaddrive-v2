/**
 * What «Bütün yeni hesablar üçün belə olsun» left for a new invoice (`settings.invoice.reminderPlan`, written by
 * …/invoices/[id]/reminder-plan). Every way an invoice is made asks it; nothing there — the CRM reminds nobody by itself.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { readReminderPlan } from "@/lib/invoices/reminder-plan"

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
