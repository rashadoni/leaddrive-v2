import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRls, withRlsSessionAuth } from "@/lib/with-rls"
import { MAX_REPLIES_PER_CONTACT_PER_MONTH, checkAiBudget, getAiLimits, readAiLimits } from "@/lib/ai/budget"
import { holdsSettingsSectionForRequest } from "@/lib/settings-sections"

/**
 * GET /api/v1/settings/ai-budget — whether the AI runs or stands until the 1st, and the reply limits
 * PATCH { aiLimits } — the reply limits (admin)
 *
 * No amount: what the AI cost and the monthly limit are LeadDrive's (/api/v1/admin/tenants/[id]/ai-spend), who sets
 * its own price for each client (owner, 2027-01-02).
 */
async function state(orgId: string) {
  const [budget, limits] = await Promise.all([checkAiBudget(orgId), getAiLimits(orgId)])
  return { allowed: budget.allowed, resetsAt: budget.resetsAt, limits }
}

export const GET = withRls(async (_req, { orgId }) => {
  return NextResponse.json({ data: await state(orgId) })
})

export const PATCH = withRlsSessionAuth(async (req, auth) => {
  if (!holdsSettingsSectionForRequest(auth, req)) return NextResponse.json({ error: "Admin role required" }, { status: 403 })
  const orgId = auth.orgId
  const body = await req.json()
  const { aiLimits } = body as {
    // maxRepliesPerConversation and maxRepliesPerContactPerDay: sent by a tab opened before
    // the lifetime cap was removed and the per-day cap became a thirty-day one; ignored.
    aiLimits?: { maxRepliesPerConversation?: unknown; maxRepliesPerContactPerDay?: unknown; maxRepliesPerContactPerMonth?: number; maxOutputTokens?: number }
  }

  // A6 — granular limits validation (int ranges; anything else is rejected, not coerced).
  const intOk = (v: unknown, min: number, max: number) =>
    v === undefined || (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max)
  if (
    aiLimits !== undefined &&
    !(
      typeof aiLimits === "object" && aiLimits !== null &&
      intOk(aiLimits.maxRepliesPerContactPerMonth, 1, MAX_REPLIES_PER_CONTACT_PER_MONTH) &&
      intOk(aiLimits.maxOutputTokens, 64, 4096)
    )
  ) {
    return NextResponse.json({ error: "Invalid aiLimits" }, { status: 400 })
  }

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  })

  const settings = (org?.settings as Record<string, any>) || {}
  if (aiLimits !== undefined) {
    const { maxRepliesPerContactPerMonth, maxOutputTokens } = aiLimits
    const { maxRepliesPerConversation: _lifetime, maxRepliesPerContactPerDay: _perDay, ...kept } = (settings.aiLimits ?? {}) as Record<string, unknown>
    settings.aiLimits = {
      ...kept,
      // What is in force now, with a stored per-day number already read as thirty days.
      ...readAiLimits(settings),
      ...(maxRepliesPerContactPerMonth !== undefined ? { maxRepliesPerContactPerMonth } : {}),
      ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    }
  }

  await prisma.organization.update({
    where: { id: orgId },
    data: { settings },
  })

  return NextResponse.json({ data: await state(orgId) })
})
