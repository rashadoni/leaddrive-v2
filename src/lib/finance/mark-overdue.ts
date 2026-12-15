import { prisma } from "@/lib/prisma"

/** Bills and invoices whose due day has passed become «overdue»; on the due day itself they are still in time. */
export async function markOverdue(orgId: string, today: Date): Promise<{ bills: number; invoices: number }> {
  const late = { organizationId: orgId, dueDate: { lt: today }, balanceDue: { gt: 0 } }
  const [bills, invoices] = await Promise.all([
    prisma.bill.updateMany({ where: { ...late, status: { in: ["pending", "partially_paid"] } }, data: { status: "overdue" } }),
    prisma.invoice.updateMany({ where: { ...late, status: { in: ["sent", "viewed", "partially_paid"] } }, data: { status: "overdue" } }),
  ])
  return { bills: bills.count, invoices: invoices.count }
}
