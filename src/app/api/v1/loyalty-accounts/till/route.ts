/**
 * The till's view of a member (owner 2026-12-06, mockup «Касса» — «Давай»).
 *
 * GET /api/v1/loyalty-accounts/till?contactId=…
 *
 * What the cashier needs after finding the customer: which rewards they can be
 * handed, which ones they claimed in the portal and are waiting for, and what
 * the company's protection asks for — a code from the customer's WhatsApp, how
 * many times the card was credited today.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { maskSignerPhone } from "@/lib/esign/signer-contact"
import { signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import { AWARDS_PER_CARD_PER_DAY, awardAllowed, isLoyaltyAdmin } from "@/lib/loyalty/till-guard"
import { memberCodePhone, rewardClaimsUsed, staffAwardsToday, tillPolicy, type RewardRow } from "@/lib/loyalty/till"

export const GET = withRlsAuth("loyalty", "read", async (req: NextRequest, auth) => {
  const orgId = auth.orgId
  const contactId = new URL(req.url).searchParams.get("contactId")?.trim()
  if (!contactId) return NextResponse.json({ error: "`contactId` is required" }, { status: 400 })

  const contact: { id: string; phone: string | null } | null = await prisma.contact.findFirst({
    where: { id: contactId, organizationId: orgId },
    select: { id: true, phone: true },
  })
  if (!contact) return NextResponse.json({ error: "Member not found" }, { status: 404 })

  const now = new Date()
  const [policy, account, rewardRows, waitingRows, sender] = await Promise.all([
    tillPolicy(orgId),
    prisma.loyaltyAccount.findFirst({ where: { organizationId: orgId, contactId }, select: { id: true, points: true } }) as Promise<{ id: string; points: number } | null>,
    prisma.loyaltyReward.findMany({
      where: { organizationId: orgId, isActive: true },
      orderBy: [{ pointsCost: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, description: true, pointsCost: true, stockLimit: true, isActive: true },
    }) as Promise<RewardRow[]>,
    prisma.loyaltyRedemption.findMany({
      where: { organizationId: orgId, contactId, status: "pending" },
      orderBy: { createdAt: "asc" },
      select: { id: true, pointsSpent: true, createdAt: true, reward: { select: { name: true } } },
    }) as Promise<Array<{ id: string; pointsSpent: number; createdAt: Date; reward: { name: string } }>>,
    signingSender().catch(() => null),
  ])

  const points = account?.points ?? 0
  const rewards = []
  for (const reward of rewardRows) {
    const soldOut = reward.stockLimit !== null && (await rewardClaimsUsed(prisma, orgId, reward.id)) >= reward.stockLimit
    rewards.push({
      id: reward.id,
      name: reward.name,
      description: reward.description,
      pointsCost: reward.pointsCost,
      affordable: points >= reward.pointsCost,
      missing: Math.max(0, reward.pointsCost - points),
      soldOut,
    })
  }

  const phone = memberCodePhone(contact.phone, policy.country)
  const awardsToday = account ? await staffAwardsToday(orgId, account.id, now) : 0
  const admin = isLoyaltyAdmin(auth.role)

  return NextResponse.json({
    success: true,
    points,
    rewards,
    waiting: waitingRows.map((row) => ({ id: row.id, rewardName: row.reward.name, pointsSpent: row.pointsSpent, createdAt: row.createdAt })),
    guard: {
      rewardCode: policy.guard.rewardCode,
      /** The number the code goes to, masked — null when the member has none we can write to. */
      phone: phone ? maskSignerPhone(phone) : null,
      /** Can a code be sent from this host right now? */
      codeAvailable: signingCodeAvailable(sender),
      /** Hand over without a code, credit by hand, cancel a waiting claim. */
      admin,
      awardsToday,
      awardLimit: AWARDS_PER_CARD_PER_DAY,
      awardAllowed: awardAllowed(awardsToday, auth.role),
    },
  })
})
