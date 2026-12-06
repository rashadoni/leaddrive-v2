/**
 * POST /api/v1/loyalty-accounts/till/cancel  body: { redemptionId }
 *
 * A reward the member claimed in the portal and never came for: an
 * administrator cancels the claim and the points go back (an
 * `adjustment_credit`, so the lifetime total and the tier do not move). One
 * transaction on the locked claim: two taps return the points once.
 */
import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { isLoyaltyAdmin } from "@/lib/loyalty/till-guard"

export const POST = withRlsAuth("loyalty", "write", async (req: NextRequest, auth) => {
  const orgId = auth.orgId
  if (!isLoyaltyAdmin(auth.role)) {
    return NextResponse.json({ error: "Only an administrator cancels a claimed reward", code: "ADMIN_ONLY" }, { status: 403 })
  }
  const body = (await req.json().catch(() => null)) as { redemptionId?: unknown } | null
  const redemptionId = typeof body?.redemptionId === "string" ? body.redemptionId.trim() : ""
  if (!redemptionId) return NextResponse.json({ error: "`redemptionId` is required" }, { status: 400 })

  const now = new Date()
  try {
    const out = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const rows = await tx.$queryRaw<Array<{ id: string; status: string; contactId: string; pointsSpent: number; loyaltyRewardId: string }>>`
        SELECT "id", "status", "contactId", "pointsSpent", "loyaltyRewardId" FROM "loyalty_redemptions"
        WHERE "id" = ${redemptionId} AND "organizationId" = ${orgId} FOR UPDATE
      `
      const claim = rows[0]
      if (!claim) return { missing: true as const }
      if (claim.status !== "pending") return { notWaiting: true as const }
      const accounts = await tx.$queryRaw<Array<{ id: string; points: number }>>`
        SELECT "id", "points" FROM "loyalty_accounts"
        WHERE "organizationId" = ${orgId} AND "contactId" = ${claim.contactId} FOR UPDATE
      `
      const account = accounts[0]
      if (!account) return { missing: true as const }
      const reward: { name: string } | null = await tx.loyaltyReward.findFirst({
        where: { id: claim.loyaltyRewardId, organizationId: orgId },
        select: { name: true },
      })
      await tx.loyaltyRedemption.updateMany({
        where: { id: claim.id, organizationId: orgId, status: "pending" },
        data: { status: "cancelled", cancelledBy: auth.userId, cancelledAt: now },
      })
      await tx.loyaltyAccount.updateMany({
        where: { id: account.id, organizationId: orgId },
        data: { points: { increment: claim.pointsSpent } },
      })
      await tx.loyaltyTransaction.create({
        data: {
          organizationId: orgId,
          loyaltyAccountId: account.id,
          type: "adjustment_credit",
          delta: claim.pointsSpent,
          lifetimeDelta: 0,
          reason: `Reward cancelled: ${reward?.name ?? ""}`.slice(0, 500),
          createdBy: auth.userId,
        },
      })
      return { points: account.points + claim.pointsSpent, returned: claim.pointsSpent }
    })
    if ("missing" in out) return NextResponse.json({ error: "Claim not found" }, { status: 404 })
    if ("notWaiting" in out) return NextResponse.json({ error: "This reward is not waiting any more", code: "NOT_WAITING" }, { status: 409 })
    return NextResponse.json({ success: true, points: out.points, returned: out.returned })
  } catch (error) {
    console.error("[loyalty till cancel] failed:", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Failed to cancel the claim" }, { status: 500 })
  }
})
