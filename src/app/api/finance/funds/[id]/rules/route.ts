/**
 * A fund's rules (src/lib/finance/fund-rules.ts): what the fund takes by itself. Only the two kinds that run can be
 * written; a rule that cannot run is refused by name, not kept to do nothing.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import {
  FROM_MONTH, FROM_PAYMENT, LEGACY_PAID_RULE, MONTHLY_RULE, RULE_KINDS, firstMonthlyDay, fundRuleProblem,
} from "@/lib/finance/fund-rules"

const ruleSchema = z.object({
  name: z.string().max(200),
  triggerType: z.enum(RULE_KINDS),
  /** A share: 0.1 is 10%. */
  percentage: z.number().optional().nullable(),
  fixedAmount: z.number().optional().nullable(),
}).strict()

const updateRuleSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(200).optional(),
  percentage: z.number().optional().nullable(),
  fixedAmount: z.number().optional().nullable(),
  isActive: z.boolean().optional(),
}).strict()

type RouteContext = { params: Promise<{ id: string }> }

const refused = (code: string, status = 400) => NextResponse.json({ error: code, code }, { status })

export const GET = withRlsAuth<RouteContext>(
  "finance",
  "read",
  async (_req, auth, { params }) => {
    const { id: fundId } = await params
    const fund = await prisma.fund.findFirst({ where: { id: fundId, organizationId: auth.orgId }, select: { id: true } })
    if (!fund) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const [rules, org, deposits] = await Promise.all([
      prisma.fundRule.findMany({ where: { fundId, organizationId: auth.orgId }, orderBy: { createdAt: "asc" } }),
      prisma.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } }),
      prisma.fundTransaction.findMany({
        where: { organizationId: auth.orgId, fundId, relatedType: { in: [FROM_PAYMENT, FROM_MONTH] } },
        select: { relatedId: true, amount: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      }),
    ])
    // What each rule has put in so far, and when last — the rule says it works by what it did, not by being written.
    const byRule = new Map<string, { count: number; total: number; lastAt: Date; lastAmount: number }>()
    for (const row of deposits) {
      const ruleId = (row.relatedId ?? "").split(":")[0]
      const seen = byRule.get(ruleId)
      if (seen) { seen.count++; seen.total += Number(row.amount) }
      else byRule.set(ruleId, { count: 1, total: Number(row.amount), lastAt: row.createdAt, lastAmount: Number(row.amount) })
    }
    return NextResponse.json({
      data: rules.map((rule) => ({
        ...rule,
        runs: !fundRuleProblem(rule),
        legacy: rule.triggerType === LEGACY_PAID_RULE,
        startsOn: rule.triggerType === MONTHLY_RULE ? firstMonthlyDay(rule.activeSince, org?.settings) : null,
        deposits: byRule.get(rule.id) ?? null,
      })),
    })
  },
)

export const POST = withRlsAuth<RouteContext>(
  "finance",
  "write",
  async (req, auth, { params }) => {
    const { id: fundId } = await params
    const fund = await prisma.fund.findFirst({ where: { id: fundId, organizationId: auth.orgId }, select: { id: true } })
    if (!fund) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const parsed = ruleSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return refused("KIND_UNKNOWN")
    const rule = {
      name: parsed.data.name.trim(),
      triggerType: parsed.data.triggerType,
      percentage: parsed.data.triggerType === MONTHLY_RULE ? null : parsed.data.percentage ?? null,
      fixedAmount: parsed.data.triggerType === MONTHLY_RULE ? parsed.data.fixedAmount ?? null : null,
    }
    const problem = fundRuleProblem(rule)
    if (problem) return refused(problem)
    const created = await prisma.fundRule.create({ data: { organizationId: auth.orgId, fundId, ...rule } })
    return NextResponse.json({ data: created }, { status: 201 })
  },
)

export const PUT = withRlsAuth<RouteContext>(
  "finance",
  "write",
  async (req, auth, { params }) => {
    const { id: fundId } = await params
    const parsed = updateRuleSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return refused("KIND_UNKNOWN")
    const data = parsed.data

    const existing = await prisma.fundRule.findFirst({ where: { id: data.id, fundId, organizationId: auth.orgId } })
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const next = {
      name: data.name !== undefined ? data.name.trim() : existing.name,
      triggerType: existing.triggerType,
      percentage: data.percentage !== undefined ? data.percentage : existing.percentage,
      fixedAmount: data.fixedAmount !== undefined ? data.fixedAmount : existing.fixedAmount,
    }
    const turnsOn = data.isActive === true && !existing.isActive
    // A rule that stays on, or is turned on, and is changed must be able to run; turning one off never needs to.
    const staysOn = data.isActive ?? existing.isActive
    const changed = turnsOn || data.name !== undefined || data.percentage !== undefined || data.fixedAmount !== undefined
    const problem = staysOn && changed ? fundRuleProblem(next) : null
    if (problem) return refused(problem)
    // Compare-and-set on what was read: two edits at once — the second is told, not lost.
    const updated = await prisma.fundRule.updateMany({
      where: { id: data.id, organizationId: auth.orgId, updatedAt: existing.updatedAt },
      data: {
        name: next.name,
        percentage: next.percentage,
        fixedAmount: next.fixedAmount,
        ...(data.isActive !== undefined && { isActive: data.isActive }),
        // What came while it was off is not counted.
        ...(turnsOn && { activeSince: new Date() }),
      },
    })
    if (updated.count !== 1) return refused("RULE_CHANGED", 409)
    return NextResponse.json({ data: await prisma.fundRule.findFirst({ where: { id: data.id, organizationId: auth.orgId } }) })
  },
)

export const DELETE = withRlsAuth<RouteContext>(
  "finance",
  "delete",
  async (req, auth, { params }) => {
    const { id: fundId } = await params
    const parsed = z.object({ id: z.string().min(1).max(100) }).strict().safeParse(await req.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: "id required" }, { status: 400 })

    const deleted = await prisma.fundRule.deleteMany({ where: { id: parsed.data.id, fundId, organizationId: auth.orgId } })
    if (deleted.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json({ data: { success: true } })
  },
)
