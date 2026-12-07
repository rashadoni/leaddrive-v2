/**
 * POS award — give a member points for a counter purchase.
 *
 * POST /api/v1/loyalty-accounts/award
 *   body: { contactId, purchaseAmount }            — the till: the SERVER works the points out
 *   body: { contactId, points, reason }            — by hand: administrator only, reason required
 *
 * Owner 2026-12-06 («Защита карты»): the cashier names what the customer paid,
 * not how many points to give — the points come from the company's rules, by
 * the same function the till screen shows them with, and the amount is kept on
 * the transaction. A card is credited by the staff at most five times in 24
 * hours; past that, and for points typed by hand, only an administrator.
 *
 * The till's staff: whoever writes loyalty, and the Sales role (owner 2026-12-07,
 * «Касса делает всё»). The companion to /resolve: after
 * scanning a member's QR card the cashier awards points. Find-OR-CREATEs the
 * loyalty account HERE — on the real award (a points event), NEVER on a bare
 * scan — so a member is enrolled exactly when they first earn (no spurious 0/0
 * orphans). CAS-safe earn + tier recalc + audit txn, the same engine as the
 * manual `[id]/earn`.
 */
import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { earnPoints } from "@/lib/loyalty/points-engine"
import { newTierCache, resolveTier } from "@/lib/loyalty/tier-resolver"
import { createNotification } from "@/lib/notifications"
import { AWARDS_PER_CARD_PER_DAY, awardAllowed, isLoyaltyAdmin, readPurchaseAmount } from "@/lib/loyalty/till-guard"
import { purchaseAward, staffAwardsToday } from "@/lib/loyalty/till"
import { mayOperateTill } from "@/lib/loyalty/till-purchase"

const SELECT = { id: true, points: true, lifetimePoints: true, tier: true } as const
const MAX_RETRIES = 4 // +1 over [id]/earn to absorb the first-touch create race

