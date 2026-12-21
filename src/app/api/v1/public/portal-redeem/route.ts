/**
 * D8 Loyalty — member self-serve redeem (portal Phase 3).
 *
 * POST /api/v1/public/portal-redeem  body: { rewardId }
 *
 * A portal member spends `reward.pointsCost` redeemable points to claim a
 * LoyaltyReward. Identity (contactId) comes ONLY from the portal-token JWT —
 * NEVER the body — so a member can only redeem against their own account
 * (no impersonation). The points are spent now, on the locked account and
 * reward rows (`claimReward`, the same transaction the till uses): `points`
 * only, never lifetime/tier; `stockLimit` holds under two claims at once.
 *
 * Owner 2026-12-06 («Касса», «Защита карты»): the claim WAITS (`pending`) — it
 * used to be written `fulfilled` at once, and the till never learned about it.
 * The cashier now sees it on the member and hands it over there, with the
 * customer's WhatsApp code; an administrator can cancel a claim nobody came
 * for, and the points go back.
 */
import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { getPortalUser } from "@/lib/portal-auth"
import { claimReward } from "@/lib/loyalty/till"

/** Org.features is a JSON string OR native string[] — normalize. */
function parseFeatures(raw: unknown): string[] {
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw || "[]")
      return Array.isArray(v) ? (v as string[]) : []
    } catch {
      return []
    }
  }
  return Array.isArray(raw) ? (raw as string[]) : []
}


export async function POST(req: Request) {
  const user = await getPortalUser()
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const orgId = user.organizationId
  const contactId = user.contactId

  let body: { rewardId?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }
  if (typeof body.rewardId !== "string" || !body.rewardId) {
    return NextResponse.json({ error: "`rewardId` is required" }, { status: 400 })
  }
  const rewardId = body.rewardId

  return runWithTenant(orgId, async () => {
    // member portal must be enabled for this tenant
    const org = await prisma.organization.findFirst({
      where: { id: orgId },
      select: { features: true },
    })
    if (!parseFeatures(org?.features).includes("loyalty_portal")) {
      return NextResponse.json({ error: "Loyalty portal not enabled" }, { status: 403 })
    }

    try {
      const out = await prisma.$transaction((tx: Prisma.TransactionClient) =>
        claimReward(tx, rewardId, { orgId, contactId, origin: "portal", now: new Date() }),
      )
      if (!out.ok) {
        if (out.reason === "insufficient") {
          return NextResponse.json({ error: "insufficient_points", available: out.available, needed: out.needed }, { status: 400 })
        }
        if (out.reason === "no_account") {
          return NextResponse.json({ error: "insufficient_points", available: 0, needed: null }, { status: 400 })
        }
        if (out.reason === "sold_out") return NextResponse.json({ error: "out_of_stock" }, { status: 400 })
        return NextResponse.json({ error: "Reward not found or inactive" }, { status: 404 })
      }
      return NextResponse.json({
        success: true,
        redemptionId: out.redemptionId,
        remainingPoints: out.points,
        /** The reward waits at the till: the cashier hands it over there. */
        status: "pending",
        reward: { name: out.rewardName, pointsSpent: out.pointsSpent },
      })
    } catch (err) {
      console.error("[portal-redeem] error:", err)
      return NextResponse.json({ error: "Failed to redeem" }, { status: 500 })
    }
  })
}
