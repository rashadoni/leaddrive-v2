import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, isAdmin, type Role } from "@/lib/permissions"
import { approvalRulesSchema, readApprovalRules, type ApprovalRule } from "@/lib/procurement/approval"
import type { LadderMissing, LadderPerson } from "@/lib/procurement/approval-ladder"
import { hundredths, limitCurrency } from "@/lib/procurement/approval-amount"
import { onlyApprovedOf } from "@/lib/procurement/supplier-card/rules"
import { tenderFrom } from "@/lib/procurement/tender/store"
import { badRequest, canSeeProcurementCosts, money, readJsonBody } from "@/lib/procurement/access"
import { keptRate } from "@/lib/erp/currency-rates-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { userOpensModule } from "@/lib/user-module-access"

/**
 * Approval limits of purchase orders (task 3.4), in `settings.procurement`.
 * Everyone in purchasing reads them — the order card shows who is next — and
 * only an administrator changes them.
 *
 * With the rules go the people who can decide at all (an approver opens the order:
 * `procurement` read and the section not hidden), whoever a rule names and who no
 * longer can, and the sums of the last three months' orders in the currency of the
 * limits — to those who see purchase prices.
 */
const RECENT_DAYS = 90, RECENT_MAX = 3000

const namedIn = (rules: readonly ApprovalRule[]) => [...new Set(rules.flatMap((rule) => rule.approvers.flatMap((one) => ("userId" in one ? [one.userId] : []))))]

type UserRow = { id: string; name: string | null; email: string; role: string; isActive: boolean; hiddenModules: unknown }
/** An administrator acts on any step; anybody else has to open the order first. */
const mayDecide = (user: UserRow) => user.isActive && (isAdmin(user.role as Role) || (checkPermission(user.role as Role, "procurement", "read") && userOpensModule(user, "procurement")))

async function recentSums(orgId: string, currency: string): Promise<Array<number | null>> {
  const orders: { totalAmount: Prisma.Decimal; currency: string }[] = await prisma.purchaseOrder.findMany({
    where: { organizationId: orgId, submittedAt: { gte: new Date(Date.now() - RECENT_DAYS * 86_400_000) }, status: { not: "cancelled" } },
    select: { totalAmount: true, currency: true }, orderBy: { submittedAt: "desc" }, take: RECENT_MAX,
  })
  // By the rates already kept: a page of settings does not wait for a bank.
  const today = (await organizationNow(orgId)).slice(0, 10), manats = new Map<string, number | null>([["AZN", 1]])
  for (const one of new Set([currency, ...orders.map((order) => order.currency)])) if (!manats.has(one)) manats.set(one, Number((await keptRate(prisma, orgId, one, today))?.rate) || null)
  const own = manats.get(currency) ?? null
  return orders.map((order) => {
    const theirs = manats.get(order.currency) ?? null, total = money(order.totalAmount)
    return order.currency === currency ? total : theirs && own ? hundredths((total * theirs) / own) : null
  })
}

export const GET = withRlsAuth("procurement", "read", async (_req, { orgId, role }) => {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const rules = readApprovalRules(org?.settings), currency = await limitCurrency(orgId)
  const users: UserRow[] = await prisma.user.findMany({
    where: { organizationId: orgId, OR: [{ isActive: true, role: { notIn: ["reviewer"] } }, { id: { in: namedIn(rules) } }] },
    select: { id: true, name: true, email: true, role: true, isActive: true, hiddenModules: true },
    orderBy: { name: "asc" },
  })
  const nameOf = (user: UserRow) => user.name || user.email
  const people: LadderPerson[] = users.filter(mayDecide).map((user) => ({ id: user.id, name: nameOf(user), role: isAdmin(user.role as Role) ? "admin" : user.role }))
  const missing: LadderMissing[] = users.filter((user) => !mayDecide(user) && namedIn(rules).includes(user.id)).map((user) => ({ id: user.id, name: nameOf(user), left: !user.isActive }))
  return NextResponse.json({ success: true, data: { approvalRules: rules, tenderFrom: tenderFrom(org?.settings), onlyApprovedSuppliers: onlyApprovedOf(org?.settings), currency, people, missing, recent: canSeeProcurementCosts(role) ? await recentSums(orgId, currency) : null } })
})

const putSchema = z.object({ approvalRules: approvalRulesSchema }).strict()

export const PUT = withRlsAuth("procurement", "write", async (req, { orgId, userId, role }) => {
  if (!isAdmin(role)) return NextResponse.json({ error: "Only an administrator sets approval limits" }, { status: 403 })
  const read = await readJsonBody(req)
  if (!read.ok) return read.response
  const parsed = putSchema.safeParse(read.body)
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid input", "INVALID_RULES")
  const named = namedIn(parsed.data.approvalRules)
  if (named.length > 0) {
    const found = await prisma.user.count({ where: { organizationId: orgId, id: { in: named }, isActive: true } })
    if (found !== named.length) return badRequest("An approver is not a person of this organization", "UNKNOWN_USER")
  }
  const rules = [...parsed.data.approvalRules].sort((a, b) => a.minAmount - b.minAmount)
  const before = await prisma.$transaction(async (tx) => {
    // Other settings live in the same JSON; the row lock keeps a parallel save of them.
    await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${orgId} FOR UPDATE`
    const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } })
    const settings = (org.settings && typeof org.settings === "object" ? org.settings : {}) as Record<string, unknown>
    const procurement = (settings.procurement && typeof settings.procurement === "object" ? settings.procurement : {}) as Record<string, unknown>
    await tx.organization.update({
      where: { id: orgId },
      data: { settings: { ...settings, procurement: { ...procurement, approvalRules: rules } } as Prisma.InputJsonValue },
    })
    return readApprovalRules(settings)
  })
  await logAudit(orgId, "update", "settings", orgId, "procurement.approvalRules", { oldValue: before, newValue: rules, userId })
  return NextResponse.json({ success: true, data: { approvalRules: rules } })
})

/** One setting at a time; what is not named stays as it is. */
const patchSchema = z.union([z.object({ tenderFrom: z.number().positive().max(1e12).nullable() }).strict(), z.object({ onlyApprovedSuppliers: z.boolean() }).strict()])
export const PATCH = withRlsAuth("procurement", "write", async (req, { orgId, userId, role }) => {
  if (!isAdmin(role)) return NextResponse.json({ error: "Only an administrator changes the settings", code: "FORBIDDEN" }, { status: 403 })
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return badRequest("Invalid input", "INVALID")
  await prisma.$executeRaw`UPDATE "organizations" SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{procurement}', COALESCE("settings"->'procurement', '{}'::jsonb) || ${JSON.stringify(parsed.data)}::jsonb) WHERE "id" = ${orgId}`
  logAudit(orgId, "update", "settings", orgId, "procurement", { newValue: parsed.data, userId })
  return NextResponse.json({ success: true, data: parsed.data })
})
