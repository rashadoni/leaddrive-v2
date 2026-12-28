/**
 * What comes back after a WhatsApp reminder (src/lib/invoices/whatsapp/sender.ts): Meta's word on whether it arrived, and
 * the customer's own answer. Called by the number's webhook inside the organization whose number it is.
 */
import { prisma } from "@/lib/prisma"
import { checkPermission } from "@/lib/permissions"
import { OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { letterAfterRefusal } from "@/lib/invoices/remind"
import { invoiceReminderAnsweredNotice } from "@/lib/notifications/crm-notice-text"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"

const EARLIER: Record<string, string[]> = { sent: ["sending"], delivered: ["sending", "sent"], read: ["sending", "sent", "delivered"], failed: ["sending", "sent"] }

/** «Дошло», «прочитано», or «не дошло» — and then the same reminder goes by letter. A late «delivered» never undoes «read». */
export async function recordReminderStatus(orgId: string, input: { messageId: string; status: string; mark?: string | null; code?: string | null }, now = new Date()): Promise<void> {
  const from = EARLIER[input.status]
  if (!from) return
  // The row's own id came back with the status: the message's id may not be on the row yet.
  const own = /^invoice-reminder:([a-f\d-]{36})$/i.exec(input.mark ?? "")?.[1]
  const match = { organizationId: orgId, channel: "whatsapp", ...(own ? { id: own } : { waMessageId: input.messageId }) }
  if (input.status !== "failed") {
    await prisma.invoiceReminder.updateMany({ where: { ...match, status: { in: from } }, data: { status: input.status, waMessageId: input.messageId, ...(input.status === "read" ? { readAt: now } : input.status === "delivered" ? { deliveredAt: now } : {}) } })
    return
  }
  const row: { id: string; invoiceId: string } | null = await prisma.invoiceReminder.findFirst({ where: { ...match, status: { in: from } }, select: { id: true, invoiceId: true } })
  if (!row) return
  const reason = input.code ? `meta_${input.code}` : "refused"
  // Taken once: Meta repeats its callbacks, and a repeated one must not send a second letter.
  const taken: { count: number } = await prisma.invoiceReminder.updateMany({ where: { id: row.id, organizationId: orgId, waProblem: null }, data: { waProblem: reason } })
  if (taken.count === 1) await letterAfterRefusal(orgId, row, reason)
}

/** An answer this long after a reminder is still an answer to it. */
const ANSWER_DAYS = 30

/**
 * The customer wrote after a reminder: every unpaid invoice reminded of in that conversation is held until a person says
 * when to go on, and whoever made the invoice is told — a silent plan nobody knows of would lose the money.
 */
export async function noteReminderAnswer(orgId: string, conversationId: string, now = new Date()): Promise<void> {
  const rows: { id: string; invoice: { id: string; invoiceNumber: string; createdBy: string | null; status: string; company: { name: string } | null; contact: { fullName: string } | null; recipientName: string | null } }[] = await prisma.invoiceReminder.findMany({
    where: { organizationId: orgId, conversationId, repliedAt: null, channel: "whatsapp", createdAt: { gte: new Date(now.getTime() - ANSWER_DAYS * 86_400_000), lte: now } },
    select: { id: true, invoice: { select: { id: true, invoiceNumber: true, createdBy: true, status: true, company: { select: { name: true } }, contact: { select: { fullName: true } }, recipientName: true } } },
  })
  if (rows.length === 0) return
  const taken: { count: number } = await prisma.invoiceReminder.updateMany({ where: { id: { in: rows.map((row) => row.id) }, organizationId: orgId, repliedAt: null }, data: { repliedAt: now } })
  if (taken.count === 0) return
  const open = new Map(rows.filter((row) => OPEN_INVOICE_STATUSES.includes(row.invoice.status)).map((row) => [row.invoice.id, row.invoice]))
  for (const invoice of open.values()) {
    const people = await whoIsTold(orgId, invoice.createdBy)
    await notifyPeopleInLanguage({
      organizationId: orgId, userIds: people, type: "info", entityType: "invoice", entityId: invoice.id, kind: "invoice.reminder_answered",
      text: invoiceReminderAnsweredNotice({ number: invoice.invoiceNumber, customer: invoice.company?.name ?? invoice.contact?.fullName ?? invoice.recipientName ?? "" }),
    })
  }
}

/** Who made the invoice, while they still work and read invoices; else the administrators and managers. */
async function whoIsTold(orgId: string, createdBy: string | null): Promise<string[]> {
  const author: { id: string; role: string } | null = createdBy ? await prisma.user.findFirst({ where: { id: createdBy, organizationId: orgId, isActive: true }, select: { id: true, role: true } }) : null
  if (author && checkPermission(author.role as Parameters<typeof checkPermission>[0], "invoices", "read")) return [author.id]
  const others: { id: string }[] = await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, role: { in: ["admin", "manager"] } }, select: { id: true } })
  return others.map((user) => user.id)
}
