/**
 * «Digər bölmələrdən»: what waits for this person's decision in the other sections — contracts on
 * approval, supplier orders, payment orders. Only the list and the way there: each is decided on its own
 * page by its own rules, and is shown here only where those rules would let this person decide.
 */
import { prisma } from "@/lib/prisma"
import type { AuthResult } from "@/lib/api-auth"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { readerHasModule } from "@/lib/org-module-check"
import { approvalSubmitterOf, mayDecideOwnSubmission } from "@/lib/contract-lifecycle/approval-submitter"
import { mayDecideStage } from "@/lib/clm/screen-refusals"
import { mayActOnStep } from "@/lib/procurement/approval"
import { procurementNumber } from "@/lib/procurement/numbering"
import { isOwnOrderToApprove } from "@/lib/finance/payment-order-approval"

export interface ElsewhereItem {
  kind: "contract" | "purchase_order" | "payment_order"
  id: string
  /** A contract's or an order's own number. */
  number: string
  /** The other side, or what is paid for. */
  about: string | null
  amount: number | null
  currency: string | null
  author: string | null
  at: string
  href: string
}

type Reader = Pick<AuthResult, "orgId" | "userId" | "role"> & { hiddenModules?: string[] }
const MAX = 50

async function contracts(auth: Reader): Promise<Array<Omit<ElsewhereItem, "author"> & { authorId: string | null }>> {
  const rows = (await prisma.contract.findMany({
    where: { organizationId: auth.orgId, status: "pending_approval", currentApprovalStage: { not: null } },
    orderBy: { updatedAt: "desc" },
    take: MAX,
    select: {
      id: true, contractNumber: true, title: true, valueAmount: true, currency: true, updatedAt: true, createdBy: true, currentApprovalStage: true,
      approvalStages: { where: { status: "pending" }, select: { order: true, assigneeUserId: true, originalAssigneeUserId: true, assigneeRole: true } },
    },
  })) as Array<{
    id: string; contractNumber: string; title: string; valueAmount: { toString(): string } | null; currency: string | null; updatedAt: Date; createdBy: string | null; currentApprovalStage: number | null
    approvalStages: Array<{ order: number; assigneeUserId: string | null; originalAssigneeUserId: string | null; assigneeRole: string | null }>
  }>
  const mine = rows.filter((row) => row.approvalStages.some((stage) =>
    stage.order === row.currentApprovalStage
    && mayDecideStage(auth, { assigneeRole: stage.assigneeRole, assigneeUserId: stage.originalAssigneeUserId === auth.userId ? auth.userId : stage.assigneeUserId })))
  const allowed = await Promise.all(mine.map(async (row) => mayDecideOwnSubmission({ userId: auth.userId, role: auth.role, submittedBy: await approvalSubmitterOf(prisma, auth.orgId, row.id) })))
  return mine.filter((_, index) => allowed[index]).map((row) => ({
    kind: "contract" as const, id: row.id, number: row.contractNumber, about: row.title, amount: row.valueAmount === null ? null : Number(row.valueAmount.toString()), currency: row.currency, authorId: row.createdBy, at: row.updatedAt.toISOString(), href: `/contracts/${row.id}`,
  }))
}

/** `costs`: a role that does not see what a purchase costs does not read the sum here either. */
async function purchaseOrders(auth: Reader, costs: boolean) {
  const rows = (await prisma.purchaseOrder.findMany({
    where: { organizationId: auth.orgId, status: "pending_approval" },
    orderBy: { submittedAt: "desc" },
    take: MAX,
    select: {
      id: true, seq: true, revision: true, totalAmount: true, currency: true, submittedAt: true, createdAt: true, createdById: true, supplier: { select: { name: true } },
      approvals: { where: { status: "pending" }, orderBy: { stepNo: "asc" }, select: { revision: true, approverRole: true, approverUserId: true } },
    },
  })) as Array<{
    id: string; seq: number; revision: number; totalAmount: { toString(): string }; currency: string; submittedAt: Date | null; createdAt: Date; createdById: string | null; supplier: { name: string }
    approvals: Array<{ revision: number; approverRole: string | null; approverUserId: string | null }>
  }>
  return rows.filter((row) => {
    const step = row.approvals.find((one) => one.revision === row.revision)
    return Boolean(step && mayActOnStep(step, row, auth))
  }).map((row) => ({
    kind: "purchase_order" as const, id: row.id, number: procurementNumber("order", row.seq), about: row.supplier.name, amount: costs ? Number(row.totalAmount.toString()) : null, currency: row.currency, authorId: row.createdById, at: (row.submittedAt ?? row.createdAt).toISOString(), href: `/procurement/orders/${row.id}`,
  }))
}

async function paymentOrders(auth: Reader) {
  const rows = (await prisma.paymentOrder.findMany({
    where: { organizationId: auth.orgId, status: "pending_approval" },
    orderBy: { updatedAt: "desc" },
    take: MAX,
    select: { id: true, orderNumber: true, counterpartyName: true, amount: true, currency: true, createdBy: true, updatedAt: true },
  })) as Array<{ id: string; orderNumber: string; counterpartyName: string; amount: number; currency: string; createdBy: string | null; updatedAt: Date }>
  return rows.filter((row) => !isOwnOrderToApprove(row, auth)).map((row) => ({
    kind: "payment_order" as const, id: row.id, number: row.orderNumber, about: row.counterpartyName, amount: row.amount, currency: row.currency, authorId: row.createdBy, at: row.updatedAt.toISOString(), href: `/finance/pay/order-${row.id}`,
  }))
}

export async function waitingElsewhere(auth: Reader): Promise<ElsewhereItem[]> {
  const access = orgRoleAccess(auth.orgId)
  const may = (scope: "contracts" | "procurement" | "procurement-costs" | "finance", action: "read" | "write") => checkPermission(auth.role as Role, scope, action, access)
  const found = (await Promise.all([
    may("contracts", "read") && readerHasModule(auth, "contracts").then((on) => (on ? contracts(auth) : [])),
    may("procurement", "read") && readerHasModule(auth, "procurement").then((on) => (on ? purchaseOrders(auth, may("procurement-costs", "read")) : [])),
    may("finance", "write") && readerHasModule(auth, "finance").then((on) => (on ? paymentOrders(auth) : [])),
  ])).flatMap((rows) => rows || [])
  const ids = [...new Set(found.map((row) => row.authorId))].filter((id): id is string => Boolean(id))
  const people = ids.length > 0 ? ((await prisma.user.findMany({ where: { organizationId: auth.orgId, id: { in: ids } }, select: { id: true, name: true } })) as Array<{ id: string; name: string | null }>) : []
  const names = new Map(people.map((person) => [person.id, person.name]))
  return found.map(({ authorId, ...row }) => ({ ...row, author: authorId ? (names.get(authorId) ?? null) : null })).sort((a, b) => b.at.localeCompare(a.at))
}
