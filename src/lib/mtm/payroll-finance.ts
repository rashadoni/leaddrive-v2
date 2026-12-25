/**
 * An approved month in «Maliyyə» (src/lib/mtm/payroll-store.ts): DRAFT payment orders — the salaries, the income tax, each
 * insurance with the company's part, and what is held by writs. Drafts only: Finance approves and pays them by its own
 * rules, and nobody approves an order of their own. Once for a month; opened again, the month takes its drafts back.
 *
 * Who: whoever approves the month and may write in Finance.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { checkPermission, type Role } from "@/lib/permissions"
import { readerHasModule } from "@/lib/org-module-check"
import { nextOrderNumber, orderPrefix } from "@/lib/finance/payment-order-number"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { lockApprovedRun, payMonthName, type ApprovedRun } from "@/lib/mtm/payroll-store"

/** The company has «Maliyyə», this person's card does not hide it, and their role writes there. */
export const mayWriteFinance = async (auth: { orgId: string; role: string; hiddenModules?: string[] }) => checkPermission(auth.role as Role, "finance", "write") && await readerHasModule(auth, "finance")

export interface PayrollOrder { payee: string; purpose: string; currency: string; cents: number }
/** What is to be paid and to whom. A currency other than the manat has no tax here: the accountant withholds it. */
export function payrollOrders(run: Pick<ApprovedRun, "month" | "slips">): PayrollOrder[] {
  const month = `${payMonthName(run.month, "az").toLocaleLowerCase("az")} ${run.month.slice(0, 4)}`, orders: PayrollOrder[] = []
  for (const currency of [...new Set(run.slips.map((one) => one.slip.currency))].sort()) {
    const slips = run.slips.filter((one) => one.slip.currency === currency).map((one) => one.slip), of = (count: (slip: (typeof slips)[number]) => number) => slips.reduce((sum, slip) => sum + count(slip), 0)
    const line = (key: string) => of(({ result }) => result.lines.reduce((sum, one) => sum + (one.section === "withheld" && one.key === key ? one.cents : 0), 0) + (result.employer && key !== "incomeTax" ? result.employer[key as "social"] : 0))
    // The difference of a month counted again brings its own tax, and both parts of its insurance.
    const adjusted = (key: "incomeTax" | "social" | "unemployment" | "medical") => of(({ answers }) => (answers.adjust ?? []).reduce((sum, one) => sum + one[key] + (key === "incomeTax" ? 0 : one.employer[key]), 0))
    const writs = of(({ facts, result }) => (facts?.held ?? []).reduce((sum, held) => sum + (held.kind === "other" ? 0 : result.lines.find((one) => one.key === `held.${held.id}`)?.cents ?? 0), 0))
    const put = (payee: string, purpose: string, cents: number) => { if (cents > 0) orders.push({ payee, purpose: `${purpose}, ${month}`, currency, cents }) }
    put("Əməkdaşlar", `Əmək haqqı, ${slips.length} nəfər`, of((slip) => slip.result.pay))
    put("Dövlət Vergi Xidməti", "Muzdlu işdən gəlir vergisi", line("incomeTax") + adjusted("incomeTax"))
    put("Dövlət Sosial Müdafiə Fondu", "Məcburi dövlət sosial sığorta haqqı", line("social") + adjusted("social"))
    put("İşsizlikdən sığorta fondu", "İşsizlikdən sığorta haqqı", line("unemployment") + adjusted("unemployment"))
    put("İcbari tibbi sığorta", "İcbari tibbi sığorta haqqı", line("medical") + adjusted("medical"))
    put("İcra sənədləri üzrə", "Aliment və icra sənədləri üzrə tutulmalar", writs)
  }
  return orders
}

export async function preparePayrollOrders(actor: AttendanceReviewer, month: unknown, now = new Date()): Promise<{ orders: number }> {
  const { organizationId } = actor
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const run = await lockApprovedRun(tx, actor, month, now)
        if (run.paymentOrderIds.length) throw new AttendanceRequestError("MTM_ATTENDANCE_PAYROLL_ORDERS_MADE", 409)
        const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { settings: true } }), prefix = orderPrefix(org?.settings)
        const numbers = (await tx.paymentOrder.findMany({ where: { organizationId }, select: { orderNumber: true } })).map((one: { orderNumber: string }) => one.orderNumber), ids: string[] = []
        for (const order of payrollOrders(run)) {
          const orderNumber = nextOrderNumber(prefix, numbers)
          numbers.push(orderNumber)
          ids.push((await tx.paymentOrder.create({ data: { organizationId, orderNumber, counterpartyName: order.payee, amount: order.cents / 100, currency: order.currency, purpose: order.purpose, createdBy: actor.userId }, select: { id: true } })).id)
        }
        await tx.mtmPayrollRun.update({ where: { id: run.id }, data: { paymentOrderIds: ids } })
        await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: null, entity: "mtm_payroll", entityId: run.id, action: "MTM_ATTENDANCE_PAYROLL_ORDERS_MADE", metadataKind: "mtm_attendance_payroll", newData: { month: run.month, orders: ids.length } } })
        return { orders: ids.length }
      }, { timeout: 30_000 }) as { orders: number }
    } catch (error) {
      // The number was taken between reading and writing.
      if (attempt >= 4 || !(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error
    }
  }
}
