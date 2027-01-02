import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { z } from "zod"

import { checkAiBudget } from "@/lib/ai/budget"
import { aiSpendReport, isSpendGranularity, isSpendRange, RANGES_FOR } from "@/lib/ai/gateway"
import { logAudit, prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { requireSuperAdmin } from "@/lib/superadmin-guard"

/**
 * What a client's AI cost LeadDrive, and the client's monthly limit. LeadDrive's administrator only: no amount of
 * it is shown to the client (owner, 2027-01-02), who pays the price agreed with him.
 *
 * GET ?granularity=day|week|month&range=7d|30d|90d|12m&tz= · PATCH { monthlyLimit: dollars | null }
 */
type Context = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Context) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  const { id } = await params
  const query = new URL(req.url).searchParams
  const granularity = query.get("granularity") ?? "week", range = query.get("range") ?? "90d"
  if (!isSpendGranularity(granularity) || !isSpendRange(range) || !RANGES_FOR[granularity].includes(range)) {
    return NextResponse.json({ error: "Unsupported granularity or range" }, { status: 400 })
  }
  const data = await runWithTenant(id, () => aiSpendReport(id, { granularity, range, timeZone: query.get("tz") ?? undefined }))
  return NextResponse.json({ data })
}

const limitSchema = z.strictObject({ monthlyLimit: z.number().min(1).max(300_000).nullable() })

export async function PATCH(req: NextRequest, { params }: Context) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  const { id } = await params
  const parsed = limitSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "A limit is a sum of dollars a month, or null" }, { status: 400 })
  const limit = parsed.data.monthlyLimit === null ? null : Math.round(parsed.data.monthlyLimit * 100) / 100
  // One key of the settings, merged in the database: the client's own screens save theirs beside it.
  const changed = await runWithRlsBypass(async () => await prisma.$executeRaw(Prisma.sql`
    UPDATE organizations SET settings = (COALESCE(settings::jsonb, '{}'::jsonb) - 'aiDailyBudgetUsd' - 'aiMonthlyBudgetUsd')
      || ${JSON.stringify(limit === null ? {} : { aiMonthlyBudgetUsd: limit })}::jsonb, "updatedAt" = NOW() WHERE id = ${id}`))
  if (!changed) return NextResponse.json({ error: "Tenant not found" }, { status: 404 })
  logAudit(auth.orgId, "update", "tenant", id, id, { newValue: { aiMonthlyBudgetUsd: limit } })
  return NextResponse.json({ data: await runWithTenant(id, () => checkAiBudget(id)) })
}
