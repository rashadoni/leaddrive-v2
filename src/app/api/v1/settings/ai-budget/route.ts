import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRls, withRlsSessionAuth } from "@/lib/with-rls"
import { AI_LIMIT_DAYS, MAX_REPLIES_PER_CONTACT_PER_MONTH, checkAiBudget, getAiLimits, readAiLimits } from "@/lib/ai/budget"
import { holdsSettingsSectionForRequest } from "@/lib/settings-sections"

/** A limit is a sum in dollars a month: under a dollar is too small to mean anything, three hundred thousand a typo. */
const MIN_MONTHLY_LIMIT_USD = 1
const MAX_MONTHLY_LIMIT_USD = 300_000
/** What a screen opened before 2026-12-01 may still send: its field was a sum per day. */
const MIN_DAILY_LIMIT_USD = 0.5
const MAX_DAILY_LIMIT_USD = 10_000

const cents = (value: number) => Math.round(value * 100) / 100

/**
 * GET /api/v1/settings/ai-budget — this month's spend against the limit
 * PATCH /api/v1/settings/ai-budget — reply limits and the monthly limit (admin)
 *
 * The limit is the organization's own (owner, 2026-11-11: «лимит в
 * балансе сколько загрузил… если клиент захочет, то пусть ставит лимит»):
 * none unless its admin sets one in «Настройки → ИИ и расходы»;
 * `monthlyLimit: null` clears it. Members who are not admins still cannot
 * change it.
 *
 * It is a sum for the calendar month (owner, 2026-12-01: «там нужно не дневной
 * а ежемесячный»). `limit` is the field of a screen opened before that day,
 * where the same box said «в день»: the number typed there is stored as thirty
 * of those days, so what the person read and what is enforced still agree.
 */
export const GET = withRls(async (_req, { orgId }) => {
  const [budget, limits] = await Promise.all([checkAiBudget(orgId), getAiLimits(orgId)])
  return NextResponse.json({ data: { ...budget, limits } })
})

export const PATCH = withRlsSessionAuth(async (req, auth) => {
  if (!holdsSettingsSectionForRequest(auth, req)) return NextResponse.json({ error: "Admin role required" }, { status: 403 })
  const orgId = auth.orgId
  const body = await req.json()
  const { monthlyLimit, limit: dailyLimit, aiLimits } = body as {
    monthlyLimit?: number | null
    limit?: number | null
    // maxRepliesPerConversation and maxRepliesPerContactPerDay: sent by a tab opened before
    // the lifetime cap was removed and the per-day cap became a thirty-day one; ignored.
    aiLimits?: { maxRepliesPerConversation?: unknown; maxRepliesPerContactPerDay?: unknown; maxRepliesPerContactPerMonth?: number; maxOutputTokens?: number }
  }

  const sumOk = (value: unknown, min: number, max: number) =>
    value === undefined || value === null || (typeof value === "number" && Number.isFinite(value) && value >= min && value <= max)
  if (!sumOk(monthlyLimit, MIN_MONTHLY_LIMIT_USD, MAX_MONTHLY_LIMIT_USD)) {
    return NextResponse.json({ error: `Monthly limit must be between ${MIN_MONTHLY_LIMIT_USD} and ${MAX_MONTHLY_LIMIT_USD}, or null for none` }, { status: 400 })
  }
  if (!sumOk(dailyLimit, MIN_DAILY_LIMIT_USD, MAX_DAILY_LIMIT_USD)) {
    return NextResponse.json({ error: `Limit must be between ${MIN_DAILY_LIMIT_USD} and ${MAX_DAILY_LIMIT_USD}, or null for none` }, { status: 400 })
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
  // The new field decides; the old one speaks only when the new one is absent.
  const nextLimit = monthlyLimit !== undefined
    ? monthlyLimit
    : dailyLimit === undefined || dailyLimit === null ? dailyLimit : dailyLimit * AI_LIMIT_DAYS
  if (nextLimit !== undefined) {
    // One stored limit: a monthly one replaces the per-day sum it was read from.
    delete settings.aiDailyBudgetUsd
    if (nextLimit === null) delete settings.aiMonthlyBudgetUsd
    else settings.aiMonthlyBudgetUsd = cents(nextLimit)
  }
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

  const [budget, limits] = await Promise.all([checkAiBudget(orgId), getAiLimits(orgId)])
  return NextResponse.json({ data: { ...budget, limits } })
})
