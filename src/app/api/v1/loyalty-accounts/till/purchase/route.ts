/**
 * POST /api/v1/loyalty-accounts/till/purchase
 *   body: { contactId, amount, promoCode?, pointsToSpend?, requestKey, code?, withoutCode? }
 *
 * «Провести покупку» (owner 2026-12-07, mockup «Касса делает всё» — «Давай»).
 * The cashier names the bill; the server takes the promo code off it (checked and
 * used under the code's lock), lets the customer pay part with points at the
 * company's rate, and credits points for what the customer actually paid — by
 * the same plan the till's summary showed. One transaction; the purchase keeps
 * every number and the rows that moved the points.
 *
 *   • `requestKey` — made by the screen once per purchase: a second tap, or a
 *     retry after a lost answer, is the same purchase, answered `repeated`.
 *   • Paying with points spends the member's points, so it is confirmed like a
 *     reward: the code sent to the customer's WhatsApp (`…/till/code` with
 *     `pointsPayment`), an administrator without it (`withoutCode`), or nothing
 *     when the company turned the code off.
 *   • Earning keeps the card's daily limit; a purchase that earns nothing,
 *     spends nothing and takes no code is not recorded.
 *
 * The till's staff: whoever writes loyalty, and the Sales role.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { createNotification } from "@/lib/notifications"
import { AWARDS_PER_CARD_PER_DAY, isLoyaltyAdmin, readRewardCode, rewardCodeSecret, type Confirmation } from "@/lib/loyalty/till-guard"
import { mayOperateTill, readRequestKey } from "@/lib/loyalty/till-purchase"
import { commitTillPurchase } from "@/lib/loyalty/till-purchase-store"
import { promoJson, readTillPurchaseBody } from "@/lib/loyalty/till-purchase-http"
import { tillPolicy } from "@/lib/loyalty/till"

export const POST = withRlsAuth("loyalty", "read", async (req: NextRequest, auth) => {
  if (!mayOperateTill(auth.role)) {
    return NextResponse.json({ error: "Only the till's staff do this", code: "NOT_TILL_STAFF" }, { status: 403 })
  }
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const input = readTillPurchaseBody(body)
  if ("error" in input) return NextResponse.json(input, { status: 400 })
  const requestKey = readRequestKey(body?.requestKey)
  if (!requestKey) return NextResponse.json({ error: "`requestKey` is required", code: "REQUEST_KEY_REQUIRED" }, { status: 400 })

  const orgId = auth.orgId
  const contact: { id: string } | null = await prisma.contact.findFirst({ where: { id: input.contactId, organizationId: orgId }, select: { id: true } })
  if (!contact) return NextResponse.json({ error: "Member not found" }, { status: 404 })

  let confirmation: Confirmation | null = null
  let typedCode: string | null = null
  const secret = rewardCodeSecret()
  if (input.pointsWanted > 0) {
    const policy = await tillPolicy(orgId)
    if (!policy.guard.rewardCode) {
      confirmation = "off"
    } else if (body?.withoutCode === true) {
      if (!isLoyaltyAdmin(auth.role)) {
        return NextResponse.json(
          { error: "Only an administrator takes points without the customer's code", code: "ADMIN_ONLY" },
          { status: 403 },
        )
      }
      confirmation = "admin"
    } else {
      typedCode = readRewardCode(body?.code)
      if (!typedCode) return NextResponse.json({ error: "The customer's six-digit code is required", code: "CODE_REQUIRED" }, { status: 400 })
      if (!secret) return NextResponse.json({ error: "Codes are not available", code: "CODE_UNAVAILABLE" }, { status: 503 })
      confirmation = "code"
    }
  }

  let outcome: Awaited<ReturnType<typeof commitTillPurchase>>
  try {
    outcome = await commitTillPurchase({
      orgId,
      ...input,
      now: new Date(),
      userId: auth.userId,
      role: auth.role,
      requestKey,
      confirmation,
      typedCode,
      codeSecret: secret,
    })
  } catch (error) {
    console.error("[loyalty till purchase] failed:", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Failed to record the purchase" }, { status: 500 })
  }

  if (!outcome.done) {
    switch (outcome.refused) {
      case "PROMO_REFUSED":
        return NextResponse.json({ error: "The promo code does not apply", code: "PROMO_REFUSED", promo: promoJson(outcome.promo) }, { status: 422 })
      case "POINTS_REFUSED":
        return NextResponse.json(
          { error: "These points cannot pay this purchase", code: `POINTS_${outcome.problem.toUpperCase()}`, pointsMax: outcome.pointsMax },
          { status: 422 },
        )
      case "NOTHING_TO_RECORD":
        return NextResponse.json({ error: "No earning rule gives points for this purchase", code: "NO_EARN_RULE" }, { status: 422 })
      case "PLAN_CHANGED":
        return NextResponse.json({ error: "The customer's balance or the code changed — check the sum again", code: "PLAN_CHANGED" }, { status: 409 })
      case "AWARD_LIMIT":
        return NextResponse.json(
          {
            error: "This card was already credited today as many times as the staff may; an administrator can credit it",
            code: "AWARD_LIMIT",
            awardsToday: outcome.awardsToday,
            awardLimit: AWARDS_PER_CARD_PER_DAY,
          },
          { status: 403 },
        )
      case "CODE":
        return NextResponse.json(
          { error: "The code does not match", code: { none: "CODE_NONE", expired: "CODE_EXPIRED", locked: "CODE_LOCKED" }[outcome.reason] },
          { status: 422 },
        )
      case "CODE_WRONG":
        return NextResponse.json({ error: "The code does not match", code: "CODE_WRONG", attemptsLeft: outcome.attemptsLeft }, { status: 422 })
    }
  }

  if (outcome.tierChanged) {
    createNotification({
      organizationId: orgId,
      type: "success",
      title: "Loyalty tier changed",
      message: `Account promoted to ${outcome.tier ?? "new tier"}`,
      entityType: "loyalty",
      entityId: outcome.purchase.id,
      kind: "loyalty.tier_changed",
    }).catch(() => {})
  }
  return NextResponse.json({
    success: true,
    repeated: outcome.repeated,
    purchase: outcome.purchase,
    balance: outcome.balance,
    tier: outcome.tier,
    tierChanged: outcome.tierChanged,
  })
})
