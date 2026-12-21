/**
 * «Код клиента при выдаче награды» — the company's one protection switch
 * (owner 2026-12-06, mockup «Защита карты»). One key in organizations.settings,
 * set in place: `loyaltyGuard = { rewardCode }`. On unless turned off.
 *
 *   GET → the switch, whether a code can be sent from this host, who may change it
 *   PUT { rewardCode } → administrator only
 *
 * And the till's rate (owner 2026-12-07, «Касса делает всё»): «1 балл = 0,01 ₼»,
 * `loyaltyTill = { pointValue }`. Without it points pay only for rewards.
 *   PUT { pointValue: "0.01" | null } → whoever writes loyalty (administrator, manager)
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import { checkPermission, type Role } from "@/lib/permissions"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { AWARDS_PER_CARD_PER_DAY, isLoyaltyAdmin, readLoyaltyGuardSetting } from "@/lib/loyalty/till-guard"
import { parsePointValue, readTillSetting } from "@/lib/loyalty/till-purchase"

async function state(orgId: string, role: string) {
  const [organization, sender, currency] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>,
    signingSender().catch(() => null),
    resolveOrgDefaultCurrency(orgId),
  ])
  return {
    ...readLoyaltyGuardSetting(organization?.settings),
    codeAvailable: signingCodeAvailable(sender),
    mayChange: isLoyaltyAdmin(role),
    awardLimit: AWARDS_PER_CARD_PER_DAY,
    pointValue: readTillSetting(organization?.settings).pointValue,
    currency,
    mayChangeRate: checkPermission(role as Role, "loyalty", "write"),
  }
}

export const GET = withRlsAuth("loyalty", "read", async (_req: NextRequest, auth) => {
  return NextResponse.json({ success: true, data: await state(auth.orgId, auth.role) })
})

export const PUT = withRlsAuth("loyalty", "write", async (req: NextRequest, auth) => {
  const body = (await req.json().catch(() => null)) as { rewardCode?: unknown; pointValue?: unknown } | null
  if (body && "pointValue" in body && body.rewardCode === undefined) {
    // The rate (`settings.loyaltyTill`, TILL_SETTING): loyalty write, the route's own gate — administrator and manager.
    const pointValue = parsePointValue(body.pointValue)
    if (pointValue === "invalid") {
      return NextResponse.json({ error: "`pointValue` — a positive amount with at most four decimals", code: "BAD_RATE" }, { status: 400 })
    }
    const value = JSON.stringify({ pointValue })
    await prisma.$executeRaw`
      UPDATE "organizations"
      SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{loyaltyTill}', ${value}::jsonb, true)
      WHERE "id" = ${auth.orgId}
    `
    return NextResponse.json({ success: true, data: await state(auth.orgId, auth.role) })
  }
  if (!isLoyaltyAdmin(auth.role)) {
    return NextResponse.json({ error: "Only an administrator changes the card's protection", code: "ADMIN_ONLY" }, { status: 403 })
  }
  if (typeof body?.rewardCode !== "boolean") {
    return NextResponse.json({ error: "`rewardCode` must be a boolean" }, { status: 400 })
  }
  // Set in place: a settings form saved at the same moment keeps its own keys.
  const value = JSON.stringify({ rewardCode: body.rewardCode })
  await prisma.$executeRaw`
    UPDATE "organizations"
    SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{loyaltyGuard}', ${value}::jsonb, true)
    WHERE "id" = ${auth.orgId}
  `
  return NextResponse.json({ success: true, data: await state(auth.orgId, auth.role) })
})