export const POST = withRlsAuth("loyalty", "read", async (req, auth) => {
  const orgId = auth.orgId
  const actorUserId = auth.userId
  if (!mayOperateTill(auth.role)) {
    return NextResponse.json({ error: "Only the till's staff do this", code: "NOT_TILL_STAFF" }, { status: 403 })
  }

  let body: { contactId?: unknown; points?: unknown; reason?: unknown; purchaseAmount?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }
  const contactId = typeof body.contactId === "string" ? body.contactId.trim() : ""
  if (!contactId) return NextResponse.json({ error: "`contactId` is required" }, { status: 400 })

  const byPurchase = body.purchaseAmount !== undefined && body.purchaseAmount !== null
  const purchaseAmount = byPurchase ? readPurchaseAmount(body.purchaseAmount) : null
  if (byPurchase && purchaseAmount === null) {
    return NextResponse.json({ error: "Invalid `purchaseAmount` — a positive amount with at most two decimals", code: "BAD_AMOUNT" }, { status: 400 })
  }
  let handPoints = 0
  let handReason = ""
  if (!byPurchase) {
    // Points typed by hand are not tied to anything the customer paid.
    if (!isLoyaltyAdmin(auth.role)) {
      return NextResponse.json(
        { error: "Only an administrator credits points by hand; the till takes the purchase amount", code: "ADMIN_ONLY" },
        { status: 403 },
      )
    }
    if (typeof body.points !== "number" || !Number.isInteger(body.points) || body.points <= 0) {
      return NextResponse.json({ error: "Invalid `points` — must be a positive integer" }, { status: 400 })
    }
    handPoints = body.points
    handReason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : ""
    // A person says why; an integration (API key) keeps the label it always had.
    if (!handReason && auth.principalType !== "api_key") {
      return NextResponse.json({ error: "A reason is required for points credited by hand", code: "REASON_REQUIRED" }, { status: 400 })
    }
    if (!handReason) handReason = "POS award"
  }

  // Member must exist in this org (contactId comes from the client / a prior scan).
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, organizationId: orgId },
    select: { id: true },
  })
  if (!contact) return NextResponse.json({ error: "Member not found" }, { status: 404 })

  const tierCache = newTierCache()

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    // find-or-create the account — create ONLY here (the real award), with a
    // P2002 race re-read. A no-account member is enrolled by their first award.
    let account = await prisma.loyaltyAccount.findFirst({
      where: { organizationId: orgId, contactId },
      select: SELECT,
    })
    if (!account) {
      try {
        account = await prisma.loyaltyAccount.create({
          data: { organizationId: orgId, contactId, points: 0, lifetimePoints: 0, tier: null },
          select: SELECT,
        })
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue
        console.error("[loyalty-accounts/award] create failed:", e)
        return NextResponse.json({ error: "Failed to enroll member" }, { status: 500 })
      }
    }

    // The card's daily limit: counted on the snapshot the write below is
    // compared against, so two tills at once cannot both take the last one.
    const now = new Date()
    const awardsToday = await staffAwardsToday(orgId, account.id, now)
    if (!awardAllowed(awardsToday, auth.role)) {
      return NextResponse.json(
        {
          error: "This card was already credited today as many times as the staff may; an administrator can credit it",
          code: "AWARD_LIMIT",
          awardsToday,
          awardLimit: AWARDS_PER_CARD_PER_DAY,
        },
        { status: 403 },
      )
    }

    let points = handPoints
    let reason = handReason
    let currency: string | null = null
    if (purchaseAmount !== null) {
      const suggested = await purchaseAward(orgId, account.tier, purchaseAmount)
      if (suggested.source === "no_rule" || suggested.points <= 0) {
        return NextResponse.json(
          { error: "No earning rule gives points for this purchase", code: "NO_EARN_RULE" },
          { status: 422 },
        )
      }
      points = suggested.points
      reason = "POS purchase"
      currency = suggested.currency
    }

    const result = earnPoints({
      current: { points: account.points, lifetimePoints: account.lifetimePoints },
      points,
    })
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })

    const resolved = await resolveTier(tierCache, prisma, orgId, result.next.lifetimePoints)
    const tierChanged = resolved.tier !== account.tier

    try {
      const written = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const cas = await tx.loyaltyAccount.updateMany({
          where: {
            id: account!.id,
            organizationId: orgId,
            points: account!.points,
            lifetimePoints: account!.lifetimePoints,
            tier: account!.tier,
          },
          data: {
            points: { increment: result.delta },
            lifetimePoints: { increment: result.lifetimeDelta },
            ...(tierChanged ? { tier: resolved.tier, tierUpgradedAt: new Date() } : {}),
          },
        })
        if (cas.count === 0) return null
        await tx.loyaltyTransaction.create({
          data: {
            organizationId: orgId,
            loyaltyAccountId: account!.id,
            type: result.type,
            delta: result.delta,
            lifetimeDelta: result.lifetimeDelta,
            reason,
            createdBy: actorUserId,
            ...(purchaseAmount !== null ? { purchaseAmount, purchaseCurrency: currency } : {}),
          },
        })
        return { nextPoints: result.next.points }
      })
      if (!written) continue // lost CAS → retry

      if (tierChanged) {
        createNotification({
          organizationId: orgId,
          type: "success",
          title: "Loyalty tier changed",
          message: `Account promoted to ${resolved.tier ?? "new tier"}`,
          entityType: "loyalty",
          entityId: account.id,
          kind: "loyalty.tier_changed",
        }).catch(() => {})
      }

      return NextResponse.json({
        success: true,
        accountId: account.id,
        awarded: points,
        ...(purchaseAmount !== null ? { purchaseAmount, purchaseCurrency: currency } : {}),
        points: written.nextPoints,
        tier: resolved.tier,
        tierChanged,
      })
    } catch (e) {
      console.error("[loyalty-accounts/award] write failed:", e)
      return NextResponse.json({ error: "Failed to award points" }, { status: 500 })
    }
  }

  return NextResponse.json({ error: "Concurrent modification — try again" }, { status: 409 })
})
